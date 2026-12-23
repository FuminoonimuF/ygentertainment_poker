# -*- coding: utf-8 -*-
"""SQLite 数据库 schema 与读写辅助。

数据库文件默认 poker_ledger.db,与旧版 server.py / csv2sqlite.py 共用。
新增表(不影响旧表 player_records):
  games              每局元信息
  ledger_records     每次买入/离桌的账本明细(带 gid)
  hands              每手牌局信息
  hand_players       每手牌每个玩家的投入/收益/HUD 事件
  game_player_stats  每局每人的聚合技术指标
  player_career      跨局生涯累计(长期技术数据)
  profile_history    每局结束后的玩家形象快照(长期演进)
  ai_reviews         每局一次的 Claude AI 复盘(点击即锁定,内容入库)
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
from datetime import datetime, timedelta, timezone

DEFAULT_DB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "poker_ledger.db")

TZ8 = timezone(timedelta(hours=8))

SCHEMA = """
CREATE TABLE IF NOT EXISTS games(
  gid            TEXT PRIMARY KEY,
  url            TEXT,
  game_date      TEXT,             -- YYYY-MM-DD (UTC+8)
  started_at     TEXT,
  ended_at       TEXT,
  total_hands    INTEGER DEFAULT 0,
  has_hand_logs  INTEGER DEFAULT 0,-- 是否抓到每手日志
  total_buyin    REAL DEFAULT 0,
  total_net      REAL DEFAULT 0,
  blinds         TEXT,
  source         TEXT,             -- fetch / local_csv
  imported_at    TEXT
);

CREATE TABLE IF NOT EXISTS ledger_records(
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  gid              TEXT,
  player_id        TEXT,
  player_nickname  TEXT,
  session_start_at TEXT,
  session_end_at   TEXT,
  buy_in           REAL,
  buy_out          REAL,
  stack            REAL,
  net              REAL,
  imported_at      TEXT,
  UNIQUE(gid, player_id, session_start_at)
);

CREATE TABLE IF NOT EXISTS hands(
  gid          TEXT,
  hand_number  INTEGER,
  hand_id      TEXT,
  started_at   TEXT,
  bb           REAL,
  pot          REAL,
  n_players    INTEGER,
  board        TEXT,
  dur_s        REAL,
  winners_json TEXT,
  showdown_json TEXT,
  luck_json    TEXT,               -- 赢家全下时刻赢率(狗运局判定)
  PRIMARY KEY(gid, hand_number)
);

CREATE TABLE IF NOT EXISTS hand_players(
  gid          TEXT,
  hand_number  INTEGER,
  player_id    TEXT,
  nick         TEXT,
  invested     REAL,
  collected    REAL,
  net          REAL,
  vpip         INTEGER,
  pfr          INTEGER,
  threebet     INTEGER,
  threebet_opp INTEGER,
  saw_flop     INTEGER,
  wtsd         INTEGER,
  wsd          INTEGER,
  cbet         INTEGER,
  cbet_opp     INTEGER,
  pf_bets      INTEGER,
  pf_raises    INTEGER,
  pf_calls     INTEGER,
  folds        INTEGER,
  allin        INTEGER,
  cards        TEXT,
  PRIMARY KEY(gid, hand_number, player_id)
);

CREATE TABLE IF NOT EXISTS player_day_stats(
  identity     TEXT,
  game_date    TEXT,               -- 当日(UTC+8)
  games        INTEGER,            -- 当日局数
  hands        INTEGER,
  vpip         INTEGER,
  pfr          INTEGER,
  threebet     INTEGER,
  threebet_opp INTEGER,
  saw_flop     INTEGER,
  wtsd         INTEGER,
  wsd          INTEGER,
  cbet         INTEGER,
  cbet_opp     INTEGER,
  pf_bets      INTEGER,
  pf_raises    INTEGER,
  pf_calls     INTEGER,
  folds        INTEGER,
  net_ledger   REAL,
  buyin        REAL,
  rebuys       INTEGER,
  vpip_pct     REAL,
  pfr_pct      REAL,
  threebet_pct REAL,
  af           REAL,
  cbet_pct     REAL,
  wtsd_pct     REAL,
  wsd_pct      REAL,
  bb100        REAL,
  image        TEXT,               -- 当日形象
  PRIMARY KEY(identity, game_date)
);

