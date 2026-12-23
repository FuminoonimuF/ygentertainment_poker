# -*- coding: utf-8 -*-
"""周排行榜:按 ISO 周统计每位玩家的手数、胜场与盈亏。

存储用 SQLite,默认放在 ``game/data/<mode>/weekly.db``;
部署时可用 ``YGEPN_WEEKLY_DB`` 指向服务器上已有的库文件
(例如 ``/home/ubuntu/wechat_pokernow/poker_ledger.db``),只新增 ``ygepn_*`` 表。

写入口径:一手牌结算时,赢家 ``win+1``,所有人 ``hands+1``、``net += 本手盈亏``。
同一 ``hand_id`` 只记一次(断线重连/重放不会重复计数)。
"""
from __future__ import annotations

import datetime as _dt
import logging
import os
import sqlite3

from game import data_paths

log = logging.getLogger(__name__)

DB_PATH = os.environ.get("YGEPN_WEEKLY_DB") or os.path.join(
    data_paths.DATA_DIR, "weekly.db")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS ygepn_weekly (
  week       TEXT NOT NULL,
  name       TEXT NOT NULL,
  hands      INTEGER NOT NULL DEFAULT 0,
  wins       INTEGER NOT NULL DEFAULT 0,
  net        INTEGER NOT NULL DEFAULT 0,
  best_pot   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (week, name)
);
CREATE TABLE IF NOT EXISTS ygepn_hand_log (
  hand_id     TEXT PRIMARY KEY,
  week        TEXT NOT NULL,
  table_id    TEXT,
  finished_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ygepn_weekly_week ON ygepn_weekly(week, net DESC);
"""


def week_key(when: _dt.datetime | None = None) -> str:
    """ISO 周标签,例如 2026-W52。"""
    d = when or _dt.datetime.now()
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"


def shift_week(key: str, delta: int) -> str:
    """把 2026-W52 前后移动若干周。"""
    y, w = key.split("-W")
    base = _dt.date.fromisocalendar(int(y), int(w), 1)
    return week_key(_dt.datetime.combine(base + _dt.timedelta(days=7 * delta),
                                         _dt.time()))


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def ensure_db() -> None:
    os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)
    with _connect() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(_SCHEMA)


def _clean_name(name, pid) -> str:
    text = str(name or "").strip()
    return text[:24] if text else f"玩家{pid}"


def record_hand(hand_id: str, table_id: str, players, pot: int = 0,
                when: _dt.datetime | None = None) -> bool:
    """记一手牌;返回 True 表示本次真的写入了(重复 hand_id 返回 False)。

    ``players``: [{"name": str, "net": int, "win": bool}]。
    """
    if not hand_id or not players:
        return False
    now = when or _dt.datetime.now()
    key = week_key(now)
    stamp = now.strftime("%Y-%m-%d %H:%M:%S")
    pot = max(0, int(pot or 0))
    ensure_db()
    with _connect() as conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO ygepn_hand_log(hand_id, week, table_id, finished_at)"
            " VALUES(?,?,?,?)", (str(hand_id), key, str(table_id or ""), stamp))
        if cur.rowcount == 0:
            return False
        for p in players:
            name = _clean_name(p.get("name"), p.get("pid"))
            net = int(p.get("net") or 0)
            win = 1 if p.get("win") else 0
            conn.execute(
                "INSERT INTO ygepn_weekly(week, name, hands, wins, net, best_pot, updated_at)"
                " VALUES(?,?,1,?,?,?,?)"
                " ON CONFLICT(week, name) DO UPDATE SET"
                "   hands = hands + 1,"
                "   wins  = wins + excluded.wins,"
                "   net   = net + excluded.net,"
                "   best_pot = MAX(best_pot, excluded.best_pot),"
                "   updated_at = excluded.updated_at",
                (key, name, win, net, pot, stamp))
    return True


def leaderboard(week: str = "cur", limit: int = 20) -> dict:
    """取某周榜单。week: cur / last / 2026-W52。"""
    current = week_key()
    if week in ("", "cur", "current"):
        key = current
    elif week in ("last", "prev"):
        key = shift_week(current, -1)
    else:
        key = week
    limit = max(1, min(100, int(limit or 20)))
    ensure_db()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT name, hands, wins, net, best_pot FROM ygepn_weekly"
            " WHERE week = ? ORDER BY net DESC, wins DESC, hands DESC LIMIT ?",
            (key, limit)).fetchall()
    return {
        "week": key,
        "current": key == current,
        "rows": [{"rank": i + 1, "name": r[0], "hands": r[1], "wins": r[2],
                  "net": r[3], "best_pot": r[4]} for i, r in enumerate(rows)],
    }
