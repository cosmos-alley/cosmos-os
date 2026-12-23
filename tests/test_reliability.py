"""發文與存檔可靠性測試：不重複發文、斷點續發、逾時不補發、同時操作不丟資料。

執行：python3 -m unittest discover -s tests（全程使用暫存副本與假的發文函式，不會真的發文）
"""
from __future__ import annotations

import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from unittest import mock

import test_sops as base  # 沿用同一份隔離副本與測試伺服器

publisher, server = base.publisher, base.server
NOW = datetime(2026, 12, 22, 12, 0)
POSTS = [{"text": f"第 {i} 則", "image_url": ""} for i in (1, 2, 3)]


class PublishCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.q = Path(self.tmp.name) / "queue.json"
        self.calls: list[tuple[str, str]] = []
        self.fail_at: dict[int, Exception] = {}
        for p in (
            mock.patch.object(publisher.connections, "get_effective_key", return_value="fake"),
            mock.patch.object(publisher, "_publish_single_threads_item", side_effect=self.fake_send),
            mock.patch.object(publisher, "_http_json_get", return_value={"permalink": "https://example.com/p"}),
            mock.patch.object(publisher, "_http_form_post", side_effect=AssertionError("測試不可連網")),
        ):
            p.start()
            self.addCleanup(p.stop)

    def fake_send(self, uid: str, token: str, body: str, image_url: str = "", reply_to_id: str = "") -> str:
        n = len(self.calls) + 1
        self.calls.append((body, reply_to_id))
        time.sleep(0.02)
        if n in self.fail_at:
            raise self.fail_at[n]
        return f"id{n}"

    def add(self, **kw) -> dict:
        return publisher.upsert_queue_item(queue_file=self.q, payload={"text": "內容", **kw}, now_tw_fn=lambda: NOW)

    def send(self, item_id: str) -> tuple:
        return publisher.execute_publish_item(project_dir=Path("."), queue_file=self.q, item_id=item_id, now_tw_fn=lambda: NOW)

    def tick(self) -> dict:
        return publisher.run_scheduler_tick(project_dir=Path("."), queue_file=self.q, now_tw_fn=lambda: NOW)

    def item(self, item_id: str) -> dict:
        return next(x for x in publisher.load_queue(self.q) if x["id"] == item_id)


class NoDuplicateTests(PublishCase):
    def test_two_clicks_send_once(self) -> None:
        iid = self.add()["id"]
        with ThreadPoolExecutor(8) as ex:
            oks = [ok for ok, _ in ex.map(self.send, [iid] * 8)]
        self.assertEqual((oks.count(True), len(self.calls)), (1, 1))
        self.assertEqual(self.item(iid)["status"], "published")

    def test_scheduler_skips_item_changed_after_it_read_the_list(self) -> None:
        iid = self.add(scheduled_at="2026-12-22T11:59")["id"]
        stale = publisher.load_queue(self.q)
        self.add(id=iid, status="draft")
        with mock.patch.object(publisher, "load_queue", side_effect=[stale] + [publisher.load_queue(self.q)] * 5):
            self.tick()
        self.assertEqual(self.calls, [])

    def test_no_edit_or_delete_while_publishing(self) -> None:
        iid = self.add()["id"]
        publisher._update_item(self.q, iid, status="publishing")
        with self.assertRaises(ValueError):
            self.add(id=iid, text="改")
        with self.assertRaises(ValueError):
            publisher.delete_queue_item(self.q, iid)

    def test_unknown_result_waits_for_user(self) -> None:
        self.fail_at = {1: publisher.PublishUncertain("斷線")}
        iid = self.add(scheduled_at="2026-12-22T11:59")["id"]
        self.tick()
        self.tick()
        self.assertEqual((self.item(iid)["status"], len(self.calls)), ("needs_confirm", 1))

    def test_restart_does_not_resend_interrupted_item(self) -> None:
        iid = self.add(scheduled_at="2026-12-22T11:59")["id"]
        publisher._update_item(self.q, iid, status="publishing")
        self.assertEqual(publisher.recover_interrupted(self.q, lambda: NOW), 1)
        self.tick()
        self.assertEqual((self.item(iid)["status"], self.calls), ("needs_confirm", []))

    def test_only_the_final_publish_call_counts_as_unknown(self) -> None:
        with mock.patch.object(publisher, "_http_form_post", side_effect=publisher.PublishUncertain("斷線")):
            with self.assertRaises(RuntimeError) as cm:
                publisher._create_container("https://example.com", {})
        self.assertNotIsInstance(cm.exception, publisher.PublishUncertain)


