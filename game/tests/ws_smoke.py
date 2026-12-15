import asyncio, json, sys
import websockets

URL = sys.argv[1] if len(sys.argv) > 1 else "ws://127.0.0.1:8001/ws"
PREFIX = sys.argv[2] if len(sys.argv) > 2 else ""

class Cli:
    def __init__(self, name):
        self.name = name
        self.state = None
        self.ws = None
    async def start(self):
        self.ws = await websockets.connect(f"{URL}?name={self.name}")
        self.task = asyncio.create_task(self.reader())
    async def reader(self):
        try:
            async for raw in self.ws:
                d = json.loads(raw)
                if d.get("t") == "state":
                    self.state = d
                elif d.get("t") == "error":
                    print(self.name, "ERR", d["msg"])
        except Exception:
            pass
    async def send(self, **o):
        await self.ws.send(json.dumps(o))

async def main():
    a, b = Cli(PREFIX + "Alice"), Cli(PREFIX + "Bob")
    await a.start(); await b.start()
    await asyncio.sleep(0.6)
    await a.send(t="buyin", amount=1000)
    await b.send(t="buyin", amount=1000)
    await asyncio.sleep(0.4)
    await a.send(t="start")
    deadline = asyncio.get_event_loop().time() + 15
    acted = 0
    while asyncio.get_event_loop().time() < deadline:
        await asyncio.sleep(0.15)
        st = a.state
        if not st:
            continue
        # 跑马确认
        if st["hand_state"] == "rit":
            for c in (a, b):
                s = c.state
                if s and s["rit_pending"].get(str(s["you"])) is None:
                    await c.send(t="rit", agree=True)
            continue
        # 行动
        for c in (a, b):
            s = c.state
            if not s or s["hand_state"] != "betting":
                continue
            if s["actor"] == s["you"] and s["legal"]:
                acted += 1
                if acted <= 2 and s["legal"].get("raise"):
                    await c.send(t="action", action="raise_to",
                                 amount=s["legal"]["raise"]["min_to"])
                elif s["legal"].get("check"):
                    await c.send(t="action", action="check")
                elif s["legal"].get("call"):
                    await c.send(t="action", action="call")
                else:
                    await c.send(t="action", action="fold")
        if st["result"] and st["hand_state"] == "idle":
            break
    st = a.state
    assert st["result"], "没有产生手牌结果"
    total = sum(seat["stack"] for seat in st["seats"])
    print("hand result:", st["result"]["board"], "| pot awards:",
          [(p["run"], p["amount"], p["winners"]) for p in st["result"]["pots"]])
    print("seat stacks:", [(s["name"], s["stack"]) for s in st["seats"]])
    print("total chips:", total, "(应为 2000)")
    assert total == 2000, "筹码守恒失败"
    print("WS 端到端测试通过,action 次数:", acted)

asyncio.run(main())
