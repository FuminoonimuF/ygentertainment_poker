# -*- coding: utf-8 -*-
"""Beta 手牌日志查询:供回放页/历史列表使用。

日志由 game/server.py 追加写入 GAME_DATA_MODE 对应目录(data/beta 或 data/live),
一行一手,包含完整动作、公共牌、底池与结算。
"""
from __future__ import annotations

import copy
import glob
import json
import os

from game.data_paths import DATA_DIR

ROOT = os.path.dirname(os.path.abspath(__file__))
BETA_DIR = DATA_DIR


def _iter_records():
    """按时间从新到旧遍历手牌记录;坏行跳过。"""
    paths = sorted(glob.glob(os.path.join(BETA_DIR, "hands-*.jsonl")), reverse=True)
    for path in paths:
        try:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()
        except OSError:
            continue
        for line in reversed(lines):
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except Exception:                      # noqa: BLE001
                continue
            if rec.get("t") == "hand" and rec.get("table") and rec.get("hand"):
                yield rec


def _names(rec: dict) -> dict[int, str]:
    out = {}
    for p in rec.get("players", []):
        try:
            out[int(p.get("pid"))] = str(p.get("name") or f"玩家{p.get('pid')}")
        except Exception:                          # noqa: BLE001
            continue
    return out


def summary(rec: dict) -> dict:
    h = rec["hand"]
    names = _names(rec)
    pots = h.get("pots") or []
    win_pids = []
    for pot in pots:
        for pid in pot.get("winners", []):
            if pid not in win_pids:
                win_pids.append(pid)
    return {
        "hand_id": h.get("hand_id", ""),
        "at": rec.get("at", ""),
        "board": h.get("board", ""),
        "board2": h.get("board2", "") or "",
        "two_runs": bool(h.get("two_runs")),
        "players": len(h.get("players") or []),
        "pot": sum(int(p.get("amount") or 0) for p in pots),
        "winners": [names.get(pid, str(pid)) for pid in win_pids],
        "winner_pids": win_pids,
    }


def recent_hands(table: str, limit: int = 40) -> list[dict]:
    if not table:
        return []
    out = []
    for rec in _iter_records():
        if rec.get("table") != table:
            continue
        out.append(summary(rec))
        if len(out) >= max(1, min(int(limit or 40), 100)):
            break
    return out


def find_hand(table: str, hand_id: str) -> dict | None:
    if not table or not hand_id:
        return None
    for rec in _iter_records():
        if rec.get("table") != table:
            continue
        if str(rec["hand"].get("hand_id", "")) == str(hand_id):
            return rec
    return None


def _iter_shows(table: str, hand_id: str) -> list[dict]:
    out = []
    paths = sorted(glob.glob(os.path.join(BETA_DIR, "shows-*.jsonl")), reverse=True)
    for path in paths:
        try:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()
        except OSError:
            continue
        for line in lines:
            try:
                rec = json.loads(line)
            except Exception:                      # noqa: BLE001
                continue
            if (rec.get("t") == "show" and rec.get("table") == table
                    and str(rec.get("hand_id", "")) == str(hand_id)):
                out.append(rec)
    return out


def with_text_log(rec: dict) -> dict:
    """返回脱敏后的回放记录:底牌只包含本手 Show 过的牌。"""
    from game.textlog import build_text_log, fmt_card
    table = str(rec.get("table") or "")
    raw_hand = rec.get("hand") or {}
    hand = copy.deepcopy(raw_hand)
    hand_id = str(hand.get("hand_id", ""))
    shown: dict[int, list[str]] = {}
    shown_src = rec.get("shown") or hand.get("shown") or {}
    for pid, cards in shown_src.items():
        try:
            shown[int(pid)] = [str(c) for c in cards]
        except Exception:                          # noqa: BLE001
            continue
    show_events = _iter_shows(table, hand_id)
    for ev in show_events:
        try:
            pid = int(ev.get("pid"))
        except Exception:                          # noqa: BLE001
            continue
        card = str(ev.get("card") or "")
        if not card:
            continue
        arr = shown.setdefault(pid, [])
        if card not in arr:
            arr.append(card)
    # 未 Show 的底牌不进入 API
    for p in hand.get("players", []):
        try:
            pid = int(p.get("pid"))
        except Exception:                          # noqa: BLE001
            continue
        p["hole"] = " ".join(shown.get(pid, []))
    names = {}
    for p in rec.get("players", []):
        try:
            names[int(p.get("pid"))] = str(p.get("name") or "")
        except Exception:                          # noqa: BLE001
            continue
    out = dict(rec)
    out["hand"] = hand
    out["showdown_hands"] = (rec.get("showdown_hands")
                             or hand.get("showdown_hands") or [])
    text_log = build_text_log(hand, names)
    for pid, cards in shown.items():
        if not cards:
            continue
        text_log.append({"t": "action",
                         "text": f"{names.get(pid, pid)} Show "
                                 + " ".join(fmt_card(c) for c in cards)})
    out["text_log"] = text_log
    return out
