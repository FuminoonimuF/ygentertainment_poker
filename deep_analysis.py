#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
deep_analysis.py — 基于缓存的 PokerNow 手牌日志做深度分析
=========================================================

输入: output/logs_cache_<gid>.json (由 fetch_logs.py 抓取)
输出:
  output/deep_facts_<gid>.json        机器可读的完整事实数据
  output/report_fragments_<gid>.md    预格式化的 MD 表格片段(供撰写报告)
  output/chart_<gid>_cumulative.png   每人累计盈亏曲线
  output/chart_<gid>_vpip_pfr.png     VPIP/PFR 风格散点图

用法: python deep_analysis.py [gid]
"""
import csv
import io
import itertools
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

import pokernow_stats as ps

GID = sys.argv[1] if len(sys.argv) > 1 else "pgl30I_R6QHVaOSjNRsEPH0u9"
OUT = "output"
CACHE = os.path.join(OUT, f"logs_cache_{GID}.json")
TZ8 = timezone(timedelta(hours=8))

# --------------------------------------------------------------------------- #
# 牌力评估
# --------------------------------------------------------------------------- #
RANK_MAP = {"2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
            "10": 10, "T": 10, "J": 11, "Q": 12, "K": 13, "A": 14}
CAT_NAMES = ["高牌", "一对", "两对", "三条", "顺子", "同花", "葫芦", "四条", "同花顺"]


def parse_cards(s):
    out = []
    for c in s.split(","):
        c = c.strip()
        if not c:
            continue
        out.append((RANK_MAP[c[:-1]], c[-1]))
    return out


def eval5(cs):
    ranks = sorted((c[0] for c in cs), reverse=True)
    suits = [c[1] for c in cs]
    flush = len(set(suits)) == 1
    uniq = sorted(set(ranks), reverse=True)
    straight_high = 0
    if len(uniq) == 5:
        if uniq[0] - uniq[4] == 4:
            straight_high = uniq[0]
        elif uniq == [14, 5, 4, 3, 2]:
            straight_high = 5
    if flush and straight_high:
        return (8, straight_high)
    counts = Counter(ranks)
    by_count = sorted(counts.items(), key=lambda kv: (kv[1], kv[0]), reverse=True)
    if by_count[0][1] == 4:
        return (7, by_count[0][0], by_count[1][0])
    if by_count[0][1] == 3 and by_count[1][1] == 2:
        return (6, by_count[0][0], by_count[1][0])
    if flush:
        return (5, *ranks)
    if straight_high:
        return (4, straight_high)
    if by_count[0][1] == 3:
        return (3, by_count[0][0], by_count[1][0], by_count[2][0])
    if by_count[0][1] == 2 and by_count[1][1] == 2:
        pairs = sorted([by_count[0][0], by_count[1][0]], reverse=True)
        return (2, pairs[0], pairs[1], by_count[2][0])
    if by_count[0][1] == 2:
        return (1, by_count[0][0], *[r for r, _ in by_count[1:]])
    return (0, *ranks)


def eval_best(cards):
    if len(cards) < 5:
        return None
    return max(eval5(list(c)) for c in itertools.combinations(cards, 5))


def cat_name(ev):
    return CAT_NAMES[ev[0]] if ev else ""


RANK_STR = {10: "10", 11: "J", 12: "Q", 13: "K", 14: "A"}


def card_str(c):
    return RANK_STR.get(c[0], str(c[0])) + c[1]


def board_str(board):
    return " ".join(card_str(c) for c in board)


# --------------------------------------------------------------------------- #
# 额外消息正则
# --------------------------------------------------------------------------- #
RE_COLLECT_WITH = re.compile(
    r'^"([^"]*) @ ([^"]*)" collected ([\d.]+) from (?:pot|side pot|the pot) with (.+?) \(combination')
RE_SHOW_CARDS = re.compile(r'^"([^"]*) @ ([^"]*)" shows a (.+?)\.?$')
RE_ALLIN = re.compile(r'^"([^"]*) @ ([^"]*)" (?:calls|bets|raises to) .*and go all in')
RE_ACTION = re.compile(r'^"([^"]*) @ ([^"]*)" (?:calls|bets|raises to|checks|folds)')
RE_ADMIN_ADJ = re.compile(
    r'^The admin updated the player "([^"]*) @ ([^"]*)" stack from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)')
RE_START_TS = re.compile(r"starting hand #(\d+)")


def ts_str(micros):
    return datetime.fromtimestamp(int(micros) / 1e5, tz=TZ8).strftime("%H:%M:%S")


# --------------------------------------------------------------------------- #
# 主解析
# --------------------------------------------------------------------------- #
def main():
    logs = json.load(open(CACHE, encoding="utf-8"))
    hand_numbers = sorted(logs, key=lambda s: int(s))
    print(f"cached hands: {len(hand_numbers)}")

    hands = []          # 每手的深度记录
    hr_list = []        # ps.HandResult, 用于 HUD 聚合
    admin_adjs = []     # 管理员调筹码事件
    zero_sum_warnings = []  # 单手净盈亏合计不为 0 的异常

    for key in hand_numbers:
        entries = sorted(logs[key], key=lambda e: int(e["createdAt"]))
        hr = ps.parse_hand(entries)
        if hr is None:
            continue
        hr_list.append(hr)
        net_sum = sum(r["net"] for r in hr.players.values())
        if abs(net_sum) > 1.0:
            zero_sum_warnings.append((hr.hand_number, round(net_sum, 1)))

        board_flop, board_turn, board_river = [], [], []
        shown = {}          # pid -> raw cards str
        winners = []        # (pid, nick, amt, label)
        allins = set()
        timing = []         # (pid, secs)
        prev_t = None
        t0 = int(entries[0]["createdAt"])
        t1 = int(entries[-1]["createdAt"])

        for e in entries:
            msg = e["msg"]
            t = int(e["createdAt"])

            # "-- ending hand" 之后的 shows 是事后主动亮牌,不属于摊牌
            if msg.startswith("-- ending hand"):
                break

            m = RE_ADMIN_ADJ.match(msg)
            if m:
                admin_adjs.append({
                    "hand": hr.hand_number, "nick": m.group(1), "pid": m.group(2),
                    "from": float(m.group(3)), "to": float(m.group(4)),
                    "delta": float(m.group(4)) - float(m.group(3)),
                    "time": ts_str(t),
                })

            m = ps.RE_FLOP.match(msg)
            if m:
                board_flop = parse_cards(m.group(1))
                continue
            m = ps.RE_TURN.match(msg)
            if m:
                board_turn = parse_cards(m.group(1))
                continue
            m = ps.RE_RIVER.match(msg)
            if m:
                board_river = parse_cards(m.group(1))
                continue

            m = RE_SHOW_CARDS.match(msg)
            if m:
                shown[m.group(2)] = m.group(3)
                continue

            m = RE_COLLECT_WITH.match(msg)
            if m:
                winners.append((m.group(2), m.group(1), float(m.group(3)), m.group(4)))
                continue
            m = ps.RE_COLLECT.match(msg)
            if m:
                winners.append((m.group(2), m.group(1), float(m.group(3)), ""))
                continue

            m = RE_ALLIN.match(msg)
            if m:
                allins.add(m.group(2))

            m = RE_ACTION.match(msg)
            if m:
                pid = m.group(2)
                if prev_t is not None:
                    dt = (t - prev_t) / 1e5
                    if 0 < dt <= 60:
                        timing.append((pid, dt))
            prev_t = t

        board = board_flop + board_turn + board_river
        pot = sum(w[2] for w in winners)

        # 摊牌评估:比较所有亮牌者的牌力,判定胜/平/负
        sd = {}
        evs = {}
        for pid, cards in shown.items():
            hole = parse_cards(cards)
            evs[pid] = eval_best(hole + board) if len(board) == 5 else None
        best_ev = max((ev for ev in evs.values() if ev), default=None)
        n_best = sum(1 for ev in evs.values() if ev == best_ev) if best_ev else 0
        for pid, cards in shown.items():
            rec = hr.players.get(pid)
            ev = evs[pid]
            collected = rec["collected"] if rec else 0.0
            if ev and best_ev:
                if ev == best_ev and n_best > 1:
                    result = "平"
                elif ev == best_ev:
                    result = "胜"
                else:
                    result = "负"
            else:
                result = "胜" if collected > 0 else "负"
            sd[pid] = {
                "nick": rec["nick"] if rec else "?",
                "cards": cards,
                "cat": cat_name(ev),
                "result": result,
                "won": collected > 0,
                "net": rec["net"] if rec else 0.0,
            }

        players = {}
        for pid, rec in hr.players.items():
            players[pid] = {
                "nick": rec["nick"], "net": rec["net"],
                "invested": round(rec["invested"], 2),
                "collected": round(rec["collected"], 2),
                "vpip": rec["vpip"], "saw_flop": rec["saw_flop"],
                "allin": pid in allins,
            }

        hands.append({
            "n": hr.hand_number,
            "start": ts_str(t0), "end": ts_str(t1),
            "dur_s": round((t1 - t0) / 1e5, 1),
            "bb": hr.big_blind,
            "pot": round(pot, 2),
            "board": board_str(board),
            "board_cards": [[c[0], c[1]] for c in board],
            "n_players": len(hr.players),
            "winners": [{"pid": w[0], "nick": w[1], "amt": w[2], "label": w[3]} for w in winners],
            "showdown": sd,
            "players": players,
            "timing": timing,
        })

    # ------------------------------------------------------------------ #
    # HUD 聚合(复用 pokernow_stats)
    # ------------------------------------------------------------------ #
    agg = ps.aggregate(hr_list)

    # ledger
    ledger_path = os.path.join(OUT, f"ledger_{GID}.csv")
    ledger_rows = list(csv.DictReader(io.StringIO(
        open(ledger_path, encoding="utf-8-sig").read())))
    ledger_net = defaultdict(float)
    ledger_buyin = defaultdict(float)
    ledger_sessions = defaultdict(list)
    for r in ledger_rows:
        pid = r["player_id"]
        ledger_net[pid] += float(r.get("net") or 0)
        ledger_buyin[pid] += float(r.get("buy_in") or 0)
        ledger_sessions[pid].append(r)

    # ------------------------------------------------------------------ #
    # 每位玩家深度事实
    # ------------------------------------------------------------------ #
    player_facts = {}
    for pid, a in agg.items():
        nick = a["nick"]
        per_hand = []       # (hand#, net)
        cum_series = []     # (hand#, cum)
        sds = []            # 摊牌记录
        allin_events = []
        biggest_win = None
        biggest_loss = None
        pots = 0
        pots_won = 0
        pots_won_noshow = 0
        pots_won_show = 0
        seen_flop = 0
        timing_sum = 0.0
        timing_n = 0
        first_hand = None
        last_hand = None

        for h in hands:
            rec = h["players"].get(pid)
            if not rec:
                continue
            if first_hand is None:
                first_hand = h["n"]
            last_hand = h["n"]
            per_hand.append((h["n"], rec["net"]))
            if rec["vpip"] or rec["invested"] > 0:
                pots += 1
            if rec["saw_flop"]:
                seen_flop += 1
            if rec["collected"] > 0:
                pots_won += 1
                if pid in h["showdown"]:
                    pots_won_show += 1
                else:
                    pots_won_noshow += 1
            if pid in h["showdown"]:
                s = h["showdown"][pid]
                sds.append({"hand": h["n"], "cards": s["cards"], "cat": s["cat"],
                            "result": s["result"], "won": s["won"], "net": s["net"],
                            "board": h["board"], "pot": h["pot"]})
            if rec["allin"]:
                allin_events.append({"hand": h["n"], "net": rec["net"],
                                     "won": rec["collected"] > 0})
            if biggest_win is None or rec["net"] > biggest_win["net"]:
                biggest_win = {"hand": h["n"], "net": rec["net"], "pot": h["pot"],
                               "board": h["board"],
                               "cards": h["showdown"].get(pid, {}).get("cards", ""),
                               "cat": h["showdown"].get(pid, {}).get("cat", ""),
                               "winners": [w["nick"] for w in h["winners"]]}
            if biggest_loss is None or rec["net"] < biggest_loss["net"]:
                biggest_loss = {"hand": h["n"], "net": rec["net"], "pot": h["pot"],
                                "board": h["board"],
                                "cards": h["showdown"].get(pid, {}).get("cards", ""),
                                "cat": h["showdown"].get(pid, {}).get("cat", ""),
                                "winners": [f"{w['nick']}(+{w['amt']:.0f})" for w in h["winners"]]}
            for p, dt in h["timing"]:
                if p == pid:
                    timing_sum += dt
                    timing_n += 1

        # 累计曲线 & 回撤
        cum = 0.0
        peak = 0.0
        peak_hand = first_hand
        max_dd = 0.0
        dd_from = dd_to = None
        for hn, net in per_hand:
            cum += net
            cum_series.append((hn, round(cum, 1)))
            if cum > peak:
                peak = cum
                peak_hand = hn
            dd = peak - cum
            if dd > max_dd:
                max_dd = dd
                dd_from = peak_hand
                dd_to = hn

        a_rec = agg[pid]
        avg_bb = (a_rec["bb_sum"] / a_rec["bb_hands"]) if a_rec["bb_hands"] else 20.0
        hand_net_sum = round(sum(n for _, n in per_hand), 1)

        player_facts[pid] = {
            "nick": nick,
            "ledger_net": round(ledger_net.get(pid, 0), 1),
            "hand_net_sum": hand_net_sum,
            "ledger_buyin": round(ledger_buyin.get(pid, 0), 1),
            "rebuy_count": len(ledger_sessions.get(pid, [])),
            "hands": a_rec["hands"],
            "first_hand": first_hand, "last_hand": last_hand,
            "vpip_pct": ps.pct(a_rec["vpip"], a_rec["hands"]),
            "pfr_pct": ps.pct(a_rec["pfr"], a_rec["hands"]),
            "threebet_pct": ps.pct(a_rec["threebet"], a_rec["threebet_opp"]),
            "af": round((a_rec["pf_bets"] + a_rec["pf_raises"]) / a_rec["pf_calls"], 2)
                  if a_rec["pf_calls"] else "",
            "cbet_pct": ps.pct(a_rec["cbet"], a_rec["cbet_opp"]),
            "wtsd_pct": ps.pct(a_rec["wtsd"], a_rec["saw_flop"]),
            "wsd_pct": ps.pct(a_rec["wsd"], a_rec["wtsd"]),
            "pots": pots, "pots_won": pots_won,
            "pots_won_noshow": pots_won_noshow, "pots_won_show": pots_won_show,
            "seen_flop": seen_flop,
            "showdowns": sds,
            "allins": allin_events,
            "biggest_win": biggest_win, "biggest_loss": biggest_loss,
            "max_drawdown": round(max_dd, 1), "dd_from": dd_from, "dd_to": dd_to,
            "peak_cum": round(peak, 1), "peak_hand": peak_hand,
            "final_cum": round(cum, 1),
            "avg_action_s": round(timing_sum / timing_n, 1) if timing_n else "",
            "cum_series": cum_series,
            "bb100": round(ledger_net.get(pid, 0) / avg_bb / a_rec["hands"] * 100, 1)
                     if a_rec["hands"] else "",
        }

    # ------------------------------------------------------------------ #
    # 牌桌级事实
    # ------------------------------------------------------------------ #
    top_pots = sorted(hands, key=lambda h: h["pot"], reverse=True)[:10]
    top_pots_md = []
    for h in top_pots:
        w = h["winners"][0] if h["winners"] else {"nick": "?", "amt": 0, "label": ""}
        sd_str = ""
        if h["showdown"]:
            parts = []
            for pid, s in h["showdown"].items():
                mark = {"胜": "✓", "平": "=", "负": "✗"}[s["result"]]
                parts.append(f"{s['nick']}[{s['cards']}→{s['cat']}{mark}]")
            sd_str = " | ".join(parts)
        top_pots_md.append({
            "hand": h["n"], "time": h["start"], "pot": h["pot"],
            "winner": w["nick"], "won_amt": w["amt"], "label": w.get("label", ""),
            "board": h["board"], "showdown": sd_str,
            "n_players": h["n_players"],
        })

    bbs = Counter(h["bb"] for h in hands if h["bb"])
    total_buyin = sum(ledger_buyin.values())
    first_ts = hands[0]["start"]
    last_ts = hands[-1]["end"]

    session = {
        "gid": GID,
        "url": f"https://www.pokernow.com/games/{GID}",
        "total_hands": len(hands),
        "first_hand_time": first_ts, "last_hand_end": last_ts,
        "blinds": f"10/20 (BB分布: {dict(bbs)})",
        "total_buyin": round(total_buyin, 1),
        "players_in_hands": len(player_facts),
        "ledger_only": [
            {"nick": r["player_nickname"], "pid": r["player_id"], "net": r["net"]}
            for r in ledger_rows
            if r["player_id"] not in player_facts
        ],
        "admin_adjustments": admin_adjs,
        "avg_hand_dur_s": round(sum(h["dur_s"] for h in hands) / len(hands), 1),
        "avg_players_per_hand": round(sum(h["n_players"] for h in hands) / len(hands), 2),
    }

    facts = {"session": session, "players": player_facts, "top_pots": top_pots_md}
    with open(os.path.join(OUT, f"deep_facts_{GID}.json"), "w", encoding="utf-8") as f:
        json.dump(facts, f, ensure_ascii=False, indent=1)

    # ------------------------------------------------------------------ #
    # MD 片段
    # ------------------------------------------------------------------ #
    frag = io.StringIO()
    frag.write("## 榜单\n\n")
    frag.write("| 玩家 | 手数 | 净盈亏(账本) | bb/100 | 重买次数 | 入池率 | 赢池率 | 最大回撤 | 平均动作(s) |\n")
    frag.write("|---|---|---|---|---|---|---|---|---|\n")
    order = sorted(player_facts.values(), key=lambda p: p["ledger_net"], reverse=True)
    for p in order:
        win_rate = ps.pct(p["pots_won"], p["pots"]) if p["pots"] else ""
        frag.write(f"| {p['nick']} | {p['hands']} | {p['ledger_net']:+,.0f} | {p['bb100']} "
                   f"| {p['rebuy_count']} | {p['vpip_pct']}% | {win_rate}% "
                   f"| -{p['max_drawdown']:,.0f} | {p['avg_action_s']} |\n")

    frag.write("\n## 每人明细\n")
    for p in order:
        pid = [k for k, v in player_facts.items() if v is p][0]
        frag.write(f"\n### {p['nick']} ({pid})\n")
        frag.write(f"- 净盈亏: 账本 {p['ledger_net']:+,.0f} / 按手合计 {p['hand_net_sum']:+,.0f};"
                   f" 重买 {p['rebuy_count']} 次, 总买入 {p['ledger_buyin']:,.0f}\n")
        frag.write(f"- HUD: VPIP {p['vpip_pct']}% / PFR {p['pfr_pct']}% / 3Bet {p['threebet_pct']}%"
                   f" / AF {p['af']} / CBet {p['cbet_pct']}% / WTSD {p['wtsd_pct']}% / W$SD {p['wsd_pct']}%\n")
        frag.write(f"- 入池 {p['pots']} 次, 赢池 {p['pots_won']} 次(不摊牌 {p['pots_won_noshow']} /"
                   f" 摊牌 {p['pots_won_show']}); 看翻牌 {p['seen_flop']} 次\n")
        frag.write(f"- 出场: 第 {p['first_hand']}~{p['last_hand']} 手\n")
        frag.write(f"- 曲线: 峰值 {p['peak_cum']:+,.0f}(第{p['peak_hand']}手),"
                   f" 最大回撤 -{p['max_drawdown']:,.0f}(第{p['dd_from']}→{p['dd_to']}手),"
                   f" 终值 {p['final_cum']:+,.0f}\n")
        bw, bl = p["biggest_win"], p["biggest_loss"]
        if bw:
            frag.write(f"- 最大单手赢: 第{bw['hand']}手 +{bw['net']:,.0f}, 底池{bw['pot']:,.0f},"
                       f" 牌面[{bw['board']}], 手牌[{bw['cards'] or '未摊'}]{('→' + bw['cat']) if bw['cat'] else ''},"
                       f" 赢家: {','.join(bw['winners'])}\n")
        if bl:
            frag.write(f"- 最大单手输: 第{bl['hand']}手 {bl['net']:,.0f}, 底池{bl['pot']:,.0f},"
                       f" 牌面[{bl['board']}], 手牌[{bl['cards'] or '未摊'}]{('→' + bl['cat']) if bl['cat'] else ''},"
                       f" 赢家: {','.join(bl['winners'])}\n")
        if p["allins"]:
            aw = sum(1 for a in p["allins"] if a["won"])
            frag.write(f"- All-in {len(p['allins'])} 次(赢 {aw}): "
                       + ", ".join(f"#{a['hand']}{'✓' if a['won'] else '✗'}{a['net']:+,.0f}"
                                   for a in p["allins"]) + "\n")
        if p["showdowns"]:
            frag.write("- 摊牌明细:\n\n")
            frag.write("| 手# | 手牌 | 成牌 | 结果 | 净盈亏 | 底池 | 牌面 |\n|---|---|---|---|---|---|---|\n")
            for s in p["showdowns"]:
                frag.write(f"| {s['hand']} | {s['cards']} | {s['cat']} | {s['result']} "
                           f"| {s['net']:+,.0f} | {s['pot']:,.0f} | {s['board']} |\n")
            frag.write("\n")

    frag.write("\n## 最大底池 Top10\n\n")
    frag.write("| 手# | 时间 | 底池 | 赢家 | 赢得 | 牌型 | 牌面 | 摊牌 |\n")
    frag.write("|---|---|---|---|---|---|---|---|\n")
    for t in top_pots_md:
        frag.write(f"| {t['hand']} | {t['time']} | {t['pot']:,.0f} | {t['winner']} | {t['won_amt']:,.0f} "
                   f"| {t['label']} | {t['board']} | {t['showdown']} |\n")

    frag.write("\n## 会话信息\n\n")
    frag.write(json.dumps(session, ensure_ascii=False, indent=1))
    frag.write("\n")

    with open(os.path.join(OUT, f"report_fragments_{GID}.md"), "w", encoding="utf-8") as f:
        f.write(frag.getvalue())

    # ------------------------------------------------------------------ #
    # 图表
    # ------------------------------------------------------------------ #
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = ["#2e7d32", "#1565c0", "#c62828", "#ef6c00", "#6a1b9a",
              "#00838f", "#4e342e", "#455a64"]

    fig, ax = plt.subplots(figsize=(11, 6), dpi=110)
    for i, p in enumerate(order):
        xs = [h for h, _ in p["cum_series"]]
        ys = [c for _, c in p["cum_series"]]
        ax.plot(xs, ys, label=f"{p['nick']} ({p['ledger_net']:+,.0f})",
                color=colors[i % len(colors)], lw=1.6)
    ax.axhline(0, color="gray", lw=0.8, ls="--")
    ax.set_xlabel("Hand #")
    ax.set_ylabel("Cumulative net (chips)")
    ax.set_title(f"Cumulative Net Winnings — {GID} (blinds 10/20)")
    ax.legend(loc="upper left", fontsize=9)
    ax.grid(alpha=0.25)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, f"chart_{GID}_cumulative.png"))
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(8, 6), dpi=110)
    for i, p in enumerate(order):
        if p["vpip_pct"] == "" or p["pfr_pct"] == "":
            continue
        ax.scatter(p["vpip_pct"], p["pfr_pct"],
                   s=max(60, p["hands"] * 3),
                   color="#2e7d32" if p["ledger_net"] > 0 else "#c62828",
                   alpha=0.55, edgecolors="k", zorder=3)
        ax.annotate(f"{p['nick']}\n({p['ledger_net']:+,.0f})",
                    (p["vpip_pct"], p["pfr_pct"]),
                    textcoords="offset points", xytext=(8, 6), fontsize=9)
    ax.set_xlabel("VPIP %")
    ax.set_ylabel("PFR %")
    ax.set_title("Style Map: VPIP vs PFR (size=hands, green=winner)")
    ax.grid(alpha=0.25)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, f"chart_{GID}_vpip_pfr.png"))
    plt.close(fig)

    if zero_sum_warnings:
        print(f"[warn] {len(zero_sum_warnings)} hands NOT zero-sum: {zero_sum_warnings[:10]}")
    else:
        print("zero-sum check: all 100 hands OK")
    print("done:")
    print(" -", os.path.join(OUT, f"deep_facts_{GID}.json"))
    print(" -", os.path.join(OUT, f"report_fragments_{GID}.md"))
    print(" -", os.path.join(OUT, f"chart_{GID}_cumulative.png"))
    print(" -", os.path.join(OUT, f"chart_{GID}_vpip_pfr.png"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
