# -*- coding: utf-8 -*-
"""Beta 手牌日志查询:供回放页/历史列表使用。

日志由 game/server.py 追加写入 game/data/beta/hands-YYYYMMDD.jsonl,
一行一手,包含完整动作、公共牌、底池与结算。
"""
from __future__ import annotations

import glob
import json
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
BETA_DIR = os.path.join(ROOT, "data", "beta")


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


def _parse_cards(text) -> list[tuple[int, str]]:
    rank_map = {"A": 14, "K": 13, "Q": 12, "J": 11, "T": 10}
    out = []
    for tok in str(text or "").split():
        if len(tok) < 2:
            continue
        rs, suit = tok[:-1].upper(), tok[-1].lower()
        try:
            v = rank_map.get(rs) or int(rs)
        except ValueError:
            continue
        if 2 <= v <= 14 and suit in ("s", "h", "d", "c"):
            out.append((v, suit))
    return out


def showdown_hands(rec: dict) -> list[dict]:
    """摊牌玩家的牌型(用于回放页结算区)。"""
    from game.engine.evaluator import best7, cat_name
    hand = rec.get("hand") or {}
    board = _parse_cards(hand.get("board"))
    names = {}
    for p in rec.get("players", []):
        try:
            names[int(p.get("pid"))] = str(p.get("name") or "")
        except Exception:                          # noqa: BLE001
            continue
    out = []
    for p in hand.get("players") or []:
        if p.get("folded"):
            continue
        hole = _parse_cards(p.get("hole"))
        if len(hole) + len(board) < 5:
            continue
        best = best7(hole + board)
        out.append({"pid": p.get("pid"),
                    "name": names.get(p.get("pid"), f"玩家{p.get('pid')}"),
                    "cat": cat_name(best)})
    return out


def with_text_log(rec: dict) -> dict:
    """附带结构化文字行动线与摊牌牌型(回放页使用)。"""
    from game.textlog import build_text_log
    names = {}
    for p in rec.get("players", []):
        try:
            names[int(p.get("pid"))] = str(p.get("name") or "")
        except Exception:                          # noqa: BLE001
            continue
    out = dict(rec)
    out["text_log"] = build_text_log(rec.get("hand") or {}, names)
    try:
        out["showdown_hands"] = showdown_hands(rec)
    except Exception:                              # noqa: BLE001
        out["showdown_hands"] = []
    return out