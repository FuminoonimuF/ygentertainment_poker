# -*- coding: utf-8 -*-
"""周排行榜与周称号。

存储用 SQLite,默认 ``game/data/<mode>/weekly.db``;
部署时可用 ``YGEPN_WEEKLY_DB`` 指向服务器上已有的库文件
(例如 ``/home/ubuntu/wechat_pokernow/poker_ledger.db``),只新增 ``ygepn_*`` 表。

写入口径:一手牌结算时,赢家 ``wins+1``,所有人 ``hands+1``、``net += 本手盈亏``;
河牌反杀/被反杀、全下次数、最长连胜按手更新。同一 ``hand_id`` 只记一次。

周称号:每周结束后按当周数据结算一次(懒计算,首次读取时落库),
在下一周展示;``赌神/河神/卷王/梭哈狂魔/大冤种/散财童子/锦鲤``。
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
  river_wins   INTEGER NOT NULL DEFAULT 0,
  river_losses INTEGER NOT NULL DEFAULT 0,
  allins       INTEGER NOT NULL DEFAULT 0,
  best_streak  INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (week, name)
);
CREATE TABLE IF NOT EXISTS ygepn_hand_log (
  hand_id     TEXT PRIMARY KEY,
  week        TEXT NOT NULL,
  table_id    TEXT,
  finished_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ygepn_titles (
  week       TEXT NOT NULL,
  title      TEXT NOT NULL,
  name       TEXT NOT NULL,
  value      INTEGER NOT NULL,
  detail     TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (week, title)
);
CREATE TABLE IF NOT EXISTS ygepn_prefs (
  name       TEXT PRIMARY KEY,
  show_title INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ygepn_weekly_week ON ygepn_weekly(week, net DESC);
"""

# key, 展示名, 统计列, 取值方向, 说明模板
TITLES = (
    ("god", "赌神", "net", "max", "本周盈利 {v}"),
    ("river", "河神", "river_wins", "max", "河牌反杀 {v} 次"),
    ("grind", "卷王", "hands", "max", "打了 {v} 手"),
    ("allin", "梭哈狂魔", "allins", "max", "全下 {v} 次"),
    ("victim", "大冤种", "river_losses", "max", "被河杀 {v} 次"),
    ("burn", "散财童子", "net", "min", "本周亏损 {v}"),
    ("lucky", "锦鲤", "best_streak", "max", "最长连胜 {v}"),
)

_NEW_COLUMNS = (
    ("river_wins", "INTEGER NOT NULL DEFAULT 0"),
    ("river_losses", "INTEGER NOT NULL DEFAULT 0"),
    ("allins", "INTEGER NOT NULL DEFAULT 0"),
    ("best_streak", "INTEGER NOT NULL DEFAULT 0"),
)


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
        cols = {r[1] for r in conn.execute("PRAGMA table_info(ygepn_weekly)")}
        for name, decl in _NEW_COLUMNS:
            if name not in cols:
                conn.execute(f"ALTER TABLE ygepn_weekly ADD COLUMN {name} {decl}")


def _clean_name(name, pid) -> str:
    text = str(name or "").strip()
    return text[:24] if text else f"玩家{pid}"


