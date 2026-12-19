# -*- coding: utf-8 -*-
"""道具互动测试:白名单、目标校验、不能扔自己、1.5 秒冷却与服务端接入。"""
import os
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game import interactions as I                        # noqa: E402
from game.interactions import (                           # noqa: E402
    THROW_COOLDOWN_SECONDS, THROW_ITEMS, ThrowError, ThrowTracker,
    check_throw, make_throw_event, trim_events,
)

import asyncio                                            # noqa: E402
from game.server import Conn, Room, _as_pid               # noqa: E402


class FakeWS:
    def __init__(self):
        self.sent = []

    async def send_json(self, obj):
        self.sent.append(obj)


def make_room(*players):
    """构造一张有人就座的牌桌;players 为 (pid, name)。"""
    room = Room("pglTESTTHROW", "host", "Host")
    for pid, name in players:
        conn = Conn(FakeWS(), pid, name.lower(), name, name.lower(), "player", "", "")
        conn.pid = pid
        conn.room = room
        room.conns[pid] = conn
        room.table.sit(pid, name, name.lower())
        room.table.assign_seats([pid])
        room.table.players[pid].stack = 1000
        room.table.players[pid].sitting_out = False
        # 与 Room.join 一致:新玩家初始道具额度为 0
        room.throw_credits[pid] = I.initial_credits()
    return room


def throws(conn):
    return [m for m in conn.ws.sent if m.get("t") == "throw"]


def errors(conn):
    return [m for m in conn.ws.sent if m.get("t") == "error"]


class TestThrowRules(unittest.TestCase):
    def test_01_item_whitelist(self):
        """只接受番茄/便便/卡布奇诺,大小写与空格会规范化。"""
        self.assertEqual(I.item_ids(), ["tomato", "egg", "slipper", "water", "poop", "cappuccino"])
        self.assertEqual(check_throw(" Tomato ", 2, [1, 2], 1, now=0), "tomato")
        for bad in ("chair", "", None, "tomato.svg", "rocket"):
            with self.assertRaises(ThrowError):
                check_throw(bad, 2, [1, 2], 1, now=0)

    def test_02_target_must_be_seated(self):
        """目标必须是本桌已就座玩家。"""
        self.assertEqual(check_throw("poop", 3, [1, 2, 3], 1, now=0), "poop")
        with self.assertRaises(ThrowError):
            check_throw("poop", 99, [1, 2], 1, now=0)
        with self.assertRaises(ThrowError):
            check_throw("poop", None, [1, 2], 1, now=0)
        with self.assertRaises(ThrowError):
            check_throw("poop", "x", [1, 2], 1, now=0)

    def test_03_cannot_throw_self(self):
        with self.assertRaises(ThrowError):
            check_throw("cappuccino", 1, [1, 2], 1, now=0)

    def test_04_cooldown_1_5s(self):
        """同一玩家两次投掷间隔至少 1.5 秒。"""
        self.assertEqual(THROW_COOLDOWN_SECONDS, 1.5)
        tr = ThrowTracker(THROW_COOLDOWN_SECONDS)
        self.assertTrue(tr.ready(1, now=100))
        tr.check_and_mark(1, now=100)
        self.assertAlmostEqual(tr.remaining(1, now=100.5), 1.0)
        self.assertFalse(tr.ready(1, now=101.49))
        with self.assertRaises(ThrowError):
            tr.check_and_mark(1, now=101.49)
        self.assertTrue(tr.ready(1, now=101.5))
        tr.check_and_mark(1, now=101.5)
        # 冷却按玩家独立计算:另一个人不受影响
        self.assertTrue(tr.ready(2, now=101.6))
        tr.forget(1)
        self.assertTrue(tr.ready(1, now=101.6))

    def test_05_event_payload(self):
        """广播事件字段完整、可序列化,且带递增序号。"""
        ev = make_throw_event(1, 2, "tomato", sender_name="A",
                              target_name="B", seq=7, now=123.0)
        self.assertEqual(ev["t"], "throw")
        self.assertEqual((ev["item"], ev["from"], ev["to"]), ("tomato", 1, 2))
        self.assertEqual((ev["from_name"], ev["to_name"]), ("A", "B"))
        self.assertEqual((ev["seq"], ev["ts"]), (7, 123.0))

    def test_06_trim_events(self):
        """过期事件被清理,只保留最近 N 条。"""
        events = [make_throw_event(1, 2, "poop", seq=i, now=t)
                  for i, t in enumerate([0, 10, 20, 40, 41])]
        kept = trim_events(events, now=41.0, ttl=30, keep=2)
        self.assertEqual([e["seq"] for e in kept], [3, 4])
        # 只保留 ts >= now - ttl 的事件:now=12.5, ttl=5 -> 窗口 [7.5, 12.5]，只剩 ts=10
        kept = trim_events(events, now=12.5, ttl=5, keep=20)
        self.assertEqual([e["seq"] for e in kept], [1])


