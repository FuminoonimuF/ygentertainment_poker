# -*- coding: utf-8 -*-
"""每手日志深度解析:牌力评估、摊牌判定、关键事件抽取。

核心函数 analyze_logs(gid, logs) → (hands, hr_list):
  hands    每手的深度记录 dict(底池/牌面/赢家/摊牌/allin/用时)
  hr_list  pokernow_stats.HandResult 列表(供 HUD 聚合)
"""
from __future__ import annotations

import itertools
import os
import random
import re
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import pokernow_stats as ps  # noqa: E402

TZ8 = timezone(timedelta(hours=8))

# --------------------------------------------------------------------------- #
# 牌力评估
# --------------------------------------------------------------------------- #
RANK_MAP = {"2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
            "10": 10, "T": 10, "J": 11, "Q": 12, "K": 13, "A": 14}
CAT_NAMES = ["高牌", "一对", "两对", "三条", "顺子", "同花", "葫芦", "四条", "同花顺"]
RANK_STR = {10: "10", 11: "J", 12: "Q", 13: "K", 14: "A"}


def parse_cards(s: str):
    out = []
    for c in s.split(","):
        c = c.strip()
        if not c:
            continue
        try:
            out.append((RANK_MAP[c[:-1]], c[-1]))
        except KeyError:
            continue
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


def card_str(c):
    return RANK_STR.get(c[0], str(c[0])) + c[1]


def board_str(board):
    return " ".join(card_str(c) for c in board)


FULL_DECK = [(r, s) for r in range(2, 15) for s in "♠♥♦♣"]


def equity_at(hero, opps, board, mc_n=1500):
    """allin 时刻 Hero 对已知对手牌的赢率(平分底池算半赢)。

    board 为 allin 时刻的公共牌:翻牌/转牌圈全下时剩余公共牌组合数
    (946/44)可穷举,精确;翻前全下组合过多,用固定种子蒙特卡洛。
    opps: 对手洞牌列表(仅摊牌亮出的牌可知)。
    """
    used = set(hero) | set(board)
    for o in opps:
        used |= set(o)
    deck = [c for c in FULL_DECK if c not in used]
    need = 5 - len(board)
    if need <= 0:
        combos = [()]
    elif need <= 2:
        combos = list(itertools.combinations(deck, need))
    else:
        rnd = random.Random(42)
        combos = [tuple(rnd.sample(deck, need)) for _ in range(mc_n)]
    wins = ties = 0.0
    for cb in combos:
        b = list(board) + list(cb)
        hv = eval_best(list(hero) + b)
        ov = max(eval_best(list(o) + b) for o in opps)
        if hv > ov:
            wins += 1
        elif hv == ov:
            ties += 1
    return (wins + ties / 2) / len(combos)


# --------------------------------------------------------------------------- #
# 消息正则
# --------------------------------------------------------------------------- #
RE_COLLECT_WITH = re.compile(
    r'^"([^"]*) @ ([^"]*)" collected ([\d.]+) from (?:pot|side pot|the pot) '
    r'with (.+?) \(combination')
RE_SHOW_CARDS = re.compile(r'^"([^"]*) @ ([^"]*)" shows a (.+?)\.?$')
RE_ALLIN = re.compile(r'^"([^"]*) @ ([^"]*)" (?:calls|bets|raises to) .*and go all in')
RE_ACTION = re.compile(r'^"([^"]*) @ ([^"]*)" (?:calls|bets|raises to|checks|folds)')
RE_ADMIN_ADJ = re.compile(
    r'^The admin updated the player "([^"]*) @ ([^"]*)" stack from '
    r'(\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)')


def ts_str(micros) -> str:
    return datetime.fromtimestamp(int(micros) / 1e5, tz=TZ8).strftime("%Y-%m-%d %H:%M:%S")


def hm_str(micros) -> str:
    return datetime.fromtimestamp(int(micros) / 1e5, tz=TZ8).strftime("%H:%M:%S")


# --------------------------------------------------------------------------- #
# 主解析
# --------------------------------------------------------------------------- #

