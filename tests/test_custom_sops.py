"""自建 SOP 測試：起點、隱藏、建立／編輯／刪除、執行、壞檔保護。

執行：python3 -m unittest discover -s tests（使用暫存副本，不會真的呼叫 AI）
"""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import test_sops as base  # 沿用同一份隔離副本與測試伺服器

import custom_sops

server = base.server
SOP = {
    "name": "每週客戶進度信", "icon": "💌", "goal": "讓客戶看懂進度", "agent_id": "juno",
    "fields": [{"label": "本週完成的事", "type": "textarea", "required": True}, {"label": "參考網址", "type": "url"}],
    "steps": ["把完成事項依專案分組", "寫成一封信"], "output": "300 字內的信",
}


class CustomSopTests(base.ServerE2ETests):
    # 只借用伺服器與工具函式，不重跑父類別的測試
    def setUp(self) -> None:
        server.CUSTOM_SOPS_FILE.write_text(json.dumps(custom_sops.empty_data("all")), encoding="utf-8")
        self.addCleanup(server.CUSTOM_SOPS_FILE.write_text, json.dumps(custom_sops.empty_data("all")), encoding="utf-8")

    def act(self, action: str, **kw) -> tuple:
        return self.post("/api/sops/custom", {"action": action, **kw})

    def create(self, **kw) -> str:
        code, res = self.act("upsert", sop={**SOP, **kw})
        self.assertEqual(code, 200, res)
        return res["open_id"]

    def sops(self) -> dict:
        return {s["id"]: s for s in self.request("GET", "/api/sops")[1]["sops"]}

    def test_create_and_run(self) -> None:
        sid = self.create()
        self.assertTrue(self.sops()[sid]["custom"])
        code, res, kw = self.run_sop({"sop_id": sid, "brand_id": "client-a", "fields": {"f1": "首頁上線"}})
        self.assertEqual(code, 200, res)
        for text in ("首頁上線", "把完成事項依專案分組", "300 字內的信", "待確認事項", "客戶A"):
            self.assertIn(text, kw["task_text"])
        self.assertEqual((kw["agent_cfg"]["id"], kw["sop_meta"]["sop_id"], kw["sop_meta"]["code"]), ("juno", sid, "我的 SOP"))
        self.assertFalse(kw["untrusted_input"])

    def test_required_field_blocks_run(self) -> None:
        code, res, kw = self.run_sop({"sop_id": self.create(), "brand_id": "client-a", "fields": {"f1": " "}})
        self.assertEqual((code, kw), (400, {}))
        self.assertIn("本週完成的事", res["error"])

    def test_url_field_is_fetched_and_marked_untrusted(self) -> None:
        sid = self.create()
        page = {"ok": False, "url": "https://example.com", "error": "x"}
        with mock.patch.object(server.source_tools, "fetch_pages", return_value=[page]) as m:
            _, _, kw = self.run_sop({"sop_id": sid, "brand_id": "client-a", "fields": {"f1": "a", "f2": "https://example.com"}})
        m.assert_called_once_with(["https://example.com"])
        self.assertTrue(kw["untrusted_input"])

    def test_edit_keeps_field_keys(self) -> None:
        sid = self.create()
        fields = self.sops()[sid]["fields"]
        self.act("upsert", sop={**SOP, "id": sid, "name": "新名稱", "fields": [{"label": "新欄位", "type": "text"}, fields[1]]})
        s = self.sops()[sid]
        self.assertEqual(s["name"], "新名稱")
        self.assertEqual([(f["key"], f["label"]) for f in s["fields"]], [("f1", "新欄位"), ("f2", "參考網址")])

    def test_invalid_input_is_refused(self) -> None:
        for bad in ({"name": " "}, {"steps": ["", " "]}, {"agent_id": "nobody"}, {"steps": ["x"] * 13}, {"id": "my-00000000"}):
            self.assertEqual(self.act("upsert", sop={**SOP, **bad})[0], 400, bad)
        self.assertEqual(self.act("delete", sop_id="sop-01")[0], 400)
        self.assertEqual(self.act("nope", sop_id="sop-01")[0], 400)

    def test_hide_show_delete(self) -> None:
        sid = self.create()
        self.act("hide", sop_id="sop-03", hidden=True)
        self.assertTrue(self.sops()["sop-03"]["hidden"])
        self.act("hide", sop_id="sop-03", hidden=False)
        self.assertFalse(self.sops()["sop-03"]["hidden"])
        self.act("delete", sop_id=sid)
        self.assertNotIn(sid, self.sops())
        self.assertEqual(self.run_sop({"sop_id": sid})[0], 400)

    def test_starters(self) -> None:
        sid = self.create()
        for name, starter in custom_sops.STARTERS.items():
            self.assertEqual(self.act("starter", starter=name)[0], 200)
            shown = {k for k, s in self.sops().items() if not s["hidden"]}
            self.assertEqual(shown, set(starter["sops"]) | {sid})

    def test_damaged_file_is_never_overwritten(self) -> None:
        server.CUSTOM_SOPS_FILE.write_text("{壞掉", encoding="utf-8")
        self.assertEqual(self.act("upsert", sop=SOP)[0], 400)
        self.assertEqual(server.CUSTOM_SOPS_FILE.read_text(encoding="utf-8"), "{壞掉")
        self.assertEqual(len(self.sops()), 12)

    def test_only_new_installs_pick_a_starter(self) -> None:
        for existing, want in ((False, ""), (True, "all")):
            with self.subTest(existing=existing), tempfile.TemporaryDirectory() as d:
                root = Path(d)
                if existing:
                    (root / "office_state.json").write_text("{}", encoding="utf-8")
                names = {
                    "DATA_DIR": root, "RUNS_DIR": root / "runs", "CUSTOM_SOPS_FILE": root / "custom_sops.json",
                    "OFFICE_STATE_FILE": root / "office_state.json", "LEGACY_STATE_FILE": root / "hub_state.json",
                    "FINANCE_STATE_FILE": root / "f.json", "CALENDAR_CACHE_FILE": root / "c.json", "DISPATCH_QUEUE_FILE": root / "q.json",
                }
                with mock.patch.multiple(server, **names):
                    server.ensure_data_dir()
                    self.assertEqual(custom_sops.load(server.CUSTOM_SOPS_FILE)["starter"], want)


for _name in [n for n in dir(base.ServerE2ETests) if n.startswith("test_")]:
    setattr(CustomSopTests, _name, None)


if __name__ == "__main__":
    unittest.main()
