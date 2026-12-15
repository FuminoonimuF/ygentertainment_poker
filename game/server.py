# -*- coding: utf-8 -*-
"""YGEPN 自研德州 · 实时服务(P1 最小可玩)。

- FastAPI + WebSocket,单房间(beta):座位/盲注/自助买入卖出/跑马确认
- 复用现有账号体系:读取 pn_admin Cookie 调 /api/me 验证身份
- 机器人:房主可添加,自动行动(便于单人测试)
- 手牌日志追加写入 game/data/rooms/*.jsonl(后续 P4 入库适配)

启动:
    python3 -m uvicorn game.server:app --host 0.0.0.0 --port 8001
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import time
import urllib.request
from typing import Any

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from game.engine.hand import HandError
from game.engine.table import Table, TableSettings

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT, "web")
DATA_DIR = os.path.join(ROOT, "data", "rooms")
FLASK = "http://127.0.0.1:8787"

os.makedirs(DATA_DIR, exist_ok=True)

app = FastAPI(title="YGEPN Poker")
app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.get("/")
def index():
    return FileResponse(os.path.join(WEB_DIR, "index.html"))


@app.get("/style.css")
def style_css():
    return FileResponse(os.path.join(WEB_DIR, "style.css"))


@app.get("/app.js")
def client_js():
    return FileResponse(os.path.join(WEB_DIR, "app.js"))


@app.get("/me")
async def me(request: Request):
    """同源身份查询:浏览器会自动带 pn_admin Cookie(端口无关)。"""
    cookie = request.headers.get("cookie", "")
    info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
    return info or {"logged_in": False}


def _fetch_me(cookie: str) -> dict:
    try:
        req = urllib.request.Request(FLASK + "/api/me",
                                     headers={"Cookie": cookie})
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.load(r)
    except Exception:
        return {}


def _fetch_seats() -> dict[str, float]:
    """前一日净盈亏(identity→net),用于排座;失败返回空。"""
    try:
        with urllib.request.urlopen(FLASK + "/api/seats", timeout=4) as r:
            d = json.load(r)
        return {p["identity"]: float(p.get("net") or 0)
                for p in d.get("players", [])}
    except Exception:
        return {}


class Conn:
    def __init__(self, ws: WebSocket, pid: int, name: str, identity: str,
                 role: str, avatar: str, cookie: str):
        self.ws = ws
        self.pid = pid
        self.name = name
        self.identity = identity
        self.role = role
        self.avatar = avatar
        self.cookie = cookie


class Room:
    def __init__(self):
        self.settings = TableSettings(bb=10, buy_cap=10000, min_buy=100)
        self.table = Table(self.settings)
        self.conns: dict[int, Conn] = {}
        self.keys: dict[str, int] = {}
        self.next_pid = 1
        self.hand = None
        self.turn_task: asyncio.Task | None = None
        self.turn_deadline = 0
        self.bots: set[int] = set()
        self.bot_seq = 0
        self.lock = asyncio.Lock()
        self.last_result: dict | None = None

    # ---------- 连接/座位 ----------
    async def join(self, ws: WebSocket) -> Conn | None:
        cookie = ws.headers.get("cookie", "")
        info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
        await ws.accept()
        if info.get("logged_in"):
            identity = info.get("identity") or info.get("username", "").lower()
            name = info.get("username") or identity
            role = info.get("role", "player")
            avatar = info.get("avatar_url", "")
        else:
            identity, name, role, avatar = "", "", "guest", ""
            name = (ws.query_params.get("name") or "").strip()[:14] or "游客"
        key = (identity or name or "").lower()
        async with self.lock:
            pid = self.keys.get(key) if key else None
            if pid is None or pid not in self.table.players:
                pid = self.next_pid
                self.next_pid += 1
                if key:
                    self.keys[key] = pid
                self.table.sit(pid, name or f"玩家{pid}", identity)
                self.table.assign_seats([pid])
            else:
                sp = self.table.players[pid]
                if sp.stack > 0:
                    sp.sitting_out = False     # 重连恢复参战
            c = Conn(ws, pid, name or f"玩家{pid}", identity, role, avatar, cookie)
            self.conns[pid] = c
        await self.broadcast()
        return c

    def leave(self, pid: int):
        """断开连接:当前手自动弃牌,并轮空(避免占座拖慢对局)。"""
        self.conns.pop(pid, None)
        p = self.table.players.get(pid)
        if p is None:
            return
        p.sitting_out = True
        hand = self.hand
        if hand is not None and pid in hand.players:
            hp = hand.players[pid]
            if not hp.folded:
                try:
                    if hand.state == "betting" and hand.action_on == pid:
                        hand.act(pid, "fold")
                        asyncio.get_event_loop().create_task(self.after_action())
                    elif hand.state == "rit" and hp.rit_choice is None:
                        hand.set_rit(pid, False)
                        asyncio.get_event_loop().create_task(self.after_action())
                except Exception:
                    pass

    # ---------- 视图 ----------
    def _view(self, pid: int) -> dict:
        t = self.table
        hand = self.hand
        seats = []
        for seat in range(1, t.settings.max_seats + 1):
            pids = t.seat_owner.get(seat)
            if pids is None:
                continue
            p = t.players[pids]
            c = self.conns.get(p.pid)
            hp = hand.players.get(p.pid) if hand else None
            shown_hole = []
            if hp is not None:
                reveal = (hp.pid == pid) or hand.went_to_showdown and not hp.folded
                if reveal:
                    shown_hole = [f"{r}{s}" for r, s in hp.hole]
            seats.append({
                "seat": seat, "pid": p.pid, "name": p.name,
                "identity": p.identity,
                "avatar": (c.avatar if c else ""),
                "stack": p.stack, "buyin": p.total_buyin,
                "buyout": p.total_buyout,
                "bet": hp.bet if hp else 0,
                "folded": hp.folded if hp else False,
                "all_in": hp.all_in if hp else False,
                "hole": shown_hole,
                "in_hand": hp is not None,
                "is_me": p.pid == pid,
                "online": p.pid in self.conns,
                "sitting_out": bool(p.sitting_out),
                "is_bot": p.pid in self.bots,
            })
        legal = hand.legal(pid) if hand and hand.state == "betting" and pid in hand.players else {}
        rit_pending = {}
        if hand and hand.state == "rit":
            rit_pending = {p.pid: p.rit_choice for p in hand.active()}
        me_p = t.players.get(pid)
        return {
            "t": "state",
            "you": pid if me_p else -1,
            "role": self.conns.get(pid).role if pid in self.conns else "",
            "settings": {"bb": t.settings.bb, "sb": t.settings.sb,
                         "buy_cap": t.settings.buy_cap,
                         "min_buy": t.settings.min_buy,
                         "max_seats": t.settings.max_seats},
            "seats": seats,
            "street": hand.street if hand and hand.state != "done" else -1,
            "board": [f"{r}{s}" for r, s in (hand.board if hand else [])],
            "board2": [f"{r}{s}" for r, s in (hand.board2 or [])] if hand else [],
            "pot": hand.pot_total() if hand else 0,
            "button": (hand.button_seat if hand else t.last_button),
            "actor": hand.action_on if hand and hand.state == "betting" else None,
            "legal": legal,
            "hand_state": hand.state if hand else "idle",
            "two_runs": bool(hand and hand.board2),
            "rit_pending": rit_pending,
            "turn_deadline": (self.turn_deadline - time.time())
            if self.turn_deadline else 0,
            "result": self.last_result,
            "log": (hand.actions[-14:] if hand else []),
        }

    async def broadcast(self):
        for pid, c in list(self.conns.items()):
            try:
                await c.ws.send_json(self._view(pid))
            except Exception:
                self.leave(pid)

    async def send_error(self, pid: int, msg: str):
        c = self.conns.get(pid)
        if c:
            try:
                await c.ws.send_json({"t": "error", "msg": msg})
            except Exception:
                pass

    # ---------- 计时 ----------
    def _start_turn_timer(self):
        self._cancel_turn_timer()
        self.turn_deadline = time.time() + 30
        self.turn_task = asyncio.create_task(self._turn_loop())

    def _cancel_turn_timer(self):
        if self.turn_task:
            self.turn_task.cancel()
            self.turn_task = None
        self.turn_deadline = 0

    async def _turn_loop(self):
        try:
            while self.hand and self.hand.state == "betting":
                if time.time() >= self.turn_deadline:
                    pid = self.hand.action_on
                    if pid is not None:
                        legal = self.hand.legal(pid)
                        act = "check" if legal.get("check") else "fold"
                        try:
                            self.hand.act(pid, act)
                        except HandError:
                            pass
                        await self.after_action()
                    return
                await asyncio.sleep(0.5)
        except asyncio.CancelledError:
            pass

    # ---------- 动作 ----------
    async def after_action(self):
        hand = self.hand
        if hand is None:
            return
        if hand.state == "rit":
            self._cancel_turn_timer()
            await self._maybe_bots_rit()
        elif hand.state == "betting":
            self._start_turn_timer()
            await self._maybe_bot_turn()
        else:
            await self._finish_hand()
        await self.broadcast()

    async def _finish_hand(self):
        self._cancel_turn_timer()
        if self.hand is None or self.hand.state != "done":
            return
        hist = self.table.commit_hand(self.hand)
        # 落盘:一行一手
        day = time.strftime("%Y%m%d")
        path = os.path.join(DATA_DIR, f"main-{day}.jsonl")
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(hist, ensure_ascii=False) + "\n")
        self.last_result = {
            "hand_id": hist["hand_id"], "board": hist["board"],
            "board2": hist["board2"], "pots": hist["pots"],
        }
        self.hand = None
        # 机器人补码
        for pid in list(self.bots):
            p = self.table.players.get(pid)
            if p and p.stack == 0:
                amt = min(self.settings.bb * 100,
                          self.settings.buy_cap - p.total_buyin)
                if amt >= self.settings.min_buy:
                    try:
                        self.table.buyin(pid, amt)
                    except HandError:
                        pass

    # ---------- 机器人 ----------
    async def _maybe_bot_turn(self):
        hand = self.hand
        if hand is None or hand.state != "betting":
            return
        pid = hand.action_on
        if pid not in self.bots:
            return
        asyncio.create_task(self._bot_act(pid))

    async def _bot_act(self, pid: int):
        try:
            await asyncio.sleep(random.uniform(0.7, 1.6))
            if self.hand is None or self.hand.state != "betting":
                return
            if self.hand.action_on != pid:
                return
            legal = self.hand.legal(pid)
            choices, weights = ["fold", "check", "call"], [2, 8, 6]
            if "raise" in legal:
                choices += ["raise_to", "raise_to"]
                weights += [4, 2]
            act = random.choices(choices, weights=weights, k=1)[0]
            if act == "check" and not legal.get("check"):
                act = "call" if legal.get("call") else "fold"
            if act == "call" and legal.get("call", 0) <= 0:
                act = "check" if legal.get("check") else "fold"
            if act == "raise_to":
                lo = legal["raise"]["min_to"]
                hi = legal["raise"]["max_to"]
                self.hand.act(pid, "raise_to", random.choice([lo, min(hi, lo * 2)]))
            else:
                self.hand.act(pid, act)
            await self.after_action()
        except asyncio.CancelledError:
            pass
        except HandError:
            pass

    async def _maybe_bots_rit(self):
        if self.hand is None or self.hand.state != "rit":
            return
        for p in self.hand.active():
            if p.rit_choice is None and p.pid in self.bots:
                await asyncio.sleep(0.3)
                if self.hand and self.hand.state == "rit":
                    self.hand.set_rit(p.pid, random.random() < 0.6)
        if self.hand and self.hand.state == "rit":
            pending_humans = [p for p in self.hand.active()
                              if p.rit_choice is None]
            if not pending_humans:
                await self.after_action()

    def add_bot(self) -> int:
        self.bot_seq += 1
        pid = self.next_pid
        self.next_pid += 1
        name = f"机器人{self.bot_seq}"
        self.table.sit(pid, name, f"bot{self.bot_seq}")
        self.table.assign_seats([pid])
        amt = min(self.settings.bb * 100,
                  self.settings.buy_cap - self.table.players[pid].total_buyin)
        if amt >= self.settings.min_buy:
            self.table.buyin(pid, amt)
        self.bots.add(pid)
        return pid

    # ---------- 房主操作 ----------
    def reseat_by_prev_day(self):
        net = _fetch_seats()
        pids = [p.pid for p in self.table.players.values()
                if p.seat is not None or p.stack >= 0]
        self.table.prev_day_net = net
        self.table.seat_owner.clear()
        for p in self.table.players.values():
            p.seat = None
        order = self.table.seating_order(pids)
        self.table.assign_seats(order)

    def start_hand(self):
        if self.hand and self.hand.state in ("betting", "rit"):
            raise HandError("本手尚未结束")
        self.last_result = None
        self.hand = self.table.start_hand()
        if self.hand.state == "betting":
            self._start_turn_timer()

    def apply_config(self, bb: int | None, buy_cap: int | None):
        if self.hand and self.hand.state in ("betting", "rit"):
            raise HandError("对局进行中不可改设置")
        if bb:
            self.settings.bb = max(2, int(bb))
        if buy_cap:
            self.settings.buy_cap = max(self.settings.min_buy, int(buy_cap))


ROOM = Room()


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    conn = await ROOM.join(ws)
    if conn is None:
        return
    pid = conn.pid
    try:
        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            kind = msg.get("t")
            try:
                async with ROOM.lock:
                    if kind in ("buyin", "buyout"):
                        if (ROOM.hand and pid in ROOM.hand.players
                                and ROOM.hand.state in ("betting", "rit")):
                            raise HandError("对局进行中不可操作筹码")
                    if kind == "buyin":
                        ROOM.table.buyin(pid, int(msg.get("amount") or 0))
                    elif kind == "buyout":
                        amt = msg.get("amount")
                        ROOM.table.buyout(pid, None if amt in (None, "") else int(amt))
                    elif kind == "action":
                        if not ROOM.hand or pid != ROOM.hand.action_on:
                            raise HandError("未轮到你行动")
                        ROOM.hand.act(pid, msg.get("action"),
                                      msg.get("amount"))
                        await ROOM.after_action()
                    elif kind == "rit":
                        if not ROOM.hand or ROOM.hand.state != "rit":
                            raise HandError("当前无需跑马确认")
                        ROOM.hand.set_rit(pid, bool(msg.get("agree")))
                        await ROOM.after_action()
                    elif kind == "start":
                        ROOM.start_hand()
                        if ROOM.hand and ROOM.hand.state == "betting":
                            await ROOM._maybe_bot_turn()
                    elif kind == "add_bot":
                        ROOM.add_bot()   # beta:任何在座玩家都可加机器人,便于单人测试
                    elif kind == "seating":
                        if conn.role != "admin":
                            raise HandError("仅房主可重排座位")
                        ROOM.reseat_by_prev_day()
                    elif kind == "config":
                        if conn.role != "admin":
                            raise HandError("仅房主可改设置")
                        ROOM.apply_config(msg.get("bb"), msg.get("buy_cap"))
                    else:
                        raise HandError("未知指令")
                await ROOM.broadcast()
            except HandError as e:
                await ROOM.send_error(pid, str(e))
            except Exception as e:                     # noqa: BLE001
                await ROOM.send_error(pid, f"服务错误:{e}")
    except WebSocketDisconnect:
        ROOM.leave(pid)
    except Exception:
        ROOM.leave(pid)
    finally:
        ROOM.leave(pid)
        try:
            await ROOM.broadcast()
        except Exception:
            pass