def analyze_logs(gid: str, logs: dict[str, list[dict]]):
    """解析整局缓存日志。

    返回 (hands, hr_list, admin_adjs, zero_sum_warnings):
      hands: 每手深度记录;hr_list: ps.HandResult;
      admin_adjs: 管理员调筹码事件;zero_sum_warnings: 净盈亏不为零的手。
    """
    hand_numbers = sorted(logs, key=lambda s: int(s))
    hands, hr_list, admin_adjs, zero_sum_warnings = [], [], [], []

    for key in hand_numbers:
        entries = sorted(logs[key], key=lambda e: int(e.get("createdAt", 0)))
        if not entries:
            continue
        hr = ps.parse_hand(entries)
        if hr is None:
            continue
        hr_list.append(hr)
        net_sum = sum(r["net"] for r in hr.players.values())
        if abs(net_sum) > 1.0:
            zero_sum_warnings.append((hr.hand_number, round(net_sum, 1)))

        board_flop, board_turn, board_river = [], [], []
        shown = {}       # pid -> raw cards str
        winners = []     # (pid, nick, amt, label)
        allins = set()
        allin_snaps = {}  # pid -> 首次全下时的公共牌快照(狗运判定用)
        timing = []      # (pid, secs)
        prev_t = None
        t0 = int(entries[0]["createdAt"])
        t1 = int(entries[-1]["createdAt"])

        for e in entries:
            msg = e.get("msg", "")
            t = int(e.get("createdAt", 0))

            if msg.startswith("-- ending hand"):
                break

            m = RE_ADMIN_ADJ.match(msg)
            if m:
                admin_adjs.append({
                    "hand": hr.hand_number, "nick": m.group(1), "pid": m.group(2),
                    "from": float(m.group(3)), "to": float(m.group(4)),
                    "delta": float(m.group(4)) - float(m.group(3)),
                    "time": hm_str(t),
                })
                continue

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
                allin_snaps.setdefault(
                    m.group(2), list(board_flop + board_turn + board_river))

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

        # 摊牌评估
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
                "vpip": rec["vpip"], "pfr": rec["pfr"],
                "threebet": rec["threebet"], "threebet_opp": rec["threebet_opp"],
                "saw_flop": rec["saw_flop"], "wtsd": rec["wtsd"], "wsd": rec["wsd"],
                "cbet": rec["cbet"], "cbet_opp": rec["cbet_opp"],
                "pf_bets": rec["pf_bets"], "pf_raises": rec["pf_raises"],
                "pf_calls": rec["pf_calls"], "folds": rec["folds"],
                "allin": pid in allins,
                "cards": shown.get(pid, ""),
            }

        # 狗运判定:赢家在关键全下时刻的赢率(仅统计亮牌的摊牌局)。
        # 两类赢家:① 自己全下后获胜(via=allin,参照点=自己的全下时刻);
        # ② 面对别人的全下跟注到底、当时落后却获胜(via=call,参照点=
        #    被跟注者的全下时刻;多个全下对手时取自己赢率最低的时刻)。
        # 参照对手 = 亮牌且摊牌牌力输给赢家的人。不能用「一分未收」
        # 判定:短全下后对手在边池赢回钱(collected>0)但主池仍输给
        # 赢家,同样是受害对手;与赢家平分底池的(牌力相同)不算对手。
        luck = []
        winner_pids = {w[0] for w in winners}

        def _victims_of(w):
            w_ev = evs.get(w)
            out = []
            for p in shown:
                if p == w:
                    continue
                p_ev = evs.get(p)
                if w_ev is not None and p_ev is not None:
                    if p_ev < w_ev:
                        out.append(p)
                elif hr.players.get(p, {}).get("collected", 0) <= 0:
                    out.append(p)   # 无法比牌时退回旧规则
            return out

        def _luck_entry(w, victims, snap, via):
            opp_holes = [parse_cards(shown[p]) for p in victims]
            eq = equity_at(parse_cards(shown[w]), opp_holes, snap)
            return {
                "pid": w,
                "nick": players[w]["nick"] if w in players else sd[w]["nick"],
                "eq_pct": round(eq * 100, 1),
                "board_at": board_str(snap),
                "cards": shown[w],
                "via": via,
                "victims": [{"nick": players[p]["nick"] if p in players
                                     else sd[p]["nick"],
                             "cards": shown[p]} for p in victims],
            }

        for pid, snap in allin_snaps.items():
            if pid not in winner_pids or pid not in shown:
                continue
            opp_pids = _victims_of(pid)
            if not opp_pids:
                continue   # 无人亮牌输给赢家(盖牌/平分),无参照不算狗运
            luck.append(_luck_entry(pid, opp_pids, snap, "allin"))

        # 跟注方:赢家自己没全下,但跟(面对)了别人的全下并获胜
        for pid in winner_pids:
            if pid in allin_snaps or pid not in shown:
                continue
            if hr.players.get(pid, {}).get("folds", 0):
                continue   # 盖牌后收回未跟注额/嘲讽亮牌的人不算跟注赢家
            victims = _victims_of(pid)
            jam_snaps = [allin_snaps[a] for a in victims if a in allin_snaps]
            if not jam_snaps:
                continue   # 手下败将里没有全下者,只是普通摊牌赢
            opp_holes = [parse_cards(shown[p]) for p in victims]
            snap = min(jam_snaps,
                       key=lambda s: equity_at(parse_cards(shown[pid]),
                                               opp_holes, s))
            luck.append(_luck_entry(pid, victims, snap, "call"))

        hands.append({
            "gid": gid,
            "n": hr.hand_number,
            "hand_id": hr.hand_id,
            "start": ts_str(t0), "end": hm_str(t1),
            "start_hm": hm_str(t0),
            "dur_s": round((t1 - t0) / 1e5, 1),
            "bb": hr.big_blind,
            "pot": round(pot, 2),
            "board": board_str(board),
            "n_players": len(hr.players),
            "showdown_flag": hr.showdown,
            "winners": [{"pid": w[0], "nick": w[1], "amt": w[2], "label": w[3]}
                        for w in winners],
            "showdown": sd,
            "players": players,
            "timing": timing,
            "luck": luck,
        })

    return hands, hr_list, admin_adjs, zero_sum_warnings


