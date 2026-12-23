# -*- coding: utf-8 -*-
"""周排行榜存储测试:幂等、排序、周切换、名字清洗。"""
import datetime as dt
import os
import tempfile
import unittest

from game import weekly


class WeeklyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="weekly-")
        weekly.DB_PATH = os.path.join(self.tmp, "w.db")
        weekly.ensure_db()

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _rows(self, week="cur"):
        return weekly.leaderboard(week)["rows"]

    def test_record_and_order(self):
        weekly.record_hand("h1", "t1", [
            {"pid": 1, "name": "Mia", "net": 500, "win": True},
            {"pid": 2, "name": "Leo", "net": -500, "win": False},
        ], pot=1000)
        weekly.record_hand("h2", "t1", [
            {"pid": 1, "name": "Mia", "net": -200, "win": False},
            {"pid": 2, "name": "Leo", "net": 200, "win": True},
        ], pot=400)
        rows = self._rows()
        self.assertEqual([r["name"] for r in rows], ["Mia", "Leo"])
        self.assertEqual(rows[0]["net"], 300)
        self.assertEqual(rows[0]["hands"], 2)
        self.assertEqual(rows[0]["wins"], 1)
        self.assertEqual(rows[1]["net"], -300)

    def test_duplicate_hand_ignored(self):
        players = [{"pid": 1, "name": "Mia", "net": 100, "win": True}]
        self.assertTrue(weekly.record_hand("h1", "t1", players))
        self.assertFalse(weekly.record_hand("h1", "t1", players))
        rows = self._rows()
        self.assertEqual(rows[0]["hands"], 1)
        self.assertEqual(rows[0]["net"], 100)

    def test_week_isolation(self):
        now = dt.datetime(2026, 12, 23, 20, 0, 0)
        weekly.record_hand("h1", "t1", [
            {"pid": 1, "name": "Mia", "net": 100, "win": True}], when=now)
        old = now - dt.timedelta(days=7)
        weekly.record_hand("h0", "t1", [
            {"pid": 2, "name": "Zoe", "net": 900, "win": True}], when=old)
        cur = weekly.leaderboard("cur")["rows"]
        self.assertTrue(all(r["name"] != "Zoe" for r in cur))
        prev = weekly.leaderboard("last")["rows"]
        self.assertEqual(prev[0]["name"], "Zoe")

    def test_name_cleanup(self):
        weekly.record_hand("h1", "t1", [
            {"pid": 7, "name": "   ", "net": 0, "win": False},
            {"pid": 8, "name": "x" * 40, "net": 0, "win": False},
        ])
        names = {r["name"] for r in self._rows()}
        self.assertIn("玩家7", names)
        self.assertIn("x" * 24, names)

    def test_empty_week(self):
        self.assertEqual(weekly.leaderboard("cur")["rows"], [])

    def test_week_key_format(self):
        key = weekly.week_key()
        self.assertRegex(key, r"^\d{4}-W\d{2}$")
        shifted = weekly.shift_week("2026-W01", -1)
        self.assertEqual(shifted, "2025-W52")


if __name__ == "__main__":
    unittest.main()