CREATE TABLE IF NOT EXISTS player_aliases(
  player_id    TEXT PRIMARY KEY,
  identity     TEXT,               -- 归一化身份 = lower(nick)
  nick         TEXT
);

CREATE TABLE IF NOT EXISTS game_player_stats(
  gid          TEXT,
  player_id    TEXT,
  identity     TEXT,
  nick         TEXT,
  game_date    TEXT,
  hands        INTEGER,
  vpip         INTEGER,
  pfr          INTEGER,
  threebet     INTEGER,
  threebet_opp INTEGER,
  saw_flop     INTEGER,
  wtsd         INTEGER,
  wsd          INTEGER,
  cbet         INTEGER,
  cbet_opp     INTEGER,
  pf_bets      INTEGER,
  pf_raises    INTEGER,
  pf_calls     INTEGER,
  folds        INTEGER,
  net_ledger   REAL,
  net_hands    REAL,
  buyin        REAL,
  rebuys       INTEGER,
  vpip_pct     REAL,
  pfr_pct      REAL,
  threebet_pct REAL,
  af           REAL,
  cbet_pct     REAL,
  wtsd_pct     REAL,
  wsd_pct      REAL,
  bb100        REAL,
  image        TEXT,
  PRIMARY KEY(gid, player_id)
);

CREATE TABLE IF NOT EXISTS player_career(
  identity     TEXT PRIMARY KEY,   -- 归一化身份 = lower(nick)
  nick         TEXT,
  ids          TEXT,               -- JSON list of raw player_id
  aliases      TEXT,               -- JSON list of 昵称
  games        INTEGER DEFAULT 0,
  hands        INTEGER DEFAULT 0,
  vpip         INTEGER DEFAULT 0,
  pfr          INTEGER DEFAULT 0,
  threebet     INTEGER DEFAULT 0,
  threebet_opp INTEGER DEFAULT 0,
  saw_flop     INTEGER DEFAULT 0,
  wtsd         INTEGER DEFAULT 0,
  wsd          INTEGER DEFAULT 0,
  cbet         INTEGER DEFAULT 0,
  cbet_opp     INTEGER DEFAULT 0,
  pf_bets      INTEGER DEFAULT 0,
  pf_raises    INTEGER DEFAULT 0,
  pf_calls     INTEGER DEFAULT 0,
  folds        INTEGER DEFAULT 0,
  net_ledger   REAL DEFAULT 0,
  buyin        REAL DEFAULT 0,
  rebuys       INTEGER DEFAULT 0,
  first_seen   TEXT,
  last_seen    TEXT,
  updated_at   TEXT
);

CREATE TABLE IF NOT EXISTS profile_history(
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  identity     TEXT,
  player_id    TEXT,
  nick         TEXT,
  gid          TEXT,
  game_date    TEXT,
  image        TEXT,               -- 形象标签,如 紧凶(TAG)
  style_json   TEXT,               -- 细分风格 JSON
  vpip_pct     REAL,
  pfr_pct      REAL,
  threebet_pct REAL,
  af           REAL,
  cbet_pct     REAL,
  wtsd_pct     REAL,
  wsd_pct      REAL,
  bb100        REAL,
  net          REAL,
  hands        INTEGER,
  summary      TEXT,
  UNIQUE(identity, gid)
);

CREATE TABLE IF NOT EXISTS player_rank(
  identity     TEXT PRIMARY KEY,
  nick         TEXT,
  score        REAL,               -- PNPP v1.1 = 经验PP + 技术PP
  games_ranked INTEGER DEFAULT 0,  -- 已计分局数(仅有日志的局)
  hands_ranked INTEGER,            -- 已计分手数(展示用)
  provisional  INTEGER DEFAULT 1,  -- 局数不足,暂定分
  peak         REAL,               -- 历史最高分
  trend        REAL,               -- 近 5 局分数变化
  adj_bb100    REAL,               -- 运气调整后 bb/100(展示列,不进分)
  bb100        REAL,               -- 原始 bb/100(展示列,不进分)
  exp_pp       REAL,               -- 经验 PP(按局阶梯)
  tech_pp      REAL,               -- 技术 PP(Σ 每局 GQ×折扣/加成)
  comp_json    TEXT,               -- 六组件/四因子局均值 + 全下权益(JSON)
  updated_at   TEXT
);