def player_session_facts(hands: list[dict], agg: dict) -> dict:
    """基于每手深度记录,汇总每位玩家的会话事实(复盘文档用)。"""
    facts = {}
    for pid, a in agg.items():
        per_hand, cum_series, sds, allin_events = [], [], [], []
        biggest_win = biggest_loss = None
        pots = pots_won = pots_won_noshow = pots_won_show = seen_flop = 0
        timing_sum, timing_n = 0.0, 0
        first_hand = last_hand = None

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
                                "winners": [f"{w['nick']}(+{w['amt']:.0f})"
                                            for w in h["winners"]]}
            for p, dt in h["timing"]:
                if p == pid:
                    timing_sum += dt
                    timing_n += 1

        cum, peak, peak_hand, max_dd = 0.0, 0.0, first_hand, 0.0
        dd_from = dd_to = None
        for hn, net in per_hand:
            cum += net
            cum_series.append((hn, round(cum, 1)))
            if cum > peak:
                peak, peak_hand = cum, hn
            dd = peak - cum
            if dd > max_dd:
                max_dd, dd_from, dd_to = dd, peak_hand, hn

        avg_bb = (a["bb_sum"] / a["bb_hands"]) if a.get("bb_hands") else 20.0
        facts[pid] = {
            "nick": a["nick"],
            "hands": a["hands"],
            "first_hand": first_hand, "last_hand": last_hand,
            "pots": pots, "pots_won": pots_won,
            "pots_won_noshow": pots_won_noshow, "pots_won_show": pots_won_show,
            "seen_flop": seen_flop,
            "showdowns": sds,
            "allins": allin_events,
            "biggest_win": biggest_win, "biggest_loss": biggest_loss,
            "max_drawdown": round(max_dd, 1), "dd_from": dd_from, "dd_to": dd_to,
            "peak_cum": round(peak, 1), "peak_hand": peak_hand,
            "final_cum": round(cum, 1),
            "avg_action_s": round(timing_sum / timing_n, 1) if timing_n else None,
            "cum_series": cum_series,
            "hand_net_sum": round(sum(n for _, n in per_hand), 1),
            "avg_bb": avg_bb,
        }
    return facts
