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
    best = None
    for combo in itertools.combinations(cards, 5):
        ev = hp.eval5(list(combo))
        if best is None or ev > best:
            best = ev
    return best


def cat_name(ev) -> str:
    return CAT_NAMES[ev[0]]
