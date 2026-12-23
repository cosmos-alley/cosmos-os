#!/usr/bin/env python3
"""
Cosmos OS Google 日曆 iCal (.ics) 解析與同步模組（calendar_sync.py）
- 支援多組私密 .ics 網址、RRULE 週期展開（DAILY/WEEKLY/MONTHLY/YEARLY）與 EXDATE 排除
- 整合固定訂閱與債務還款日曆標記
"""

from __future__ import annotations

import ipaddress
import re
import socket
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import finance_calc

MAX_ICS_BYTES = 5 * 1024 * 1024  # 5 MB hard cap to prevent memory exhaustion


def validate_ics_url(url: str) -> tuple[bool, str]:
    """Enforce HTTPS-only and reject loopback/private/link-local targets (SSRF defense)."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme.lower() != "https":
        return False, "基於安全限制，日曆 .ics 網址必須使用 https:// 開頭"
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False, "日曆網址缺少主機名稱"
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return False, "安全限制：不允許從本機或內網位址讀取日曆"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False, "安全限制：不允許存取私有或本機 IP 位址"
    except ValueError:
        # Hostname: resolve and verify none of its IPs are private/loopback when network DNS is available
        try:
            infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
            for info in infos:
                ip = ipaddress.ip_address(info[4][0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                    return False, "安全限制：目標網域解析至內網或本機位址"
        except OSError:
            pass
    return True, ""


def parse_ics_dt(raw_val: str, tw_tz: timezone) -> tuple[str, str, bool]:
    v = raw_val.strip()
    if re.match(r"^\d{8}$", v):
        return f"{v[0:4]}-{v[4:6]}-{v[6:8]}", "", True
    m = re.match(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$", v)
    if not m:
        return "", "", False
    yr, mo, dy, hr, mn, sc, is_utc = m.groups()
    dt = datetime(int(yr), int(mo), int(dy), int(hr), int(mn), int(sc))
    if is_utc == "Z":
        dt = dt.replace(tzinfo=timezone.utc).astimezone(tw_tz)
    return dt.strftime("%Y-%m-%d"), dt.strftime("%H:%M"), False


def unescape_ics(s: str) -> str:
    return s.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\").strip()


def expand_rrule_dates(
    start_d: datetime.date,
    rrule: str,
    exdates: set[str],
    win_start: datetime.date,
    win_end: datetime.date,
    tw_tz: timezone,
) -> list[datetime.date]:
    parts: dict[str, str] = {}
    for seg in rrule.split(";"):
        if "=" in seg:
            k, v = seg.split("=", 1)
            parts[k.upper()] = v.upper()
    freq = parts.get("FREQ", "")
    if freq not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY"):
        return [start_d]
    interval = max(1, int(parts.get("INTERVAL", "1")))
    count = int(parts["COUNT"]) if parts.get("COUNT", "").isdigit() else None
    until_d = None
    if "UNTIL" in parts:
        ud_str, _, _ = parse_ics_dt(parts["UNTIL"], tw_tz)
        if ud_str:
            until_d = datetime.strptime(ud_str, "%Y-%m-%d").date()
    limit_end = min(win_end, until_d) if until_d else win_end
    if start_d > limit_end:
        return []

    wk_map = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}
    bydays = [wk_map[d] for d in parts.get("BYDAY", "").split(",") if d in wk_map]

    out: list[datetime.date] = []
    emitted = 0

    if freq == "DAILY":
        cur = start_d
        if cur < win_start and count is None:
            steps = (win_start - cur).days // interval
            cur = cur + timedelta(days=steps * interval)
        while cur <= limit_end and len(out) < 400:
            if cur >= start_d:
                if count is not None and emitted >= count:
                    break
                emitted += 1
                if cur >= win_start and cur.strftime("%Y-%m-%d") not in exdates:
                    out.append(cur)
            cur += timedelta(days=interval)
    elif freq == "WEEKLY":
        target_wds = sorted(set(bydays)) if bydays else [start_d.weekday()]
        week_mon = start_d - timedelta(days=start_d.weekday())
        while week_mon <= limit_end and len(out) < 400:
            for wd in target_wds:
                cand = week_mon + timedelta(days=wd)
                if cand < start_d or cand > limit_end:
                    continue
                if count is not None and emitted >= count:
                    break
                emitted += 1
                if cand >= win_start and cand.strftime("%Y-%m-%d") not in exdates:
                    out.append(cand)
            if count is not None and emitted >= count:
                break
            week_mon += timedelta(weeks=interval)
    elif freq == "MONTHLY":
        y, m, d = start_d.year, start_d.month, start_d.day
        while len(out) < 120:
            next_m = m + 1 if m < 12 else 1
            next_y = y if m < 12 else y + 1
            last_day = (datetime(next_y, next_m, 1).date() - timedelta(days=1)).day
            cand = datetime(y, m, min(d, last_day)).date()
            if cand > limit_end:
                break
            if count is not None and emitted >= count:
                break
            emitted += 1
            if cand >= win_start and cand.strftime("%Y-%m-%d") not in exdates:
                out.append(cand)
            tot_m = (y * 12 + (m - 1)) + interval
            y, m = divmod(tot_m, 12)
            m += 1
    elif freq == "YEARLY":
        y = start_d.year
        while y <= limit_end.year and len(out) < 20:
            try:
                cand = datetime(y, start_d.month, start_d.day).date()
            except ValueError:
                cand = datetime(y, 2, 28).date()
            if cand > limit_end:
                break
            if count is not None and emitted >= count:
                break
            emitted += 1
            if cand >= win_start and cand.strftime("%Y-%m-%d") not in exdates:
                out.append(cand)
            y += interval
    return out


def parse_ics_events(ics_text: str, now_tw_fn: Callable[[], datetime], tw_tz: timezone) -> list[dict[str, Any]]:
    unfolded = re.sub(r"\r?\n[ \t]", "", ics_text)
    events: list[dict[str, Any]] = []
    today_d = now_tw_fn().date()
    win_start = today_d - timedelta(days=45)
    win_end = today_d + timedelta(days=120)

    in_event = False
    in_alarm = False
    cur: dict[str, str] = {}
    exdates: set[str] = set()

    for line in unfolded.splitlines():
        if line == "BEGIN:VEVENT":
            in_event = True
            in_alarm = False
            cur = {}
            exdates = set()
            continue
        if line == "BEGIN:VALARM":
            in_alarm = True
            continue
        if line == "END:VALARM":
            in_alarm = False
            continue
        if line == "END:VEVENT":
            in_event = False
            in_alarm = False
            if "DTSTART" in cur:
                s_date, s_time, all_day = parse_ics_dt(cur["DTSTART"], tw_tz)
                e_date, e_time, _ = parse_ics_dt(cur.get("DTEND", ""), tw_tz) if "DTEND" in cur else ("", "", all_day)
                if s_date:
                    start_d = datetime.strptime(s_date, "%Y-%m-%d").date()
                    span_days = 1
                    if all_day and e_date:
                        end_d = datetime.strptime(e_date, "%Y-%m-%d").date()
                        span_days = max(1, min(31, (end_d - start_d).days))
                    occ_dates = expand_rrule_dates(start_d, cur["RRULE"], exdates, win_start, win_end, tw_tz) if "RRULE" in cur else [start_d]
                    title = unescape_ics(cur.get("SUMMARY", "（無標題行程）"))
                    loc = unescape_ics(cur.get("LOCATION", ""))
                    desc = unescape_ics(cur.get("DESCRIPTION", ""))[:300]
                    uid = cur.get("UID", f"ev_{len(events)}")
                    for od in occ_dates:
                        for day_off in range(span_days):
                            d_str = (od + timedelta(days=day_off)).strftime("%Y-%m-%d")
                            events.append({
                                "uid": f"{uid}_{d_str}",
                                "title": title,
                                "date": d_str,
                                "start_time": s_time,
                                "end_time": e_time,
                                "all_day": all_day,
                                "location": loc,
                                "description": desc,
                            })
            continue
        if in_event and not in_alarm and ":" in line:
            k_part, val = line.split(":", 1)
            key = k_part.split(";", 1)[0].upper()
            if key == "EXDATE":
                for raw_ex in val.split(","):
                    ex_d, _, _ = parse_ics_dt(raw_ex, tw_tz)
                    if ex_d:
                        exdates.add(ex_d)
            elif key in ("UID", "SUMMARY", "DTSTART", "DTEND", "LOCATION", "DESCRIPTION", "RRULE"):
                cur[key] = val
    events.sort(key=lambda e: (e["date"], e["start_time"]))
    return events


def build_calendar_payload(fin: dict[str, Any], cal: dict[str, Any]) -> dict[str, Any]:
    acc_names = finance_calc.account_name_map(fin)
    markers: list[dict[str, Any]] = []
    for d in fin.get("debts", []):
        if int(d.get("remaining", 0)) > 0:
            markers.append({
                "kind": "debt",
                "day": int(d.get("due_day", 10)),
                "title": d.get("name", "債務還款"),
                "amt": int(d.get("monthly_payment", 0)),
                "account_name": acc_names.get(d.get("account", ""), d.get("account", "")),
            })
    for s in fin.get("subscriptions", []):
        if s.get("active", True):
            markers.append({
                "kind": "sub",
                "day": int(s.get("billing_day", 1)),
                "title": s.get("name", "固定訂閱"),
                "amt": int(s.get("amt", 0)),
                "account_name": acc_names.get(s.get("account", ""), s.get("account", "")),
            })
    urls = [u.strip() for u in (cal.get("ics_urls") or []) if str(u).strip()]
    if not urls and str(cal.get("ics_url", "")).strip():
        urls = [str(cal["ics_url"]).strip()]
    return {
        "ics_configured": len(urls) > 0,
        "ics_count": len(urls),
        "last_synced": cal.get("last_synced", ""),
        "show_finance_dates": bool(cal.get("show_finance_dates", True)),
        "events": cal.get("cached_events", []),
        "finance_markers": markers,
    }


def sync_calendar_ics(
    *,
    load_cal_fn: Callable[[], dict[str, Any]],
    save_cal_fn: Callable[[dict[str, Any]], None],
    now_tw_fn: Callable[[], datetime],
    tw_tz: timezone,
    ics_url: str | None = None,
    show_finance_dates: bool | None = None,
    skip_fetch: bool = False,
) -> dict[str, Any]:
    cal = load_cal_fn()
    if ics_url is not None and ics_url.strip():
        parsed_urls = [line.strip() for line in ics_url.splitlines() if line.strip()]
        cal["ics_urls"] = parsed_urls
        cal["ics_url"] = parsed_urls[0] if parsed_urls else ""
    if show_finance_dates is not None:
        cal["show_finance_dates"] = bool(show_finance_dates)
    if skip_fetch:
        save_cal_fn(cal)
        return {"ok": True, "count": len(cal.get("cached_events", [])), "last_synced": cal.get("last_synced", "")}

    urls = [u.strip() for u in (cal.get("ics_urls") or []) if str(u).strip()]
    if not urls and str(cal.get("ics_url", "")).strip():
        urls = [str(cal["ics_url"]).strip()]
    if not urls:
        return {"ok": False, "error": "請提供至少一組以 https:// 開頭的 Google 日曆私密 .ics 網址"}

    all_events: list[dict[str, Any]] = []
    seen_uids: set[str] = set()
    for url in urls:
        ok_url, err_url = validate_ics_url(url)
        if not ok_url:
            return {"ok": False, "error": f"{err_url}：{url[:40]}"}
        req = urllib.request.Request(url, headers={"User-Agent": "CosmosOSCalendar/2.0"})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw_bytes = resp.read(MAX_ICS_BYTES + 1)
                if len(raw_bytes) > MAX_ICS_BYTES:
                    return {"ok": False, "error": "日曆檔案超過 5 MB 安全上限，已中止讀取"}
                raw = raw_bytes.decode("utf-8", errors="replace")
        except Exception as e:
            return {"ok": False, "error": f"抓取日曆失敗：{e}"}
        if "BEGIN:VCALENDAR" not in raw:
            return {"ok": False, "error": "網址回傳內容不是標準 iCal (.ics) 格式，請確認複製的是『iCal 格式的私密網址』"}
        for ev in parse_ics_events(raw, now_tw_fn, tw_tz):
            if ev["uid"] not in seen_uids:
                seen_uids.add(ev["uid"])
                all_events.append(ev)

    all_events.sort(key=lambda e: (e["date"], e["start_time"]))
    # 抓取要好幾秒：存檔前重讀，保留這段時間內改過的其他設定。
    fetched_with = {k: cal[k] for k in ("ics_urls", "ics_url") if k in cal}
    cal = {**load_cal_fn(), **fetched_with}
    if show_finance_dates is not None:
        cal["show_finance_dates"] = bool(show_finance_dates)
    cal["cached_events"] = all_events
    cal["last_synced"] = now_tw_fn().strftime("%Y-%m-%d %H:%M:%S+08:00")
    save_cal_fn(cal)
    return {"ok": True, "count": len(all_events), "calendars": len(urls), "last_synced": cal["last_synced"]}
