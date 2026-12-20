# -*- coding: utf-8 -*-
"""把一手牌的动作历史转成直观的文字行动线。

输出为结构化行,供牌桌底部日志与回放页「文字日志」页签共用:
  {t: street|blind|action|summary|result, text: ...}
"""
from __future__ import annotations

import re

SUITS = {"s": "♠", "h": "♥", "d": "♦", "c": "♣"}
RANKS = {14: "A", 13: "K", 12: "Q", 11: "J"}
STREET_NAMES = {
    "preflop": "翻牌前 PREFLOP", "flop": "翻牌 FLOP",
    "turn": "转牌 TURN", "river": "河牌 RIVER",
}

_RE_CARD = re.compile(r"^(10|[2-9AKQJT]|\d{1,2})([shdc])$", re.I)


def fmt_card(token: str) -> str:
    m = _RE_CARD.match(str(token or ""))
    if not m:
        return str(token or "")
    rs = m.group(1).upper()
    v = {"A": 14, "K": 13, "Q": 12, "J": 11, "T": 10}.get(rs)
    if v is None:
        v = int(rs)
    return (RANKS.get(v) or str(v)) + SUITS[m.group(2).lower()]


def fmt_cards(text: str) -> str:
    return " ".join(fmt_card(c) for c in str(text or "").split())


def build_text_log(hand: dict, names: dict | None = None,
                   in_progress: bool = False) -> list[dict]:
    """返回 [{t, text}]。names: pid -> 显示名。"""
    names = names or {}
    players = hand.get("players") or []
    pids = [p.get("pid") for p in players]
    by_pid = {p.get("pid"): p for p in players}
    by_seat = {p.get("seat"): p.get("pid") for p in players if p.get("seat") is not None}

    def nm(pid) -> str:
        return str(names.get(pid) or f"玩家{pid}")

    lines: list[dict] = []
    bets = {pid: 0 for pid in pids}
    stacks = {p.get("pid"): int(p.get("stack_before") or 0) for p in players}
    street = "preflop"
    flushed = False
    board_len = 0

    def add(kind: str, text: str):
        lines.append({"t": kind, "text": text})

    def flush_summary(prefix: str = "本街投入"):
        nonlocal flushed
        if flushed:
            return
        parts = [f"{nm(pid)} {bets.get(pid, 0)}" for pid in pids]
        if parts:
            add("summary", f"{prefix}: " + " · ".join(parts))
        flushed = True

    add("street", f"【{STREET_NAMES.get(street)}】")

    actions = hand.get("actions") or []
    start = next((a for a in actions if a.get("t") == "start"), None)
    blinds = hand.get("blinds") or {}
    if start and start.get("blind_seats"):
        seats = start["blind_seats"]
        sb_pid = by_seat.get(seats[0]) if len(seats) > 0 else None
        bb_pid = by_seat.get(seats[1]) if len(seats) > 1 else None
        sb = int(blinds.get("sb") or 0)
        bb = int(blinds.get("bb") or 0)
        for pid, amt in ((sb_pid, sb), (bb_pid, bb)):
            if pid is None:
                continue
            pay = max(0, min(amt, stacks.get(pid, 0)))
            bets[pid] = pay
            stacks[pid] = stacks.get(pid, 0) - pay
        add("blind", f"盲注: {nm(sb_pid)} {sb} / {nm(bb_pid)} {bb}")

    ended = False
    for a in actions:
        t = a.get("t")
        if t == "board":
            flush_summary()
            street = a.get("street") or street
            cards = str(a.get("cards") or "").split()
            fresh = cards[board_len:]
            board_len = len(cards)
            add("street", f"【{STREET_NAMES.get(street, street)}】{fmt_cards(' '.join(fresh))}")
            bets = {pid: 0 for pid in pids}
            flushed = False
            continue
        if t == "rit_run":
            add("street", f"【跑马第二轮】{fmt_cards(a.get('board2'))}")
            continue
        if t in ("rit_ask", "rit_choice", "start"):
            continue
        if t == "action":
            pid = a.get("pid")
            if pid not in bets:
                continue
            action = a.get("action")
            to = int(a.get("to") or 0)
            delta = max(0, to - bets.get(pid, 0))
            if action == "fold":
                text = "弃牌"
            elif action == "check":
                text = "过牌"
            elif action == "call":
                pay = max(0, min(delta, stacks.get(pid, 0)))
                stacks[pid] = stacks.get(pid, 0) - pay
                bets[pid] = to
                text = f"跟注 {pay}"
            elif action == "raise_to":
                pay = max(0, min(delta, stacks.get(pid, 0)))
                stacks[pid] = stacks.get(pid, 0) - pay
                open_bet = not any(v > 0 for v in bets.values())
                bets[pid] = to
                verb = "下注" if open_bet else "加注"
                text = f"{verb} +{pay}(本街至 {to})"
            else:
                text = str(action)
            if a.get("all_in"):
                text += " · 全下"
            add("action", f"{nm(pid)} {text}")
            continue
        if t == "showdown":
            flush_summary()
            if hand.get("board2"):
                add("street", f"【跑马第二轮】{fmt_cards(hand.get('board2'))}")
            add("street", "【摊牌】")
            for pot in a.get("pots") or hand.get("pots") or []:
                win = "/".join(nm(pid) for pid in pot.get("winners") or [])
                run = "第2轮 " if int(pot.get("run") or 1) > 1 else ""
                add("result", f"{run}{win} 赢 {pot.get('amount', 0)}"
                              + (f"({pot.get('name')})" if pot.get("name") else ""))
            ended = True
            continue
        if t == "win":
            flush_summary()
            add("result", f"{nm(a.get('pid'))} 赢得底池 {a.get('amount', 0)}(其他人弃牌)")
            ended = True
            continue

    if in_progress and not ended:
        flush_summary("本街投入(进行中)")
    return lines