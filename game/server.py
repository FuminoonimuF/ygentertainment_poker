# -*- coding: utf-8 -*-
"""YGEPN 自研德州 · 多桌实时服务(2.0 Beta)。

- 大厅:创建/列出牌桌;牌桌 ID 沿用 PokerNow `pgl` + 22 位字母数字格式
- 牌桌:固定 1..10 号座位(顺时针,1 号位于 Dealer 位),按前一日盈亏自动排座
- 仅房主:开始/结束/暂停游戏、买入上限、盲注、跑马模式(发一次/发两次/询问)、排座
- 服务端权威:发牌/结算/边池/跑马;客户端只拿自己的底牌与合法动作
- 数据:内测写入 game/data/beta(GAME_DATA_MODE=beta,默认);正式设置 GAME_DATA_MODE=live 写入 game/data/live

启动:
    python3 -m uvicorn game.server:app --host 0.0.0.0 --port 8001
公网入口(经 Flask 桥接):
    http://101.34.67.45:8787/game/
"""
from __future__ import annotations

import asyncio
import copy
import json
import logging
import os
import random
import secrets
import string
import time
import urllib.request

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from game import celebrations
from game import entertainment
from game import interactions
from game import weekly
from game.celebrations import POT_ROCKET_THRESHOLD, RocketGate
from game.engine.evaluator import best7_combo, cat_label
from game.engine.hand import HandError
from game.engine.table import Table, TableSettings
from game.interactions import THROW_COOLDOWN_SECONDS, ThrowError, ThrowTracker
from game.textlog import build_text_log, fmt_card
from game.timing_config import TIMING, TIMING_FILE
from game.data_paths import DATA_DIR, IS_BETA

log = logging.getLogger("ygepn.game")

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT, "web")
BETA_DIR = DATA_DIR
FLASK = "http://127.0.0.1:8787"
BETA_VERSION = "2.0_Beta1.0"
TURN_SECONDS = int(TIMING["turn"]["default_turn_seconds"])
SHOW_SECONDS = int(TIMING["show"]["default_show_seconds"])
AUTO_NEXT_SECONDS = float(TIMING["show"]["auto_next_seconds"])
DISCONNECT_GRACE_SECONDS = float(TIMING["disconnect"]["grace_seconds"])

os.makedirs(BETA_DIR, exist_ok=True)


def _init_beta_marker():
    """Beta 数据起点标记:测试结束后按该目录整体清理。正式 live 模式不写标记。"""
    if not IS_BETA:
        return
    path = os.path.join(BETA_DIR, "BETA_START.json")
    if os.path.exists(path):
        return
    rec = {
        "beta": True,
        "version": BETA_VERSION,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "2.0 Beta 测试数据;测试结束后删除 game/data/beta 与 game/data/rooms",
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rec, f, ensure_ascii=False, indent=2)


_init_beta_marker()


def _jsonl(name: str, rec: dict) -> None:
    day = time.strftime("%Y%m%d")
    path = os.path.join(BETA_DIR, f"{name}-{day}.jsonl")
    rec.setdefault("at", time.strftime("%Y-%m-%dT%H:%M:%S"))
    if IS_BETA:
        rec.setdefault("beta", True)
        rec.setdefault("beta_version", BETA_VERSION)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def beta_event(kind: str, table: str | None = None, **kw) -> None:
    rec = {"t": kind, "table": table}
    rec.update(kw)
    try:
        _jsonl("events", rec)
    except Exception:                                  # noqa: BLE001
        pass


app = FastAPI(title="YGEPN Poker")
app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
_SFX_DIR = os.path.join(WEB_DIR, "sfx")
if os.path.isdir(_SFX_DIR):
    app.mount("/sfx", StaticFiles(directory=_SFX_DIR), name="sfx")
_FONT_DIR = os.path.join(WEB_DIR, "fonts")
if os.path.isdir(_FONT_DIR):
    app.mount("/fonts", StaticFiles(directory=_FONT_DIR), name="fonts")
# 组件化后的按需静态目录(Flask 由 /game/<path> 兜底,这里保持 8001 直连可用)
for _sub in ("js", "css", "throw", "rocket"):
    _sub_dir = os.path.join(WEB_DIR, _sub)
    if os.path.isdir(_sub_dir):
        app.mount("/" + _sub, StaticFiles(directory=_sub_dir), name=_sub)


@app.get("/")
def index():
    return FileResponse(os.path.join(WEB_DIR, "index.html"))


@app.get("/style.css")
def style_css():
    return FileResponse(os.path.join(WEB_DIR, "style.css"))


@app.get("/i18n.js")
def i18n_js():
    return FileResponse(os.path.join(WEB_DIR, "i18n.js"))


@app.get("/timing.json")
def timing_json():
    return FileResponse(TIMING_FILE)


def _replayer_html(asset_base: str) -> HTMLResponse:
    path = os.path.join(WEB_DIR, "replayer.html")
    with open(path, encoding="utf-8") as f:
        html = f.read()
    return HTMLResponse(html.replace("__ASSET_BASE__", asset_base))


async def _api_login_ok(request: Request) -> bool:
    cookie = request.headers.get("cookie", "")
    info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
    return bool(info.get("logged_in"))


@app.get("/api/hands")
async def api_hands(request: Request, table: str = "", limit: int = 40):
    if not await _api_login_ok(request):
        raise HTTPException(status_code=401, detail="需要登录")
    from game.handlog import recent_hands
    return {"t": "hands", "table": table,
            "hands": recent_hands(table, limit)}


@app.get("/api/hand/{table}/{hand}")
async def api_hand(request: Request, table: str, hand: str):
    if not await _api_login_ok(request):
        raise HTTPException(status_code=401, detail="需要登录")
    from game.handlog import find_hand, with_text_log
    rec = find_hand(table, hand)
    if rec is None:
        raise HTTPException(status_code=404, detail="手牌不存在或已清理")
    return {"t": "hand", "record": with_text_log(rec)}


@app.get("/hand-replayer/game/{table}/hand/{hand}")
@app.get("/replayer")
def replayer_page(table: str | None = None, hand: str | None = None):
    return _replayer_html("/")


@app.get("/replayer.css")
def replayer_css():
    return FileResponse(os.path.join(WEB_DIR, "replayer.css"))


@app.get("/me")
async def me(request: Request):
    """同源身份查询:浏览器/WebView 自动带 pn_admin Cookie(端口无关)。"""
    cookie = request.headers.get("cookie", "")
    info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
    return info or {"logged_in": False}


@app.get("/api/tables")
async def api_tables(request: Request):
    """大厅列表(仅登录用户;客户端走 WebSocket 实时推送)。"""
    cookie = request.headers.get("cookie", "")
    info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
    if not info.get("logged_in"):
        raise HTTPException(status_code=401, detail="请先登录")
    return {"t": "lobby", "tables": LOBBY.table_list()}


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
        return {str(p.get("identity", "")).lower(): float(p.get("net") or 0)
                for p in d.get("players", []) if p.get("identity")}
    except Exception:
        return {}


def _table_id() -> str:
    """沿用 PokerNow 牌桌 ID 格式:pgl + 22 位字母数字。"""
    alphabet = string.ascii_letters + string.digits
    while True:
        tid = "pgl" + "".join(secrets.choice(alphabet) for _ in range(22))
        if tid not in LOBBY.rooms:
            return tid


def _live_hand_dict(hand) -> dict:
    """供文字日志使用的当前手牌快照(不依赖已结束的历史)。"""
    return {
        "players": [{"pid": p.pid, "seat": p.seat,
                     "stack_before": p.stack_before,
                     "hole": p.hole, "folded": p.folded,
                     "committed": p.committed}
                    for p in hand.players.values()],
        "actions": hand.actions,
        "blinds": {"sb": hand.sb, "bb": hand.bb},
    }


_TITLE_CACHE: dict = {"at": 0.0, "prefs_at": 0.0, "titles": {}, "prefs": {}}


def title_maps() -> tuple[dict, dict]:
    """上周称号与展示偏好,缓存 60 秒,避免每次广播都读库。"""
    now = time.time()
    if now - _TITLE_CACHE["at"] > 60:
        try:
            titles: dict[str, list[str]] = {}
            for t in weekly.last_week_titles():
                titles.setdefault(t["name"], []).append(t["title"])
            _TITLE_CACHE.update(at=now, titles=titles)
        except Exception:                          # noqa: BLE001
            log.exception("weekly titles load failed")
    # 开关改完要尽快生效:偏好单独用短缓存
    if now - _TITLE_CACHE["prefs_at"] > 5:
        try:
            _TITLE_CACHE.update(prefs_at=now, prefs=weekly.prefs_map())
        except Exception:                          # noqa: BLE001
            log.exception("weekly prefs load failed")
    return _TITLE_CACHE["titles"], _TITLE_CACHE["prefs"]


class Conn:
    def __init__(self, ws: WebSocket, cid: int, key: str, name: str,
                 identity: str, role: str, avatar: str, cookie: str):
        self.ws = ws
        self.cid = cid
        self.key = key
        self.name = name
        self.identity = identity
        self.role = role
        self.avatar = avatar
        self.cookie = cookie
        self.room: "Room | None" = None
        self.pid: int | None = None


def _as_pid(value) -> int | None:
    """前端传来的座位玩家编号可能是数字或字符串,统一成 int;非法返回 None。"""
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


