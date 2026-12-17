# -*- coding: utf-8 -*-
"""底池火箭测试:严格大于 20000 才触发;等于不触发;同一手只触发一次。"""
import asyncio
import os
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game import celebrations as R                        # noqa: E402
from game.celebrations import (                           # noqa: E402
    POT_ROCKET_THRESHOLD, RocketGate, format_pot, make_rocket_event,
    rocket_caption, should_fire,
)
from game.server import Conn, Room                        # noqa: E402


class FakeWS:
    def __init__(self):
        self.sent = []

    async def send_json(self, obj):
        self.sent.append(obj)


def make_room(stack=100000):
    room = Room("pglTESTROCKET", "host", "Host")
    for pid, name in ((1, "Alice"), (2, "Bob")):
        conn = Conn(FakeWS(), pid, name.lower(), name, name.lower(), "player", "", "")
        conn.pid = pid
        conn.room = room
        room.conns[pid] = conn
        room.table.sit(pid, name, name.lower())
        room.table.assign_seats([pid])
        room.table.players[pid].stack = stack
        room.table.players[pid].sitting_out = False
    return room


def rockets(conn):
    return [m for m in conn.ws.sent if m.get("t") == "rocket"]


class TestCelebrations(unittest.TestCase):
    def test_01_threshold_strictly_greater(self):
        """底池严格大于 20000 才放火箭;等于 20000 不触发。"""
        self.assertEqual(POT_ROCKET_THRESHOLD, 20000)
        self.assertFalse(should_fire(19999))
        self.assertFalse(should_fire(20000))
        self.assertTrue(should_fire(20001))
        gate = RocketGate(20000)
        self.assertFalse(gate.check("h1", 20000))
        self.assertTrue(gate.check("h1", 20001))
        ev = make_rocket_event("h1", 20001)
        self.assertEqual(ev["t"], "rocket")
        self.assertEqual((ev["hand_id"], ev["pot"], ev["threshold"]),
                         ("h1", 20001, 20000))
        self.assertEqual(format_pot(20000), "20,000")
        self.assertEqual(format_pot(20001), "20,001")
        self.assertIn("20,000", rocket_caption(20000))
        self.assertIn("20,001", rocket_caption(20001))
        self.assertIn("底池突破", rocket_caption(20001))
        self.assertEqual(R.POT_ROCKET_THRESHOLD, 20000)

    def test_02_fires_once_per_hand(self):
        """同一 hand_id 只触发一次;换手后可再次触发;reset 清空记录。"""
        gate = RocketGate()
        self.assertTrue(gate.check("h1", 25000))
        self.assertFalse(gate.check("h1", 25000))
        self.assertFalse(gate.check("h1", 90000))
        self.assertFalse(gate.check("h1", 5000))
        self.assertTrue(gate.check("h2", 21000))
        self.assertFalse(gate.check("", 99999))
        gate.reset()
        self.assertTrue(gate.check("h1", 30000))

    def test_03_server_broadcasts_rocket(self):
        """服务端在真实 Room 上:底池 20000 不广播,超过后全桌各收到一次。"""
        room = make_room()
        room.start_hand()
        a, b = room.hand.players[1], room.hand.players[2]

        a.committed, b.committed = 10000, 10000          # 正好 20000
        asyncio.run(room._check_rocket())
        self.assertEqual(rockets(room.conns[1]) + rockets(room.conns[2]), [])

        a.committed, b.committed = 12000, 9000           # 21000
        asyncio.run(room._check_rocket())
        asyncio.run(room._check_rocket())
        b.committed = 15000                              # 22000, 同一手不再触发
        asyncio.run(room._check_rocket())
        for pid in (1, 2):
            got = rockets(room.conns[pid])
            self.assertEqual(len(got), 1, f"pid={pid}")
            self.assertEqual(got[0]["pot"], 21000)
            self.assertEqual(got[0]["hand_id"], room.hand.hand_id)


if __name__ == "__main__":
    unittest.main(verbosity=2)
