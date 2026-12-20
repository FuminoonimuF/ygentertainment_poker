# -*- coding: utf-8 -*-
"""道具互动:番茄 / 鸡蛋 / 拖鞋 / 泼水 / 便便 / 卡布奇诺。

规则(服务端权威,客户端只负责动画):
- 只能扔到同一张牌桌上已就座的玩家(目标玩家必须仍在 table.players 里);
- 不能扔自己;
- 道具白名单:只接受 ITEMS 里的 id,其他一律拒绝;
- 发送冷却:同一玩家两次投掷之间至少 ``THROW_COOLDOWN_SECONDS`` 秒;
- 道具额度:每人开局 0 个,每手结束后「赢得最多筹码」的玩家 +1,可在整轮游戏内累积;
  每次投掷消耗 1 个,额度为 0 时拒绝。

本模块只做"能不能扔"的判定,不负责广播;server.py 判定通过后向全桌广播
``{"t": "throw", ...}`` 事件。冷却与额度都可通过参数注入,便于测试。
"""
from __future__ import annotations

import time

from game.timing_config import TIMING

# 道具白名单:id 与前端 game/web/throw/<id>.svg 一一对应
THROW_ITEMS: tuple[str, ...] = (
    "tomato", "egg", "slipper", "water", "poop", "cappuccino",
)

# 同一玩家的投掷冷却(秒)
THROW_COOLDOWN_SECONDS = float(TIMING["interaction"]["throw_cooldown_seconds"])

# 投掷事件在桌面最大驻留时间(秒),用于清理队列里过期的展示项
THROW_TTL_SECONDS = float(TIMING["interaction"]["throw_ttl_seconds"])

# 每张牌桌保留的最近投掷记录条数
THROW_KEEP = 20

# 每手结束后,赢家获得的道具额度
CREDITS_PER_HAND = 1


class ThrowError(Exception):
    """非法投掷(道具/目标/冷却/额度)。"""


def item_ids() -> list[str]:
    """前端选择栏使用的道具列表(稳定顺序)。"""
    return list(THROW_ITEMS)


def check_throw(item, target_pid, player_pids, sender_pid, now=None) -> str:
    """校验一次投掷,合法时返回规范化后的道具 id。

    - ``item``:前端传来的道具 id
    - ``target_pid``:目标玩家;``player_pids``:当前桌上所有已就座玩家
    - ``sender_pid``:投掷者
    - ``now``:当前时间戳(默认 ``time.time()``),供测试注入
    """
    iid = str(item or "").strip().lower()
    if iid not in THROW_ITEMS:
        raise ThrowError("无效的道具")
    if sender_pid is None:
        raise ThrowError("玩家不存在")
    if target_pid is None or target_pid not in set(player_pids or ()):
        raise ThrowError("目标玩家不在本桌")
    if int(target_pid) == int(sender_pid):
        raise ThrowError("不能扔自己")
    if not _now_ok(now):
        raise ThrowError("时间异常")
    return iid


def _now_ok(now) -> bool:
    return now is None or isinstance(now, (int, float))


# ---------------------------------------------------------------- 道具额度
def initial_credits() -> int:
    """开局额度:每人 0 个。"""
    return 0


def can_throw(credits) -> bool:
    return int(credits or 0) > 0


def consume_credit(credits) -> int:
    """消耗一个额度,返回剩余;额度不足时抛错。"""
    left = int(credits or 0)
    if left <= 0:
        raise ThrowError("没有道具了:赢下最大底池可获得")
    return left - 1


def hand_credit_winner(awards: dict[int, int] | None) -> int | None:
    """本手赢得筹码最多的玩家(用于发道具额度)。

    ``awards`` 为 pid → 本手赢得筹码;并列时取 pid 较小者(稳定)。无人赢得筹码返回 None。
    """
    best_pid, best_amt = None, 0
    for pid, amt in (awards or {}).items():
        try:
            amt = int(amt)
        except (TypeError, ValueError):
            continue
        if amt <= 0:
            continue
        if amt > best_amt or (amt == best_amt and best_pid is not None
                              and int(pid) < int(best_pid)):
            best_pid, best_amt = int(pid), amt
    return best_pid


def awards_by_pid(pots) -> dict[int, int]:
    """把一手牌的 pots 结果汇总成 pid → 赢得筹码。"""
    out: dict[int, int] = {}
    for pot in pots or []:
        awards = pot.get("awards") if isinstance(pot, dict) else None
        if isinstance(awards, dict):
            for pid, amt in awards.items():
                out[int(pid)] = out.get(int(pid), 0) + int(amt)
            continue
        winners = (pot.get("winners") or []) if isinstance(pot, dict) else []
        if not winners:
            continue
        amount = int(pot.get("amount") or 0)
        share = amount // len(winners)
        rem = amount - share * len(winners)
        for i, pid in enumerate(winners):
            out[int(pid)] = out.get(int(pid), 0) + share + (1 if i < rem else 0)
    return out


class ThrowTracker:
    """按玩家记录上次投掷时间,提供冷却判定。"""

    def __init__(self, cooldown: float = THROW_COOLDOWN_SECONDS):
        self.cooldown = float(cooldown)
        self.last: dict[int, float] = {}

    def remaining(self, pid, now=None) -> float:
        """距离下次可投掷还剩多少秒(0 表示可以)。"""
        t = time.time() if now is None else float(now)
        last = self.last.get(int(pid))
        if last is None:
            return 0.0
        return max(0.0, self.cooldown - (t - last))

    def ready(self, pid, now=None) -> bool:
        return self.remaining(pid, now) <= 0

    def mark(self, pid, now=None) -> None:
        self.last[int(pid)] = time.time() if now is None else float(now)

    def forget(self, pid) -> None:
        self.last.pop(int(pid), None)

    def check_and_mark(self, pid, now=None) -> None:
        if not self.ready(pid, now):
            raise ThrowError("投掷太快了,请稍候")
        self.mark(pid, now)


def make_throw_event(sender_pid: int, target_pid: int, item: str,
                     sender_name: str = "", target_name: str = "",
                     seq: int = 0, now=None, credits: int | None = None) -> dict:
    """构造广播用的投掷事件(纯数据,可序列化)。``credits`` 为发送者剩余额度。"""
    t = time.time() if now is None else float(now)
    ev = {
        "t": "throw",
        "seq": int(seq),
        "item": item,
        "from": int(sender_pid),
        "from_name": str(sender_name or ""),
        "to": int(target_pid),
        "to_name": str(target_name or ""),
        "ts": t,
    }
    if credits is not None:
        ev["credits"] = int(credits)
    return ev


def trim_events(events: list[dict], now=None, ttl: float = THROW_TTL_SECONDS,
                keep: int = THROW_KEEP) -> list[dict]:
    """清理过期投掷事件,只保留时间窗 ``[now - ttl, now]`` 内的最近 ``keep`` 条。

    时间戳缺失、已过期或晚于 ``now``(时钟异常/伪造)的事件都会被丢弃。
    """
    t = time.time() if now is None else float(now)

    def fresh_ok(e):
        ts = e.get("ts")
        if ts is None:
            return False
        try:
            ts = float(ts)
        except (TypeError, ValueError):
            return False
        return t - ttl <= ts <= t

    fresh = [e for e in events if fresh_ok(e)]
    return fresh[-max(0, int(keep)):]
