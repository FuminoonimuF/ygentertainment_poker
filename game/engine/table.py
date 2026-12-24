# -*- coding: utf-8 -*-
"""牌桌/房间层:座位分配(前一日收益排序,≤12)、房主设置(BB/后手上限)、
自助买入(buyin)/卖出(buyout)、账本事件与手牌历史归档。

账务沿用现有 ledger 口径:净盈亏 = 累计卖出 + 离桌筹码 - 累计买入。
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

from .hand import Hand, HandPlayer, HandError
from game.timing_config import TIMING


@dataclass
class TableSettings:
    bb: int = 100
    buy_cap: int = 10000       # 每人**后手上限**(同时为单次买入上限;累计买入不限)
    min_buy: int = 100         # 单次买入下限(默认 1BB)
    rit_enabled: bool = True   # 兼容旧字段: False 等价于 rit_mode="once"
    rit_mode: str = "ask"      # once=发一次 / twice=发两次 / ask=询问全下玩家
    turn_seconds: int = int(TIMING["turn"]["default_turn_seconds"])   # 行动倒计时(房主可设置)
    show_seconds: int = int(TIMING["show"]["default_show_seconds"])   # 每手 Show / 两手牌之间的间隔(房主可设置)
    max_seats: int = 10

    @property
    def sb(self) -> int:
        return max(1, self.bb // 2)


@dataclass
class SeatPlayer:
    pid: int
    name: str
    identity: str = ""
    seat: int | None = None
    stack: int = 0
    total_buyin: int = 0
    total_buyout: int = 0
    sitting_out: bool = True


class Table:
    def __init__(self, settings: TableSettings | None = None,
                 prev_day_net: dict[str, int] | None = None,
                 clock=None):
        self.settings = settings or TableSettings()
        self.prev_day_net = prev_day_net or {}
        self.clock = clock or (lambda: int(time.time()))
        self.players: dict[int, SeatPlayer] = {}
        self.seat_owner: dict[int, int] = {}
        self.ledger: list[dict] = []
        self.hands: list[dict] = []
        self.hand_seq = 0
        self.last_button = 0

    # ---------------- 就坐 ----------------
    def assign_seats(self, ordered_pids: list[int]) -> None:
        """按给定优先级(order)分配 1..N 座,上限 max_seats。"""
        for pid in ordered_pids[: self.settings.max_seats]:
            p = self.players[pid]
            if p.seat is not None:
                continue
            seat = self._free_seat()
            if seat is None:
                break
            p.seat = seat
            self.seat_owner[seat] = pid

    def _free_seat(self) -> int | None:
        for s in range(1, self.settings.max_seats + 1):
            if s not in self.seat_owner:
                return s
        return None

    def seating_order(self, pids_by_arrival: list[int]) -> list[int]:
        """前一日收益降序优先,无记录者按到场顺序排后。"""
        def key(pid):
            ident = self.players[pid].identity
            net = self.prev_day_net.get(ident)
            return (0, -net) if net is not None else (1, 0)
        ranked = sorted([pid for pid in pids_by_arrival
                         if self.prev_day_net.get(self.players[pid].identity) is not None],
                        key=key)
        others = [pid for pid in pids_by_arrival if pid not in ranked]
        return ranked + others

    def sit(self, pid: int, name: str, identity: str = "") -> SeatPlayer:
        p = self.players.get(pid)
        if p is None:
            p = SeatPlayer(pid=pid, name=name, identity=identity)
            self.players[pid] = p
        return p

    # ---------------- 账务:自助买入/卖出 ----------------
    def buyin(self, pid: int, amount: int) -> None:
        p = self.players[pid]
        if amount <= 0:
            raise HandError("买入金额需 > 0")
        if amount < self.settings.min_buy:
            raise HandError(f"单次买入不得低于 {self.settings.min_buy}")
        if amount > self.settings.buy_cap:
            raise HandError(
                f"单次买入不得超过后手上限 {self.settings.buy_cap}")
        room = self.settings.buy_cap - p.stack
        if amount > room:
            raise HandError(
                f"超出后手上限:当前后手 {p.stack},最多还可买 {max(0, room)}")
        p.stack += amount
        p.total_buyin += amount
        p.sitting_out = False
        self._ledger("buyin", p, amount)

    def buyout(self, pid: int, amount: int | None = None) -> None:
        """自助卖出:默认卖出当前全部筹码;金额不得超过当前筹码。"""
        p = self.players[pid]
        amt = p.stack if amount is None else int(amount)
        if amt <= 0:
            raise HandError("卖出金额需 > 0")
        if amt > p.stack:
            raise HandError("卖出金额超过当前筹码")
        p.stack -= amt
        p.total_buyout += amt
        if p.stack == 0:
            p.sitting_out = True
        self._ledger("buyout", p, amt)

    def _ledger(self, kind: str, p: SeatPlayer, amount: int):
        self.ledger.append({"t": kind, "pid": p.pid, "name": p.name,
                            "identity": p.identity, "amount": amount,
                            "stack_after": p.stack, "ts": self.clock()})

    def settlement(self, cash_out: bool = True) -> dict[int, dict]:
        """结算:可选把剩余筹码自动卖出;返回每人净盈亏(与 ledger 口径一致)。"""
        rows = {}
        for p in self.players.values():
            if cash_out and p.stack > 0 and p.seat is not None:
                self.buyout(p.pid)
            rows[p.pid] = {"name": p.name, "identity": p.identity,
                           "buyin": p.total_buyin, "buyout": p.total_buyout,
                           "stack_left": p.stack,
                           "net": p.total_buyout - p.total_buyin}
        return rows

    # ---------------- 开局 ----------------
    def _next_occupied(self, seat: int) -> int | None:
        s = seat
        for _ in range(self.settings.max_seats):
            s = s % self.settings.max_seats + 1
            if s in self.seat_owner:
                return s
        return None

    def start_hand(self) -> Hand:
        active = [p for p in self.players.values()
                  if p.seat is not None and p.stack > 0 and not p.sitting_out]
        if len(active) < 2:
            raise HandError("可行动玩家不足 2 人")
        # 轮流庄位
        btn = None
        s = self.last_button
        for _ in range(self.settings.max_seats):
            s = s % self.settings.max_seats + 1
            if (s in self.seat_owner and self.players[self.seat_owner[s]].stack > 0
                    and not self.players[self.seat_owner[s]].sitting_out):
                btn = s
                break
        self.last_button = btn or 1
        self.hand_seq += 1
        hp = [HandPlayer(pid=p.pid, seat=p.seat, stack=p.stack) for p in active]
        hand = Hand(hp, button_seat=self.last_button,
                    sb=self.settings.sb, bb=self.settings.bb,
                    seed=self.hand_seq * 10007 + 17,
                    hand_id=f"{self.clock()}-{self.hand_seq}",
                    rit_enabled=self.settings.rit_enabled,
                    rit_mode=self.settings.rit_mode)
        hand.start()
        return hand

    def commit_hand(self, hand: Hand) -> dict:
        """手牌结束:回写筹码、归档历史;筹码为 0 的玩家自动轮空。"""
        if hand.state != "done":
            raise HandError("手牌尚未结束")
        for p in hand.players.values():
            sp = self.players[p.pid]
            sp.stack = p.stack
            if sp.stack == 0:
                sp.sitting_out = True
        hist = hand.history()
        self.hands.append(hist)
        return hist

    def export_log(self) -> dict:
        return {
            "settings": {"bb": self.settings.bb, "sb": self.settings.sb,
                         "buy_cap": self.settings.buy_cap,
                         "min_buy": self.settings.min_buy,
                         "rit_enabled": self.settings.rit_enabled,
                         "rit_mode": self.settings.rit_mode,
                         "turn_seconds": self.settings.turn_seconds,
                         "show_seconds": self.settings.show_seconds,
                         "max_seats": self.settings.max_seats},
            "seats": {str(s): pid for s, pid in sorted(self.seat_owner.items())},
            "players": [{"pid": p.pid, "name": p.name, "identity": p.identity,
                         "seat": p.seat, "buyin": p.total_buyin,
                         "buyout": p.total_buyout, "stack": p.stack}
                        for p in self.players.values()],
            "ledger": self.ledger,
            "hands": self.hands,
        }
