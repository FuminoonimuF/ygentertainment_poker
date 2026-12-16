# -*- coding: utf-8 -*-
"""P0 引擎测试:评估/边池/下注流程/跑马/买入卖出上限/座位排序/守恒与回放。"""
import json
import os
import random
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game.engine import cards as C                       # noqa: E402
from game.engine.evaluator import best7, cat_name       # noqa: E402
from game.engine.pot import side_pots                    # noqa: E402
from game.engine.hand import Hand, HandPlayer, HandError  # noqa: E402
from game.engine.table import Table, TableSettings       # noqa: E402


def card(s: str):
    return ({"A": 14, "K": 13, "Q": 12, "J": 11, "T": 10}.get(s[0], int(s[0]) if s[0].isdigit() else 0), s[1])


def cards(s: str):
    return [card(t) for t in s.split()]


class TestEvaluator(unittest.TestCase):
    def test_ordering(self):
        wheel = best7(cards("As 2h 3d 4c 5s Kd Qh"))
        self.assertEqual(wheel[0], 4)
        self.assertEqual(cat_name(wheel), "顺子")
        quads = best7(cards("9s 9h 9d 9c 2s 3d 4h"))
        self.assertEqual(quads[0], 7)
        flush = best7(cards("As Ks 9s 5s 2s 3d 4h"))
        self.assertEqual(flush[0], 5)
        pair_high_kicker = best7(cards("As Ah Kd Qc 9s 3d 2h"))
        pair_low_kicker = best7(cards("As Ah Jd 8c 9s 3d 2h"))
        self.assertGreater(pair_high_kicker, pair_low_kicker)


class TestPots(unittest.TestCase):
    def test_side_pots(self):
        # A 全下 100,B 投入 300,C 折牌 50
        pots = side_pots({1: 100, 2: 300, 3: 50}, {3})
        # 50 层与 100 层资格相同(均为 [1,2])→ 合并为 250;300 层归 2
        self.assertEqual([p.amount for p in pots], [250, 200])
        self.assertEqual(pots[0].eligible, [1, 2])
        self.assertEqual(pots[1].eligible, [2])


def auto_bot(hand: Hand, rng: random.Random, agree_rit=True):
    """按合法动作随机行动直到本手结束(自动处理跑马确认)。"""
    guard = 0
    while hand.state in ("betting", "rit"):
        guard += 1
        if guard > 2000:
            raise RuntimeError("动作死循环")
        if hand.state == "rit":
            for p in hand.active():
                if p.rit_choice is None:
                    hand.set_rit(p.pid, agree_rit)
            continue
        pid = hand.action_on
        legal = hand.legal(pid)
        choices = ["fold", "check", "call"]
        if "raise" in legal:
            choices += ["raise_to"] * 2
        act = rng.choices(choices, weights=[2, 6, 6, 3, 3] if "raise" in legal
                          else [2, 6, 6], k=1)[0]
        if act == "check" and not legal.get("check"):
            act = "call" if legal.get("call") else "fold"
        if act == "call" and legal.get("call", 0) <= 0:
            act = "check" if legal.get("check") else "fold"
        if act == "raise_to":
            lo = legal["raise"]["min_to"]
            hi = legal["raise"]["max_to"]
            amount = rng.choice([lo, min(hi, lo * 2)])
            hand.act(pid, "raise_to", amount)
        else:
            hand.act(pid, act)