def record_hand(hand_id: str, table_id: str, players, pot: int = 0,
                when: _dt.datetime | None = None) -> bool:
    """记一手牌;返回 True 表示本次真的写入了(重复 hand_id 返回 False)。

    ``players``: [{"name", "net", "win", "river_win", "river_loss", "allin",
                   "streak"}]。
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
            river_win = 1 if p.get("river_win") else 0
            river_loss = 1 if p.get("river_loss") else 0
            allin = 1 if p.get("allin") else 0
            streak = max(0, int(p.get("streak") or 0))
            conn.execute(
                "INSERT INTO ygepn_weekly(week, name, hands, wins, net, best_pot,"
                " river_wins, river_losses, allins, best_streak, updated_at)"
                " VALUES(?,?,1,?,?,?,?,?,?,?,?)"
                " ON CONFLICT(week, name) DO UPDATE SET"
                "   hands = hands + 1,"
                "   wins  = wins + excluded.wins,"
                "   net   = net + excluded.net,"
                "   best_pot = MAX(best_pot, excluded.best_pot),"
                "   river_wins = river_wins + excluded.river_wins,"
                "   river_losses = river_losses + excluded.river_losses,"
                "   allins = allins + excluded.allins,"
                "   best_streak = MAX(best_streak, excluded.best_streak),"
                "   updated_at = excluded.updated_at",
                (key, name, win, net, pot, river_win, river_loss, allin,
                 streak, stamp))
    return True


def _week_rows(conn, key: str) -> list[dict]:
    cur = conn.execute(
        "SELECT name, hands, wins, net, best_pot, river_wins, river_losses,"
        " allins, best_streak FROM ygepn_weekly WHERE week = ?", (key,))
    keys = ("name", "hands", "wins", "net", "best_pot", "river_wins",
            "river_losses", "allins", "best_streak")
    return [dict(zip(keys, r)) for r in cur.fetchall()]


def compute_titles(week: str) -> list[dict]:
    """结算某一周的称号(幂等):写入 ygepn_titles 并返回。"""
    current = week_key()
    if week >= current:
        return []
    ensure_db()
    stamp = _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with _connect() as conn:
        existing = conn.execute(
            "SELECT title, name, value, detail FROM ygepn_titles WHERE week = ?",
            (week,)).fetchall()
        if existing:
            label_to_key = {label: k for k, label, _, _, _ in TITLES}
            order = {label: i for i, (_, label, _, _, _) in enumerate(TITLES)}
            return [
                {"key": label_to_key.get(t, ""), "title": t, "name": n,
                 "value": v, "detail": d}
                for t, n, v, d in sorted(existing, key=lambda x: order.get(x[0], 99))
            ]
        rows = _week_rows(conn, week)
        if not rows:
            return []
        out = []
        for key, label, col, mode, tpl in TITLES:
            best = None
            for r in rows:
                v = int(r.get(col) or 0)
                if mode == "max" and v <= 0:
                    continue
                if mode == "min" and v >= 0:
                    continue
                if best is None:
                    best = (v, r)
                    continue
                bv = best[0]
                if (mode == "max" and v > bv) or (mode == "min" and v < bv):
                    best = (v, r)
                elif v == bv:
                    # 并列:手数多者优先,再比盈利
                    if (r["hands"], r["net"]) > (best[1]["hands"], best[1]["net"]):
                        best = (v, r)
            if best is None:
                continue
            value, row = best
            detail = tpl.format(v=f"{value:+,}" if col == "net" else f"{value:,}")
            out.append({"key": key, "title": label, "name": row["name"],
                        "value": value, "detail": detail})
            conn.execute(
                "INSERT OR REPLACE INTO ygepn_titles(week, title, name, value,"
                " detail, updated_at) VALUES(?,?,?,?,?,?)",
                (week, label, row["name"], value, detail, stamp))
    return out


def titles_for(week: str) -> list[dict]:
    return compute_titles(week)


def prefs_map() -> dict[str, bool]:
    """称号展示偏好:默认展示。"""
    ensure_db()
    with _connect() as conn:
        return {name: bool(v) for name, v in
                conn.execute("SELECT name, show_title FROM ygepn_prefs")}


def title_counts() -> dict[tuple[str, str], int]:
    """(称号, 昵称) -> 历史当选次数。"""
    ensure_db()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT title, name, COUNT(*) FROM ygepn_titles GROUP BY title, name")
        return {(t, n): int(c) for t, n, c in rows}


def get_pref(name: str) -> bool:
    return prefs_map().get(str(name or ""), True)


def set_pref(name: str, show: bool) -> None:
    name = _clean_name(name, "")
    stamp = _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ensure_db()
    with _connect() as conn:
        conn.execute(
            "INSERT INTO ygepn_prefs(name, show_title, updated_at) VALUES(?,?,?)"
            " ON CONFLICT(name) DO UPDATE SET show_title = excluded.show_title,"
            " updated_at = excluded.updated_at",
            (name, 1 if show else 0, stamp))


def last_week_titles() -> list[dict]:
    """当前展示周期(上周)的称号。"""
    return compute_titles(shift_week(week_key(), -1))


def leaderboard(week: str = "cur", limit: int = 20) -> dict:
    """取某周榜单,附当周称号(未结束的周显示上周称号)。"""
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
        rows = _week_rows(conn, key)
        rows.sort(key=lambda r: (-r["net"], -r["wins"], -r["hands"]))
        rows = rows[:limit]
    is_current = key == current
    week_titles = last_week_titles() if is_current else titles_for(key)
    counts = title_counts()
    for t in week_titles:
        t["won_times"] = counts.get((t["title"], t["name"]), 1)
    by_name: dict[str, list[str]] = {}
    for t in week_titles:
        by_name.setdefault(t["name"], []).append(t["title"])
    out_rows = []
    for i, r in enumerate(rows):
        item = {"rank": i + 1, "name": r["name"], "hands": r["hands"],
                "wins": r["wins"], "net": r["net"], "best_pot": r["best_pot"]}
        if not is_current and r["name"] in by_name:
            item["titles"] = by_name[r["name"]]
        out_rows.append(item)
    return {
        "week": key,
        "current": is_current,
        "rows": out_rows,
        "titles": week_titles,
        "titles_week": shift_week(current, -1) if is_current else key,
    }
