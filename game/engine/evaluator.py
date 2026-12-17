# -*- coding: utf-8 -*-
"""牌力评估:复用看板 pipeline/handparse 的 eval5 口径,7 选 5。"""
from __future__ import annotations

import itertools
import os
import sys

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from pipeline import handparse as hp  # noqa: E402

CAT_NAMES = hp.CAT_NAMES  # 高牌/一对/…/同花顺


def best7(cards: list[tuple[int, str]]):
    """7 张里选最佳 5 张,返回 eval 元组(越大越好)。"""
    return best7_combo(cards)[0]


def best7_combo(cards: list[tuple[int, str]]):
    """7 张里选最佳 5 张,返回 (eval 元组, 构成最佳牌型的 5 张牌)。"""
    best = None
    combo_best = None
    for combo in itertools.combinations(cards, 5):
        ev = hp.eval5(list(combo))
        if best is None or ev > best:
            best = ev
            combo_best = combo
    return best, list(combo_best or [])


def cat_name(ev) -> str:
    return CAT_NAMES[ev[0]]


_RANK_STR = {10: "10", 11: "J", 12: "Q", 13: "K", 14: "A"}


def _r(v: int) -> str:
    return _RANK_STR.get(v, str(v))


def cat_detail(ev) -> str:
    """牌型关键大小,如一对 3、两对 3 5、同花 A。"""
    if not ev:
        return ""
    cat, rest = ev[0], ev[1:]
    if cat in (0, 1, 3, 4, 5, 7, 8):
        return _r(rest[0]) if rest else ""
    if cat == 2:                      # 两对:低对在前,便于一眼区分
        return f"{_r(rest[1])} {_r(rest[0])}"
    if cat == 6:                      # 葫芦:三条 + 对子
        return f"{_r(rest[0])} {_r(rest[1])}"
    return ""


def cat_label(ev) -> str:
    """摊牌展示用:牌型 + 大小,如 一对 3 / 同花 A / 两对 3 5。"""
    name = cat_name(ev) if ev else ""
    detail = cat_detail(ev)
    return f"{name} {detail}".strip() if detail else name