class TestHandFlow(unittest.TestCase):
    def test_full_hand_conservation(self):
        players = [HandPlayer(pid=i, seat=i, stack=1000) for i in range(1, 4)]
        hand = Hand(players, button_seat=1, sb=5, bb=10, seed=42)
        hand.start()
        auto_bot(hand, random.Random(7))
        self.assertEqual(hand.state, "done")
        self.assertTrue(hand.chips_ok())
        self.assertEqual(sum(p.stack for p in hand.players.values()), 3000)

    def test_rit_two_runs(self):
        # 两人 100/100,bb=100:BB 盲注全下,SB 跟注全下 → 提前全下 → 询问跑马
        players = [HandPlayer(pid=1, seat=1, stack=100),
                   HandPlayer(pid=2, seat=2, stack=100)]
        hand = Hand(players, button_seat=1, sb=50, bb=100, seed=99)
        hand.start()
        # 单挑:button=SB;先行动
        pid = hand.action_on
        hand.act(pid, "call")
        self.assertEqual(hand.state, "rit")
        for p in hand.active():
            hand.set_rit(p.pid, True)
        self.assertEqual(hand.state, "done")
        hist = hand.history()
        self.assertTrue(hist["two_runs"])
        self.assertTrue(hist["board2"])
        self.assertTrue(hand.chips_ok())
        runs = {p["run"] for p in hist["pots"]}
        self.assertEqual(runs, {1, 2})

    def test_rit_waits_for_confirmation_before_dealing(self):
        # 翻前全下:确认跑马前不能提前发翻牌
        players = [HandPlayer(pid=1, seat=1, stack=100),
                   HandPlayer(pid=2, seat=2, stack=100)]
        hand = Hand(players, button_seat=1, sb=50, bb=100, seed=99)
        hand.start()
        hand.act(hand.action_on, "call")
        self.assertEqual(hand.state, "rit")
        self.assertEqual(hand.board, [])
        self.assertEqual(hand.rit_common_len, 0)
        for p in hand.active():
            hand.set_rit(p.pid, True)
        self.assertEqual(len(hand.board), 5)
        self.assertEqual(len(hand.board2), 5)

    def test_rit_keeps_flop_and_only_deals_runout(self):
        # 翻牌全下:已有三张公共牌不再重发,两轮都只补 turn/river
        players = [HandPlayer(pid=1, seat=1, stack=400),
                   HandPlayer(pid=2, seat=2, stack=400)]
        hand = Hand(players, button_seat=1, sb=25, bb=50, seed=31)
        hand.start()
        hand.act(hand.action_on, "call")
        hand.act(hand.action_on, "check")
        self.assertEqual(len(hand.board), 3)
        pid = hand.action_on
        legal = hand.legal(pid)
        hand.act(pid, "raise_to", legal["raise"]["max_to"])
        hand.act(hand.action_on, "call")
        self.assertEqual(hand.state, "rit")
        self.assertEqual(len(hand.board), 3)
        self.assertEqual(hand.rit_common_len, 3)
        for p in hand.active():
            hand.set_rit(p.pid, True)
        self.assertEqual(len(hand.board), 5)
        self.assertEqual(len(hand.board2), 5)
        self.assertEqual(hand.board2[:3], hand.board[:3])

    def test_rit_mode_once(self):
        # 房主设置「发一次」:全下直接发一次,不询问
        players = [HandPlayer(pid=1, seat=1, stack=100),
                   HandPlayer(pid=2, seat=2, stack=100)]
        hand = Hand(players, button_seat=1, sb=50, bb=100, seed=11,
                    rit_mode="once")
        hand.start()
        hand.act(hand.action_on, "call")
        self.assertEqual(hand.state, "done")
        self.assertFalse(hand.history()["two_runs"])
        self.assertFalse(hand.history()["board2"])
        self.assertTrue(hand.chips_ok())

    def test_rit_mode_twice(self):
        # 房主设置「发两次」:全下自动跑两次,不询问
        players = [HandPlayer(pid=1, seat=1, stack=100),
                   HandPlayer(pid=2, seat=2, stack=100)]
        hand = Hand(players, button_seat=1, sb=50, bb=100, seed=12,
                    rit_mode="twice")
        hand.start()
        hand.act(hand.action_on, "call")
        self.assertEqual(hand.state, "done")
        hist = hand.history()
        self.assertTrue(hist["two_runs"])
        self.assertTrue(hist["board2"])
        self.assertEqual({p["run"] for p in hist["pots"]}, {1, 2})
        self.assertTrue(hand.chips_ok())

    def test_rit_declined(self):
        players = [HandPlayer(pid=1, seat=1, stack=100),
                   HandPlayer(pid=2, seat=2, stack=100)]
        hand = Hand(players, button_seat=1, sb=50, bb=100, seed=7)
        hand.start()
        hand.act(hand.action_on, "call")
        choices = [True, False]
        for i, p in enumerate(hand.active()):
            hand.set_rit(p.pid, choices[i])
        self.assertEqual(hand.state, "done")
        self.assertFalse(hand.history()["two_runs"])
        self.assertTrue(hand.chips_ok())

    def test_replay_deterministic(self):
        def play(seed):
            ps = [HandPlayer(pid=i, seat=i, stack=2000) for i in range(1, 5)]
            h = Hand(ps, button_seat=1, sb=10, bb=20, seed=seed)
            h.start()
            auto_bot(h, random.Random(123), agree_rit=True)
            return json.dumps(h.history(), sort_keys=True)
        self.assertEqual(play(2024), play(2024))


class TestTable(unittest.TestCase):
    def _table(self, cap=5000):
        t = Table(TableSettings(bb=10, buy_cap=cap, min_buy=10),
                  prev_day_net={"a": 100, "b": -50, "c": 0})
        for pid, name, ident in [(1, "A", "a"), (2, "B", "b"),
                                 (3, "C", "c"), (4, "D", "d")]:
            t.sit(pid, name, ident)
        return t

    def test_seat_order_by_prev_day_net(self):
        t = self._table()
        order = t.seating_order([4, 1, 2, 3])   # 到场顺序 D,A,B,C
        self.assertEqual(order, [1, 3, 2, 4])   # a(100) > c(0) > b(-50), D 无记录殿后
        t.assign_seats(order)
        self.assertEqual(t.players[1].seat, 1)
        self.assertEqual(t.players[3].seat, 2)
        self.assertEqual(t.players[2].seat, 3)
        self.assertEqual(t.players[4].seat, 4)

    def test_buyin_cap_and_buyout(self):
        t = self._table(cap=1000)
        t.buyin(1, 600)
        self.assertEqual(t.players[1].stack, 600)
        t.buyin(1, 400)
        self.assertEqual(t.players[1].stack, 1000)
        with self.assertRaises(HandError):
            t.buyin(1, 1)
        t.buyout(1, 300)
        self.assertEqual(t.players[1].stack, 700)
        self.assertEqual(t.players[1].total_buyout, 300)
        with self.assertRaises(HandError):
            t.buyout(1, 800)                     # 超出当前筹码

    def test_buyin_below_min(self):
        t = self._table()
        with self.assertRaises(HandError):
            t.buyin(1, 5)

    def test_fuzz_conservation_and_settlement(self):
        t = self._table(cap=5000)
        t.assign_seats(t.seating_order([1, 2, 3, 4]))
        for pid in (1, 2, 3, 4):
            t.buyin(pid, 1000)
        rng = random.Random(2026)
        for _ in range(60):
            active = [p for p in t.players.values() if p.stack > 0]
            if len(active) < 2:
                break
            hand = t.start_hand()
            auto_bot(hand, rng, agree_rit=rng.random() < 0.5)
            self.assertTrue(hand.chips_ok())
            t.commit_hand(hand)
            self.assertGreaterEqual(sum(p.stack for p in t.players.values()), 0)
        rows = t.settlement()
        self.assertEqual(sum(r["net"] for r in rows.values()), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)