CREATE TABLE IF NOT EXISTS rank_history(
  identity     TEXT,
  gid          TEXT,
  game_date    TEXT,
  score        REAL,               -- 截至本局的滚动 PNPP(最佳50场加权)
  hands        INTEGER,
  net_bb       REAL,               -- 该局原始净盈亏(bb),稳定性=局胜率用
  gain         REAL,               -- 本局单场 PNPP(经验PP+技术PP,加权前)
  PRIMARY KEY(identity, gid)
);

CREATE TABLE IF NOT EXISTS users(
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT UNIQUE NOT NULL,
  role       TEXT NOT NULL DEFAULT 'player', -- admin / player
  salt       TEXT,
  pass_hash  TEXT,
  identity   TEXT,               -- 关联的玩家归一化身份(lower(nick))
  signature  TEXT DEFAULT '',    -- 个性签名
  avatar     TEXT DEFAULT '',    -- webui/avatars/ 下的文件名
  avatar_crop TEXT DEFAULT '',   -- 头像裁剪 JSON {zoom,dx,dy}(CSS 变换,GIF 保动画)
  created_at TEXT,
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS ai_reviews(
  gid          TEXT PRIMARY KEY,
  status       TEXT,               -- running / done / failed
  model        TEXT,               -- 实际使用的模型
  markdown     TEXT,               -- AI 复盘全文(Markdown)
  advice_json  TEXT,               -- 每人针对性建议 {nick: [建议...]}
  error        TEXT,
  requested_at TEXT,               -- 首次点击时间(点击即入库,全局仅分析一次)
  finished_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_ledger_pid   ON ledger_records(player_id);
CREATE INDEX IF NOT EXISTS idx_ledger_gid   ON ledger_records(gid);
CREATE INDEX IF NOT EXISTS idx_hp_pid       ON hand_players(player_id);
CREATE INDEX IF NOT EXISTS idx_gps_date     ON game_player_stats(game_date);
CREATE INDEX IF NOT EXISTS idx_gps_ident    ON game_player_stats(identity);
CREATE INDEX IF NOT EXISTS idx_day_ident    ON player_day_stats(identity, game_date);
CREATE INDEX IF NOT EXISTS idx_prof_ident   ON profile_history(identity, game_date);
CREATE INDEX IF NOT EXISTS idx_alias_ident  ON player_aliases(identity);
"""

SCHEMA_VERSION = 2

# pipeline 拥有(可安全重建)的表;旧表 player_records 不在其中
_PIPELINE_TABLES = [
    "games", "ledger_records", "hands", "hand_players",
    "game_player_stats", "player_career", "profile_history", "player_aliases",
]

# 旧表(server.py / 微信公众号使用),pipeline 会在导入后同步重建
LEGACY_SCHEMA = """
CREATE TABLE IF NOT EXISTS player_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player TEXT NOT NULL,
    session_start_at TEXT,
    session_end_at TEXT,
    buyin INTEGER NOT NULL,
    stack INTEGER NOT NULL,
    net INTEGER NOT NULL,
    datetime TEXT NOT NULL
);
"""


def connect(db_path: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path or DEFAULT_DB)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db(db_path: str | None = None) -> sqlite3.Connection:
    conn = connect(db_path)
    ver = conn.execute("PRAGMA user_version").fetchone()[0]
    if ver < SCHEMA_VERSION:
        # 旧版/无版本 pipeline 表:全部可由源数据(CSV/缓存)重建,直接删除重建
        for t in _PIPELINE_TABLES:
            conn.execute(f"DROP TABLE IF EXISTS {t}")
        conn.commit()
    # player_rank 为纯派生数据、每次入库全量重算;v1.1 前的旧列
    # (score_raw/score_nodog)不再读写,缺新列时由下方增量加列补齐
    # rank_history 同理:缺 net_bb / gain 列(旧结构)时删表重建,重算即恢复
    rh_cols = {r[1] for r in conn.execute("PRAGMA table_info(rank_history)")}
    if rh_cols and not {"net_bb", "gain"} <= rh_cols:
        conn.execute("DROP TABLE rank_history")
    conn.executescript(SCHEMA)
    conn.executescript(LEGACY_SCHEMA)
    # 增量加列:不升 SCHEMA_VERSION(升版本会 drop 重建 pipeline 表),
    # 老库就地补列,新库由 SCHEMA 自带
    for tbl, col, ctype in (("hands", "luck_json", "TEXT"),
                            ("users", "avatar_crop", "TEXT"),
                            ("player_rank", "games_ranked", "INTEGER"),
                            ("player_rank", "exp_pp", "REAL"),
                            ("player_rank", "tech_pp", "REAL"),
                            ("player_rank", "comp_json", "TEXT")):
        try:
            conn.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {ctype}")
        except sqlite3.OperationalError:
            pass   # 列已存在
    if ver != SCHEMA_VERSION:
        conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
    conn.commit()
    return conn


# 昵称末尾的「序号后缀」:可带任意空白(如 "Rainbow 1"、"Rainbow2"、
# "Rainbow 01"、中文空格 "毛豆 2"),但必须至少有一位数字;
# 纯数字昵称(如 "007")去后缀后为空,保留原名,避免误伤
_RE_TRAILING_SEQ = re.compile(r"\s*\d+$")


def display_nick(nick: str) -> str:
    """显示名:去掉昵称末尾的数字序号后缀(含空格分隔,YG1 / YG 1 → YG)。

    玩家掉线/重复加入时平台不允许同名上桌,常被迫在昵称后加数字
    (YG→YG1、Rainbow→Rainbow 1 / Rainbow2),实为同一人:
    展示与归一化统一以去后缀的原名为准;全数字昵称(去后缀为空)保留原样。
    """
    raw = (nick or "").strip().strip('"')
    base = _RE_TRAILING_SEQ.sub("", raw).strip()
    return base or raw


def identity_of(nick: str, pid: str = "") -> str:
    """归一化玩家身份:昵称去尾部数字后缀再小写;无昵称时回退 player_id。"""
    n = display_nick(nick).lower()
    return n or (pid or "").strip()


def utc_to_tz8(ts: str | None) -> str:
    """'2026-04-29T12:53:13.735Z' → '2026-04-29 20:53:13' (UTC+8)。"""
    if not ts:
        return ""
    ts = ts.strip().replace("T", " ").replace("Z", "")
    try:
        dt = datetime.fromisoformat(ts.split(".")[0])
        dt = dt.replace(tzinfo=timezone.utc).astimezone(TZ8)
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    except ValueError:
        return ts


def game_date_of(session_start: str) -> str:
    """从 ledger 的 session_start_at(UTC)推出 UTC+8 的对局日期。"""
    tz8 = utc_to_tz8(session_start)
    return tz8[:10] if tz8 else ""


def now_str() -> str:
    return datetime.now(TZ8).strftime("%Y-%m-%d %H:%M:%S")


def upsert(conn: sqlite3.Connection, table: str, row: dict,
           conflict_cols: list[str]) -> None:
    cols = list(row.keys())
    placeholders = ",".join("?" * len(cols))
    updates = ",".join(f"{c}=excluded.{c}" for c in cols if c not in conflict_cols)
    sql = (f"INSERT INTO {table} ({','.join(cols)}) VALUES ({placeholders}) "
           f"ON CONFLICT({','.join(conflict_cols)}) DO UPDATE SET {updates}")
    conn.execute(sql, [row[c] for c in cols])


def sync_legacy_player_records(conn: sqlite3.Connection) -> int:
    """用 ledger_records 全量重建旧表 player_records,兼容 server.py。

    datetime 使用 UTC+8 的进场时间,使 /today、K线按天统计仍然正确。
    """
    rows = conn.execute(
        "SELECT player_nickname, session_start_at, session_end_at, buy_in, stack, net "
        "FROM ledger_records ORDER BY session_start_at").fetchall()
    conn.execute("DELETE FROM player_records")
    conn.execute("DELETE FROM sqlite_sequence WHERE name='player_records'")
    data = []
    for r in rows:
        nick = (r["player_nickname"] or "").strip().strip('"')
        if nick == "Rainbow":
            nick = "rainbow"
        start = utc_to_tz8(r["session_start_at"])
        end = utc_to_tz8(r["session_end_at"])
        buyin = int(float(r["buy_in"] or 0))
        net = int(float(r["net"] or 0))
        stack = int(float(r["stack"] or 0))
        if stack == 0 and buyin + net != 0:
            stack = buyin + net   # 修复中途离场 stack 缺失
        data.append((nick, start, end, buyin, stack, net, start or now_str()))
    conn.executemany(
        "INSERT INTO player_records (player, session_start_at, session_end_at, "
        "buyin, stack, net, datetime) VALUES (?,?,?,?,?,?,?)", data)
    conn.commit()
    return len(data)


def jdump(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)
