# -*- coding: utf-8 -*-
"""多桌 WS 冒烟:创建牌桌 → 大厅可见 → 加入 → 房主权限 → 一手 → 暂停 → 结束结算。

用法:
    python3 game/tests/ws_smoke.py                          # 直连 8001
    python3 game/tests/ws_smoke.py ws://127.0.0.1:8787/game/ws Br
"""
import asyncio
import json
import sys

import websockets

URL = sys.argv[1] if len(sys.argv) > 1 else "ws://127.0.0.1:8001/ws"
PREFIX = sys.argv[2] if len(sys.argv) > 2 else ""


class Cli:
    def __init__(self, name):
        self.name = name
        self.state = None
        self.lobby = None
        self.errors = []
        self.closed = None
        self.ws = None

    async def start(self):
        self.ws = await websockets.connect(f"{URL}?name={self.name}")
        self.task = asyncio.create_task(self.reader())

    async def reader(self):
        try:
            async for raw in self.ws:
                d = json.loads(raw)
                t = d.get("t")
                if t == "state":
                    self.state = d
                elif t == "lobby":
                    self.lobby = d
                elif t == "error":
                    self.errors.append(d["msg"])
                    print(self.name, "ERR", d["msg"])
                elif t == "table_closed":
                    self.closed = d
        except Exception:
            pass

    async def send(self, **o):
        await self.ws.send(json.dumps(o))


async def wait_for(fn, timeout=8, step=0.1):
    t0 = asyncio.get_event_loop().time()
    while asyncio.get_event_loop().time() - t0 < timeout:
        v = fn()
        if v:
            return v
        await asyncio.sleep(step)
    return None


async def main():
    a, b = Cli(PREFIX + "Alice"), Cli(PREFIX + "Bob")
    await a.start()
    await b.start()

    assert await wait_for(lambda: a.lobby), "Alice 未收到大厅"
    await a.send(t="create")
    st = await wait_for(lambda: a.state)
    assert st and st["is_host"], "创建牌桌失败或房主标记错误"
    tid = st["table"]
    assert tid.startswith("pgl") and len(tid) == 25, f"牌桌 ID 格式不符: {tid}"
    print("牌桌:", tid, "| 房主席位:", [s["seat"] for s in st["seats"]])

    assert await wait_for(lambda: b.lobby and any(
        t["id"] == tid for t in b.lobby["tables"])), "其他玩家大厅看不到牌桌"
    print("大厅可见: 是")

    await b.send(t="join", table=tid)
    assert await wait_for(lambda: b.state and any(
        s["is_me"] for s in b.state["seats"])), "Bob 加入失败"

    # 非房主不能开始/结束
    await b.send(t="start_game")
    assert await wait_for(lambda: any("仅房主" in e for e in b.errors)), "非房主权限未拦截"
    await b.send(t="end_game")
    assert await wait_for(lambda: sum("仅房主" in e for e in b.errors) >= 2), \
        "非房主结束游戏未拦截"
    print("房主权限拦截: 通过")

    await a.send(t="buyin", amount=1000)
    await b.send(t="buyin", amount=1000)
    assert await wait_for(lambda: a.state and all(
        s["stack"] == 1000 for s in a.state["seats"])), "买入失败"
    await a.send(t="start_game")

    acted = 0
    paused = False
    t0 = asyncio.get_event_loop().time()
    while asyncio.get_event_loop().time() - t0 < 25:
        for c in (a, b):
            s = c.state
            if not s:
                continue
            if s["hand_state"] == "rit":
                mine = s["rit_pending"].get(str(s["you"]))
                if mine is None:
                    await c.send(t="rit", agree=True)
                continue
            if s["hand_state"] == "betting" and s["actor"] == s["you"] and s["legal"]:
                acted += 1
                if s["legal"].get("check"):
                    await c.send(t="action", action="check")
                elif s["legal"].get("call"):
                    await c.send(t="action", action="call")
                else:
                    await c.send(t="action", action="fold")
        st = a.state
        if st and st["result"] and st["hand_state"] == "idle":
            await a.send(t="pause_game")
            paused = True
            break
        await asyncio.sleep(0.15)

    assert acted > 0, "没有产生行动"
    assert paused, "没有在自动开下一手前暂停"
    st = await wait_for(lambda: a.state and a.state["session"] == "paused" and a.state)
    total = sum(s["stack"] for s in st["seats"])
    print("本手结果:", st["result"]["board"] if st["result"] else "-",
          "| 暂停后总筹码:", total, "(应为 2000)")
    assert total == 2000, "筹码守恒失败"

    seats = {s["seat"] for s in st["seats"]}
    assert seats == {1, 2}, f"座位号应为 1,2, 实际 {seats}"
    assert st["settings"]["max_seats"] == 12

    await a.send(t="end_game")
    closed = await wait_for(lambda: a.closed)
    assert closed, "结束游戏未收到结算"
    nets = [row["net"] for row in closed["settlement"]]
    print("结束结算:", [(r["name"], r["net"]) for r in closed["settlement"]])
    assert sum(nets) == 0, "结算净盈亏之和不为 0"
    assert sum(r["buyout"] for r in closed["settlement"]) == 2000

    print("多桌 WS 端到端测试通过,action 次数:", acted)
    await a.ws.close()
    await b.ws.close()


asyncio.run(main())