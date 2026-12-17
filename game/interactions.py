# -*- coding: utf-8 -*-
"""道具互动:番茄 / 便便 / 卡布奇诺。

规则(服务端权威,客户端只负责动画):
- 只能扔到同一张牌桌上已就座的玩家(目标玩家必须仍在 table.players 里);
- 不能扔自己;
- 道具白名单:只接受 ITEMS 里的 id,其他一律拒绝;
- 发送冷却:同一玩家两次投掷之间至少 ``THROW_COOLDOWN_SECONDS`` 秒。

本模块只做"能不能扔"的判定,不负责广播;server.py 判定通过后向全桌广播
``{"t": "throw", ...}`` 事件。冷却时间可注入(``now``),便于测试。
"""
from __future__ import annotations

import time

# 道具白名单:id 与前端 game/web/throw/<id>.svg 一一对应
THROW_ITEMS: tuple[str, ...] = ("tomato", "poop", "cappuccino")

# 同一玩家的投掷冷却(秒)
THROW_COOLDOWN_SECONDS = 1.5

# 投掷事件在桌面最大驻留时间(秒),用于清理队列里过期的展示项
THROW_TTL_SECONDS = 30.0

# 每张牌桌保留的最近投掷记录条数
THROW_KEEP = 20


class ThrowError(Exception):
    """非法投掷(道具/目标/冷却)。"""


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
                     seq: int = 0, now=None) -> dict:
    """构造广播用的投掷事件(纯数据,可序列化)。"""
    t = time.time() if now is None else float(now)
    return {
        "t": "throw",
        "seq": int(seq),
        "item": item,
        "from": int(sender_pid),
        "from_name": str(sender_name or ""),
        "to": int(target_pid),
        "to_name": str(target_name or ""),
        "ts": t,
    }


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
