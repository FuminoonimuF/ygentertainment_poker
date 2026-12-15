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


def with_text_log(rec: dict) -> dict:
    """附带结构化文字行动线(回放页文字日志页签使用)。"""
    from game.textlog import build_text_log
    names = {}
    for p in rec.get("players", []):
        try:
            names[int(p.get("pid"))] = str(p.get("name") or "")
        except Exception:                          # noqa: BLE001
            continue
    out = dict(rec)
    out["text_log"] = build_text_log(rec.get("hand") or {}, names)
    return out