# -*- coding: utf-8 -*-
"""数据入库:ledger / 手牌解析结果 → SQLite,并维护生涯与形象快照。

玩家身份:PokerNow 的 player_id 每局可能不同(游客账号),
以「昵称小写」作为归一化身份(identity)做长期聚合,
player_aliases 表记录 raw id → identity 的映射。
"""
from __future__ import annotations

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import pokernow_stats as ps  # noqa: E402

from . import db, profiles  # noqa: E402


def _ledger_agg(ledger_rows: list[dict]) -> dict:
    """按归一化身份(昵称小写)汇总 ledger:net/buyin/rebuys/nick/时间/pids。

    同名玩家在一局里可能有多个平台 ID(掉线重进/重新入座会分配新游客 ID),
    这里直接合并成一行,榜单不再分开列。
    返回 {identity: {..., "pids": [raw player_id, ...]}}。
    """
    agg = {}
    for r in ledger_rows:
        pid = (r.get("player_id") or "").strip()
        if not pid:
            continue
        nick = (r.get("player_nickname") or "").strip().strip('"')
        ident = db.identity_of(nick, pid)
        dn = db.display_nick(nick) or ident   # YG1 → YG(去重进改名后缀)
        a = agg.setdefault(ident, {
            "nick": dn, "pids": [], "net": 0.0, "buyin": 0.0,
            "rebuys": 0, "first": "", "last": "", "end": "", "identity": ident,
        })
        if pid not in a["pids"]:
            a["pids"].append(pid)
        a["net"] += float(r.get("net") or 0)
        a["buyin"] += float(r.get("buy_in") or 0)
        a["rebuys"] += 1
        if nick:
            a["nick"] = dn
        s = r.get("session_start_at", "")
        if s:
            a["first"] = min(a["first"] or s, s)
            a["last"] = max(a["last"] or s, s)
        e = r.get("session_end_at", "")
        if e:
            a["end"] = max(a["end"], e)
    return agg


_HUD_KEYS = ("hands", "vpip", "pfr", "threebet", "threebet_opp", "saw_flop",
             "wtsd", "wsd", "cbet", "cbet_opp", "pf_bets", "pf_raises",
             "pf_calls", "folds", "net", "bb_sum", "bb_hands")


def _merge_hud_by_identity(agg: dict, pid2ident: dict) -> dict:
    """把按 player_id 聚合的手牌 HUD 数据合并到归一化身份(同名合并)。"""
    out: dict[str, dict] = {}
    for pid, a in agg.items():
        ident = pid2ident.get(pid) or db.identity_of(a.get("nick", ""), pid)
        m = out.get(ident)
        if m is None:
            m = out[ident] = {"nick": a.get("nick") or ident,
                              **{k: 0 for k in _HUD_KEYS}}
        if a.get("nick"):
            m["nick"] = a["nick"]
        for k in _HUD_KEYS:
            m[k] += a.get(k) or 0
    return out