class Room:
    """一张牌桌(单房间内多玩家、单一手牌)。"""

    def __init__(self, tid: str, host_key: str, host_name: str):
        self.id = tid
        self.host_key = host_key
        self.host_name = host_name
        self.settings = TableSettings(bb=10, buy_cap=10000, min_buy=100)
        self.table = Table(self.settings)
        self.conns: dict[int, Conn] = {}
        self.broadcast_lock = asyncio.Lock()
        self.keys: dict[str, int] = {}
        self.next_pid = 1
        self.hand = None
        self.closed = False               # 已结束的牌桌:阻止异步任务再开下一手
        self.session = "waiting"          # waiting|running|paused
        self.turn_task: asyncio.Task | None = None
        self.street_task: asyncio.Task | None = None
        self.last_action_at = 0.0
        self.auto_task: asyncio.Task | None = None
        self.rit_task: asyncio.Task | None = None
        self.show_task: asyncio.Task | None = None
        self.turn_deadline = 0.0
        self.rit_deadline = 0.0
        self.bots: set[int] = set()
        self.bot_seq = 0
        # 机器人行动任务与看门狗:任务异常/丢失时自动补一次,避免整桌停摆
        self.bot_task: asyncio.Task | None = None
        self.bot_task_pid: int | None = None
        self.watchdog_task: asyncio.Task | None = None
        self.last_result: dict | None = None
        self.last_pot = 0
        self.last_action: dict | None = None
        self.action_seq = 0
        self.last_text_log: list[dict] = []
        self.last_hole: dict[int, list[str]] = {}
        self.last_folded: dict[int, bool] = {}
        self.last_board: list[str] = []
        self.last_board2: list[str] = []
        self.last_shown: dict[int, list[str]] = {}
        self.away: set[int] = set()
        self.pending_leave: set[int] = set()
        self.disconnect_tasks: dict[int, asyncio.Task] = {}
        self.disconnect_away: set[int] = set()
        self.next_hand_pids: set[int] = set()
        # 对局中提交的买入/卖出:本手结束后结算,下一手开始前清空展示
        self.pending_chip: dict[int, dict] = {}
        self.last_show_button = 0
        self.show_deadline = 0.0
        self.show_delay = 0.0
        self.settle_at = 0.0
        self.rit_common_len = 0
        self.last_was_rit = False
        self.last_runout = False
        self.auto_delay = AUTO_NEXT_SECONDS
        # 发牌动画锁:翻牌/转牌/河牌发完前,机器人不行动,行动计时也从发完开始
        self.deal_ready_at = 0.0
        self._last_board_len = 0
        # 牌桌聊天记录(最近 50 条)
        self.chat: list[dict] = []
        self.chat_seq = 0
        # 道具互动 / 表情攻击:最近投掷记录 + 冷却 + 额度
        self.throw_seq = 0
        self.throw_events: list[dict] = []
        self.throw_tracker = ThrowTracker(THROW_COOLDOWN_SECONDS)
        self.throw_credits: dict[int, int] = {}
        # 连胜与结算娱乐事件(状态广播之后再统一发送)
        self.win_streak: dict[int, int] = {}
        self.event_queue: list[dict] = []
        self.last_credit_pid: int | None = None
        # 底池火箭:严格大于 20000 时每手最多放一次
        self.rocket_gate = RocketGate(POT_ROCKET_THRESHOLD)
        self.created_at = time.time()
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        self.watchdog_task = (loop.create_task(self._bot_watchdog())
                              if loop is not None else None)
        beta_event("table_create", table=tid, host=host_name,
                   host_key=host_key, settings=self._settings_dict())

    # ---------- 设置/排座 ----------
    def _settings_dict(self) -> dict:
        return {"bb": self.settings.bb, "sb": self.settings.sb,
                "buy_cap": self.settings.buy_cap, "min_buy": self.settings.min_buy,
                "rit_mode": self.settings.rit_mode,
                "turn_seconds": self.settings.turn_seconds,
                "show_seconds": self.settings.show_seconds,
                "max_seats": self.settings.max_seats}

    async def refresh_prev_day(self):
        net = await asyncio.to_thread(_fetch_seats)
        if net:
            self.table.prev_day_net = net

    def reseat_auto(self):
        """固定座次:按前一日盈亏降序 → 1 号位(Dealer 位)起顺时针。"""
        pids = sorted(self.table.players.keys())
        self.table.seat_owner.clear()
        for p in self.table.players.values():
            p.seat = None
        order = self.table.seating_order(pids)
        self.table.assign_seats(order)

    # ---------- 加入/离开 ----------
    def join(self, conn: Conn) -> None:
        key = conn.key
        pid = self.keys.get(key)
        existing = pid is not None and pid in self.table.players
        if existing:
            self.throw_credits.setdefault(pid, interactions.initial_credits())
        if not existing:
            seated = sum(1 for p in self.table.players.values() if p.seat is not None)
            if seated >= self.settings.max_seats:
                raise HandError("牌桌已满(10 人)")
            pid = self.next_pid
            self.next_pid += 1
            self.keys[key] = pid
            self.table.sit(pid, conn.name or f"玩家{pid}", conn.identity)
            self.table.assign_seats([pid])
            self.throw_credits[pid] = interactions.initial_credits()
        conn.pid = pid
        conn.room = self
        self.conns[pid] = conn
        self._cancel_disconnect(pid)
        p = self.table.players[pid]
        if pid in self.disconnect_away:
            self.disconnect_away.discard(pid)
            self.away.discard(pid)
        if p.stack > 0 and pid not in self.away:
            p.sitting_out = False
        self._mark_next_hand(pid)
        # 未开桌时随时按昨日盈亏重排;开桌后只补空位
        if self.session == "waiting" and self.hand is None:
            self.reseat_auto()
        elif self.session == "running" and self.hand is None:
            # 断开期间自动开桌可能因人数不足失败;重连后重新排下一手
            self._schedule_next()
        beta_event("table_join", table=self.id, pid=pid, name=p.name,
                   identity=p.identity, session=self.session)

    def _mark_next_hand(self, pid: int) -> None:
        p = self.table.players.get(pid)
        if p is None or self.session != "running" or p.stack <= 0 or p.sitting_out:
            return
        hp = self.hand.players.get(pid) if self.hand else None
        if self.hand is not None and hp is not None and not hp.folded:
            return
        self.next_hand_pids.add(pid)

    def leave(self, conn: Conn) -> None:
        """WS 断开:保留座位;手牌中给短暂重连时间,超时再按暂离处理。"""
        pid = conn.pid
        if pid is None:
            return
        current = self.conns.get(pid)
        if current is conn:
            self.conns.pop(pid, None)
            p = self.table.players.get(pid)
            if p is not None:
                hp = self.hand.players.get(pid) if self.hand else None
                in_live_hand = bool(self.hand and self.hand.state in ("betting", "rit")
                                    and hp is not None and not hp.folded)
                if not in_live_hand:
                    # 牌局间隙/已弃牌:直接轮空,避免下一手发给离线玩家
                    p.sitting_out = True
                    self.next_hand_pids.discard(pid)
                # 对局中掉线只标记离线;不打断/重置当前行动倒计时,也不提前弃牌。
                # 轮到该玩家且倒计时结束仍未重连时,由 _turn_loop 自动动作并标记 AWAY。
            beta_event("table_leave", table=self.id, pid=pid,
                       name=(p.name if p else ""), session=self.session)
        conn.room = None
        conn.pid = None

    def _cancel_disconnect(self, pid: int) -> None:
        task = self.disconnect_tasks.pop(pid, None)
        if task:
            task.cancel()

    def _mark_offline_away(self, pid: int) -> bool:
        """掉线玩家轮次倒计时结束/本手结束时标记 AWAY;不直接改动牌局动作。"""
        p = self.table.players.get(pid)
        if p is None:
            return False
        was_away = pid in self.away
        self.away.add(pid)
        self.disconnect_away.add(pid)
        self.next_hand_pids.discard(pid)
        p.sitting_out = True
        if not was_away:
            beta_event("disconnect_away", table=self.id, pid=pid)
        return not was_away

    # ---------- 视图 ----------
    def _chip_pending(self, pid: int):
        ent = self.pending_chip.get(pid)
        if not ent:
            return None
        applied = ent.get("applied")
        if applied is not None:
            bi = int(applied.get("buyin") or 0)
            bo = int(applied.get("buyout") or 0)
        else:
            bi = int(ent.get("buyin") or 0)
            bo = -1 if ent.get("buyout") == "all" else int(ent.get("buyout") or 0)
        if not bi and not bo:
            return None
        # buyout=-1 表示卖出全部;applied=True 表示本手已结算,仅保留展示
        return {"buyin": bi, "buyout": bo, "applied": applied is not None}

    def _view(self, pid: int) -> dict:
        t = self.table
        hand = self.hand
        now = time.time()
        in_show = bool(hand is None and self.last_hole
                       and now < self.show_deadline)
        title_map, pref_map = title_maps()
        seats = []
        for seat in range(1, t.settings.max_seats + 1):
            owner = t.seat_owner.get(seat)
            if owner is None:
                continue
            p = t.players[owner]
            c = self.conns.get(p.pid)
            hp = hand.players.get(p.pid) if hand else None
            shown_hole = []
            if hp is not None:
                reveal = (hp.pid == pid) or (hand.went_to_showdown
                                             and hp.pid in hand.shown_pids)
                if reveal:
                    shown_hole = [f"{r}{s}" for r, s in hp.hole]
            elif p.pid in self.last_hole:
                # 本手结束后:自己可见完整底牌;其他人只看到已 Show 的牌
                shown_hole = list(self.last_shown.get(p.pid, []))
                if p.pid == pid and (in_show or self.last_folded.get(p.pid)):
                    shown_hole = list(self.last_hole[p.pid])
            seats.append({
                "seat": seat, "pid": p.pid, "name": p.name,
                "identity": p.identity,
                "avatar": (c.avatar if c else ""),
                "stack": hp.stack if hp is not None else p.stack,
                "buyin": p.total_buyin,
                "buyout": p.total_buyout,
                "bet": hp.bet if hp else 0,
                "folded": hp.folded if hp else self.last_folded.get(p.pid, False),
                "all_in": hp.all_in if hp else False,
                "hole": shown_hole,
                "in_hand": hp is not None,
                "is_me": p.pid == pid,
                "online": (p.pid in self.conns or p.pid in self.bots),
                "sitting_out": bool(p.sitting_out),
                "away": (p.pid in self.away or p.pid in self.pending_leave),
                "next_hand": p.pid in self.next_hand_pids,
                "is_bot": p.pid in self.bots,
                # 连胜手数:客户端据此常驻显示火焰环,牌局结束时短暂显示 +N
                "streak": int(self.win_streak.get(p.pid, 0)),
                # 上周称号(本人可在周榜里关闭展示)
                "titles": (title_map.get(p.name, [])
                           if pref_map.get(p.name, True) else []),
                "chip_pending": self._chip_pending(p.pid),
            })
        legal = (hand.legal(pid)
                 if (hand and hand.state == "betting"
                     and self.session == "running" and pid in hand.players)
                 else {})
        rit_pending = {}
        if hand and hand.state == "rit":
            rit_pending = {p.pid: p.rit_choice for p in hand.active()}
        me_p = t.players.get(pid)
        conn = self.conns.get(pid)
        names = {p.pid: p.name for p in t.players.values()}
        text_log = self.last_text_log
        if hand is not None:
            try:
                text_log = build_text_log(
                    _live_hand_dict(hand), names,
                    in_progress=hand.state != "done")
            except Exception:                  # noqa: BLE001
                text_log = self.last_text_log
        ledger = []
        for p in t.players.values():
            net = p.total_buyout + p.stack - p.total_buyin
            ledger.append({
                "pid": p.pid, "name": p.name, "identity": p.identity,
                "seat": p.seat, "buyin": p.total_buyin,
                "buyout": p.total_buyout, "stack": p.stack,
                "net": net,
                "online": (p.pid in self.conns or p.pid in self.bots),
                "is_bot": p.pid in self.bots,
            })
        ledger.sort(key=lambda r: (-r["net"], (r["name"] or "").lower()))
        show_choices = []
        if in_show and pid in self.last_hole:
            shown = set(self.last_shown.get(pid, []))
            show_choices = [c for c in self.last_hole[pid] if c not in shown]
        board = (hand.board if hand is not None else
                 [(int(c[:-1]), c[-1]) for c in self.last_board])
        board2 = ((hand.board2 or []) if hand is not None else
                  [(int(c[:-1]), c[-1]) for c in self.last_board2])
        return {
            "t": "state",
            "table": self.id,
            "host": self.host_name,
            "host_key": self.host_key,
            "is_host": bool(conn and conn.key == self.host_key),
            "you": pid if me_p else -1,
            "role": conn.role if conn else "",
            "session": self.session,
            "settings": self._settings_dict(),
            "seats": seats,
            "street": hand.street if hand and hand.state != "done" else -1,
            "board": [f"{r}{s}" for r, s in board],
            "board2": [f"{r}{s}" for r, s in board2],
            "pot": hand.pot_total() if hand else self.last_pot,
            "button": (hand.button_seat if hand else self.last_show_button),
            "actor": hand.action_on if hand and hand.state == "betting" else None,
            "legal": legal,
            "hand_state": hand.state if hand else "idle",
            "two_runs": bool(board2),
            "runout": (bool(getattr(hand, "ran_out", False))
                       if hand is not None else self.last_runout),
            "rit_common_len": self.rit_common_len,
            "rit_remaining": (max(0.0, self.rit_deadline - now)
                              if (hand is not None and hand.state == "rit"
                                  and self.rit_deadline) else 0.0),
            "rit_confirm_seconds": float(TIMING["rit"].get("confirm_seconds", 10) or 0),
            "chat": list(self.chat[-40:]),
            "rit_pending": rit_pending,
            "show_choices": show_choices,
            "show_remaining": max(0.0, self.show_deadline - now) if in_show else 0,
            "settle_remaining": (max(0.0, self.settle_at - now)
                                 if (hand is None and self.settle_at) else 0.0),
            "ledger": ledger,
            "turn_deadline": (self.turn_deadline - time.time())
            if self.turn_deadline else 0,
            "result": self.last_result,
            "hand_id": (hand.hand_id if hand else
                        (self.last_result or {}).get("hand_id", "")),
            "action_count": len(hand.actions) if hand else self.action_seq,
            "last_action": self.last_action,
            "timing": TIMING,
            "throw_items": interactions.item_ids(),
            "throw_cooldown": self.throw_tracker.remaining(pid),
            "throw_credits": int(self.throw_credits.get(pid, 0)),
            "throw_credit_pid": self.last_credit_pid,
            "throws": list(self.throw_events),
            "text_log": text_log,
            "log": (hand.actions[-14:] if hand else []),
        }

    async def broadcast(self):
        # 并发广播(加入/行动/计时器)必须串行,否则旧快照可能晚于新快照到达,
        # 客户端就会漏掉新加入的玩家或停留在旧状态。
        async with self.broadcast_lock:
            for pid, c in list(self.conns.items()):
                try:
                    v = self._view(pid)
                    await c.ws.send_json(v)
                except Exception as e:                 # noqa: BLE001
                    self.leave(c)
            await LOBBY.broadcast_lobby()

    async def send_error(self, pid: int, msg: str):
        c = self.conns.get(pid)
        if c:
            try:
                await c.ws.send_json({"t": "error", "msg": msg})
            except Exception:                          # noqa: BLE001
                pass

    async def send_notice(self, pid: int, msg: str, kind: str = ""):
        c = self.conns.get(pid)
        if c:
            try:
                await c.ws.send_json({"t": "notice", "msg": msg, "kind": kind})
            except Exception:                          # noqa: BLE001
                pass

    # ---------- 道具互动 / 底池火箭 ----------
    async def send_throw(self, event: dict) -> None:
        """向全桌广播一次投掷/表情动画(客户端只播动画,不再回写状态)。"""
        for pid, c in list(self.conns.items()):
            try:
                await c.ws.send_json(event)
            except Exception:                          # noqa: BLE001
                self.leave(c)

    async def send_rocket(self, event: dict) -> None:
        """向全桌广播底池火箭;特效不阻塞牌局,发送失败不断开连接。"""
        for pid, c in list(self.conns.items()):
            try:
                await c.ws.send_json(event)
            except Exception:                          # noqa: BLE001
                self.leave(c)

    async def flush_events(self):
        """状态广播之后,把结算产生的娱乐事件(连胜/天塌了)发给全桌。"""
        events, self.event_queue = self.event_queue, []
        for ev in events:
            await self.emit(ev)

    async def emit(self, event: dict):
        """广播一条纯展示事件;单个连接失败不影响其他人。"""
        for pid, c in list(self.conns.items()):
            try:
                await c.ws.send_json(event)
            except Exception:                          # noqa: BLE001
                self.leave(c)

    async def throw_item(self, conn: Conn, msg: dict) -> None:
        """处理 {t:"throw", item, to}:校验 → 额度 → 冷却 → 记录 → 全桌广播。"""
        pid = conn.pid
        try:
            item = interactions.check_throw(
                msg.get("item"), _as_pid(msg.get("to")),
                list(self.table.players.keys()), pid)
            left = interactions.consume_credit(self.throw_credits.get(pid, 0))
            self.throw_tracker.check_and_mark(pid)
        except ThrowError as e:
            await self.send_error(pid, str(e))
            return
        self.throw_credits[pid] = left
        target = self.table.players.get(int(msg.get("to")))
        me = self.table.players.get(pid)
        self.throw_seq += 1
        event = interactions.make_throw_event(
            pid, target.pid, item,
            sender_name=me.name if me else "",
            target_name=target.name if target else "",
            seq=self.throw_seq, credits=left)
        self.throw_events = interactions.trim_events(
            self.throw_events + [event])
        beta_event("throw", table=self.id, pid=pid, item=item,
                   target=target.pid if target else None, credits=left)
        await self.send_throw(event)

    async def _check_rocket(self) -> None:
        """底池严格大于阈值时放一次火箭;同一 hand_id 只触发一次。"""
        hand = self.hand
        if hand is None:
            return
        pot = hand.pot_total()
        if not self.rocket_gate.check(hand.hand_id, pot):
            return
        event = celebrations.make_rocket_event(hand.hand_id, pot,
                                               self.rocket_gate.threshold)
        beta_event("rocket", table=self.id, hand_id=hand.hand_id, pot=pot)
        await self.send_rocket(event)

    # ---------- 计时/推进 ----------
    def _start_turn_timer(self):
        self._cancel_turn_timer()
        base = max(time.time(), self.deal_ready_at)
        turn_cfg = TIMING["turn"]
        secs = max(int(turn_cfg["min_turn_seconds"]),
                   int(self.settings.turn_seconds))
        self.turn_deadline = base + secs
        self.turn_task = asyncio.create_task(self._turn_loop())

    def _cancel_turn_timer(self):
        # 计时器任务自己在超时后调用 after_action() -> _start_turn_timer() 时,
        # 不能 cancel 当前任务,否则会在 broadcast 前被中断,客户端卡在 0 秒。
        task = self.turn_task
        self.turn_task = None
        self.turn_deadline = 0
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    def _ensure_rit_timer(self):
        cfg = TIMING["rit"]
        secs = float(cfg.get("confirm_seconds", 10) or 0)
        if secs <= 0:
            return
        if not self.rit_deadline:
            self.rit_deadline = time.time() + secs
        if not self.rit_task or self.rit_task.done():
            self.rit_task = asyncio.create_task(self._rit_timeout_loop())

    def _cancel_rit_timer(self):
        if self.rit_task:
            self.rit_task.cancel()
            self.rit_task = None
        self.rit_deadline = 0.0

    async def _rit_timeout_loop(self):
        """跑马确认倒计时:超时后按 timing.json 的 confirm_timeout_choice 自动选择。"""
        try:
            while True:
                hand = self.hand
                if self.closed or hand is None or hand.state != "rit":
                    return
                if self.session == "paused":
                    if self.rit_deadline:
                        self.rit_deadline += 0.25
                    await asyncio.sleep(0.25)
                    continue
                left = self.rit_deadline - time.time()
                if left <= 0:
                    await self._resolve_rit_timeout()
                    return
                await asyncio.sleep(min(0.25, left))
        except asyncio.CancelledError:
            pass

    async def _resolve_rit_timeout(self):
        hand = self.hand
        if hand is None or hand.state != "rit" or self.session != "running":
            return
        mode = str(TIMING["rit"].get("confirm_timeout_choice", "once")).lower()
        choice = mode == "twice"
        pending = [p for p in hand.active() if p.rit_choice is None]
        offline_pending = [p.pid for p in pending
                           if p.pid not in self.conns and p.pid not in self.bots]
        for p in pending:
            if self.hand is None or self.hand.state != "rit":
                break
            try:
                self.hand.set_rit(p.pid, choice)
            except HandError:
                pass
        for pid in offline_pending:
            self._mark_offline_away(pid)
        beta_event("rit_timeout", table=self.id, choice=choice,
                   pending=[p.pid for p in pending])
        # 当前协程就是倒计时任务时不能 cancel 自己,否则后续 await 会被中断
        if self.rit_task is asyncio.current_task():
            self.rit_deadline = 0.0
            self.rit_task = None
        else:
            self._cancel_rit_timer()
        if self.hand is not None and self.hand.state == "done":
            await self._finish_hand()
        await self.broadcast()

    async def _turn_loop(self):
        try:
            while self.hand and self.hand.state == "betting" and not self.closed:
                if time.time() >= self.turn_deadline:
                    pid = self.hand.action_on
                    if pid is not None:
                        offline_actor = (pid not in self.conns
                                         and pid not in self.bots)
                        legal = self.hand.legal(pid)
                        # 掉线玩家倒计时结束仍未重连:直接弃牌并标记 AWAY
                        act = "fold" if offline_actor else (
                            "check" if legal.get("check") else "fold")
                        try:
                            self.last_action_at = time.time()
                            self.hand.act(pid, act, defer_street=True)
                        except HandError:
                            pass
                        if offline_actor:
                            self._mark_offline_away(pid)
                        await self.after_action()
                    return
                await asyncio.sleep(float(TIMING["turn"]["timeout_poll_ms"]) / 1000.0)
        except asyncio.CancelledError:
            pass
        except Exception:                              # noqa: BLE001
            log.exception("turn loop failed table=%s", self.id)

    def _cancel_street_task(self):
        task = self.street_task
        self.street_task = None
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    def _schedule_street_advance(self):
        self._cancel_street_task()
        if self.closed or self.hand is None or not getattr(self.hand, "street_pending", False):
            return
        delay = float(TIMING.get("deal", {}).get("street_end_pause_ms", 700)) / 1000.0
        self.street_task = asyncio.create_task(self._advance_street_later(delay))

    async def _advance_street_later(self, delay: float):
        try:
            await asyncio.sleep(max(0.0, delay))
            while not self.closed and self.session == "paused":
                await asyncio.sleep(0.2)
            if (self.closed or self.hand is None
                    or not getattr(self.hand, "street_pending", False)):
                return
            self.street_task = None
            self.hand.finish_pending_street()
            await self.after_action()
        except asyncio.CancelledError:
            pass

    def _active_players(self):
        return [p for p in self.table.players.values()
                if p.seat is not None and p.stack > 0 and not p.sitting_out]

    def _enter_waiting_after_settle(self):
        """结算展示结束且不足 2 人可继续时:回收牌面/结果,回到待开始界面。"""
        if self.closed:
            return
        self.session = "waiting"
        self._cancel_auto()
        self._cancel_show_timer()
        self.show_deadline = 0.0
        self.show_delay = 0.0
        self.settle_at = 0.0
        self.last_result = None
        self.last_board = []
        self.last_board2 = []
        self.last_hole = {}
        self.last_folded = {}
        self.last_shown = {}
        self.last_pot = 0
        self.last_show_button = 0
        self.last_action = None
        self.last_text_log = []
        self.rit_common_len = 0
        self.last_runout = False
        self.last_was_rit = False
        self._last_board_len = 0
        self.pending_chip.clear()
        beta_event("session_waiting", table=self.id)

    def _cancel_auto(self):
        # 与 turn timer 同理:自动开桌任务自己调用时不要 cancel 当前任务
        task = self.auto_task
        self.auto_task = None
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    def _cancel_show_timer(self):
        task = self.show_task
        self.show_task = None
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    def _start_show_timer(self):
        self._cancel_show_timer()
        if self.closed or self.show_deadline <= 0:
            return
        self.show_task = asyncio.create_task(self._show_timeout_loop())

    async def _show_timeout_loop(self):
        """Show 窗口到点必须广播一次(即使当前不足 2 人无法开下一手),
        否则客户端会一直停在 Show 阶段。"""
        try:
            while not self.closed and self.session != "paused":
                left = self.show_deadline - time.time()
                if left <= 0:
                    break
                await asyncio.sleep(min(left, 0.25))
            if self.closed:
                return
            if self.session == "paused":
                # 暂停期间不强行收 Show;恢复后再继续计时
                return
            self.show_deadline = 0.0
            self.settle_at = 0.0
            if self.show_task is asyncio.current_task():
                self.show_task = None
            if (self.session == "running" and self.hand is None
                    and len(self._active_players()) < 2):
                self._enter_waiting_after_settle()
                await self.broadcast()
                return
            await self.broadcast()
            self._schedule_next()
        except asyncio.CancelledError:
            pass

    def _schedule_next(self):
        if self.closed or self.session != "running" or self.hand is not None:
            self._cancel_auto()
            return
        active = self._active_players()
        if len(active) < 2:
            self._cancel_auto()
            return
        # 已有下一手计时(例如 Show 阶段玩家重连)时保留原计时,不重置/延长 Show 窗口
        if self.auto_task and not self.auto_task.done():
            return
        show_cfg = TIMING["show"]
        base = max(float(show_cfg["min_next_hand_seconds"]),
                   float(show_cfg["settle_seconds"]),
                   float(self.settings.show_seconds))
        now = time.time()
        if self.show_deadline > now:
            delay = max(0.05, self.show_deadline - now)
        else:
            # 跑马逐张翻牌耗时较长,展示窗口按发牌时长整体延后
            delay = max(base, float(self.show_delay))
        self.auto_delay = delay
        self.auto_task = asyncio.create_task(self._auto_next())

    async def _auto_next(self):
        try:
            await asyncio.sleep(self.auto_delay)
            if not self.closed and self.session == "running" and self.hand is None:
                # 间隔结束:Show 窗口同时结束,随后开下一手
                self.show_deadline = 0.0
                self.settle_at = 0.0
                self._cancel_show_timer()
                try:
                    self.start_hand()
                except HandError:
                    if self.session == "running" and len(self._active_players()) < 2:
                        self._enter_waiting_after_settle()
                    await self.broadcast()
                    return
                await self._after_start()
        except asyncio.CancelledError:
            pass

    async def _after_start(self):
        self._start_turn_timer()
        await self._maybe_bot_turn()
        await self.broadcast()

    def start_hand(self):
        if self.hand and self.hand.state in ("betting", "rit"):
            raise HandError("本手尚未结束")
        left = self.show_deadline - time.time()
        if self.last_hole and left > 0:
            raise HandError(f"Show 还可进行 {int(left) + 1} 秒")
        self._cancel_rit_timer()
        self._cancel_show_timer()
        self._cancel_street_task()
        self.last_action_at = 0.0
        self.last_result = None
        self.last_action = None
        self.action_seq = 0
        self.rit_common_len = 0
        self.last_was_rit = False
        self.last_runout = False
        self.deal_ready_at = 0.0
        self._last_board_len = 0
        self.last_text_log = []
        self.last_hole = {}
        self.last_folded = {}
        self.last_board = []
        self.last_board2 = []
        self.last_shown = {}
        self.show_deadline = 0.0
        self.settle_at = 0.0
        self.hand = self.table.start_hand()
        self.next_hand_pids.clear()
        self.pending_chip.clear()
        self.last_pot = 0
        beta_event("hand_start", table=self.id, hand_id=self.hand.hand_id,
                   button=self.hand.button_seat,
                   seats={str(p.seat): p.pid
                          for p in self.hand.players.values()})

    async def after_action(self):
        hand = self.hand
        if hand is None:
            await self.broadcast()
            return
        # 保留最后一次玩家动作:本手结束后客户端仍能据此播放弃牌/筹码音效
        if hand.actions:
            acts = [e for e in hand.actions if e.get("t") == "action"]
            if acts:
                self.last_action = acts[-1]
            self.action_seq = len(hand.actions)
        # 新街发牌锁:与前端公共牌逐张翻开动画对齐
        board_len = len(hand.board)
        if board_len > self._last_board_len:
            added = board_len - self._last_board_len
            bot_cfg = TIMING["bot"]
            # 翻牌 3 张 / 转牌河牌 1 张:等待前端翻牌动画完成后再允许机器人行动
            lock_sec = (float(bot_cfg["flop_deal_lock_seconds"]) if added >= 3
                        else float(bot_cfg["turn_river_deal_lock_seconds"]))
            self.deal_ready_at = time.time() + lock_sec
            self._last_board_len = board_len
        elif board_len < self._last_board_len:
            self._last_board_len = board_len
        if hand.state == "rit":
            self._cancel_turn_timer()
            self.rit_common_len = len(hand.board)
            await self._maybe_bots_rit()
            if self.hand is not None and self.hand.state == "rit":
                self._ensure_rit_timer()
            else:
                self._cancel_rit_timer()
        elif hand.state == "betting":
            self._cancel_rit_timer()
            if getattr(hand, "street_pending", False):
                self._cancel_turn_timer()
                self._schedule_street_advance()
            else:
                self._start_turn_timer()
                await self._maybe_bot_turn()
        else:
            self._cancel_rit_timer()
            await self._finish_hand()
        # 开局与每次行动后检查底池火箭(严格大于阈值,每手一次)
        try:
            await self._check_rocket()
        except Exception:                              # noqa: BLE001
            log.exception("rocket check failed table=%s", self.id)
        await self.broadcast()
        await self.flush_events()

    def _apply_pending_chip(self):
        """本手结算后执行对局中提交的买入/卖出(下一手生效)。"""
        for pid, ent in self.pending_chip.items():
            p = self.table.players.get(pid)
            if p is None:
                continue
            act = {}
            buyin = int(ent.get("buyin") or 0)
            if buyin > 0:
                # 后手上限约束:若本手赢牌导致当前后手已接近上限,只补到上限
                allowed = max(0, self.settings.buy_cap - p.stack)
                apply_amt = min(buyin, allowed)
                if apply_amt >= self.settings.min_buy:
                    try:
                        self.table.buyin(pid, apply_amt)
                        act["buyin"] = apply_amt
                    except HandError:
                        pass
            if "buyout" in ent:
                bo = ent.get("buyout")
                amt = p.stack if bo == "all" else min(int(bo or 0), p.stack)
                if amt > 0:
                    try:
                        self.table.buyout(pid, amt)
                        act["buyout"] = amt
                    except HandError:
                        pass
            ent["applied"] = act

    async def _finish_hand(self):
        self._cancel_turn_timer()
        self._cancel_rit_timer()
        if self.hand is None or self.hand.state != "done":
            return
        hand = self.hand
        self.rit_common_len = int(getattr(hand, "rit_common_len", 0) or 0)
        self.last_was_rit = bool(hand.board2)
        self.last_runout = bool(getattr(hand, "ran_out", False))
        self.last_pot = hand.pot_total()
        hist = self.table.commit_hand(hand)
        # 道具/表情额度:本手赢得筹码最多的玩家 +1(整轮游戏内累积)
        awards = interactions.awards_by_pid(hist.get("pots") or [])
        # 揭晓(跑马/Show 停驻)期间前端展示派彩前的筹码,避免提前暴露赢家
        pre_stacks = {str(p.pid): int(p.stack - awards.get(p.pid, 0))
                      for p in hand.players.values()}
        credit_pid = interactions.hand_credit_winner(awards)
        if credit_pid is not None:
            self.throw_credits[credit_pid] = (
                int(self.throw_credits.get(credit_pid, 0))
                + interactions.CREDITS_PER_HAND)
        self.last_credit_pid = credit_pid
        self._apply_pending_chip()
        names = {p.pid: p.name for p in self.table.players.values()}
        self.last_board = [f"{r}{s}" for r, s in hand.board]
        self.last_board2 = [f"{r}{s}" for r, s in (hand.board2 or [])]
        self.last_hole = {p.pid: [f"{r}{s}" for r, s in p.hole]
                          for p in hand.players.values()}
        self.last_folded = {p.pid: p.folded for p in hand.players.values()}
        self.last_shown = {}
        self.last_show_button = hand.button_seat
        showdown_hands = []
        best_combos: dict[tuple[int, int], list] = {}
        if hand.went_to_showdown:
            shown = set(hand.shown_pids)
            for p in hand.players.values():
                if p.folded or p.pid not in shown:
                    continue
                self.last_shown[p.pid] = [f"{r}{s}" for r, s in p.hole]
                if len(p.hole + hand.board) >= 5:
                    best, combo = best7_combo(p.hole + hand.board)
                    best_combos[(p.pid, 1)] = combo
                    showdown_hands.append({
                        "pid": p.pid,
                        "name": self.table.players[p.pid].name,
                        "cat": cat_label(best),
                        "rank": int(best[0]),
                        "run": 1,
                    })
                if hand.board2 and len(p.hole + hand.board2) >= 5:
                    best2, combo2 = best7_combo(p.hole + hand.board2)
                    best_combos[(p.pid, 2)] = combo2
                    showdown_hands.append({
                        "pid": p.pid,
                        "name": self.table.players[p.pid].name,
                        "cat": cat_label(best2),
                        "rank": int(best2[0]),
                        "run": 2,
                    })
        # 结算时高亮赢家牌型实际用到的公共牌(按轮次)
        win_board: dict[int, set[int]] = {1: set(), 2: set()}
        for pot in hist.get("pots", []):
            run = 2 if int(pot.get("run") or 1) > 1 else 1
            board = hand.board2 if run == 2 else hand.board
            for pid in pot.get("winners", []):
                combo = best_combos.get((pid, run))
                if not combo:
                    continue
                win_board[run].update(
                    i for i, c in enumerate(board) if c in combo)
        self.show_delay = 0.0
        show_cfg = TIMING["show"]
        min_show = int(show_cfg["min_show_seconds"])
        # show_wait 既是 Show 窗口,也是结算画面持续时长(由房主设置控制)
        show_wait = max(min_show, int(self.settings.show_seconds))
        now = time.time()
        if self.last_runout:
            two_runs = bool(hand.board2)
            common = max(0, min(self.rit_common_len, len(hand.board),
                                len(hand.board2 or hand.board)))
            # 与前端 scheduleRunout 共用 timing.json 的跑马时间线
            d_cfg = TIMING["deal"]
            r_cfg = TIMING["rit"]
            flip_s = float(d_cfg["flip_duration_ms"]) / 1000.0
            stagger_s = float(r_cfg["flop_stagger_ms"]) / 1000.0
            flop_window_s = flip_s + 2.0 * stagger_s
            start_s = float(r_cfg["start_wait_ms"]) / 1000.0
            wait_s = float(r_cfg["back_wait_ms"]) / 1000.0
            hold_s = float(r_cfg["back_hold_ms"]) / 1000.0
            iris_s = float(r_cfg.get("iris_duration_ms", 1600)) / 1000.0
            # 仅发两次的跑马河牌使用慢揭晓与中心扩散特效;单轮按普通翻牌时长
            slow_hold_s = max(hold_s, iris_s) if two_runs else hold_s
            gap_s = float(r_cfg["run_gap_ms"]) / 1000.0
            # 河牌翻完后等待 rit.river_to_show_ms(=3s) 才进入结算画面
            river_wait_s = float(r_cfg.get("river_to_show_ms", 3000)) / 1000.0
            reveal_s = max(flip_s, iris_s) if two_runs else flip_s
            show_gap_s = reveal_s + river_wait_s
            if common >= 5:
                runout = river_wait_s
            else:
                if common >= 4:
                    run_sec = slow_hold_s
                elif common >= 3:
                    run_sec = hold_s + wait_s + slow_hold_s
                else:
                    run_sec = flop_window_s + (wait_s + hold_s) + (wait_s + slow_hold_s)
                if two_runs:
                    runout = start_s + run_sec + gap_s + run_sec + show_gap_s
                else:
                    runout = start_s + run_sec + show_gap_s
            pre_settle = runout
        else:
            # 常规手牌:最后一家决策后 1s 进入结算画面(已包含街末展示停顿)
            river_gap_ms = float(show_cfg.get("river_to_show_ms", 0) or 0)
            pre_settle = river_gap_ms / 1000.0 if river_gap_ms > 0 else 0.0
            if self.last_action_at and pre_settle > 0:
                elapsed = max(0.0, now - self.last_action_at)
                pre_settle = max(0.0, pre_settle - elapsed)
        self.settle_at = now + pre_settle
        self.show_deadline = now + pre_settle + show_wait
        self.show_delay = pre_settle + show_wait
        self._start_show_timer()
        try:
            self.last_text_log = build_text_log(hist, names)
        except Exception:                      # noqa: BLE001
            self.last_text_log = []
        # 摊牌自动亮牌也要记录进文字日志
        for pid, cards in self.last_shown.items():
            nm = self.table.players[pid].name if pid in self.table.players else str(pid)
            self.last_text_log.append({
                "t": "action",
                "text": f"{nm} Show " + " ".join(fmt_card(c) for c in cards),
            })
        self.last_result = {
            "hand_id": hist["hand_id"], "board": hist["board"],
            "board2": hist["board2"], "pots": hist["pots"],
            "showdown_hands": showdown_hands,
            "win_board1": sorted(win_board[1]),
            "win_board2": sorted(win_board[2]),
            "showdown": bool(hand.went_to_showdown),
            # 分享战绩图用:本手亮出的底牌、底池与参战玩家
            "shown": {str(pid): list(cards)
                      for pid, cards in self.last_shown.items()},
            "pot": int(self.last_pot),
            "pre_stacks": pre_stacks,
            "players": {str(p.pid): self.table.players[p.pid].name
                        for p in hand.players.values()
                        if p.pid in self.table.players},
        }
        # ---- 连胜:赢家 +1,其他人清零;达到 3 之后每赢一手都播报
        awards = interactions.awards_by_pid(hist.get("pots") or [])
        winner_pids = [pid for pid, amt in awards.items() if amt > 0]
        all_pids = set(self.table.players.keys())
        hand_pids = {p.pid for p in hand.players.values()}
        # 热点判定:是否在本手损失了筹码。
        # 未投入任何筹码就弃牌(或本手未参与)不打断连胜;
        # 投入过盲注/下注后弃牌,或参与摊牌落败,都会清零连胜。
        folded_free_pids = {
            p.pid for p in hand.players.values()
            if p.folded and int(getattr(p, "committed", 0) or 0) == 0
        }
        protected_pids = folded_free_pids | (all_pids - hand_pids)
        self.win_streak = entertainment.update_streaks(
            self.win_streak, winner_pids, all_pids,
            protected_pids=protected_pids)
        names_map = {p.pid: p.name for p in self.table.players.values()}
        for ev in entertainment.streak_events(
                self.win_streak, names_map, only_pids=winner_pids):
            self.event_queue.append(ev)
        # ---- 天塌了:底池 > 阈值且 turn 领先者被反超
        bb = entertainment.detect_bad_beat(
            hand, winner_pids, names_map,
            entertainment.BADBEAT_POT_THRESHOLD)
        if bb:
            beta_event("bad_beat", table=self.id, pid=bb["pid"],
                       pot=bb["pot"], lost_to=bb["lost_to_pid"])
            self.event_queue.append(bb)
        # ---- 周榜:本手盈亏入库(异步、失败不影响牌局)
        try:
            comeback = entertainment.river_comeback(hand, winner_pids)
            rows = []
            for p in hand.players.values():
                rows.append({
                    "pid": p.pid,
                    "name": names_map.get(p.pid, str(p.pid)),
                    "net": int(p.stack - p.stack_before),
                    "win": awards.get(p.pid, 0) > 0,
                    "river_win": bool(comeback and comeback["winner"] == p.pid),
                    "river_loss": bool(comeback and comeback["loser"] == p.pid),
                    "allin": bool(getattr(p, "all_in", False)),
                    "streak": int(self.win_streak.get(p.pid, 0)),
                })
            await asyncio.to_thread(
                weekly.record_hand, hist["hand_id"], self.id, rows,
                int(self.last_pot))
        except Exception:                              # noqa: BLE001
            log.exception("weekly record failed table=%s", self.id)
        # 手牌日志脱敏:只写入本手已 Show(含摊牌自动亮牌)的底牌
        hist_log = copy.deepcopy(hist)
        for p in hist_log.get("players", []):
            p.pop("hole", None)
        hist_log["shown"] = {str(pid): cards
                             for pid, cards in self.last_shown.items()}
        hist_log["showdown_hands"] = showdown_hands
        hist_log["rit_common_len"] = self.rit_common_len
        try:
            _jsonl("hands", {"t": "hand", "table": self.id, "hand": hist_log,
                             "settings": self._settings_dict(),
                             "players": [{"pid": p.pid, "name": p.name,
                                          "identity": p.identity,
                                          "buyin": p.total_buyin,
                                          "buyout": p.total_buyout,
                                          "stack": p.stack}
                                         for p in self.table.players.values()]})
        except Exception:                      # noqa: BLE001
            pass
        self.hand = None
        # 已经离线的人类玩家不再进入下一手并标记 AWAY;重连时 join 会恢复(机器人始终在线)
        for pid, p in self.table.players.items():
            if pid not in self.conns and pid not in self.bots:
                p.sitting_out = True
                self.next_hand_pids.discard(pid)
                if pid not in self.away:
                    self.away.add(pid)
                    self.disconnect_away.add(pid)
                    beta_event("disconnect_away", table=self.id, pid=pid)
        # 离桌玩家在本手结算后自动卖码并移除
        for pid in list(self.pending_leave):
            self._remove_player(pid)
        # 机器人补码(测试用)
        for pid in list(self.bots):
            p = self.table.players.get(pid)
            if p and p.stack == 0:
                amt = min(self.settings.bb * 100,
                          max(0, self.settings.buy_cap - p.stack))
                if amt >= self.settings.min_buy:
                    try:
                        self.table.buyin(pid, amt)
                    except HandError:
                        pass
        if not self.closed:
            self._schedule_next()

    # ---------- 机器人 ----------
    async def _maybe_bot_turn(self):
        hand = self.hand
        if hand is None or hand.state != "betting" or self.session != "running":
            return
        pid = hand.action_on
        if pid not in self.bots:
            return
        # 同一机器人同时只允许一个行动任务(避免重复行动/任务堆积)
        if self.bot_task and not self.bot_task.done() and self.bot_task_pid == pid:
            return
        self.bot_task_pid = pid
        self.bot_task = asyncio.create_task(self._bot_act(pid))

    async def _bot_watchdog(self):
        """兜底:轮到机器人却迟迟没有行动任务时补一次,防止整桌卡死。"""
        try:
            while True:
                await asyncio.sleep(float(TIMING["bot"]["watchdog_poll_seconds"]))
                hand = self.hand
                if (self.closed or hand is None or hand.state != "betting"
                        or self.session != "running"):
                    continue
                pid = hand.action_on
                if pid not in self.bots:
                    continue
                if self.bot_task and not self.bot_task.done():
                    continue
                log.warning("bot watchdog: reschedule bot pid=%s table=%s",
                            pid, self.id)
                beta_event("bot_watchdog", table=self.id, pid=pid)
                self.bot_task_pid = pid
                self.bot_task = asyncio.create_task(self._bot_act(pid))
        except asyncio.CancelledError:
            return
        except Exception:                              # noqa: BLE001
            log.exception("bot watchdog crashed table=%s", self.id)

    async def _bot_act(self, pid: int):
        try:
            bot_cfg = TIMING["bot"]
            delay = random.uniform(float(bot_cfg["act_min_seconds"]),
                                   float(bot_cfg["act_max_seconds"]))
            wait = self.deal_ready_at - time.time()
            if wait > 0:
                # 公共牌还在逐张翻开:等发完后再思考一小会儿
                extra = random.uniform(float(bot_cfg["deal_lock_extra_min_seconds"]),
                                       float(bot_cfg["deal_lock_extra_max_seconds"]))
                delay = max(delay, wait + extra)
            await asyncio.sleep(delay)
            if (self.hand is None or self.hand.state != "betting"
                    or self.session != "running"):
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
            self.last_action_at = time.time()
            if act == "raise_to":
                lo = legal["raise"]["min_to"]
                hi = legal["raise"]["max_to"]
                self.hand.act(pid, "raise_to",
                              random.choice([lo, min(hi, lo * 2)]),
                              defer_street=True)
            else:
                self.hand.act(pid, act, defer_street=True)
            await self.after_action()
        except asyncio.CancelledError:
            pass
        except HandError:
            pass
        except Exception:                              # noqa: BLE001
            # 机器人任务异常不能让整桌停摆:记录后兜底弃牌
            log.exception("bot act failed pid=%s table=%s", pid, self.id)
            try:
                if (self.hand is not None and self.hand.state == "betting"
                        and self.hand.action_on == pid):
                    self.last_action_at = time.time()
                    self.hand.act(pid, "fold")
                    await self.after_action()
            except Exception:                          # noqa: BLE001
                log.exception("bot fallback fold failed pid=%s table=%s",
                              pid, self.id)

    async def _maybe_bots_rit(self):
        if (self.hand is None or self.hand.state != "rit"
                or self.session != "running"):
            return
        for p in self.hand.active():
            if p.rit_choice is None and p.pid in self.bots:
                await asyncio.sleep(float(TIMING["bot"]["rit_choice_delay_seconds"]))
                if (self.hand and self.hand.state == "rit"
                        and self.session == "running"):
                    self.hand.set_rit(p.pid, random.random() < 0.6)
        if self.hand is None:
            return
        if self.hand.state == "done":
            # 最后一位确认者是机器人:set_rit 已直接跑完并进入结算
            await self._finish_hand()
        elif self.hand.state == "rit":
            pending = [p for p in self.hand.active()
                       if p.rit_choice is None]
            if not pending:
                await self.after_action()

    def add_bot(self) -> int:
        seated = sum(1 for p in self.table.players.values() if p.seat is not None)
        if seated >= self.settings.max_seats:
            raise HandError("牌桌已满(10 人)")
        self.bot_seq += 1
        pid = self.next_pid
        self.next_pid += 1
        name = f"机器人{self.bot_seq}"
        self.table.sit(pid, name, f"bot{self.bot_seq}")
        self.table.assign_seats([pid])
        amt = min(self.settings.bb * 100,
                  max(0, self.settings.buy_cap
                      - self.table.players[pid].stack))
        if amt >= self.settings.min_buy:
            self.table.buyin(pid, amt)
        self.bots.add(pid)
        beta_event("bot_add", table=self.id, pid=pid, amount=amt)
        return pid

    # ---------- 房主操作 ----------
    def apply_config(self, bb: int | None, buy_cap: int | None,
                     rit_mode: str | None, turn_seconds: int | None = None,
                     show_seconds: int | None = None) -> None:
        if self.hand and self.hand.state in ("betting", "rit"):
            raise HandError("对局进行中不可改设置")
        if bb:
            self.settings.bb = max(2, int(bb))
        if buy_cap:
            self.settings.buy_cap = max(self.settings.min_buy, int(buy_cap))
        if rit_mode:
            if rit_mode not in ("once", "twice", "ask"):
                raise HandError("跑马设置非法")
            self.settings.rit_mode = rit_mode
            self.settings.rit_enabled = rit_mode != "once"
        turn_cfg = TIMING["turn"]
        show_cfg = TIMING["show"]
        if turn_seconds:
            self.settings.turn_seconds = max(int(turn_cfg["min_turn_seconds"]),
                                             min(int(turn_cfg["max_turn_seconds"]),
                                                 int(turn_seconds)))
        if show_seconds:
            self.settings.show_seconds = max(int(show_cfg["min_show_seconds"]),
                                             min(int(show_cfg["max_show_seconds"]),
                                                 int(show_seconds)))
        beta_event("config", table=self.id, settings=self._settings_dict())

    def pause(self):
        if self.session != "running":
            raise HandError("游戏未在进行")
        self.session = "paused"
        self._cancel_auto()
        # 对局中暂停:停掉行动计时,所有玩家与机器人均禁止操作
        self._cancel_turn_timer()
        self._cancel_street_task()
        beta_event("game_pause", table=self.id)

    async def resume(self):
        if self.session != "paused":
            raise HandError("游戏未暂停")
        self.session = "running"
        beta_event("game_resume", table=self.id)
        if self.hand is None:
            active = self._active_players()
            if len(active) < 2:
                raise HandError("可行动玩家不足 2 人")
            if self.show_deadline > time.time():
                self._start_show_timer()
                self._schedule_next()
                await self.broadcast()
                return
            self.start_hand()
            await self._after_start()
        else:
            if self.hand.state == "betting":
                if getattr(self.hand, "street_pending", False):
                    self._schedule_street_advance()
                else:
                    self._start_turn_timer()
                    await self._maybe_bot_turn()
            elif self.hand.state == "rit":
                await self._maybe_bots_rit()
                if self.hand is not None and self.hand.state == "rit":
                    self._ensure_rit_timer()
            await self.broadcast()

    async def start_game(self):
        if self.session == "running":
            raise HandError("游戏已开始")
        if self.hand is not None:
            raise HandError("本手尚未结束")
        await self.refresh_prev_day()
        if self.session == "waiting":
            self.reseat_auto()
        active = [p for p in self.table.players.values()
                  if p.seat is not None and p.stack > 0 and not p.sitting_out]
        if len(active) < 2:
            raise HandError("至少需要 2 名已买入玩家")
        self.session = "running"
        # 新一轮游戏:道具/表情额度从 0 开始
        self.throw_credits = {p.pid: interactions.initial_credits()
                              for p in self.table.players.values()}
        self.last_credit_pid = None
        beta_event("game_start", table=self.id)
        self.start_hand()
        await self._after_start()

    async def end_game(self) -> dict:
        self.closed = True
        aborted_hand = None
        if self.hand is not None and self.hand.state in ("betting", "rit"):
            hand = self.hand
            aborted_hand = hand.hand_id
            # 对局中随时可终止:当前手牌作废,退还每人本手已投入筹码(盲注/下注)
            for hp in hand.players.values():
                sp = self.table.players.get(hp.pid)
                if sp is not None:
                    sp.stack = hp.stack + hp.committed
            beta_event("hand_abort", table=self.id, hand_id=hand.hand_id,
                       pot=hand.pot_total())
        self._cancel_auto()
        self._cancel_turn_timer()
        self._cancel_rit_timer()
        self._cancel_show_timer()
        self._cancel_street_task()
        self.settle_at = 0.0
        if self.bot_task:
            self.bot_task.cancel()
            self.bot_task = None
        self.bot_task_pid = None
        if self.watchdog_task:
            self.watchdog_task.cancel()
            self.watchdog_task = None
        for pid in list(self.disconnect_tasks):
            self._cancel_disconnect(pid)
        self.disconnect_away.clear()
        self.next_hand_pids.clear()
        self.away.clear()
        self.pending_leave.clear()
        self.throw_credits.clear()
        self.last_credit_pid = None
        self.throw_events = []
        self.hand = None
        rows = self.table.settlement(cash_out=True)
        settlement = [{"pid": pid, **row} for pid, row in rows.items()]
        beta_event("game_end", table=self.id, settlement=settlement,
                   settings=self._settings_dict(),
                   hands=self.table.hand_seq,
                   aborted_hand=aborted_hand)
        conns = list(self.conns.values())
        LOBBY.rooms.pop(self.id, None)
        async with self.broadcast_lock:
            for c in conns:
                try:
                    await c.ws.send_json({
                        "t": "table_closed", "table": self.id,
                        "settlement": settlement,
                    })
                except Exception:                  # noqa: BLE001
                    pass
                c.room = None
                c.pid = None
            self.conns.clear()
        for c in conns:
            await LOBBY.send_lobby(c)
        return {"t": "table_closed", "table": self.id,
                "settlement": settlement}

    async def set_away(self, pid: int, away: bool) -> None:
        p = self.table.players.get(pid)
        if p is None:
            raise HandError("玩家不存在")
        if away:
            self.away.add(pid)
            self.next_hand_pids.discard(pid)
            p.sitting_out = True
            if (self.hand is not None and pid in self.hand.players):
                hp = self.hand.players[pid]
                if (self.hand.state == "rit" and hp.rit_choice is None):
                    self.hand.set_rit(pid, False)
                elif not hp.folded:
                    self.hand.force_fold(pid)
                if self.hand is not None and self.hand.state == "done":
                    await self._finish_hand()
                elif self.hand is not None:
                    await self.after_action()
            beta_event("away", table=self.id, pid=pid, on=True)
        else:
            self._cancel_disconnect(pid)
            self.disconnect_away.discard(pid)
            self.away.discard(pid)
            if p.stack > 0:
                p.sitting_out = False
            self._mark_next_hand(pid)
            beta_event("away", table=self.id, pid=pid, on=False)
        if self.hand is None:
            # 暂离/回座都会改变可开局人数,重新计算下一手
            self._schedule_next()

    def _remove_player(self, pid: int) -> None:
        self._cancel_disconnect(pid)
        self.disconnect_away.discard(pid)
        self.next_hand_pids.discard(pid)
        self.throw_credits.pop(pid, None)
        self.throw_tracker.forget(pid)
        p = self.table.players.get(pid)
        name = p.name if p else ""
        if p is not None:
            try:
                if p.stack > 0:
                    self.table.buyout(pid)       # 离桌自动卖出剩余筹码
            except HandError:
                pass
            if p.seat is not None:
                self.table.seat_owner.pop(p.seat, None)
            self.table.players.pop(pid, None)
        self.away.discard(pid)
        self.pending_leave.discard(pid)
        self.conns.pop(pid, None)
        for k, v in list(self.keys.items()):
            if v == pid:
                self.keys.pop(k, None)
        beta_event("leave_room", table=self.id, pid=pid, name=name)

    async def leave_room(self, conn: Conn) -> None:
        pid = conn.pid
        if pid is None:
            return
        self._cancel_disconnect(pid)
        self.disconnect_away.discard(pid)
        self.next_hand_pids.discard(pid)
        in_hand = self.hand is not None and pid in self.hand.players
        if in_hand:
            hp = self.hand.players[pid]
            if self.hand.state == "rit" and hp.rit_choice is None:
                self.hand.set_rit(pid, False)
            elif not hp.folded:
                self.hand.force_fold(pid)
        if self.conns.get(pid) is conn:
            self.conns.pop(pid, None)
        conn.room = None
        conn.pid = None
        for k, v in list(self.keys.items()):
            if v == pid:
                self.keys.pop(k, None)
        p = self.table.players.get(pid)
        if in_hand:
            # 本手尚未结算,等本手结束后自动卖码并移除座位
            self.pending_leave.add(pid)
            self.away.add(pid)
            if p is not None:
                p.sitting_out = True
            if self.hand is not None and self.hand.state == "done":
                await self._finish_hand()
            elif self.hand is not None:
                await self.after_action()
            else:
                await self.broadcast()
        else:
            self._remove_player(pid)
        await self.broadcast()
        beta_event("leave_room_pending" if in_hand else "leave_room",
                   table=self.id, pid=pid)

    def show_card(self, pid: int, card) -> None:
        now = time.time()
        if not self.last_hole or now > self.show_deadline:
            raise HandError("Show 已结束")
        if pid not in self.last_hole:
            raise HandError("本手未参与")
        card = str(card or "")
        if card not in self.last_hole[pid]:
            raise HandError("无效的牌")
        shown = self.last_shown.setdefault(pid, [])
        if card in shown:
            return
        shown.append(card)
        name = self.table.players[pid].name if pid in self.table.players else str(pid)
        self.last_text_log.append({"t": "action",
                                   "text": f"{name} Show {fmt_card(card)}"})
        hand_id = (self.last_result or {}).get("hand_id", "")
        try:
            _jsonl("shows", {"t": "show", "table": self.id, "hand_id": hand_id,
                             "pid": pid, "name": name, "card": card})
        except Exception:                      # noqa: BLE001
            pass
        beta_event("show_card", table=self.id, pid=pid, card=card)

    async def _stage_chip_change(self, pid: int, kind: str, msg: dict):
        """对局进行中提交买入/卖出,本手结束后执行。"""
        p = self.table.players[pid]
        ent = self.pending_chip.setdefault(pid, {})
        if kind == "buyin":
            amount = int(msg.get("amount") or 0)
            if amount <= 0:
                raise HandError("买入金额需 > 0")
            if amount < self.settings.min_buy:
                raise HandError(f"单次买入不得低于 {self.settings.min_buy}")
            if amount > self.settings.buy_cap:
                raise HandError(
                    f"单次买入不得超过后手上限 {self.settings.buy_cap}")
            staged = int(ent.get("buyin") or 0)
            ent["buyin"] = staged + amount
            ent.pop("applied", None)
            await self.send_notice(pid, "买入已提交,下一手生效", "buyin")
        else:
            hp = self.hand.players[pid]
            amt = msg.get("amount")
            bo = "all" if amt in (None, "") else int(amt)
            if bo != "all" and bo <= 0:
                raise HandError("卖出金额需 > 0")
            if bo != "all" and bo > hp.stack:
                raise HandError("卖出金额超过当前筹码")
            ent["buyout"] = bo
            ent.pop("applied", None)
            self.next_hand_pids.discard(pid)
            await self.send_notice(pid, "卖出已提交,下一手生效", "buyout")

    # ---------- 消息 ----------
    async def handle(self, conn: Conn, msg: dict):
        kind = msg.get("t")
        pid = conn.pid
        is_host = conn.key == self.host_key
        try:
            if self.session == "paused" and kind in ("action", "rit"):
                raise HandError("游戏已暂停")
            if kind in ("buyin", "buyout"):
                p = self.table.players.get(pid)
                if p is None:
                    raise HandError("玩家不存在")
                hp = self.hand.players.get(pid) if self.hand else None
                in_live = (self.hand is not None and hp is not None
                           and self.hand.state in ("betting", "rit"))
                if in_live:
                    await self._stage_chip_change(pid, kind, msg)
                elif kind == "buyin":
                    self.pending_chip.pop(pid, None)
                    amount = int(msg.get("amount") or 0)
                    self.table.buyin(pid, amount)
                    # 买入即视为想入局:清掉断线遗留的轮空标记(主动暂离除外)
                    if pid not in self.away:
                        p.sitting_out = False
                    self._mark_next_hand(pid)
                    beta_event("buyin", table=self.id, pid=pid,
                               name=p.name, amount=amount, stack=p.stack)
                    if self.session == "running" and self.hand is None:
                        self._schedule_next()
                else:
                    self.pending_chip.pop(pid, None)
                    self.next_hand_pids.discard(pid)
                    amt = msg.get("amount")
                    self.table.buyout(pid, None if amt in (None, "") else int(amt))
                    beta_event("buyout", table=self.id, pid=pid,
                               name=p.name,
                               amount=p.total_buyout, stack=p.stack)
            elif kind == "chat":
                p = self.table.players.get(pid)
                if p is None:
                    raise HandError("玩家不存在")
                raw = str(msg.get("text") or "")
                text = "".join(ch for ch in raw if ch >= " " or ch == "\t").strip()[:200]
                if not text:
                    return
                self.chat_seq += 1
                self.chat.append({
                    "id": self.chat_seq, "pid": pid, "name": p.name,
                    "text": text, "ts": time.time(),
                })
                self.chat = self.chat[-50:]
                beta_event("chat", table=self.id, pid=pid, name=p.name)
            elif kind == "action":
                if not self.hand or pid != self.hand.action_on:
                    raise HandError("未轮到你行动")
                self.last_action_at = time.time()
                self.hand.act(pid, msg.get("action"), msg.get("amount"),
                              defer_street=True)
                await self.after_action()
            elif kind == "rit":
                if not self.hand or self.hand.state != "rit":
                    raise HandError("当前无需跑马确认")
                self.hand.set_rit(pid, bool(msg.get("agree")))
                await self.after_action()
            elif kind == "start_game":
                if not is_host:
                    raise HandError("仅房主可开始游戏")
                await self.start_game()
            elif kind == "pause_game":
                if not is_host:
                    raise HandError("仅房主可暂停游戏")
                self.pause()
            elif kind == "resume_game":
                if not is_host:
                    raise HandError("仅房主可继续游戏")
                await self.resume()
            elif kind == "end_game":
                if not is_host:
                    raise HandError("仅房主可结束游戏")
                await self.end_game()
                return
            elif kind == "away":
                await self.set_away(pid, bool(msg.get("on")))
            elif kind == "show_card":
                self.show_card(pid, msg.get("card"))
            elif kind == "config":
                if not is_host:
                    raise HandError("仅房主可改设置")
                self.apply_config(msg.get("bb"), msg.get("buy_cap"),
                                  msg.get("rit_mode"), msg.get("turn_seconds"),
                                  msg.get("show_seconds"))
            elif kind == "seating":
                if not is_host:
                    raise HandError("仅房主可排座")
                if self.session != "waiting" or self.hand is not None:
                    raise HandError("游戏已开始,座次已锁定")
                await self.refresh_prev_day()
                self.reseat_auto()
                beta_event("seating", table=self.id,
                           seats={str(s): p
                                  for s, p in self.table.seat_owner.items()})
            elif kind == "add_bot":
                if not is_host:
                    raise HandError("仅房主可添加机器人")
                self.add_bot()
                if self.session == "running" and self.hand is None:
                    self._schedule_next()
            elif kind == "throw":
                # 表情/道具互动不改变牌局状态:自行广播事件,不再触发整桌 state 回包
                await self.throw_item(conn, msg)
                return
            else:
                raise HandError("未知指令")
            await self.broadcast()
        except HandError as e:
            await self.send_error(pid, str(e))
        except Exception as e:                         # noqa: BLE001
            await self.send_error(pid, f"服务错误:{e}")


