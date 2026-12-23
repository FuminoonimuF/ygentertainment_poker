# -*- coding: utf-8 -*-
"""自研牌桌数据目录:内测(beta)与正式(live)隔离。

默认 GAME_DATA_MODE=beta -> game/data/beta(当前内测,可被 beta_cleanup 清理)
正式上线时设置 GAME_DATA_MODE=live -> game/data/live(不会被 beta_cleanup 删除)
可用 GAME_DATA_DIR 覆盖目录;8001 牌桌与 8787 Flask 必须使用同一模式/目录。
"""
from __future__ import annotations

import os

ROOT = os.path.dirname(os.path.abspath(__file__))
MODE = os.environ.get("GAME_DATA_MODE", "beta").strip().lower()
IS_BETA = MODE != "live"
DATA_DIR = os.environ.get("GAME_DATA_DIR") or os.path.join(
    ROOT, "data", "beta" if IS_BETA else "live")
# 兼容旧变量名
BETA_DIR = DATA_DIR
