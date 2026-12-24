# -*- coding: utf-8 -*-
"""娱乐层测试:连胜事件、Bad Beat 判定、事件广播。"""
import asyncio
import os
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game import entertainment as E                  # noqa: E402
from game.engine.cards import full_deck               # noqa: E402
from game.server import Conn, Room                    # noqa: E402


def card(s: str):
    rank = {"A": 14, "K": 13, "Q": 12, "J": 11, "T": 10}.get(s[0])
    return (rank or int(s[0]), s[1])


def cards(s: str):
    return [card(t) for t in s.split()]


class FakePlayer:
    def __init__(self, pid, hole, folded=False):
        self.pid = pid
        self.hole = cards(hole)
        self.folded = folded


class FakeHand:
    def __init__(self, board, players, pot=25000.0, showdown=True):
        self.board = cards(board)
        self.players = {p.pid: p for p in players}
        self._pot = int(pot)
        self.went_to_showdown = showdown

    def pot_total(self):
        return self._pot


class FakeWS:
    def __init__(self):
        self.sent = []

    async def send_json(self, obj):
        self.sent.append(obj)


class TestStreak(unittest.TestCase):
    def test_01_increments_and_resets(self):
        s = {}
        s = E.update_streaks(s, [1], [1, 2])
        self.assertEqual(s, {1: 1, 2: 0})
        s = E.update_streaks(s, [1], [1, 2])
        self.assertEqual(s[1], 2)
        s = E.update_streaks(s, [2], [1, 2])
        self.assertEqual(s, {1: 0, 2: 1})
        s = E.update_streaks(s, [2], [1, 2])
        s = E.update_streaks(s, [2], [1, 2])
        self.assertEqual(s[2], 3)

    def test_02_events_from_three_up(self):
        names = {1: "Alice", 2: "Bob"}
        self.assertEqual(E.streak_events({1: 2}, names), [])
        ev = E.streak_events({1: 3}, names)
        self.assertEqual(len(ev), 1)
        self.assertEqual(ev[0]["t"], "streak")
        self.assertEqual((ev[0]["pid"], ev[0]["name"], ev[0]["streak"]),
                         (1, "Alice", 3))
        self.assertIn("×3", ev[0]["label"])
        # 继续赢:4 连、5 连也要播报,数字随之增长
        self.assertEqual(E.streak_events({1: 4}, names)[0]["streak"], 4)
        self.assertIn("×4", E.streak_events({1: 4}, names)[0]["label"])
        self.assertEqual(len(E.streak_events({1: 6}, names)), 1)

    def test_03_split_pot_counts_every_winner(self):
        s = E.update_streaks({3: 2, 4: 1}, [3, 4], [3, 4, 5])
        self.assertEqual(s, {3: 3, 4: 2, 5: 0})
        ev = E.streak_events(s, {3: "A", 4: "B", 5: "C"})
        self.assertEqual([e["pid"] for e in ev], [3])

    def test_03b_fold_does_not_break_streak(self):
        # 1 弃牌保留 3 连胜,2 赢牌 +1,3 参战落败清零,4 未参与保留
        s = E.update_streaks({1: 3, 2: 2, 3: 4, 4: 3}, [2],
                             [1, 2, 3, 4], protected_pids=[1, 4])
        self.assertEqual(s, {1: 3, 2: 3, 3: 0, 4: 3})
        # 仅播报本手赢家,弃牌/未参与玩家不会重复触发火焰动画
        ev = E.streak_events(s, {1: "A", 2: "B", 3: "C", 4: "D"},
                             only_pids=[2])
        self.assertEqual([e["pid"] for e in ev], [2])