class TestThrowServer(unittest.TestCase):
    def test_07_server_broadcasts_throw(self):
        """合法投掷:全桌所有在线客户端都收到同一条事件,并写入本手记录。"""
        room = make_room((1, "Alice"), (2, "Bob"), (3, "Carol"))
        room.throw_credits[1] = 2
        asyncio.run(room.throw_item(room.conns[1], {"t": "throw", "item": "tomato", "to": "2"}))
        for pid in (1, 2, 3):
            got = throws(room.conns[pid])
            self.assertEqual(len(got), 1, f"pid={pid}")
            self.assertEqual(got[0]["item"], "tomato")
            self.assertEqual(got[0]["to"], 2)
            self.assertEqual(got[0]["from"], 1)
            self.assertEqual(got[0]["to_name"], "Bob")
            self.assertEqual(errors(room.conns[pid]), [])
        self.assertEqual(len(room.throw_events), 1)
        view = room._view(2)
        self.assertEqual(view["throw_items"],
                         ["tomato", "egg", "slipper", "water", "poop", "cappuccino"])
        self.assertEqual(len(view["throws"]), 1)
        self.assertIn("throw_cooldown", view)
        # 额度:扔一次后 2 -> 1,并随事件回传给发送者
        self.assertEqual(room.throw_credits[1], 1)
        self.assertEqual(got[0]["credits"], 1)

    def test_08_server_rejects_cooldown_and_targets(self):
        """冷却中的第二次投掷、扔自己、目标不在桌上都只回错误,不广播。"""
        room = make_room((1, "Alice"), (2, "Bob"))
        room.throw_credits[1] = 2
        a = room.conns[1]
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "poop", "to": 2}))
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "poop", "to": 2}))
        self.assertEqual(len(throws(room.conns[2])), 1)
        self.assertEqual(len(errors(a)), 1)
        room.throw_tracker.last.clear()
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "poop", "to": 1}))
        room.throw_tracker.last.clear()
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "poop", "to": 77}))
        self.assertEqual(len(errors(a)), 3)
        self.assertEqual(len(throws(room.conns[2])), 1)
        self.assertEqual(len(room.throw_events), 1)

    def test_09_server_handle_route(self):
        """handle() 的 throw 分支走通,且不触发整桌 state 回包。"""
        room = make_room((1, "Alice"), (2, "Bob"))
        room.throw_credits[1] = 1
        a = room.conns[1]
        asyncio.run(room.handle(a, {"t": "throw", "item": "cappuccino", "to": _as_pid("2")}))
        self.assertEqual(len(throws(room.conns[2])), 1)
        self.assertEqual(throws(room.conns[2])[0]["item"], "cappuccino")
        self.assertFalse([m for m in room.conns[2].ws.sent if m.get("t") == "state"])
        self.assertEqual(_as_pid("4"), 4)
        self.assertIsNone(_as_pid("nope"))

    def test_10_zero_credits_rejected(self):
        """开局 0 个道具:没有额度时投掷被拒,且不广播、不写记录。"""
        room = make_room((1, "Alice"), (2, "Bob"))
        a = room.conns[1]
        self.assertEqual(room.throw_credits[1], 0)
        self.assertEqual(room._view(1)["throw_credits"], 0)
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "egg", "to": 2}))
        err = errors(a)
        self.assertEqual(len(err), 1)
        self.assertIn("没有道具", err[0]["msg"])
        self.assertEqual(throws(room.conns[2]), [])
        self.assertEqual(room.throw_events, [])
        # 额度耗尽后同样拒绝
        room.throw_credits[1] = 1
        room.throw_tracker.last.clear()
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "egg", "to": 2}))
        self.assertEqual(room.throw_credits[1], 0)
        room.throw_tracker.last.clear()
        asyncio.run(room.throw_item(a, {"t": "throw", "item": "egg", "to": 2}))
        self.assertEqual(len(errors(a)), 2)
        self.assertEqual(len(throws(room.conns[2])), 1)

    def test_11_winner_gets_credit(self):
        """每手结束:赢得筹码最多的玩家 +1,可累积;并列取 pid 较小者。"""
        self.assertEqual(I.initial_credits(), 0)
        pots = [{"amount": 300, "winners": [1, 2], "awards": {1: 200, 2: 100}},
                {"amount": 50, "winners": [2], "awards": {2: 50}}]
        awards = I.awards_by_pid(pots)
        self.assertEqual(awards, {1: 200, 2: 150})
        self.assertEqual(I.hand_credit_winner(awards), 1)
        self.assertEqual(I.hand_credit_winner({1: 5, 2: 5}), 1)
        self.assertIsNone(I.hand_credit_winner({}))
        self.assertIsNone(I.hand_credit_winner(None))
        # 无 awards 字段时按 winners 均分
        self.assertEqual(I.awards_by_pid([{"amount": 101, "winners": [3, 4]}]),
                         {3: 51, 4: 50})


if __name__ == "__main__":
    unittest.main(verbosity=2)
