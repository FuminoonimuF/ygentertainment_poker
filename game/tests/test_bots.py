# -*- coding: utf-8 -*-
"""机器人行为测试:正常行动、任务异常后看门狗恢复、不会重复行动。"""
import asyncio
import os
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game.server import Room  # noqa: E402


class TestBots(unittest.IsolatedAsyncioTestCase):
    def make_room(self, bots=2):
        room = Room("pglTESTBOTS", "host", "Host")
        for _ in range(bots):
            room.add_bot()
        room.session = "running"
        return room

    async def asyncTearDown(self):
        await self._stop()

    async def _stop(self):
        room = getattr(self, "room", None)
        if not room:
            return
        for t in (room.watchdog_task, room.turn_task, room.auto_task,
                  room.bot_task):
            if t and not t.done():
                t.cancel()
        await asyncio.sleep(0)

    async def test_01_bots_play_until_hand_done(self):
        """两个机器人能自己把一手牌打完(不依赖人类)。"""
        self.room = room = self.make_room(2)
        room.start_hand()
        await room._after_start()
        for _ in range(240):                 # 最多等 24 秒
            if room.hand is None or room.hand.state == "done":
                break
            await asyncio.sleep(0.1)
        self.assertIsNone(room.hand)
        self.assertGreaterEqual(room.action_seq, 2)
        # 每手结束后最大赢家应拿到 1 个道具额度
        self.assertEqual(sum(room.throw_credits.values()), 1)

    async def test_02_watchdog_recovers_dead_task(self):
        """机器人行动任务被异常终止后,看门狗在数秒内补上,牌局继续。"""
        self.room = room = self.make_room(2)
        room.start_hand()
        await room._after_start()
        await asyncio.sleep(0.2)             # 让首个机器人任务开始
        # 模拟任务被"异常弄死":取消并留下 done 的任务
        if room.bot_task and not room.bot_task.done():
            room.bot_task.cancel()
        await asyncio.sleep(0.05)
        before = room.action_seq
        for _ in range(150):                 # 最多等 15 秒(看门狗 2 秒一轮)
            if room.hand is None or room.action_seq > before:
                break
            await asyncio.sleep(0.1)
        self.assertTrue(room.hand is None or room.action_seq > before,
                        "看门狗未恢复机器人行动")

    async def test_03_no_duplicate_bot_tasks(self):
        """同一机器人同一回合只保留一个行动任务。"""
        self.room = room = self.make_room(2)
        room.start_hand()
        await room._after_start()
        await asyncio.sleep(0.1)
        first = room.bot_task
        await room._maybe_bot_turn()
        self.assertIs(room.bot_task, first)


if __name__ == "__main__":
    unittest.main(verbosity=2)