class TestBadBeat(unittest.TestCase):
    def test_01_detects_turn_leader_losing(self):
        # turn: 公共牌 K K 9 2;A A 是两对领先,QJ 只有高牌;river T 让 QJ 成顺
        hand = FakeHand("Kc Kd 9d 2h Tc",
                        [FakePlayer(1, "As Ad"), FakePlayer(2, "Qc Jc")],
                        pot=25000)
        bb = E.detect_bad_beat(hand, [2], {1: "Alice", 2: "Bob"})
        self.assertIsNotNone(bb)
        self.assertEqual(bb["pid"], 1)
        self.assertEqual(bb["name"], "Alice")
        self.assertEqual(bb["lost_to"], "Bob")
        self.assertGreaterEqual(bb["pot"], 10000)
        self.assertIn("两对", bb["cat_turn"])

    def test_02_threshold_is_strict(self):
        players = [FakePlayer(1, "As Ad"), FakePlayer(2, "Qc Jc")]
        equal = FakeHand("Kc Kd 9d 2h Tc", players, pot=10000)
        self.assertIsNone(E.detect_bad_beat(equal, [2], {1: "A", 2: "B"}))
        high = FakeHand("Kc Kd 9d 2h Tc", players, pot=10001)
        self.assertIsNotNone(E.detect_bad_beat(high, [2], {1: "A", 2: "B"}))

    def test_03_no_bb_when_leader_wins(self):
        hand = FakeHand("Kc Kd 9d 2h Tc",
                        [FakePlayer(1, "As Ad"), FakePlayer(2, "Qc Jc")],
                        pot=30000)
        self.assertIsNone(E.detect_bad_beat(hand, [1], {1: "A", 2: "B"}))

    def test_04_weak_hand_not_counted(self):
        # turn 领先者只有高牌 -> 不认定为 bad beat
        hand = FakeHand("Kc 9d 7h 2h Tc",
                        [FakePlayer(1, "5s 4d"), FakePlayer(2, "Qc Jc")],
                        pot=30000)
        self.assertIsNone(E.detect_bad_beat(hand, [2], {1: "A", 2: "B"}))

    def test_05_folded_ignored_and_no_showdown(self):
        hand = FakeHand("Kc Kd 9d 2h Tc",
                        [FakePlayer(1, "As Ad", folded=True),
                         FakePlayer(2, "Qc Jc")], pot=30000)
        self.assertIsNone(E.detect_bad_beat(hand, [2], {1: "A", 2: "B"}))
        hand.went_to_showdown = False
        self.assertIsNone(E.detect_bad_beat(hand, [2], {1: "A", 2: "B"}))


class TestEventQueue(unittest.TestCase):
    def test_06_flush_events_broadcast(self):
        room = Room("pglTESTENT", "host", "Host")
        sent = []
        for pid, name in ((1, "Alice"), (2, "Bob")):
            ws = FakeWS()
            conn = Conn(ws, pid, name.lower(), name, name.lower(), "player", "", "")
            conn.pid = pid
            conn.room = room
            room.conns[pid] = conn
        room.event_queue = [{"t": "streak", "pid": 1, "streak": 3},
                            {"t": "badbeat", "pid": 1, "pot": 25000}]
        asyncio.run(room.flush_events())
        for pid in (1, 2):
            got = [m for m in room.conns[pid].ws.sent]
            self.assertEqual([m["t"] for m in got], ["streak", "badbeat"])
            sent.append(got)
        self.assertEqual(room.event_queue, [])

    def test_07_bad_beat_event_shape(self):
        hand = FakeHand("Kc Kd 9d 2h Tc",
                        [FakePlayer(1, "As Ad"), FakePlayer(2, "Qc Jc")],
                        pot=25000)
        bb = E.detect_bad_beat(hand, [2], {1: "Alice", 2: "Bob"})
        for key in ("t", "pid", "name", "pot", "lost_to", "cat_turn", "cat_final"):
            self.assertIn(key, bb)
        self.assertEqual(bb["t"], "badbeat")


class FinishHand:
    """够 _finish_hand 用的一手牌替身。"""

    def __init__(self, board, players, pot, hand_id="h-x"):
        self.hand_id = hand_id
        self.board = cards(board)
        self.board2 = None
        self.rit_common_len = 0
        self.players = {p.pid: p for p in players}
        self._pot = pot
        self.went_to_showdown = True
        self.shown_pids = list(self.players.keys())
        self.button_seat = 1
        self.actions = []
        self.state = "done"

    def pot_total(self):
        return self._pot


class HandPlayer:
    def __init__(self, pid, hole, folded=False):
        self.pid = pid
        self.seat = pid
        self.hole = cards(hole)
        self.folded = folded
        self.all_in = False
        self.committed = 0
        self.bet = 0
        self.stack = 1000
        self.stack_before = 1000


