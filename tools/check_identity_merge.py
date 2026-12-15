#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""身份合并回归自检:同名玩家 + 尾部数字序号(可带空格)必须归一为同一身份。

覆盖:YG / YG1 / YG 1 / YG  1 / YG01 / "YG 1" / 中文名 + 中文空格、
全数字昵称保留、不同基名不误并。
用法:python3 tools/check_identity_merge.py   (全部通过退出码 0)
"""
from __future__ import annotations

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from pipeline.db import display_nick, identity_of  # noqa: E402

# (昵称, 期望 identity, 期望显示名)
CASES = [
    ("YG", "yg", "YG"),
    ("YG1", "yg", "YG"),
    ("YG 1", "yg", "YG"),
    ("YG  1", "yg", "YG"),          # 双空格
    ("YG　1", "yg", "YG"),      # 中文全角空格
    ("YG01", "yg", "YG"),
    (" yg 2 ", "yg", "yg"),
    ('"YG 1"', "yg", "YG"),         # 带引号(CSV 原样)
    ("Rainbow", "rainbow", "Rainbow"),
    ("Rainbow 1", "rainbow", "Rainbow"),
    ("Rainbow2", "rainbow", "Rainbow"),
    ("毛豆", "毛豆", "毛豆"),
    ("毛豆 2", "毛豆", "毛豆"),
    ("毛豆2", "毛豆", "毛豆"),
    # 不误并:不同基名
    ("Rainbowx1", "rainbowx", "Rainbowx"),
    ("A1 B2", "a1 b", "A1 B"),
    # 全数字昵称保留原名
    ("007", "007", "007"),
    # 空白昵称回退 player_id
    ("", None, ""),
]


def main() -> int:
    fails = []
    for nick, want_ident, want_disp in CASES:
        got_ident = identity_of(nick) if want_ident is not None \
            else identity_of(nick, "pid123")
        want = want_ident if want_ident is not None else "pid123"
        got_disp = display_nick(nick)
        ok = got_ident == want and got_disp == want_disp
        print(f"[{'PASS' if ok else 'FAIL'}] {nick!r:16} "
              f"identity={got_ident!r:12} display={got_disp!r}")
        if not ok:
            fails.append((nick, want, want_disp, got_ident, got_disp))
    print("\n结果:", "全部通过" if not fails else f"失败 {len(fails)} 项")
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())