class Lobby:
    def __init__(self):
        self.rooms: dict[str, Room] = {}
        self.conns: dict[int, Conn] = {}
        self.seq = 0
        self.broadcast_lock: asyncio.Lock | None = None

    async def connect(self, ws: WebSocket) -> Conn | None:
        cookie = ws.headers.get("cookie", "")
        info = await asyncio.to_thread(_fetch_me, cookie) if cookie else {}
        await ws.accept()
        if not info.get("logged_in"):
            # 牌桌必须使用看板账号,未登录直接拒绝
            try:
                await ws.send_json({"t": "error", "msg": "请先登录 YGEPN 账号"})
                await ws.close(code=4001)
            except Exception:                      # noqa: BLE001
                pass
            return None
        identity = (info.get("identity") or info.get("username", "")).lower()
        name = info.get("username") or identity
        role = info.get("role", "player")
        avatar = info.get("avatar_url", "")
        key = (identity or name or "").lower()
        self.seq += 1
        conn = Conn(ws, self.seq, key, name, identity, role, avatar, cookie)
        self.conns[conn.cid] = conn
        return conn

    def disconnect(self, conn: Conn) -> None:
        self.conns.pop(conn.cid, None)
        room = conn.room
        if room is not None:
            room.leave(conn)
            # 保留牌桌等待房主/玩家重新进入(语言切换、刷新等)
            asyncio.get_event_loop().create_task(room.broadcast())

    def table_list(self) -> list[dict]:
        out = []
        for room in sorted(self.rooms.values(), key=lambda r: r.created_at,
                           reverse=True):
            seated = sum(1 for p in room.table.players.values()
                         if p.seat is not None)
            active = sum(1 for p in room.table.players.values()
                         if p.seat is not None and p.stack > 0 and not p.sitting_out)
            out.append({
                "id": room.id,
                "host": room.host_name,
                "players": seated,
                "active": active,
                "in_hand": bool(room.hand and room.hand.state in ("betting", "rit")),
                "session": room.session,
                "bb": room.settings.bb,
                "sb": room.settings.sb,
                "buy_cap": room.settings.buy_cap,
                "created_at": int(room.created_at),
            })
        return out

    async def send_lobby(self, conn: Conn):
        try:
            await conn.ws.send_json({
                "t": "lobby", "you": conn.key, "name": conn.name,
                "logged_in": bool(conn.identity), "tables": self.table_list(),
            })
        except Exception:                              # noqa: BLE001
            pass

    async def broadcast_lobby(self):
        if self.broadcast_lock is None:
            self.broadcast_lock = asyncio.Lock()
        async with self.broadcast_lock:
            for conn in list(self.conns.values()):
                if conn.room is None:
                    await self.send_lobby(conn)

    async def handle(self, conn: Conn, msg: dict):
        kind = msg.get("t")
        if kind == "list":
            await self.send_lobby(conn)
            return
        if kind == "create":
            if conn.room is not None:
                raise HandError("请先离开当前牌桌")
            tid = _table_id()
            room = Room(tid, conn.key, conn.name or "房主")
            self.rooms[tid] = room
            await room.refresh_prev_day()
            room.join(conn)
            beta_event("lobby_create", table=tid, key=conn.key, name=conn.name)
            await room.broadcast()
            return
        if kind == "join":
            if conn.room is not None:
                raise HandError("请先离开当前牌桌")
            tid = str(msg.get("table") or "").strip()
            room = self.rooms.get(tid)
            if room is None:
                raise HandError("牌桌不存在或已结束")
            await room.refresh_prev_day()
            room.join(conn)
            await room.broadcast()
            return
        if kind == "leave_room":
            room = conn.room
            if room is None:
                raise HandError("尚未加入牌桌")
            await room.leave_room(conn)
            await self.send_lobby(conn)
            return
        if kind == "leave_table":
            room = conn.room
            if room is None:
                raise HandError("尚未加入牌桌")
            room.leave(conn)
            await room.broadcast()
            await self.send_lobby(conn)
            return
        if conn.room is None or conn.pid is None:
            raise HandError("请先在主页选择或创建牌桌")
        await conn.room.handle(conn, msg)


LOBBY = Lobby()


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    try:
        conn = await LOBBY.connect(ws)
    except Exception:                              # noqa: BLE001
        return
    if conn is None:
        return
    await LOBBY.send_lobby(conn)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except Exception:                      # noqa: BLE001
                continue
            try:
                await LOBBY.handle(conn, msg)
            except HandError as e:
                try:
                    await ws.send_json({"t": "error", "msg": str(e)})
                except Exception:                  # noqa: BLE001
                    pass
            except Exception as e:                 # noqa: BLE001
                try:
                    await ws.send_json({"t": "error", "msg": f"服务错误:{e}"})
                except Exception:                  # noqa: BLE001
                    pass
    except WebSocketDisconnect:
        pass
    except Exception:                              # noqa: BLE001
        pass
    finally:
        LOBBY.disconnect(conn)
        await LOBBY.broadcast_lobby()