class TestRoomIntegration(unittest.TestCase):
    def make_room(self):
        room = Room("pglTESTFIN", "host", "Host")
        for pid, name in ((1, "Alice"), (2, "Bob")):
            conn = Conn(FakeWS(), pid, name.lower(), name, name.lower(),
                        "player", "", "")
            conn.pid = pid
            conn.room = room
            room.conns[pid] = conn
            room.table.sit(pid, name, name.lower())
            room.table.assign_seats([pid])
            room.table.players[pid].stack = 5000
        return room

    def finish(self, room, board, players, pot, awards, hand_id):
        hand = FinishHand(board, players, pot, hand_id)
        room.hand = hand
        hist = {
            "hand_id": hand_id,
            "board": [f"{r}{s}" for r, s in hand.board],
            "board2": [],
            "pots": [{"amount": pot, "winners": list(awards.keys()),
                      "awards": awards}],
            "players": [],
        }
        orig = room.table.commit_hand
        room.table.commit_hand = lambda h: hist
        try:
            asyncio.run(room._finish_hand())
        finally:
            room.table.commit_hand = orig

    def test_08_streak_after_three_wins(self):
        room = self.make_room()
        players = [HandPlayer(1, "As Ad"), HandPlayer(2, "Qc Jc")]
        for i in range(3):
            self.finish(room, "Kc 9d 7h 2s 3c", players, 300,
                        {1: 300}, f"h{i}")
        self.assertEqual(room.win_streak[1], 3)
        types = [e["t"] for e in room.event_queue]
        self.assertIn("streak", types)
        streak = [e for e in room.event_queue if e["t"] == "streak"][0]
        self.assertEqual(streak["streak"], 3)
        self.assertEqual(streak["pid"], 1)
        # state 里座位带连胜数,客户端据此常驻展示
        seat = [s for s in room._view(1)["seats"] if s["pid"] == 1][0]
        self.assertEqual(seat["streak"], 3)

    def test_08b_fold_without_investment_keeps_streak(self):
        room = self.make_room()
        room.win_streak = {1: 3, 2: 2}
        # Alice 未投入筹码直接弃牌,Bob 收池
        p1 = HandPlayer(1, "As Ad", folded=True)
        p2 = HandPlayer(2, "Qc Jc")
        self.finish(room, "Kc 9d 7h 2s 3c", [p1, p2], 300, {2: 300}, "h-free")
        self.assertEqual(room.win_streak[1], 3)
        self.assertEqual(room.win_streak[2], 3)
        streaks = [e for e in room.event_queue if e["t"] == "streak"]
        self.assertEqual([e["pid"] for e in streaks], [2])

    def test_08c_fold_after_blind_investment_breaks_streak(self):
        room = self.make_room()
        room.win_streak = {1: 3, 2: 2}
        # Alice 已投入盲注后弃牌,属于损失筹码,连胜打断
        p1 = HandPlayer(1, "As Ad", folded=True)
        p1.committed = 10
        p2 = HandPlayer(2, "Qc Jc")
        self.finish(room, "Kc 9d 7h 2s 3c", [p1, p2], 300, {2: 300}, "h-paid")
        self.assertEqual(room.win_streak[1], 0)
        self.assertEqual(room.win_streak[2], 3)

    def test_09_bad_beat_queued_with_big_pot(self):
        room = self.make_room()
        # turn 时 Alice 两对领先,river 让 Bob 成顺子
        players = [HandPlayer(1, "As Ad"), HandPlayer(2, "Qc Jc")]
        self.finish(room, "Kc Kd 9d 2h Tc", players, 25000, {2: 25000}, "h-bb")
        bb = [e for e in room.event_queue if e["t"] == "badbeat"]
        self.assertEqual(len(bb), 1)
        self.assertEqual(bb[0]["pid"], 1)
        self.assertEqual(bb[0]["lost_to"], "Bob")
        self.assertEqual(bb[0]["pot"], 25000)

    def test_10_result_has_share_fields(self):
        room = self.make_room()
        players = [HandPlayer(1, "As Ad"), HandPlayer(2, "Qc Jc")]
        self.finish(room, "Kc 9d 7h 2s 3c", players, 800, {1: 800}, "h-share")
        res = room.last_result
        self.assertEqual(res["pot"], 800)
        self.assertEqual(res["players"]["1"], "Alice")
        # 摊牌时台上亮出的底牌会写入 shown,供分享图使用
        self.assertIn("1", res["shown"])
        self.assertEqual(len(res["shown"]["1"]), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
