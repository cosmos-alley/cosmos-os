#!/usr/bin/env python3
"""
Cosmos OS 財務計算、報表匯出與 02 HOME 居家管家指令解析模組（finance_calc.py）
"""

from __future__ import annotations

import csv
import io
import math
import re
from datetime import datetime, timedelta
from typing import Any, Callable

FINANCE_CATEGORIES = [
    "餐飲",
    "訂閱項目",
    "債務還款",
    "投資投入",
    "工作成本",
    "生活採購",
    "交通",
    "娛樂",
    "案款收入",
    "其他",
]


def account_name_map(state: dict[str, Any]) -> dict[str, str]:
    return {a["id"]: a["name"] for a in state.get("accounts", [])}


def compute_finance_metrics(state: dict[str, Any], now_tw_fn: Callable[[], datetime]) -> dict[str, Any]:
    now = now_tw_fn()
    month_prefix = now.strftime("%Y-%m")
    finances = state.get("finances", [])
    accounts = state.get("accounts", [])
    budgets = state.get("monthly_budgets", {})
    subs = state.get("subscriptions", [])
    debts = state.get("debts", [])
    crypto = state.get("crypto", [])

    acc_stats: dict[str, dict[str, Any]] = {}
    for a in accounts:
        acc_stats[a["id"]] = {
            "id": a["id"],
            "name": a["name"],
            "role": a.get("role", ""),
            "initial_balance": int(a.get("initial_balance", 0)),
            "month_inc": 0,
            "month_exp": 0,
            "balance": int(a.get("initial_balance", 0)),
        }

    cat_spent: dict[str, int] = {c: 0 for c in budgets.keys()}
    month_inc_total = 0
    month_exp_total = 0
    default_exp_acc = accounts[1]["id"] if len(accounts) > 1 else (accounts[0]["id"] if accounts else "")

    for f in finances:
        amt = int(f.get("amt", 0))
        ftype = f.get("type", "exp")
        aid = f.get("account", default_exp_acc)
        cat = f.get("category", "其他")
        fdate = str(f.get("date", ""))
        in_month = fdate.startswith(month_prefix) or (len(fdate) == 5 and fdate.startswith(now.strftime("%m/")))

        if aid in acc_stats:
            if ftype == "inc":
                acc_stats[aid]["balance"] += amt
                if in_month:
                    acc_stats[aid]["month_inc"] += amt
            else:
                acc_stats[aid]["balance"] -= amt
                if in_month:
                    acc_stats[aid]["month_exp"] += amt

        if in_month:
            if ftype == "inc":
                month_inc_total += amt
            else:
                month_exp_total += amt
                cat_spent[cat] = cat_spent.get(cat, 0) + amt

    bank_total = sum(a["balance"] for a in acc_stats.values())
    total_budget = sum(int(v) for v in budgets.values())
    active_sub_total = sum(int(s.get("amt", 0)) for s in subs if s.get("active", True))
    total_debt_remaining = sum(max(0, int(d.get("remaining", 0))) for d in debts)
    monthly_debt_payment = sum(max(0, int(d.get("monthly_payment", 0))) for d in debts if int(d.get("remaining", 0)) > 0)
    crypto_cost_twd = sum(float(c.get("cost_twd", 0)) for c in crypto)
    crypto_value_twd = sum(float(c.get("quantity", 0)) * float(c.get("current_price_twd", 0)) for c in crypto)
    crypto_pnl_twd = crypto_value_twd - crypto_cost_twd
    net_worth = round(bank_total + crypto_value_twd - total_debt_remaining)

    return {
        "month": month_prefix,
        "month_inc": month_inc_total,
        "month_exp": month_exp_total,
        "month_net": month_inc_total - month_exp_total,
        "total_budget": total_budget,
        "budget_remaining": total_budget - month_exp_total,
        "active_sub_total": active_sub_total,
        "bank_total": bank_total,
        "total_debt_remaining": total_debt_remaining,
        "monthly_debt_payment": monthly_debt_payment,
        "crypto_cost_twd": round(crypto_cost_twd),
        "crypto_value_twd": round(crypto_value_twd),
        "crypto_pnl_twd": round(crypto_pnl_twd),
        "net_worth": net_worth,
        "accounts": list(acc_stats.values()),
        "category_spent": cat_spent,
    }