def ingest_game(conn, gid: str, ledger_rows: list[dict], *,
                hands=None, hr_list=None, admin_adjs=None,
                source: str = "fetch") -> dict:
    """把一局数据写入 DB。返回该局摘要 dict。"""
    lagg = _ledger_agg(ledger_rows)
    now = db.now_str()

    # --- 对局日期/时间 ---
    if hands:
        started = hands[0]["start"]
        game_date = started[:10]
    else:
        starts = sorted(v["first"] for v in lagg.values() if v["first"])
        started = db.utc_to_tz8(starts[0]) if starts else now
        game_date = started[:10]
    ends = [db.utc_to_tz8(v["end"]) for v in lagg.values() if v["end"]]
    ended = max(ends) if ends else (hands[-1]["start"] if hands else "")

    total_buyin = sum(v["buyin"] for v in lagg.values())
    total_net = sum(v["net"] for v in lagg.values())
    bbs = sorted({h["bb"] for h in hands if h.get("bb")}) if hands else []

    db.upsert(conn, "games", {
        "gid": gid,
        "url": f"https://www.pokernow.com/games/{gid}",
        "game_date": game_date,
        "started_at": started,
        "ended_at": ended,
        "total_hands": len(hands) if hands else 0,
        "has_hand_logs": 1 if hands else 0,
        "total_buyin": round(total_buyin, 2),
        "total_net": round(total_net, 2),
        "blinds": (f"BB分布 {bbs}" if bbs else ""),
        "source": source,
        "imported_at": now,
    }, ["gid"])

    # --- ledger 明细 + 身份映射 ---
    for r in ledger_rows:
        pid = (r.get("player_id") or "").strip()
        if not pid:
            continue
        nick = (r.get("player_nickname") or "").strip().strip('"')
        db.upsert(conn, "ledger_records", {
            "gid": gid,
            "player_id": pid,
            "player_nickname": nick,
            "session_start_at": (r.get("session_start_at") or "").strip(),
            "session_end_at": (r.get("session_end_at") or "").strip(),
            "buy_in": float(r.get("buy_in") or 0),
            "buy_out": float(r.get("buy_out") or 0) if (r.get("buy_out") or "").strip() else None,
            "stack": float(r.get("stack") or 0) if (r.get("stack") or "").strip() else None,
            "net": float(r.get("net") or 0),
            "imported_at": now,
        }, ["gid", "player_id", "session_start_at"])
        db.upsert(conn, "player_aliases", {
            "player_id": pid,
            "identity": db.identity_of(nick, pid),
            "nick": nick,
        }, ["player_id"])

    # --- HUD 聚合(有手牌日志时):按 player_id 聚合后合并到归一化身份 ---
    pid2ident = {pid: ident for ident, la in lagg.items()
                 for pid in la["pids"]}
    agg = _merge_hud_by_identity(ps.aggregate(hr_list), pid2ident) \
        if hr_list else {}

    # --- 手牌明细 ---
    if hands:
        conn.execute("DELETE FROM hands WHERE gid=?", (gid,))
        conn.execute("DELETE FROM hand_players WHERE gid=?", (gid,))
        for h in hands:
            conn.execute(
                "INSERT INTO hands (gid, hand_number, hand_id, started_at, bb, pot, "
                "n_players, board, dur_s, winners_json, showdown_json, luck_json) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (gid, h["n"], h["hand_id"], h["start"], h["bb"], h["pot"],
                 h["n_players"], h["board"], h["dur_s"],
                 db.jdump(h["winners"]), db.jdump(h["showdown"]),
                 db.jdump(h.get("luck") or [])))
            hp_rows = []
            for pid, rec in h["players"].items():
                hp_rows.append((
                    gid, h["n"], pid, rec["nick"],
                    rec["invested"], rec["collected"], rec["net"],
                    int(rec["vpip"]), int(rec["pfr"]),
                    int(rec["threebet"]), int(rec["threebet_opp"]),
                    int(rec["saw_flop"]), int(rec["wtsd"]), int(rec["wsd"]),
                    int(rec["cbet"]), int(rec["cbet_opp"]),
                    rec["pf_bets"], rec["pf_raises"], rec["pf_calls"], rec["folds"],
                    int(rec["allin"]), rec.get("cards", ""),
                ))
            conn.executemany(
                "INSERT INTO hand_players (gid, hand_number, player_id, nick, "
                "invested, collected, net, vpip, pfr, threebet, threebet_opp, "
                "saw_flop, wtsd, wsd, cbet, cbet_opp, pf_bets, pf_raises, "
                "pf_calls, folds, allin, cards) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", hp_rows)

    # --- 每局每人聚合指标 + 形象快照 ---
    conn.execute("DELETE FROM game_player_stats WHERE gid=?", (gid,))
    conn.execute("DELETE FROM profile_history WHERE gid=?", (gid,))
    stats_rows = []
    for ident, la in lagg.items():
        a = agg.get(ident)
        nick = la["nick"]
        # 同名玩家合并后,player_id 存全部平台 ID(逗号连接)
        pid = ",".join(sorted(la["pids"]))
        if a:
            hands_n = a["hands"]
            avg_bb = (a["bb_sum"] / a["bb_hands"]) if a.get("bb_hands") else 20.0
            net_hands = round(a["net"], 1)
            pct_v = lambda n, d: round(100.0 * n / d, 1) if d else None  # noqa: E731
            row = {
                "gid": gid, "player_id": pid, "identity": ident,
                "nick": nick, "game_date": game_date,
                "hands": hands_n,
                "vpip": a["vpip"], "pfr": a["pfr"],
                "threebet": a["threebet"], "threebet_opp": a["threebet_opp"],
                "saw_flop": a["saw_flop"], "wtsd": a["wtsd"], "wsd": a["wsd"],
                "cbet": a["cbet"], "cbet_opp": a["cbet_opp"],
                "pf_bets": a["pf_bets"], "pf_raises": a["pf_raises"],
                "pf_calls": a["pf_calls"], "folds": a["folds"],
                "net_ledger": round(la["net"], 1), "net_hands": net_hands,
                "buyin": round(la["buyin"], 1), "rebuys": la["rebuys"],
                "vpip_pct": pct_v(a["vpip"], hands_n),
                "pfr_pct": pct_v(a["pfr"], hands_n),
                "threebet_pct": pct_v(a["threebet"], a["threebet_opp"]),
                "af": round((a["pf_bets"] + a["pf_raises"]) / a["pf_calls"], 2)
                      if a["pf_calls"] else None,
                "cbet_pct": pct_v(a["cbet"], a["cbet_opp"]),
                "wtsd_pct": pct_v(a["wtsd"], a["saw_flop"]),
                "wsd_pct": pct_v(a["wsd"], a["wtsd"]),
                "bb100": round(la["net"] / avg_bb / hands_n * 100, 1)
                         if hands_n and avg_bb else None,
            }
        else:
            row = {
                "gid": gid, "player_id": pid, "identity": ident,
                "nick": nick, "game_date": game_date,
                "hands": 0,
                "vpip": None, "pfr": None, "threebet": None, "threebet_opp": None,
                "saw_flop": None, "wtsd": None, "wsd": None,
                "cbet": None, "cbet_opp": None,
                "pf_bets": None, "pf_raises": None, "pf_calls": None, "folds": None,
                "net_ledger": round(la["net"], 1), "net_hands": None,
                "buyin": round(la["buyin"], 1), "rebuys": la["rebuys"],
                "vpip_pct": None, "pfr_pct": None, "threebet_pct": None,
                "af": None, "cbet_pct": None, "wtsd_pct": None, "wsd_pct": None,
                "bb100": None,
            }
        image, style, advice, summary = profiles.classify(row)
        row["image"] = image
        stats_rows.append(row)
        db.upsert(conn, "game_player_stats", row, ["gid", "player_id"])
        db.upsert(conn, "profile_history", {
            "identity": ident, "player_id": pid, "nick": nick,
            "gid": gid, "game_date": game_date,
            "image": image if a else "",
            "style_json": db.jdump(style),
            "vpip_pct": row["vpip_pct"], "pfr_pct": row["pfr_pct"],
            "threebet_pct": row["threebet_pct"], "af": row["af"],
            "cbet_pct": row["cbet_pct"], "wtsd_pct": row["wtsd_pct"],
            "wsd_pct": row["wsd_pct"], "bb100": row["bb100"],
            "net": row["net_ledger"], "hands": row["hands"],
            "summary": summary,
        }, ["identity", "gid"])

    conn.commit()

    return {
        "gid": gid, "game_date": game_date, "started": started,
        "total_hands": len(hands) if hands else 0,
        "has_hand_logs": bool(hands),
        "n_players": len(lagg), "total_buyin": total_buyin,
        "total_net": total_net, "stats_rows": stats_rows,
        "identities": sorted(lagg),
        "admin_adjs": admin_adjs or [],
    }


