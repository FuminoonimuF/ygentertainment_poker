# -*- coding: utf-8 -*-
"""牌与牌堆:牌为 (rank:int 2..14, suit:str in "shdc")。"""
from __future__ import annotations

import random

SUITS = "shdc"
RANK_CHARS = {2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9",
              10: "T", 11: "J", 12: "Q", 13: "K", 14: "A"}


def full_deck() -> list[tuple[int, str]]:
    return [(r, s) for r in range(2, 15) for s in SUITS]


def shuffle(deck: list[tuple[int, str]], seed: int | None = None) -> None:
    random.Random(seed).shuffle(deck)


def card_str(c: tuple[int, str]) -> str:
    return RANK_CHARS[c[0]] + c[1]


def cards_str(cs) -> str:
    return " ".join(card_str(c) for c in cs)