class ResumeThreadTests(PublishCase):
    def broken_thread(self) -> str:
        self.fail_at = {2: RuntimeError("API HTTP 400：失敗")}
        iid = self.add(thread_posts=POSTS)["id"]
        self.assertFalse(self.send(iid)[0])
        return iid

    def test_retry_continues_from_next_post(self) -> None:
        iid = self.broken_thread()
        self.assertEqual((self.item(iid)["status"], self.item(iid)["post_ids"]), ("failed", ["id1"]))
        self.assertTrue(self.send(iid)[0])
        self.assertEqual(self.calls, [("第 1 則", ""), ("第 2 則", "id1"), ("第 2 則", "id1"), ("第 3 則", "id3")])
        self.assertEqual((self.item(iid)["post_id"], self.item(iid)["post_ids"]), ("id1", ["id1", "id3", "id4"]))

    def test_can_fix_unsent_part_but_not_sent_part(self) -> None:
        iid = self.broken_thread()
        with self.assertRaises(ValueError):
            self.add(id=iid, thread_posts=[{"text": "改第一則"}, *POSTS[1:]])
        self.add(id=iid, thread_posts=[POSTS[0], {"text": "改第二則"}, POSTS[2]])
        self.send(iid)
        self.assertEqual([c[0] for c in self.calls[2:]], ["改第二則", "第 3 則"])


class OverdueTests(PublishCase):
    def test_grace_window(self) -> None:
        soon = self.add(text="準時", scheduled_at="2026-12-22T10:01")["id"]
        late = self.add(text="過期", scheduled_at="2026-12-19T09:00")["id"]
        future = self.add(text="未到", scheduled_at="2026-12-22T12:30")["id"]
        self.assertEqual(self.tick()["published"], 1)
        self.assertEqual([c[0] for c in self.calls], ["準時"])
        self.assertEqual([self.item(i)["status"] for i in (soon, late, future)], ["published", "needs_confirm", "scheduled"])
        self.assertIn("2026-12-19 09:00", self.item(late)["confirm_reason"])

    def test_user_can_still_send_or_reschedule(self) -> None:
        a = self.add(scheduled_at="2026-12-19T09:00")["id"]
        b = self.add(scheduled_at="2026-12-19T09:00")["id"]
        self.assertNotEqual(a, b)
        self.tick()
        self.assertTrue(self.send(a)[0])
        again = self.add(id=b, scheduled_at="2026-12-23T09:00", status="scheduled")
        self.assertEqual((again["status"], again["confirm_reason"]), ("scheduled", ""))