# --------------------------------------------------------------------------- #
# 生涯(长期)聚合 — 按归一化身份
# --------------------------------------------------------------------------- #

def rebuild_all_careers(conn) -> int:
    """全量重算 player_career(跨局长期技术数据),返回人数。"""
    now = db.now_str()
    idents = [r[0] for r in conn.execute(
        "SELECT DISTINCT identity FROM player_aliases").fetchall()]
    conn.execute("DELETE FROM player_career")
    for ident in idents:
        ids = [r[0] for r in conn.execute(
            "SELECT player_id FROM player_aliases WHERE identity=?",
            (ident,)).fetchall()]
        marks = ",".join("?" * len(ids))

        led = conn.execute(
            f"SELECT COUNT(*) AS n, COALESCE(SUM(net),0) AS net, "
            f"COALESCE(SUM(buy_in),0) AS buyin, MIN(session_start_at) AS first, "
            f"MAX(session_start_at) AS last FROM ledger_records "
            f"WHERE player_id IN ({marks})", ids).fetchone()
        games = conn.execute(
            f"SELECT COUNT(DISTINCT gid) AS n FROM ledger_records "
            f"WHERE player_id IN ({marks})", ids).fetchone()["n"]
        hud = conn.execute(
            "SELECT COALESCE(SUM(hands),0) hands, COALESCE(SUM(vpip),0) vpip, "
            "COALESCE(SUM(pfr),0) pfr, COALESCE(SUM(threebet),0) threebet, "
            "COALESCE(SUM(threebet_opp),0) threebet_opp, "
            "COALESCE(SUM(saw_flop),0) saw_flop, COALESCE(SUM(wtsd),0) wtsd, "
            "COALESCE(SUM(wsd),0) wsd, COALESCE(SUM(cbet),0) cbet, "
            "COALESCE(SUM(cbet_opp),0) cbet_opp, COALESCE(SUM(pf_bets),0) pf_bets, "
            "COALESCE(SUM(pf_raises),0) pf_raises, "
            "COALESCE(SUM(pf_calls),0) pf_calls, COALESCE(SUM(folds),0) folds "
            "FROM game_player_stats WHERE identity=?", (ident,)).fetchone()
        nicks = conn.execute(
            f"SELECT player_nickname, session_start_at FROM ledger_records "
            f"WHERE player_id IN ({marks}) AND player_nickname != '' "
            f"ORDER BY session_start_at", ids).fetchall()
        alias_list = []
        for r in nicks:
            n = (r["player_nickname"] or "").strip()
            if n and n not in alias_list:
                alias_list.append(n)
        nick = db.display_nick(alias_list[-1]) if alias_list else ident

        db.upsert(conn, "player_career", {
            "identity": ident, "nick": nick,
            "ids": db.jdump(ids), "aliases": db.jdump(alias_list),
            "games": games, "hands": hud["hands"],
            "vpip": hud["vpip"], "pfr": hud["pfr"],
            "threebet": hud["threebet"], "threebet_opp": hud["threebet_opp"],
            "saw_flop": hud["saw_flop"], "wtsd": hud["wtsd"], "wsd": hud["wsd"],
            "cbet": hud["cbet"], "cbet_opp": hud["cbet_opp"],
            "pf_bets": hud["pf_bets"], "pf_raises": hud["pf_raises"],
            "pf_calls": hud["pf_calls"], "folds": hud["folds"],
            "net_ledger": round(led["net"], 1), "buyin": round(led["buyin"], 1),
            "rebuys": led["n"],
            "first_seen": db.utc_to_tz8(led["first"]),
            "last_seen": db.utc_to_tz8(led["last"]),
            "updated_at": now,
        }, ["identity"])
    conn.commit()
    return len(idents)


