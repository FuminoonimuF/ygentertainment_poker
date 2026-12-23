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


class WeeklyTitlesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="weekly-t-")
        weekly.DB_PATH = os.path.join(self.tmp, "w.db")
        weekly.ensure_db()
        now = dt.datetime.now()
        self.last_week = weekly.shift_week(weekly.week_key(now), -1)
        y, w = self.last_week.split("-W")
        base = dt.datetime.combine(
            dt.date.fromisocalendar(int(y), int(w), 1), dt.time(20, 0))
        self.at = base
        self._seed()

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _seed(self):
        """上周:三个玩家各有所长。"""
        for i in range(10):
            weekly.record_hand(f"t-{i}", "T", [
                {"pid": 1, "name": "Mia", "net": 500, "win": True,
                 "river_win": i < 3, "allin": i < 2, "streak": 4 if i >= 3 else i + 1},
                {"pid": 2, "name": "Leo", "net": -400, "win": False,
                 "river_loss": i < 3, "allin": i < 5, "streak": 1},
                {"pid": 3, "name": "Zoe", "net": -100, "win": False,
                 "river_win": i < 1, "streak": 2},
            ], pot=1000, when=self.at)
        for i in range(10):
            weekly.record_hand(f"z-{i}", "T", [
                {"pid": 3, "name": "Zoe", "net": 50, "win": True, "streak": 2},
            ], pot=200, when=self.at)

    def _titles(self):
        return {t["title"]: t["name"] for t in weekly.titles_for(self.last_week)}

    def test_title_winners(self):
        t = self._titles()
        self.assertEqual(t["赌神"], "Mia")       # +5000
        self.assertEqual(t["河神"], "Mia")       # 3 次河杀
        self.assertEqual(t["卷王"], "Zoe")       # 20 手
        self.assertEqual(t["梭哈狂魔"], "Leo")   # 5 次全下
        self.assertEqual(t["大冤种"], "Leo")     # 3 次被河杀
        self.assertEqual(t["散财童子"], "Leo")   # 亏损第一
        self.assertEqual(t["锦鲤"], "Mia")       # 最长连胜 4

    def test_titles_idempotent(self):
        first = weekly.titles_for(self.last_week)
        second = weekly.titles_for(self.last_week)
        self.assertEqual(first, second)
        self.assertEqual(len(first), 7)

    def test_leaderboard_attaches_titles(self):
        data = weekly.leaderboard(self.last_week)
        self.assertFalse(data["current"])
        mia = next(r for r in data["rows"] if r["name"] == "Mia")
        self.assertIn("赌神", mia.get("titles", []))
        cur = weekly.leaderboard("cur")
        self.assertTrue(cur["current"])
        self.assertEqual({t["title"] for t in cur["titles"]},
                         {t["title"] for t in weekly.titles_for(self.last_week)})
        self.assertFalse(any("titles" in r for r in cur["rows"]))

    def test_no_title_without_positive_value(self):
        weekly.DB_PATH = os.path.join(self.tmp, "neg.db")
        weekly.ensure_db()
        when = self.at - dt.timedelta(days=7)
        weekly.record_hand("n-1", "T", [
            {"pid": 9, "name": "Solo", "net": -100, "win": False},
        ], pot=100, when=when)
        week = weekly.week_key(when)
        titles = {t["title"] for t in weekly.titles_for(week)}
        self.assertNotIn("赌神", titles)
        self.assertIn("散财童子", titles)

    def test_pref_default_and_toggle(self):
        self.assertTrue(weekly.get_pref("Mia"))
        weekly.set_pref("Mia", False)
        self.assertFalse(weekly.get_pref("Mia"))
        self.assertFalse(weekly.prefs_map()["Mia"])
        weekly.set_pref("Mia", True)
        self.assertTrue(weekly.get_pref("Mia"))


if __name__ == "__main__":
    unittest.main()