class ConcurrentStateTests(unittest.TestCase):
    post = base.ServerE2ETests.post
    request = staticmethod(base.ServerE2ETests.request)

    @classmethod
    def setUpClass(cls) -> None:
        server.ensure_data_dir()
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", base.PORT), server.CosmosHandler)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self) -> None:
        self.post("/api/state", {"todos": [], "approvals": []})

    def state(self) -> dict:
        return self.request("GET", "/api/state")[1]

    def together(self, jobs: list) -> list:
        with ThreadPoolExecutor(12) as ex:
            return [f.result() for f in [ex.submit(self.post, p, d) for p, d in jobs]]

    def test_mixed_writes_keep_everything(self) -> None:
        jobs = []
        for i in range(20):
            jobs += [
                ("/api/home/command", {"text": f"待辦 事項{i}"}),
                ("/api/running-tasks", {"action": "start", "id": f"rt{i}", "title": f"任務{i}"}),
                ("/api/state", {"patch": {"approvals": {"set": [{"id": f"a{i}", "title": "x"}]}}}),
            ]
        self.assertEqual({code for code, _ in self.together(jobs)}, {200})
        st = self.state()
        self.assertEqual(len([t for t in st["todos"] if "事項" in t["text"]]), 20)
        self.assertEqual(len({t["id"] for t in st["running_tasks"] if t["id"].startswith("rt")}), 20)
        self.assertEqual(len(st["approvals"]), 20)

    def test_parallel_dispatch_keeps_all_records(self) -> None:
        def fake_run(**kw):
            time.sleep(0.02)
            return True, {"id": "run_" + kw["task_text"], "engine_label": "mock"}

        with mock.patch.object(server.runner, "start_local_run", side_effect=fake_run):
            res = self.together([("/api/dispatch", {"text": f"d{i}", "add_todo": True}) for i in range(12)])
        self.assertEqual({code for code, _ in res}, {200})
        st = self.state()
        self.assertEqual(len({t["id"] for t in st["running_tasks"] if t["id"].startswith("run_d")}), 12)
        self.assertEqual(len(st["todos"]), 12)
        self.assertEqual(len({r["text"] for r in server.load_dispatch_queue() if r["text"].startswith("d")}), 12)

    def test_stale_tab_does_not_wipe_new_items(self) -> None:
        self.post("/api/state", {"todos": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}, {"id": "c", "text": "C"}]})
        self.post("/api/state", {"patch": {"todos": {"set": [{"id": "new", "text": "別處新增"}]}}})
        # 舊分頁只知道 a、b、c：改了 a、刪了 b、把 c 移到前面
        self.post("/api/state", {"patch": {"todos": {"set": [{"id": "a", "text": "A2"}], "remove": ["b"], "order": ["c", "a"]}}})
        self.assertEqual([(t["id"], t["text"]) for t in self.state()["todos"]], [("new", "別處新增"), ("c", "C"), ("a", "A2")])

    def test_patch_merges_dicts_and_ignores_junk(self) -> None:
        self.post("/api/state", {"agent_tasks": {"lyra": {"status": "running", "last_run_id": "r9"}, "vega": {"status": "idle"}}})
        code, _ = self.post("/api/state", {"patch": {
            "agent_tasks": {"set": {"lyra": {"status": "done"}}}, "hack": {"set": {"x": 1}}, "todos": "壞資料", "approvals": {"set": ["x", {}]},
        }})
        st = self.state()
        self.assertEqual(code, 200)
        self.assertEqual(st["agent_tasks"]["lyra"], {"status": "done", "last_run_id": "r9"})
        self.assertIn("vega", st["agent_tasks"])
        self.assertNotIn("hack", st)

    def test_chat_reply_returns_to_its_own_thread(self) -> None:
        def slow_reply(**_kw):
            self.post("/api/chat/archive", {"agent_id": "lyra", "title": "舊話題"})
            return {"ok": True, "reply": "回覆", "tokens_total": 0}

        self.post("/api/chat/clear", {"agent_id": "lyra"})
        with mock.patch.object(server.runner, "run_quick_chat", return_value={"ok": True, "reply": "第一次", "tokens_total": 0}):
            self.post("/api/chat", {"agent_id": "lyra", "text": "早"})
        with mock.patch.object(server.runner, "run_quick_chat", side_effect=slow_reply):
            self.assertEqual(self.post("/api/chat", {"agent_id": "lyra", "text": "再問"})[0], 200)
        data = server.load_agent_chat("lyra")
        self.assertEqual(data["active_thread"]["messages"], [])
        self.assertEqual([m["text"] for m in data["archived_threads"][0]["messages"]], ["早", "第一次", "再問", "回覆"])


if __name__ == "__main__":
    unittest.main()
