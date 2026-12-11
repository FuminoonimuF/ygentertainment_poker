# -*- coding: utf-8 -*-
"""报告生成:单局复盘文档、玩家形象档案、汇总报告(全部 Markdown + PNG)。

输出目录结构:
  reports/<YYYY-MM-DD>/
    index.md                     汇总入口
    summary.md                   汇总报告(本次处理对局 + 长期榜单)
    all_trend.png                全员长期趋势图
    career_style_map.png         生涯风格地图
    games/<gid>/复盘_<gid>.md    单局复盘文档
    games/<gid>/*.png            单局图表
    players/<nick>/形象档案_<nick>.md
    players/<nick>/trend_<nick>.png
"""
from __future__ import annotations

import json
import os
import re

from . import charts, db, profiles
from .ingest import career_stats


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #

def _v(x, suffix="", dash="-"):
    """格式化可空数值。"""
    if x is None or x == "":
        return dash
    if isinstance(x, float):
        return f"{x:g}{suffix}"
    return f"{x}{suffix}"


def _net(x):
    if x is None or x == "":
        return "-"
    return f"{x:+,.0f}"


def sanitize_name(s: str) -> str:
    s = re.sub(r'[\\/:*?"<>|\s]+', "_", (s or "").strip())
    return s or "unknown"


def ensure_dir(p: str) -> str:
    os.makedirs(p, exist_ok=True)
    return p


def _image_and_advice(row: dict) -> tuple[str, list[str], str]:
    return profiles.classify(row)


# --------------------------------------------------------------------------- #
# 单局复盘文档
# --------------------------------------------------------------------------- #

