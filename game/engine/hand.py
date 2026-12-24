# -*- coding: utf-8 -*-
"""单手牌状态机:盲注、下注轮、全下、边池、多次发牌(RIT)与结算。

服务端权威:只有本模块能发牌/结算;客户端只拿到合法动作与自己的底牌。
所有随机性由 seed 决定(可复现、可回放);测试可注入 decks。
"""
from __future__ import annotations

from dataclasses import dataclass, field

from . import cards as C
from . import pot as P
from .evaluator import best7, cat_label

STREETS = ["preflop", "flop", "turn", "river"]


class HandError(Exception):
    """非法动作/状态错误。"""


@dataclass
class HandPlayer:
    pid: int
    seat: int
    stack: int
    hole: list = field(default_factory=list)
    folded: bool = False
    all_in: bool = False
    bet: int = 0            # 本街已投入
    committed: int = 0      # 本手总投入
    acted: bool = False     # 本街是否已行动
    rit_choice: bool | None = None
    stack_before: int = 0


class Hand:
    """一手牌。players 需为已就坐且参与本手的玩家(≥2 人,stack>0)。"""

    def __init__(self, players: list[HandPlayer], button_seat: int,
                 sb: int, bb: int, seed: int, hand_id: str = "",
                 rit_enabled: bool = True, decks=None,
                 rit_mode: str | None = None):
        if len(players) < 2:
            raise HandError("至少需要 2 名玩家")
        self.players = {p.pid: p for p in players}
        for p in players:
            p.stack_before = p.stack
            p.hole, p.folded, p.all_in = [], False, False
            p.bet = p.committed = 0
            p.acted = False
            p.rit_choice = None
        self.seats = {p.seat: p.pid for p in players}
        self.button_seat = button_seat
        self.sb, self.bb = sb, bb
        self.seed = seed
        self.hand_id = hand_id
        self.rit_enabled = rit_enabled
        # 跑马模式: once=只发一次 / twice=全下直接发两次 / ask=询问所有全下玩家
        self.rit_mode = rit_mode or ("ask" if rit_enabled else "once")
        if self.rit_mode not in ("once", "twice", "ask"):
            raise HandError("跑马模式非法")
        self.decks = decks
        self.deck = list(decks[0]) if decks else C.full_deck()
        if not decks:
            C.shuffle(self.deck, seed)
        self.deck_ptr = 0
        self.board: list = []
        self.board2: list | None = None
        self.rit_common_len = 0      # 跑马确认前已经发出的公共牌数(确认前不再发新牌)
        self.street = -1
        self.current_bet = 0
        self.min_raise = bb
        self.last_full_raise = bb
        self.action_on: int | None = None
        self.street_pending = False  # 本街最后行动完成,等待短暂展示下注后再发下一街
        self.state = "init"          # init|betting|rit|done
        self.actions: list[dict] = []
        self.results: dict | None = None
        self.pots_result: list[dict] = []
        self.went_to_showdown = False
        self.ran_out = False         # 是否由全下跑马/直接发完剩余公共牌(含只发一次)
        self.shown_pids: list[int] = []   # 摊牌时按顺位应亮牌的玩家

    # ---------------- 工具 ----------------
    def _draw(self, n: int, deck=None):
        d = deck if deck is not None else self.deck
        ptr_attr = "deck_ptr" if deck is None else "deck2_ptr"
        ptr = getattr(self, ptr_attr, 0)
        out = d[ptr:ptr + n]
        if len(out) < n:
            raise HandError("牌堆不足")
        setattr(self, ptr_attr, ptr + n)
        return out

    def active(self):
        return [p for p in self.players.values() if not p.folded]

    def _can_act(self):
        return [p for p in self.players.values()
                if not p.folded and not p.all_in and p.stack > 0]

    def _next_seat(self, seat: int, pred) -> int | None:
        s = seat
        for _ in range(12):
            s = s % 12 + 1
            pid = self.seats.get(s)
            if pid is None:
                continue
            p = self.players[pid]
            if pred(p):
                return s
        return None

    def _next_pid(self, after_seat: int, pred) -> int | None:
        """按顺时针找 after_seat 之后第一个满足条件的玩家,返回 pid(action_on 统一为 pid)。"""
        nxt = self._next_seat(after_seat, pred)
        return self.seats[nxt] if nxt is not None else None

    def pot_total(self) -> int:
        return sum(p.committed for p in self.players.values())

    # ---------------- 开始 ----------------
    def start(self) -> None:
        if self.state != "init":
            raise HandError("已开始")
        seats = sorted(self.seats)
        if len(seats) == 2:
            sb_seat = self.button_seat
            bb_seat = seats[0] if seats[1] == self.button_seat else seats[1]
        else:
            sb_seat = self._next_seat(self.button_seat, lambda p: True)
            bb_seat = self._next_seat(sb_seat, lambda p: True)
        self.sb_seat, self.bb_seat = sb_seat, bb_seat
        self._post_blind(self.seats[sb_seat], self.sb)
        self._post_blind(self.seats[bb_seat], self.bb)
        # 发底牌:从 SB 起顺时针每人两张(单挑时 SB 即庄位,先发给庄)
        order = self._seat_order_from(self.sb_seat - 1)
        for _ in range(2):
            for pid in order:
                self.players[pid].hole.append(self._draw(1)[0])
        self.current_bet = max(p.bet for p in self.players.values())
        self.min_raise = self.last_full_raise = self.bb
        self.street = 0
        self.action_on = self._next_pid(self.bb_seat, lambda p: (not p.folded and not p.all_in and p.stack > 0))
        self.state = "betting"
        self._log("start", blind_seats=[sb_seat, bb_seat])

    def _post_blind(self, pid: int, amount: int):
        p = self.players[pid]
        pay = min(p.stack, amount)
        p.stack -= pay
        p.bet += pay
        p.committed += pay
        if p.stack == 0:
            p.all_in = True

    def _seat_order_from(self, seat: int) -> list[int]:
        out = []
        s = seat
        for _ in range(12):
            s = s % 12 + 1
            if s in self.seats:
                out.append(self.seats[s])
        return out

    def order_from_button(self) -> list[int]:
        return self._seat_order_from(self.button_seat)

    # ---------------- 合法动作 ----------------
    def legal(self, pid: int) -> dict:
        if self.state != "betting" or pid != self.action_on:
            return {}
        p = self.players[pid]
        need = self.current_bet - p.bet
        out = {"fold": True, "check": need <= 0,
               "call": min(need, p.stack) if need > 0 and p.stack > 0 else 0}
        if p.stack > need:
            max_to = p.bet + p.stack
            min_to = min(self.current_bet + self.min_raise, max_to)
            out["raise"] = {"min_to": min_to, "max_to": max_to}
        return out

    # ---------------- 动作 ----------------
    def act(self, pid: int, action: str, amount: int | None = None,
            defer_street: bool = False) -> list[dict]:
        if self.state != "betting":
            raise HandError("当前不可行动")
        if pid != self.action_on:
            raise HandError("未轮到你行动")
        p = self.players[pid]
        legal = self.legal(pid)
        ev = []
        is_open_bet = False
        if action == "fold":
            p.folded = True
        elif action == "check":
            if not legal.get("check"):
                raise HandError("不能过牌")
        elif action == "call":
            pay = min(self.current_bet - p.bet, p.stack)
            if pay <= 0:
                raise HandError("无需跟注")
            p.stack -= pay
            p.bet += pay
            p.committed += pay
            if p.stack == 0:
                p.all_in = True
        elif action == "raise_to":
            if amount is None or "raise" not in legal:
                raise HandError("不能加注")
            target = int(amount)
            if target <= self.current_bet:
                raise HandError("加注额需高于当前注")
            if target > legal["raise"]["max_to"]:
                raise HandError("超出筹码")
            pay = min(target - p.bet, p.stack)
            new_to = p.bet + pay
            p.stack -= pay
            p.bet = new_to
            p.committed += pay
            if p.stack == 0:
                p.all_in = True
            raise_size = new_to - self.current_bet
            if not p.all_in and raise_size < self.min_raise:
                raise HandError("加注不足最小加注")
            full_raise = (not p.all_in) and raise_size >= self.min_raise
            is_open_bet = self.current_bet <= 0
            self.current_bet = max(self.current_bet, new_to)
            if full_raise:
                self.min_raise = raise_size
                self.last_full_raise = raise_size
                # 完整加注重新开放行动
                for q in self.players.values():
                    if q.pid != pid and not q.folded and not q.all_in:
                        q.acted = False
        else:
            raise HandError("未知动作")
        p.acted = True
        ev.append({"t": "action", "pid": pid, "action": action,
                   "amount": amount, "to": p.bet,
                   "street": STREETS[self.street], "all_in": p.all_in,
                   "open_bet": bool(is_open_bet)})
        self.actions.extend(ev)
        self._advance(defer_street=defer_street)
        return ev

    # ---------------- 推进 ----------------
    def _advance(self, defer_street: bool = False):
        alive = self.active()
        if len(alive) == 1:
            self._end_single(alive[0])
            return
        to_act = [p for p in alive if not p.all_in]
        if not to_act:
            if defer_street:
                self._defer_street()
            else:
                self._finish_betting()
            return
        # 本街是否结束:所有可行动者已行动且注额追平
        pending = [p for p in to_act
                   if (not p.acted) or (p.bet < self.current_bet and p.stack > 0)]
        if pending:
            nxt = self._next_seat(self.players[self.action_on].seat,
                                  lambda q: (not q.folded and not q.all_in
                                             and q.stack > 0
                                             and (not q.acted or q.bet < self.current_bet)))
            if nxt is None:
                if defer_street:
                    self._defer_street()
                else:
                    self._finish_betting()
            else:
                self.action_on = self.seats[nxt]
            return
        if defer_street:
            self._defer_street()
        else:
            self._finish_betting()

    def _defer_street(self):
        """保留本街最终下注画面,等待房主侧短暂停顿后再发下一街/摊牌。"""
        self.action_on = None
        self.street_pending = True

    def finish_pending_street(self) -> bool:
        """停顿结束:真正进入下一街/跑马/摊牌。"""
        if self.state != "betting" or not self.street_pending:
            return False
        self.street_pending = False
        self._finish_betting()
        return True

    def _finish_betting(self):
        self.street_pending = False
        if self.street >= 3:
            self._begin_showdown()
            return
        # 无人或仅一人还能下注 → 先询问跑马,确认前不发出任何新公共牌
        can_act = [p for p in self.active() if not p.all_in and p.stack > 0]
        if len(can_act) <= 1:
            self._pond_all_in()
            return
        # 进入下一条街
        self.street += 1
        deal_n = 3 if self.street == 1 else 1
        self.board.extend(self._draw(deal_n))
        self._log("board", street=STREETS[self.street],
                  cards=C.cards_str(self.board))
        for p in self.players.values():
            p.bet = 0
            p.acted = False
        self.current_bet = 0
        self.min_raise = self.last_full_raise = self.bb
        self.action_on = self._next_pid(self.button_seat, lambda p: (not p.folded and not p.all_in and p.stack > 0))
        # 若 action_on 恰好是唯一可行动的一人,补位
        if self.action_on is None:
            self._pond_all_in()

    def _pond_all_in(self):
        """无人可继续下注:确认跑马方式后再发剩余公共牌并摊牌。"""
        if len(self.active()) >= 2 and len(self.board) < 5:
            self.rit_common_len = len(self.board)
            if self.rit_mode == "ask":
                self.state = "rit"
                for p in self.active():
                    p.rit_choice = None
                self._log("rit_ask", players=[p.pid for p in self.active()])
                return
            if self.rit_mode == "twice":
                self._runout_and_showdown(True)
                return
        self._runout_and_showdown(False)

    def force_fold(self, pid: int) -> bool:
        """离桌/暂离时强制弃牌(可在非行动顺位使用)。"""
        if self.state != "betting":
            return False
        p = self.players.get(pid)
        if p is None or p.folded or p.all_in:
            return False
        p.folded = True
        p.acted = True
        self._log("action", pid=pid, action="fold", amount=None, to=p.bet,
                  street=STREETS[self.street] if 0 <= self.street < 4 else "preflop",
                  all_in=False)
        alive = self.active()
        if len(alive) == 1:
            self._end_single(alive[0])
            return True
        if self.action_on == pid:
            self._advance()
        return True

    def set_rit(self, pid: int, agree: bool):
        if self.state != "rit":
            raise HandError("当前无需跑马确认")
        p = self.players.get(pid)
        if p is None or p.folded:
            raise HandError("无资格确认")
        p.rit_choice = bool(agree)
        self._log("rit_choice", pid=pid, agree=bool(agree))
        pending = [q for q in self.active() if q.rit_choice is None]
        if pending:
            return
        two = all(q.rit_choice for q in self.active())
        self.state = "betting"     # 允许摊牌流程
        self._runout_and_showdown(two)

    def _runout_and_showdown(self, two_runs: bool):
        self.went_to_showdown = True
        self.ran_out = True
        need = 5 - len(self.board)
        if need > 0:
            extra1 = self._draw(need)
            self.board.extend(extra1)
        if two_runs:
            known = {tuple(c) for c in self.board}
            known |= {tuple(c) for p in self.players.values() for c in p.hole}
            deck2 = [c for c in C.full_deck() if c not in known]
            C.shuffle(deck2, self.seed + 7919)
            self.deck2 = deck2
            self.deck2_ptr = 0
            extra2 = self._draw(need, deck=deck2)
            self.board2 = self.board[:5 - need] + extra2
            self._log("rit_run", board2=C.cards_str(self.board2))
        self._log("board", street="river", cards=C.cards_str(self.board))
        self._begin_showdown(two_runs)

    def _end_single(self, winner: HandPlayer):
        self.street_pending = False
        amount = self.pot_total()
        winner.stack += amount
        self._log("win", pid=winner.pid, amount=amount, reason="others_folded")
        self.pots_result = [{"amount": amount, "winners": [winner.pid]}]
        self.state = "done"
        self.results = self._result_dict()

    def _begin_showdown(self, two_runs: bool = False):
        self.went_to_showdown = True
        contrib = {p.pid: p.committed for p in self.players.values()}
        folded = {p.pid for p in self.players.values() if p.folded}
        pots = P.side_pots(contrib, folded)
        order = self.order_from_button()
        boards = [self.board] + ([self.board2] if two_runs and self.board2 else [])
        awards: dict[int, int] = {}
        self.pots_result = []
        for pot in pots:
            shares = [pot.amount // len(boards)] * len(boards)
            shares[0] += pot.amount - sum(shares)      # 奇数筹码归第一轮
            for idx, board in enumerate(boards):
                scores = {}
                for pid in pot.eligible:
                    p = self.players[pid]
                    scores[pid] = best7(p.hole + board) if len(p.hole + board) >= 5 else None
                if not scores:
                    continue
                best = max(v for v in scores.values())
                winners = [pid for pid, v in scores.items() if v == best]
                dist = P.split_with_odd(shares[idx], winners, order)
                for pid, amt in dist.items():
                    awards[pid] = awards.get(pid, 0) + amt
                self.pots_result.append({
                    "amount": shares[idx], "run": idx + 1,
                    "winners": winners, "best": list(best),
                    "name": cat_label(best),
                    "awards": dist,
                })
        # 摊牌只亮必要手牌:按顺位(按钮后第一位起)亮到最后一个赢家为止;
        # 前位赢 → 后位盖牌;后位赢 → 前后位都亮。
        winners_all = {pid for pot in self.pots_result for pid in pot["winners"]}
        win_idx = [i for i, pid in enumerate(order) if pid in winners_all]
        last = max(win_idx) if win_idx else len(order) - 1
        self.shown_pids = [pid for pid in order[:last + 1]
                           if not self.players[pid].folded]
        for pid, amt in awards.items():
            self.players[pid].stack += amt
        self._log("showdown", boards=[C.cards_str(b) for b in boards],
                  pots=self.pots_result)
        self.state = "done"
        self.results = self._result_dict()

    def _log(self, t: str, **kw):
        item = {"t": t}
        item.update(kw)
        self.actions.append(item)

    def _result_dict(self) -> dict:
        return {
            "hand_id": self.hand_id,
            "button": self.button_seat,
            "blinds": {"sb": self.sb, "bb": self.bb},
            "seed": self.seed,
            "board": C.cards_str(self.board),
            "board2": C.cards_str(self.board2) if self.board2 else "",
            "two_runs": bool(self.board2),
            "players": [{
                "pid": p.pid, "seat": p.seat,
                "stack_before": p.stack_before, "stack_after": p.stack,
                "hole": C.cards_str(p.hole), "folded": p.folded,
                "committed": p.committed,
            } for p in sorted(self.players.values(), key=lambda x: x.seat)],
            "pots": self.pots_result,
            "actions": self.actions,
        }

    def history(self) -> dict:
        if self.results is None:
            raise HandError("本手未结束")
        return self.results

    # ---------------- 守恒校验 ----------------
    def chips_ok(self) -> bool:
        before = sum(p.stack_before for p in self.players.values())
        after = sum(p.stack for p in self.players.values())
        return before == after