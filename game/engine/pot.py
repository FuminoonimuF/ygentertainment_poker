# -*- coding: utf-8 -*-
"""边池与分配:按玩家总投入分层建池,支持多次发牌(RIT)拆分与奇数筹码。"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Pot:
    amount: int
    eligible: list[int]      # 有资格分该池的 pid


def side_pots(contrib: dict[int, int], folded: set[int]) -> list[Pot]:
    """contrib: pid→本手总投入(含盲注/弃牌者);folded:已弃牌 pid 集合。
    返回按层建好的边池(含弃牌者的死钱,但弃牌者无资格)。"""
    levels = sorted({v for v in contrib.values() if v > 0})
    pots: list[Pot] = []
    prev = 0
    for lv in levels:
        chunk = 0
        for pid, amt in contrib.items():
            chunk += min(amt, lv) - min(amt, prev) if amt > prev else 0
        elig = [pid for pid, amt in contrib.items()
                if amt >= lv and pid not in folded]
        if chunk > 0:
            if pots and pots[-1].eligible == elig:
                pots[-1].amount += chunk
            else:
                pots.append(Pot(chunk, elig))
        prev = lv
    return pots


def split_with_odd(pot: int, winners: list[int], order: list[int]) -> dict[int, int]:
    """pot 分给 winners;商均分,余数按 order(顺时针)依次给 1 个筹码。"""
    if not winners:
        return {}
    base, rem = divmod(pot, len(winners))
    out = {pid: base for pid in winners}
    wset = set(winners)
    seq = [pid for pid in order if pid in wset] or winners
    for i in range(rem):
        out[seq[i % len(seq)]] += 1
    return out
