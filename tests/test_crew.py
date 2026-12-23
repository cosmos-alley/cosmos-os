"""同事改名測試：AI 提示詞、SOP 主責、設定檔不被污染、輸入檢查、內建場景圖。

執行：python3 -m unittest discover -s tests（使用暫存副本，不會真的呼叫 AI）
"""
from __future__ import annotations

import json
import unittest

import test_sops as base  # 沿用同一份隔離副本與測試伺服器

server = base.server


class CrewTests(base.ServerE2ETests):
    def setUp(self) -> None:
        self.addCleanup(server.CREW_FILE.unlink, missing_ok=True)

    def rename(self, **names) -> tuple:
        return self.post("/api/crew", {"names": names})

    def agent_names(self) -> dict:
        return {a["id"]: a["name"] for a in self.request("GET", "/api/config")[1]["agents"]}

    def test_rename_reaches_config_sops_and_prompts(self) -> None:
        self.assertEqual(self.rename(lyra="小月 文案", butler="阿福")[0], 200)
        self.assertEqual(self.agent_names()["lyra"], "小月 文案")
        sops = {s["id"]: s for s in self.request("GET", "/api/sops")[1]["sops"]}
        self.assertEqual([s["agent_label"] for s in sops.values() if s["agent_id"] == "lyra" and not s["custom"]], ["小月 文案"] * 2)
        cfg = {a["id"]: a for a in server.load_config()["agents"]}
        self.assertEqual(cfg["lyra"]["name"], "小月 文案")
        plain = {a["id"]: a for a in server.load_config(custom_names=False)["agents"]}
        self.assertEqual(plain["lyra"]["name"], "Lyra 寫手")

    def test_blank_restores_default(self) -> None:
        self.rename(cosmo="老闆")
        self.assertEqual(self.agent_names()["cosmo"], "老闆")
        self.assertEqual(self.rename(cosmo="  ")[1]["names"], {})
        self.assertEqual(self.agent_names()["cosmo"], "Cosmo 總長")

    def test_bad_names_are_rejected_and_nothing_saved(self) -> None:
        for names in ({"cosmo": "<img src=x>"}, {"cosmo": 'a"b'}, {"cosmo": "很" * 21}, {"cosmo": "Lyra 老闆"},
                      {"cosmo": "小明", "vega": "小明 數據"}, {"nobody": "x"}):
            code, res = self.rename(**names)
            self.assertEqual(code, 400, names)
            self.assertTrue(res["error"])
        self.assertFalse(server.CREW_FILE.exists())

    def test_script_and_scenes_are_served(self) -> None:
        self.rename(nova="Nora 導演")
        code, raw = self.request("GET", "/api/crew.js")
        data = json.loads(raw.decode()[len("window.COSMOS_CREW="):-1])
        self.assertEqual((code, data["names"]["nova"], data["originals"]["nova"]), (200, "Nora 導演", "Nova 製片"))
        for f in ("office", "home"):
            code, raw = self.request("GET", f"/assets/{f}-default.svg")
            self.assertEqual((code, raw[:4]), (200, b"<svg"))

    def test_other_sites_cannot_read_names(self) -> None:
        self.assertEqual(self.request("GET", "/api/crew.js", headers={"Sec-Fetch-Site": "cross-site"})[0], 403)


for _name in [n for n in dir(base.ServerE2ETests) if n.startswith("test_")]:
    setattr(CrewTests, _name, None)


if __name__ == "__main__":
    unittest.main()