def render_hub_summary_md(
    state: dict[str, Any],
    queue: list[dict[str, Any]],
    *,
    company: str,
    now_tw_fn: Callable[[], datetime],
) -> str:
    now = now_tw_fn()
    now_iso = now.strftime("%Y-%m-%d %H:%M:%S+08:00")
    monday = now.date() - timedelta(days=now.date().weekday())
    week_days = {(monday + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)}

    todos = state.get("todos", [])
    finances = state.get("finances", [])
    metrics = compute_finance_metrics(state, now_tw_fn)
    acc_names = account_name_map(state)
    budgets = state.get("monthly_budgets", {})
    subs = state.get("subscriptions", [])
    debts = state.get("debts", [])
    crypto = state.get("crypto", [])
    habits = state.get("habits", [])

    lines = [
        "---",
        f"title: {company} 財務與工作總覽",
        f"updated: {now_iso}",
        "tags: [cosmos-os, hub, finance, habits]",
        "---",
        "",
        f"# 🌌 {company} · 00 HUB 總表",
        "",
        f"> 自動同步時間：{now_iso}（月份：`{metrics['month']}`）",
        "",
        "## 🧭 淨資產總覽（Net Worth）",
        "",
        f"- **銀行與現金總額**：NT$ {metrics['bank_total']:,}",
        f"- **虛擬貨幣總市值**：NT$ {metrics['crypto_value_twd']:,}（未實現損益：{metrics['crypto_pnl_twd']:+,}）",
        f"- **債務剩餘總額**：NT$ {metrics['total_debt_remaining']:,}（每月預計還款：NT$ {metrics['monthly_debt_payment']:,}）",
        f"- **預估淨資產**：**NT$ {metrics['net_worth']:,}**",
        "",
        "## 🏦 銀行帳戶餘額總覽",
        "",
        "| 帳戶 | 定位 | 本月流入 | 本月流出 | 目前餘額 (NT$) |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for a in metrics["accounts"]:
        lines.append(f"| {a['name']} | {a['role']} | +{a['month_inc']:,} | -{a['month_exp']:,} | **{a['balance']:,}** |")

    if debts:
        lines += [
            "",
            f"## 💳 債務與還款計劃（剩餘總額：NT$ {metrics['total_debt_remaining']:,}）",
            "",
            "| 債務名稱 | 原始總額 | 剩餘本金 | 每月預計還款 | 還款日 | 扣款帳戶 | 預估剩餘期數 |",
            "| --- | ---: | ---: | ---: | :---: | --- | ---: |",
        ]
        for d in debts:
            rem = max(0, int(d.get("remaining", 0)))
            mp = max(0, int(d.get("monthly_payment", 0)))
            months_left = f"{math.ceil(rem / mp)} 個月" if rem > 0 and mp > 0 else ("已還清" if rem == 0 else "未設月還款")
            lines.append(
                f"| {d.get('name', '')} | {int(d.get('total_amount', 0)):,} | {rem:,} | {mp:,} | 每月 {d.get('due_day', 10)} 號 | {acc_names.get(d.get('account', ''), d.get('account', ''))} | {months_left} |"
            )

    if crypto:
        lines += [
            "",
            f"## 🪙 虛擬貨幣投資組合（總市值：NT$ {metrics['crypto_value_twd']:,}）",
            "",
            "| 幣種 | 平台／錢包 | 持有數量 | 投入成本 (NT$) | 現價 (NT$) | 目前市值 (NT$) | 未實現損益 |",
            "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
        ]
        for c in crypto:
            qty = float(c.get("quantity", 0))
            cost = float(c.get("cost_twd", 0))
            price = float(c.get("current_price_twd", 0))
            val = round(qty * price)
            pnl = round(val - cost)
            pct = round((pnl / cost) * 100, 1) if cost > 0 else 0.0
            lines.append(f"| {c.get('symbol', '')} | {c.get('platform', '')} | {qty:g} | {round(cost):,} | {round(price):,} | {val:,} | {pnl:+,} ({pct:+.1f}%) |")

    lines += [
        "",
        f"## 📊 每月預計支出 vs. 實際花費（{metrics['month']}）",
        "",
        f"- **本月收入**：NT$ {metrics['month_inc']:,}",
        f"- **本月實際支出**：NT$ {metrics['month_exp']:,} ／ **預計總預算**：NT$ {metrics['total_budget']:,}（剩餘 NT$ {metrics['budget_remaining']:,}）",
        f"- **本月淨結餘**：NT$ {metrics['month_net']:,}",
        "",
        "| 分類 | 每月預計支出 | 本月實際支出 | 剩餘額度 | 達成率 |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for cat, plan in budgets.items():
        plan_i = int(plan)
        spent_i = int(metrics["category_spent"].get(cat, 0))
        rem = plan_i - spent_i
        pct = round((spent_i / plan_i) * 100) if plan_i > 0 else 0
        flag = " 🔴" if pct >= 100 else (" 🟡" if pct >= 80 else "")
        lines.append(f"| {cat} | {plan_i:,} | {spent_i:,} | {rem:,} | {pct}%{flag} |")

    if subs:
        lines += [
            "",
            f"## 🔁 固定訂閱項目清單（每月小計：NT$ {metrics['active_sub_total']:,}）",
            "",
            "| 訂閱項目 | 扣款日 | 扣款帳戶 | 每月金額 (NT$) | 狀態 |",
            "| --- | :---: | --- | ---: | :---: |",
        ]
        for s in subs:
            st_lbl = "啟用" if s.get("active", True) else "暫停"
            lines.append(f"| {s.get('name', '')} | 每月 {s.get('billing_day', 1)} 號 | {acc_names.get(s.get('account', ''), s.get('account', ''))} | {int(s.get('amt', 0)):,} | {st_lbl} |")

    lines += ["", "## 💰 最近收支明細", "", "| 日期 | 帳戶 | 分類 | 項目 | 金額 (NT$) |", "| --- | --- | --- | --- | ---: |"]
    for f in finances[:25]:
        sign = "+" if f.get("type") == "inc" else "-"
        lines.append(f"| {f.get('date', '')} | {acc_names.get(f.get('account', ''), f.get('account', ''))} | {f.get('category', '其他')} | {f.get('title', '')} | {sign}{int(f.get('amt', 0)):,} |")

    lines += ["", "## 🏃 本週習慣打卡進度"]
    for h in habits:
        wk_cnt = sum(1 for d in h.get("logs", []) if d in week_days)
        lines.append(f"- **{h.get('name', '')}**：本週 {wk_cnt} / {h.get('target_per_week', 3)} 次")

    lines += ["", "## ✅ 待辦事項（Office ＋ Home）"]
    for t in todos:
        mark = "x" if t.get("done") else " "
        scope_tag = "🏢" if t.get("scope") == "office" else "🏠"
        lines.append(f"- [{mark}] {scope_tag} **[{t.get('dept', '')}]** {t.get('text', '')}")

    lines += ["", "## 🕹️ 最近真執行派工紀錄"]
    if queue[:10]:
        for item in queue[:10]:
            lines.append(
                f"- `{item.get('created_at', '')}` **[{item.get('target_name', '')} · {item.get('engine', '')}]** "
                f"{item.get('text', '')}（狀態：`{item.get('status', 'queued')}`）"
            )
    else:
        lines.append("- （尚無派工紀錄）")

    lines.append("")
    return "\n".join(lines)


def export_finances_csv(state: dict[str, Any]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    acc_names = account_name_map(state)
    writer.writerow(["日期", "類型", "銀行帳戶", "分類", "項目", "金額"])
    for f in state.get("finances", []):
        writer.writerow([
            f.get("date", ""),
            "收入" if f.get("type") == "inc" else "支出",
            acc_names.get(f.get("account", ""), f.get("account", "")),
            f.get("category", "其他"),
            f.get("title", ""),
            int(f.get("amt", 0)) if f.get("type") == "inc" else -int(f.get("amt", 0)),
        ])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def infer_account(text: str, is_income: bool, accounts: list[dict[str, Any]]) -> str:
    low = text.lower()
    for a in accounts:
        if a["name"].lower() in low or a["id"].lower() in low:
            return a["id"]
    if "現金" in text or "悠遊卡" in text:
        for a in accounts:
            if "現金" in a["name"] or a["id"] == "cash":
                return a["id"]
    if not accounts:
        return "main_bank"
    return accounts[0]["id"] if is_income else (accounts[1]["id"] if len(accounts) > 1 else accounts[0]["id"])


def infer_category(text: str, is_income: bool) -> str:
    if is_income:
        return "案款收入"
    low = text.lower()
    if any(k in low for k in ("還款", "還債", "信貸", "學貸", "卡費", "分期", "房貸")):
        return "債務還款"
    if any(k in low for k in ("買幣", "虛擬貨幣", "定期定額", "btc", "eth", "sol", "usdt", "加密", "投資")):
        return "投資投入"
    if any(k in low for k in ("訂閱", "月費", "vps", "netflix", "spotify", "icloud", "claude", "gemini", "chatgpt", "notion", "youtube")):
        return "訂閱項目"
    if any(k in low for k in ("餐", "飯", "麵", "咖啡", "便當", "早", "午", "晚", "飲料", "茶", "拉麵", "吃")):
        return "餐飲"
    if any(k in low for k in ("捷運", "高鐵", "公車", "計程車", "uber", "加油", "停車", "車費")):
        return "交通"
    if any(k in low for k in ("道具", "素材", "設備", "工作室", "軟體", "網域", "工具", "拍攝")):
        return "工作成本"
    if any(k in low for k in ("電影", "遊戲", "旅遊", "展覽", "書", "聚餐")):
        return "娛樂"
    if any(k in low for k in ("買", "補貨", "濾紙", "日用", "生活", "家")):
        return "生活採購"
    return "其他"


def handle_home_command(
    text: str,
    *,
    load_state_fn: Callable[[], dict[str, Any]],
    save_state_fn: Callable[[dict[str, Any]], None],
    now_tw_fn: Callable[[], datetime],
) -> dict[str, Any]:
    state = load_state_fn()
    clean = text.strip()
    now = now_tw_fn()
    today = now.strftime("%Y-%m-%d")
    monday = now.date() - timedelta(days=now.date().weekday())
    week_days = {(monday + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)}
    acc_names = account_name_map(state)

    if any(k in clean for k in ("餘額", "預算", "花了多少", "還剩多少", "財務", "淨資產", "負債", "幣")):
        if not re.search(r"\d+", clean):
            m = compute_finance_metrics(state, now_tw_fn)
            reply = (
                f"預估淨資產 NT${m['net_worth']:,}（銀行 NT${m['bank_total']:,} ＋ 虛擬貨幣 NT${m['crypto_value_twd']:,} － 債務 NT${m['total_debt_remaining']:,}）。"
                f"本月支出 NT${m['month_exp']:,}／總預算 NT${m['total_budget']:,}。"
            )
            return {"ok": True, "action": "query_finance", "reply": reply, "state": state}

    if any(k in clean for k in ("幾次", "打卡進度", "習慣進度", "要不要運動")):
        parts = []
        for h in state.get("habits", []):
            cnt = sum(1 for d in h.get("logs", []) if d in week_days)
            parts.append(f"{h['name']} {cnt}/{h['target_per_week']}次")
        reply = "本週習慣進度：" + "、".join(parts) + "！點房間裡的 Habit Tracker 可看 7 天打卡格。"
        return {"ok": True, "action": "query_habits", "reply": reply, "state": state}

    habit_keywords = [
        ("h_workout", ("運動", "重訓", "跑步", "伸展", "瑜珈", "健身")),
        ("h_sleep", ("早睡", "睡覺")),
        ("h_water", ("喝水", "飲水")),
        ("h_read", ("閱讀", "看書")),
    ]
    for hid, kws in habit_keywords:
        if any(k in clean for k in kws) and not re.search(r"\d+\s*元", clean):
            for h in state.get("habits", []):
                if h["id"] == hid:
                    if today not in h["logs"]:
                        h["logs"].append(today)
                        save_state_fn(state)
                    cnt = sum(1 for d in h["logs"] if d in week_days)
                    reply = f"✅ 已幫你完成今日【{h['name']}】打卡！本週累計 {cnt}/{h['target_per_week']} 次，繼續保持！"
                    return {"ok": True, "action": "habit_checkin", "reply": reply, "state": state}

    if any(k in clean for k in ("待補貨", "補買", "要買")) and "買了" not in clean:
        amt_m = re.search(r"(\d+)", clean)
        est = int(amt_m.group(1)) if amt_m else 0
        item = {"id": f"w{int(now.timestamp() * 1000)}", "name": clean[:32], "est_amt": est, "note": "對話框新增"}
        state["shopping"]["wishlist"].insert(0, item)
        save_state_fn(state)
        reply = f"🛒 已加入待補貨清單：「{item['name']}」，買完點一下就能轉已購並自動記帳！"
        return {"ok": True, "action": "add_wishlist", "reply": reply, "state": state}

    amt_m = re.search(r"(\d+)", clean)
    if amt_m and any(k in clean for k in ("元", "塊", "帳", "買", "付", "花", "收入", "尾款", "案款", "訂閱", "銀行", "還款", "還債", "買幣", "投資", "定期定額")):
        amt = int(amt_m.group(1))
        is_inc = any(k in clean for k in ("收入", "尾款", "案款", "稿費", "入帳", "進帳"))
        acc = infer_account(clean, is_inc, state.get("accounts", []))
        cat = infer_category(clean, is_inc)
        rec = {
            "id": f"f{int(now.timestamp() * 1000)}",
            "type": "inc" if is_inc else "exp",
            "category": cat,
            "account": acc,
            "title": clean[:24],
            "amt": amt,
            "date": today,
        }
        state["finances"].insert(0, rec)
        extra = ""
        if not is_inc and "買" in clean and cat != "投資投入":
            state["shopping"]["bought"].insert(0, {
                "id": f"b{int(now.timestamp() * 1000)}",
                "name": clean[:24],
                "amt": amt,
                "date": today,
                "account": acc,
                "note": "管家自動同步",
            })
            extra = "並同步寫入近期已購清單，"
        save_state_fn(state)
        sign = "收入 +" if is_inc else "支出 -"
        reply = f"✅ 已記帳【{acc_names.get(acc, acc)} · {cat}】{sign}NT$ {amt:,}，{extra}已更新 00 HUB 財務總表！"
        return {"ok": True, "action": "add_finance", "reply": reply, "state": state}

    if any(k in clean.lower() for k in ("待辦", "代辦", "提醒", "記得", "備忘", "todo")):
        todo_text = re.sub(r"^(?:加入|加到|新增|幫我記|記一下|提醒我)?(?:居家)?(?:待辦|代辦|備忘)[：:\s]*", "", clean).strip() or clean
        state["todos"].insert(0, {
            "id": f"t{int(now.timestamp() * 1000)}",
            "scope": "home",
            "dept": "居家管家",
            "text": todo_text,
            "done": False,
        })
        save_state_fn(state)
        return {
            "ok": True,
            "action": "add_home_todo",
            "reply": f"收到！專屬管家已幫你加入 Home 待辦：「{todo_text}」，並同步至 00 HUB。",
            "state": state,
        }

    return {
        "ok": True,
        "action": "chat",
        "reply": f"收到你的訊息：「{clean}」。這是一般對話，不會自動塞進待辦；若要加入居家待辦，開頭加上「待辦：」或「提醒我」就可以囉！",
        "state": state,
    }
