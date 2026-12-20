# -*- coding: utf-8 -*-
"""所有时长配置的唯一来源:game/web/timing.json。

Python 服务端与浏览器前端(通过 /game/timing.json 或 state.timing)共用同一份 JSON。
"""
from __future__ import annotations

import json
import os

TIMING_FILE = os.path.join(os.path.dirname(__file__), "web", "timing.json")


def load_timing() -> dict:
    with open(TIMING_FILE, encoding="utf-8") as f:
        return json.load(f)


TIMING: dict = load_timing()