def game_review(conn, gid: str, out_dir: str) -> str | None:
    """生成单局复盘文档,返回 md 路径。"""
    g = conn.execute("SELECT * FROM games WHERE gid=?", (gid,)).fetchone()
    if not g:
        return None
    out_dir = ensure_dir(out_dir)
    stats = [dict(r) for r in conn.execute(
        "SELECT * FROM game_player_stats WHERE gid=? ORDER BY net_ledger DESC",
        (gid,)).fetchall()]
    has_logs = bool(g["has_hand_logs"])

    lines = []
    lines.append(f"# 复盘 — {gid}")
    lines.append("")
    lines.append(f"- **对局链接**: <{g['url']}>")
    lines.append(f"- **日期**: {g['game_date']}  "
                 f"**时间**: {g['started_at']} ~ {g['ended_at'] or '?'}")
    lines.append(f"- **手数**: {g['total_hands']}  "
                 f"**盲注**: {g['blinds'] or '10/20(默认)'}  "
                 f"**总买入**: {g['total_buyin']:,.0f}")
    lines.append(f"- **数据来源**: {g['source']}  "
                 f"**手牌日志**: {'已抓取' if has_logs else '未抓取(仅账本)'}")
    lines.append("")

    # --- 榜单 ---
    lines.append("## 一、本局榜单")
    lines.append("")
    lines.append("| # | 玩家 | 净盈亏 | bb/100 | 买入 | 重买 | 手数 | "
                 "VPIP% | PFR% | 3Bet% | CBet% | WTSD% | W$SD% | 形象 |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for i, s in enumerate(stats, 1):
        lines.append(
            f"| {i} | {s['nick']} | {_net(s['net_ledger'])} | {_v(s['bb100'])} "
            f"| {s['buyin']:,.0f} | {s['rebuys']} | {s['hands']} "
            f"| {_v(s['vpip_pct'])} | {_v(s['pfr_pct'])} | {_v(s['threebet_pct'])} "
            f"| {_v(s['cbet_pct'])} | {_v(s['wtsd_pct'])} | {_v(s['wsd_pct'])} "
            f"| {s['image'] or '-'} |")
    lines.append("")

    # --- 每人点评 ---
    lines.append("## 二、每人复盘点评")
    for s in stats:
        # 同名玩家已合并:player_id 可能为逗号连接的多个平台 ID
        pids = [p for p in (s["player_id"] or "").split(",") if p]
        image, style, advice, summary = _image_and_advice(s)
        lines.append("")
        lines.append(f"### {s['nick']}  `{'`+`'.join(pids)}`")
        lines.append("")
        lines.append(f"**形象**: {image}  |  **盈亏**: {_net(s['net_ledger'])}"
                     f"({s['rebuys']} 次买入,共 {s['buyin']:,.0f})")
        if s["hands"]:
            lines.append("")
            lines.append(f"- HUD: VPIP {_v(s['vpip_pct'],'%')} / "
                         f"PFR {_v(s['pfr_pct'],'%')} / "
                         f"3Bet {_v(s['threebet_pct'],'%')} / "
                         f"AF {_v(s['af'])} / CBet {_v(s['cbet_pct'],'%')} / "
                         f"WTSD {_v(s['wtsd_pct'],'%')} / "
                         f"W$SD {_v(s['wsd_pct'],'%')} / "
                         f"bb/100 {_v(s['bb100'])}")
            if style.get("traits"):
                lines.append(f"- 特征标签: {'、'.join(style['traits'])}")
        if has_logs:
            facts = _player_hand_facts(conn, gid, pids)
            if facts:
                lines.append(f"- 入池 {facts['pots']} 次,赢池 {facts['pots_won']} 次"
                             f"(不摊牌赢 {facts['pots_won_noshow']} / "
                             f"摊牌赢 {facts['pots_won_show']});"
                             f"看翻牌 {facts['seen_flop']} 次")
                lines.append(f"- 曲线: 峰值 {_net(facts['peak_cum'])}"
                             f"(第{facts['peak_hand']}手),最大回撤 "
                             f"-{facts['max_drawdown']:,.0f}"
                             f"(第{facts['dd_from']}→{facts['dd_to']}手),"
                             f"终值 {_net(facts['final_cum'])}")
                bw, bl = facts["biggest_win"], facts["biggest_loss"]
                if bw and bw["net"] > 0:
                    lines.append(
                        f"- 最大单手赢: 第{bw['hand']}手 {_net(bw['net'])},"
                        f"底池 {bw['pot']:,.0f},牌面 [{bw['board'] or '-'}],"
                        f"手牌 [{bw['cards'] or '未摊'}]"
                        f"{('→' + bw['cat']) if bw['cat'] else ''}")
                if bl and bl["net"] < 0:
                    lines.append(
                        f"- 最大单手输: 第{bl['hand']}手 {_net(bl['net'])},"
                        f"底池 {bl['pot']:,.0f},牌面 [{bl['board'] or '-'}],"
                        f"手牌 [{bl['cards'] or '未摊'}]"
                        f"{('→' + bl['cat']) if bl['cat'] else ''},"
                        f"赢家: {','.join(bl['winners'])}")
                if facts["allins"]:
                    aw = sum(1 for a in facts["allins"] if a["won"])
                    lines.append(
                        f"- All-in {len(facts['allins'])} 次(赢 {aw}): "
                        + ", ".join(
                            f"#{a['hand_number']}{'✓' if a['won'] else '✗'}"
                            f"{a['net']:+,.0f}" for a in facts["allins"][:12]))
        lines.append("")
        lines.append("**优化建议**:")
        if advice:
            for a in advice:
                lines.append(f"- {a}")
        else:
            lines.append("- (本局未抓取手牌日志,暂无技术性建议;"
                         "提供对局 URL 重跑 pipeline 即可生成完整复盘)")

    # --- 关键牌局 ---
    if has_logs:
        lines.append("")
        lines.append("## 三、关键牌局回顾(最大底池 Top10)")
        lines.append("")
        lines.append("| 手# | 时间 | 底池 | 牌面 | 赢家 | 赢得 | 成牌 | 摊牌明细 |")
        lines.append("|---|---|---|---|---|---|---|---|")
        top = conn.execute(
            "SELECT * FROM hands WHERE gid=? ORDER BY pot DESC LIMIT 10",
            (gid,)).fetchall()
        for h in sorted(top, key=lambda r: -r["pot"]):
            winners = json.loads(h["winners_json"] or "[]")
            sd = json.loads(h["showdown_json"] or "{}")
            w = winners[0] if winners else {"nick": "?", "amt": 0, "label": ""}
            sd_parts = []
            for p, s in sd.items():
                mark = {"胜": "✓", "平": "=", "负": "✗"}.get(s["result"], "")
                sd_parts.append(f"{s['nick']}[{s['cards']}→{s['cat']}{mark}]")
            sd_str = " \\| ".join(sd_parts)
            lines.append(
                f"| {h['hand_number']} | {h['started_at'][11:16]} "
                f"| {h['pot']:,.0f} | {h['board'] or '-'} | {w['nick']} "
                f"| {w['amt']:,.0f} | {w.get('label','')} "
                f"| {sd_str} |")

        # --- All-in 牌局 ---
        allins = conn.execute(
            "SELECT hp.hand_number, hp.nick, hp.net, hp.cards, h.pot, h.board "
            "FROM hand_players hp JOIN hands h "
            "ON h.gid=hp.gid AND h.hand_number=hp.hand_number "
            "WHERE hp.gid=? AND hp.allin=1 "
            "ORDER BY ABS(hp.net) DESC LIMIT 15", (gid,)).fetchall()
        if allins:
            lines.append("")
            lines.append("## 四、All-in 时刻(按金额 Top15)")
            lines.append("")
            lines.append("| 手# | 玩家 | 净盈亏 | 亮牌 | 底池 | 牌面 |")
            lines.append("|---|---|---|---|---|---|")
            for a in allins:
                lines.append(f"| {a['hand_number']} | {a['nick']} "
                             f"| {_net(a['net'])} | {a['cards'] or '-'} "
                             f"| {a['pot']:,.0f} | {a['board'] or '-'} |")

    # --- 图表 ---
    lines.append("")
    lines.append("## 图表" if not has_logs else "## 五、图表")
    lines.append("")
    made = []
    if has_logs:
        if charts.chart_game_cumulative(conn, gid,
                                        os.path.join(out_dir, "cumulative.png")):
            made.append("cumulative.png")
        if charts.chart_style_map(conn, gid,
                                  os.path.join(out_dir, "style_map.png")):
            made.append("style_map.png")
    for m in made:
        lines.append(f"![{m}]({m})")
        lines.append("")
    if not made:
        lines.append("(本局未抓取手牌日志,无单局图表;抓取后重跑即可生成)")
        lines.append("")

    path = os.path.join(out_dir, f"复盘_{gid}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return path


def _merge_stats_by_gid(rows) -> list[dict]:
    """同一身份在同一局有多个平台ID时,按 gid 合并为一行。"""
    merged: dict[str, dict] = {}
    for r in rows:
        s = dict(r)
        m = merged.get(s["gid"])
        if m is None:
            s["_bb_w"] = ((s["bb100"] or 0) * s["hands"]) \
                if s.get("bb100") is not None else 0
            s["_bb_h"] = s["hands"] if s.get("bb100") is not None else 0
            merged[s["gid"]] = s
            continue
        for k in ("hands", "vpip", "pfr", "threebet", "threebet_opp",
                  "saw_flop", "wtsd", "wsd", "cbet", "cbet_opp",
                  "pf_bets", "pf_raises", "pf_calls", "folds", "rebuys"):
            if s.get(k) is not None:
                m[k] = (m.get(k) or 0) + s[k]
        for k in ("net_ledger", "buyin"):
            m[k] = round((m.get(k) or 0) + (s.get(k) or 0), 1)
        if m.get("net_hands") is not None or s.get("net_hands") is not None:
            m["net_hands"] = round((m.get("net_hands") or 0)
                                   + (s.get("net_hands") or 0), 1)
        # bb100 按手数加权合并
        m["_bb_w"] = (m.get("_bb_w") or 0) + (
            (s["bb100"] * s["hands"]) if s.get("bb100") is not None else 0)
        m["_bb_h"] = (m.get("_bb_h") or 0) + (
            s["hands"] if s.get("bb100") is not None else 0)
        if m.get("bb100") is None and s.get("bb100") is not None:
            m["bb100"] = s["bb100"]
    out = []
    pct_v = lambda n, d: round(100.0 * n / d, 1) if d else None  # noqa: E731
    for m in merged.values():
        if m.get("_bb_h"):
            m["bb100"] = round(m["_bb_w"] / m["_bb_h"], 1)
        m.pop("_bb_w", None)
        m.pop("_bb_h", None)
        h = m.get("hands") or 0
        if h:
            m["vpip_pct"] = pct_v(m["vpip"], h)
            m["pfr_pct"] = pct_v(m["pfr"], h)
            m["threebet_pct"] = pct_v(m["threebet"], m["threebet_opp"])
            m["cbet_pct"] = pct_v(m["cbet"], m["cbet_opp"])
            m["wtsd_pct"] = pct_v(m["wtsd"], m["saw_flop"])
            m["wsd_pct"] = pct_v(m["wsd"], m["wtsd"])
            m["af"] = round((m["pf_bets"] + m["pf_raises"]) / m["pf_calls"], 2) \
                if m["pf_calls"] else None
            m["image"], _, _, _ = profiles.classify(m)
        out.append(m)
    out.sort(key=lambda x: (x["game_date"], x["gid"]), reverse=True)
    return out


def _player_hand_facts(conn, gid: str, pids: list[str] | str) -> dict | None:
    """从 DB 的 hand_players/hands 还原单玩家会话事实(供复盘文档)。

    pids 为该玩家在本局用过的全部平台 ID(同名合并后可能多于一个)。
    """
    if isinstance(pids, str):
        pids = [p for p in pids.split(",") if p]
    pidset = set(pids)
    marks = ",".join("?" * len(pids))
    rows = conn.execute(
        f"SELECT * FROM hand_players WHERE gid=? AND player_id IN ({marks}) "
        f"ORDER BY hand_number", (gid, *pids)).fetchall()
    if not rows:
        return None
    pots = pots_won = pots_won_noshow = pots_won_show = seen_flop = 0
    cum = peak = max_dd = 0.0
    peak_hand = dd_from = dd_to = None
    biggest_win = biggest_loss = None
    allins = []
    for r in rows:
        h = conn.execute("SELECT pot, board, showdown_json FROM hands "
                         "WHERE gid=? AND hand_number=?",
                         (gid, r["hand_number"])).fetchone()
        sd = json.loads(h["showdown_json"] or "{}") if h else {}
        net = r["net"] or 0
        if r["vpip"] or (r["invested"] or 0) > 0:
            pots += 1
        if r["saw_flop"]:
            seen_flop += 1
        if (r["collected"] or 0) > 0:
            pots_won += 1
            if pidset & sd.keys():
                pots_won_show += 1
            else:
                pots_won_noshow += 1
        if r["allin"]:
            allins.append({"hand_number": r["hand_number"], "net": net,
                           "won": (r["collected"] or 0) > 0})
        info = {"hand": r["hand_number"], "net": net,
                "pot": h["pot"] if h else 0, "board": h["board"] if h else "",
                "cards": r["cards"] or "",
                "cat": next((sd[p].get("cat", "") for p in pids if p in sd), ""),
                "winners": []}
        if h:
            ws = json.loads(
                conn.execute("SELECT winners_json FROM hands WHERE gid=? "
                             "AND hand_number=?",
                             (gid, r["hand_number"])).fetchone()["winners_json"]
                or "[]")
            info["winners"] = [f"{w['nick']}(+{w['amt']:.0f})" for w in ws]
        if biggest_win is None or net > biggest_win["net"]:
            biggest_win = info
        if biggest_loss is None or net < biggest_loss["net"]:
            biggest_loss = info
        cum += net
        if cum > peak:
            peak, peak_hand = cum, r["hand_number"]
        if dd_from is None or peak - cum > max_dd:
            max_dd, dd_from, dd_to = peak - cum, peak_hand, r["hand_number"]
    return {
        "pots": pots, "pots_won": pots_won,
        "pots_won_noshow": pots_won_noshow, "pots_won_show": pots_won_show,
        "seen_flop": seen_flop, "allins": allins,
        "peak_cum": peak, "peak_hand": peak_hand or rows[0]["hand_number"],
        "max_drawdown": max_dd, "dd_from": dd_from, "dd_to": dd_to,
        "final_cum": cum,
        "biggest_win": biggest_win, "biggest_loss": biggest_loss,
    }


# --------------------------------------------------------------------------- #
# 玩家形象档案(长期)
# --------------------------------------------------------------------------- #

def player_profile(conn, ident: str, out_dir: str) -> str | None:
    """生成玩家形象档案(当前形象 + 长期数据 + 演进 + 建议)。

    ident 为归一化身份(lower(nick));同一人多局不同 player_id 会自动合并。
    """
    career = career_stats(conn, ident)
    if not career:
        return None
    nick = career["nick"]
    pdir = ensure_dir(os.path.join(out_dir, sanitize_name(nick)))

    image, style, advice, summary = profiles.classify(career)
    aliases = json.loads(career.get("aliases") or "[]")
    ids = career.get("id_list") or []

    lines = []
    lines.append(f"# 玩家形象档案 — {nick}")
    lines.append("")
    lines.append(f"- **归一化身份**: `{ident}`"
                 + (f"(合并 {len(ids)} 个平台ID)" if len(ids) > 1 else ""))
    if len(aliases) > 1:
        lines.append(f"- **曾用名**: {' / '.join(aliases)}")
    lines.append(f"- **活跃期间**: {career['first_seen']} ~ {career['last_seen']}")
    lines.append(f"- **总场次**: {career['games']} 场  "
                 f"**买入次数**: {career['rebuys']}  "
                 f"**总买入**: {career['buyin']:,.0f}")
    lines.append("")

    # --- 当前形象 ---
    lines.append("## 一、当前形象")
    lines.append("")
    lines.append(f"> **{image}** — {summary}")
    if style.get("traits"):
        lines.append("")
        lines.append(f"**特征标签**: {'、'.join(style['traits'])}")
    latest = conn.execute(
        "SELECT * FROM profile_history WHERE identity=? AND image != '' "
        "ORDER BY game_date DESC, id DESC LIMIT 1", (ident,)).fetchone()
    if latest:
        lines.append("")
        lines.append(f"(基于 {latest['game_date']} 对局 `{latest['gid']}` 的快照:"
                     f"{latest['summary']})")
    lines.append("")

    # --- 长期技术数据 ---
    lines.append("## 二、长期技术数据(生涯累计)")
    lines.append("")
    lines.append("| 指标 | 数值 | 指标 | 数值 |")
    lines.append("|---|---|---|---|")
    lines.append(f"| 有效手数(有日志) | {career['hands']} | 账本净盈亏 | "
                 f"{_net(career['net_ledger'])} |")
    lines.append(f"| VPIP 入池率 | {_v(career['vpip_pct'],'%')} | PFR 翻前加注率 | "
                 f"{_v(career['pfr_pct'],'%')} |")
    lines.append(f"| 3Bet% | {_v(career['threebet_pct'],'%')} | 激进因子 AF | "
                 f"{_v(career['af'])} |")
    lines.append(f"| CBet 持续下注率 | {_v(career['cbet_pct'],'%')} | "
                 f"WTSD 摊牌率 | {_v(career['wtsd_pct'],'%')} |")
    lines.append(f"| W$SD 摊牌胜率 | {_v(career['wsd_pct'],'%')} | bb/100 | "
                 f"{_v(career['bb100'])} |")
    lines.append("")
    if not career["hands"]:
        lines.append("> 注:该玩家尚无手牌日志数据,HUD 指标为空;"
                     "提供对局 URL 重跑 pipeline 即可补齐。")
        lines.append("")

    # --- 每场记录 ---
    lines.append("## 三、每场记录")
    lines.append("")
    lines.append("| 日期 | 对局 | 手数 | 净盈亏 | bb/100 | VPIP% | PFR% | "
                 "3Bet% | WTSD% | 形象 | 复盘 |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|")
    gps = conn.execute(
        "SELECT * FROM game_player_stats WHERE identity=? "
        "ORDER BY game_date DESC", (ident,)).fetchall()
    for s in _merge_stats_by_gid(gps):
        lines.append(
            f"| {s['game_date']} | `{s['gid'][:14]}…` | {s['hands']} "
            f"| {_net(s['net_ledger'])} | {_v(s['bb100'])} "
            f"| {_v(s['vpip_pct'])} | {_v(s['pfr_pct'])} "
            f"| {_v(s['threebet_pct'])} | {_v(s['wtsd_pct'])} "
            f"| {s['image'] or '-'} | [复盘](../../games/{s['gid']}/"
            f"复盘_{s['gid']}.md) |")
    lines.append("")

    # --- 形象演进 ---
    lines.append("## 四、形象演进(长期)")
    lines.append("")
    hist = [dict(r) for r in conn.execute(
        "SELECT * FROM profile_history WHERE identity=? "
        "ORDER BY game_date, id", (ident,)).fetchall()]
    evo_summary, evo_points = profiles.describe_evolution(hist)
    lines.append(evo_summary)
    if evo_points:
        lines.append("")
        for p in evo_points:
            lines.append(f"- {p}")
    img_hist = [h for h in hist if h.get("image")]
    if img_hist:
        lines.append("")
        lines.append("| 日期 | 对局 | 形象 | VPIP% | PFR% | 3Bet% | bb/100 | "
                     "净盈亏 | 快照小结 |")
        lines.append("|---|---|---|---|---|---|---|---|---|")
        for h in img_hist:
            lines.append(
                f"| {h['game_date']} | `{h['gid'][:14]}…` | {h['image']} "
                f"| {_v(h['vpip_pct'])} | {_v(h['pfr_pct'])} "
                f"| {_v(h['threebet_pct'])} | {_v(h['bb100'])} "
                f"| {_net(h['net'])} | {h['summary'] or ''} |")
    lines.append("")

    # --- 优化建议 ---
    lines.append("## 五、优化建议")
    lines.append("")
    if advice:
        for a in advice:
            lines.append(f"- {a}")
    else:
        lines.append("- (尚无手牌日志数据,暂无技术性建议;"
                     "后续对局抓取日志后将自动生成形象与改进建议)")
    lines.append("")

    # --- 趋势图 ---
    png = os.path.join(pdir, f"trend_{sanitize_name(nick)}.png")
    if charts.chart_player_trend(conn, ident, nick, png):
        lines.append("## 六、长期趋势图")
        lines.append("")
        lines.append(f"![trend]({os.path.basename(png)})")
        lines.append("")

    path = os.path.join(pdir, f"形象档案_{sanitize_name(nick)}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return path


# --------------------------------------------------------------------------- #
# 汇总报告
# --------------------------------------------------------------------------- #

def summary_report(conn, date_str: str, out_dir: str,
                   processed_gids: list[str],
                   processed_pids: list[str] | None = None) -> str:
    """生成 summary.md + index.md 及全局图表,返回 summary 路径。"""
    out_dir = ensure_dir(out_dir)
    lines = []
    lines.append(f"# PokerNow 数据汇总 — {date_str}")
    lines.append("")
    lines.append(f"> 生成时间: {db.now_str()}  ")
    lines.append(f"> 本次处理对局: {len(processed_gids)} 局")
    lines.append("")

    # --- 本次处理的对局 ---
    lines.append("## 一、本次处理的对局")
    lines.append("")
    lines.append("| 对局 | 日期 | 手数 | 玩家数 | 总买入 | 手牌日志 | 复盘 |")
    lines.append("|---|---|---|---|---|---|---|")
    for gid in processed_gids:
        g = conn.execute("SELECT * FROM games WHERE gid=?", (gid,)).fetchone()
        if not g:
            continue
        np_ = conn.execute(
            "SELECT COUNT(DISTINCT COALESCE(a.identity, l.player_id)) AS n "
            "FROM ledger_records l LEFT JOIN player_aliases a "
            "ON a.player_id = l.player_id WHERE l.gid=?", (gid,)) \
            .fetchone()["n"]
        lines.append(
            f"| `{gid}` | {g['game_date']} | {g['total_hands']} | {np_} "
            f"| {g['total_buyin']:,.0f} "
            f"| {'✓' if g['has_hand_logs'] else '✗'} "
            f"| [复盘](games/{gid}/复盘_{gid}.md) |")
    lines.append("")

    # --- 长期总榜 ---
    lines.append("## 二、长期总榜(账本口径)")
    lines.append("")
    lines.append("| # | 玩家 | 场次 | 手数(有日志) | 总买入 | 净盈亏 | bb/100 | "
                 "VPIP% | PFR% | 当前形象 | 档案 |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|")
    careers = conn.execute(
        "SELECT * FROM player_career ORDER BY net_ledger DESC").fetchall()
    for i, c in enumerate(careers, 1):
        cs = career_stats(conn, c["identity"])
        img_row = conn.execute(
            "SELECT image FROM profile_history WHERE identity=? AND image!='' "
            "ORDER BY game_date DESC, id DESC LIMIT 1",
            (c["identity"],)).fetchone()
        img = img_row["image"] if img_row else "-"
        nick_dir = sanitize_name(c["nick"])
        lines.append(
            f"| {i} | {c['nick']} | {c['games']} | {c['hands']} "
            f"| {c['buyin']:,.0f} | {_net(c['net_ledger'])} "
            f"| {_v(cs.get('bb100'))} | {_v(cs.get('vpip_pct'))} "
            f"| {_v(cs.get('pfr_pct'))} | {img} "
            f"| [档案](players/{nick_dir}/形象档案_{nick_dir}.md) |")
    lines.append("")

    # --- 形象速览 ---
    lines.append("## 三、玩家形象速览(最新快照)")
    lines.append("")
    lines.append("| 玩家 | 当前形象 | 最近对局 | 快照小结 |")
    lines.append("|---|---|---|---|")
    for c in careers:
        h = conn.execute(
            "SELECT * FROM profile_history WHERE identity=? "
            "ORDER BY game_date DESC, id DESC LIMIT 1",
            (c["identity"],)).fetchone()
        if h:
            lines.append(f"| {c['nick']} | {h['image'] or '数据不足'} "
                         f"| {h['game_date']} | {h['summary'] or '-'} |")
        else:
            lines.append(f"| {c['nick']} | 数据不足 | - | - |")
    lines.append("")

    # --- 全局图表 ---
    lines.append("## 四、全局图表")
    lines.append("")
    if charts.chart_all_trend(conn, os.path.join(out_dir, "all_trend.png")):
        lines.append("![全员长期趋势](all_trend.png)")
        lines.append("")
    if charts.chart_career_style_map(
            conn, os.path.join(out_dir, "career_style_map.png")):
        lines.append("![生涯风格地图](career_style_map.png)")
        lines.append("")

    path = os.path.join(out_dir, "summary.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    # --- index.md 文件索引 ---
    idx = [f"# 报告索引 — {date_str}", "",
           f"- [汇总报告](summary.md)", ""]
    idx.append("## 对局复盘")
    idx.append("")
    for gid in processed_gids:
        idx.append(f"- [复盘_{gid}](games/{gid}/复盘_{gid}.md)")
    idx.append("")
    idx.append("## 玩家档案")
    idx.append("")
    for c in careers:
        nd = sanitize_name(c["nick"])
        idx.append(f"- [{c['nick']} 形象档案](players/{nd}/形象档案_{nd}.md)")
    with open(os.path.join(out_dir, "index.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(idx))
    return path