def rebuild_day_stats(conn) -> int:
    """全量重算 player_day_stats:每人每日的 HUD 聚合(当日技术数据)。

    同一天多局会合并;比率与当日形象在此计算。返回行数。
    """
    rows = conn.execute(
        "SELECT identity, game_date, COUNT(DISTINCT gid) AS games, "
        "COALESCE(SUM(hands),0) hands, COALESCE(SUM(vpip),0) vpip, "
        "COALESCE(SUM(pfr),0) pfr, COALESCE(SUM(threebet),0) threebet, "
        "COALESCE(SUM(threebet_opp),0) threebet_opp, "
        "COALESCE(SUM(saw_flop),0) saw_flop, COALESCE(SUM(wtsd),0) wtsd, "
        "COALESCE(SUM(wsd),0) wsd, COALESCE(SUM(cbet),0) cbet, "
        "COALESCE(SUM(cbet_opp),0) cbet_opp, COALESCE(SUM(pf_bets),0) pf_bets, "
        "COALESCE(SUM(pf_raises),0) pf_raises, COALESCE(SUM(pf_calls),0) pf_calls, "
        "COALESCE(SUM(folds),0) folds, COALESCE(SUM(net_ledger),0) net_ledger, "
        "COALESCE(SUM(buyin),0) buyin, COALESCE(SUM(rebuys),0) rebuys "
        "FROM game_player_stats WHERE game_date IS NOT NULL AND game_date != '' "
        "GROUP BY identity, game_date").fetchall()
    conn.execute("DELETE FROM player_day_stats")
    pct_v = lambda n, d: round(100.0 * n / d, 1) if d else None  # noqa: E731
    n = 0
    for r in rows:
        d = dict(r)
        hands = d["hands"]
        # 当日平均盲注:用当日有日志局的 bb100 反推不可靠,直接按局加权
        bb_row = conn.execute(
            "SELECT AVG(h.bb) AS ab FROM hands h JOIN game_player_stats g "
            "ON g.gid=h.gid WHERE g.identity=? AND g.game_date=? AND h.bb>0",
            (d["identity"], d["game_date"])).fetchone()
        avg_bb = (bb_row["ab"] if bb_row and bb_row["ab"] else 20.0)
        d.update({
            "vpip_pct": pct_v(d["vpip"], hands),
            "pfr_pct": pct_v(d["pfr"], hands),
            "threebet_pct": pct_v(d["threebet"], d["threebet_opp"]),
            "af": round((d["pf_bets"] + d["pf_raises"]) / d["pf_calls"], 2)
                  if d["pf_calls"] else None,
            "cbet_pct": pct_v(d["cbet"], d["cbet_opp"]),
            "wtsd_pct": pct_v(d["wtsd"], d["saw_flop"]),
            "wsd_pct": pct_v(d["wsd"], d["wtsd"]),
            "bb100": round(d["net_ledger"] / avg_bb / hands * 100, 1)
                     if hands else None,
            "net_ledger": round(d["net_ledger"], 1),
            "buyin": round(d["buyin"], 1),
        })
        image, _style, _advice, _summary = profiles.classify(d)
        d["image"] = image if hands else ""
        db.upsert(conn, "player_day_stats", d, ["identity", "game_date"])
        n += 1
    conn.commit()
    return n


