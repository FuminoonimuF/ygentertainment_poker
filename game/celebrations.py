# -*- coding: utf-8 -*-
"""底池火箭庆祝。

规则:
- 本手底池**严格大于** ``POT_ROCKET_THRESHOLD``(默认 20000)时触发一次;
- 同一手(同一 ``hand_id``)只触发一次,即便之后底池继续变大;
- 触发判定在开局与每次行动后各做一次(见 server.py ``after_action``)。

本模块只提供纯逻辑判定 + 事件构造,广播由 server.py 负责:
``{"t": "rocket", "hand_id": ..., "pot": ..., "threshold": ...}``。
"""
from __future__ import annotations

import time

# 底池突破该值(严格大于)放火箭
POT_ROCKET_THRESHOLD = 20000


def should_fire(pot_total, threshold: int = POT_ROCKET_THRESHOLD) -> bool:
    """底池严格大于阈值才放火箭(等于不触发)。"""
    try:
        pot = int(pot_total or 0)
    except (TypeError, ValueError):
        return False
    return pot > int(threshold)


class RocketGate:
    """按 hand_id 去重:同一手最多放一次火箭。"""

    def __init__(self, threshold: int = POT_ROCKET_THRESHOLD):
        self.threshold = int(threshold)
        self.fired: set[str] = set()

    def reset(self) -> None:
        self.fired.clear()

    def check(self, hand_id, pot_total) -> bool:
        """满足条件且本手尚未触发时返回 True 并记录;否则 False。"""
        hid = str(hand_id or "")
        if not hid:
            return False
        if hid in self.fired:
            return False
        if not should_fire(pot_total, self.threshold):
            return False
        self.fired.add(hid)
        return True


def make_rocket_event(hand_id, pot_total, threshold: int = POT_ROCKET_THRESHOLD,
                      now=None) -> dict:
    """构造广播用事件(全桌所有在线客户端接收)。"""
    return {
        "t": "rocket",
        "hand_id": str(hand_id or ""),
        "pot": int(pot_total or 0),
        "threshold": int(threshold),
        "ts": time.time() if now is None else float(now),
    }


def format_pot(pot: int) -> str:
    """底池文案:20000 -> '20,000'。"""
    return f"{int(pot or 0):,}"


def rocket_caption(pot_total, threshold: int = POT_ROCKET_THRESHOLD) -> str:
    """提示文案(前端 tt() 会按语言替换,这里只保留一份中文源)。"""
    return f"底池突破 {format_pot(int(pot_total or 0))}!"