def identity_ids(conn, ident: str) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT player_id FROM player_aliases WHERE identity=?",
        (ident,)).fetchall()]


def career_stats(conn, ident: str) -> dict:
    """读取生涯行并计算比率指标(长期技术数据)。"""
    c = conn.execute("SELECT * FROM player_career WHERE identity=?",
                     (ident,)).fetchone()
    if not c:
        return {}
    row = dict(c)
    ids = json.loads(row.get("ids") or "[]") or [ident]
    marks = ",".join("?" * len(ids))
    pct_v = lambda n, d: round(100.0 * n / d, 1) if d else None  # noqa: E731
    hands = row["hands"]
    avg_bb_row = conn.execute(
        f"SELECT AVG(bb) AS ab FROM hands WHERE bb IS NOT NULL AND gid IN "
        f"(SELECT DISTINCT gid FROM ledger_records WHERE player_id IN ({marks}))",
        ids).fetchone()
    avg_bb = (avg_bb_row["ab"] if avg_bb_row and avg_bb_row["ab"] else 20.0)
    row["avg_bb"] = round(avg_bb, 1)
    row.update({
        "vpip_pct": pct_v(row["vpip"], hands),
        "pfr_pct": pct_v(row["pfr"], hands),
        "threebet_pct": pct_v(row["threebet"], row["threebet_opp"]),
        "af": round((row["pf_bets"] + row["pf_raises"]) / row["pf_calls"], 2)
              if row["pf_calls"] else None,
        "cbet_pct": pct_v(row["cbet"], row["cbet_opp"]),
        "wtsd_pct": pct_v(row["wtsd"], row["saw_flop"]),
        "wsd_pct": pct_v(row["wsd"], row["wtsd"]),
        "bb100": round(row["net_ledger"] / avg_bb / hands * 100, 1)
                 if hands else None,
        "net": row["net_ledger"],
        "id_list": ids,
    })
    return row


def all_career_stats(conn) -> dict[str, dict]:
    idents = [r[0] for r in conn.execute(
        "SELECT identity FROM player_career").fetchall()]
    return {i: career_stats(conn, i) for i in idents}
