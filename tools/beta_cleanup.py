#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Beta 测试数据清理:只删除自研牌桌的测试数据,不动正式账本。

删除范围:
  game/data/beta/   Beta 事件 + 手牌(2.0.0-betaC 起)
  game/data/rooms/  早期单房间测试日志

不删除:
  poker_ledger.db / ledger/ / reports/ 等正式数据

用法:
  python3 tools/beta_cleanup.py          # 只预览
  python3 tools/beta_cleanup.py --yes    # 确认删除
"""
from __future__ import annotations

import argparse
import os
import shutil
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGETS = [
    os.path.join(ROOT, "game", "data", "beta"),
    os.path.join(ROOT, "game", "data", "rooms"),
]
BETA_START = os.path.join(ROOT, "game", "data", "beta", "BETA_START.json")


def human(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.1f}{unit}" if unit != "B" else f"{n}B"
        n /= 1024
    return f"{n:.1f}GB"


def scan(path: str) -> dict:
    files, size = [], 0
    for base, _dirs, names in os.walk(path):
        for name in names:
            p = os.path.join(base, name)
            try:
                st = os.stat(p)
            except OSError:
                continue
            files.append((os.path.relpath(p, path), st.st_size, st.st_mtime))
            size += st.st_size
    files.sort(key=lambda x: x[2])
    return {"files": files, "size": size}


def main() -> int:
    ap = argparse.ArgumentParser(description="清理 YGEPN Beta 牌桌测试数据")
    ap.add_argument("--yes", action="store_true", help="确认删除(默认仅预览)")
    args = ap.parse_args()

    print("== YGEPN Beta 测试数据清理 ==")
    if os.path.exists(BETA_START):
        try:
            with open(BETA_START, encoding="utf-8") as f:
                print("Beta 起点:", f.read().strip().replace("\n", " "))
        except OSError:
            pass
    else:
        print("Beta 起点: 未找到 BETA_START.json(可能尚未产生数据)")

    total_files = total_size = 0
    found = False
    for path in TARGETS:
        rel = os.path.relpath(path, ROOT)
        if not os.path.isdir(path):
            print(f"- {rel}: 不存在")
            continue
        found = True
        info = scan(path)
        total_files += len(info["files"])
        total_size += info["size"]
        print(f"- {rel}: {len(info['files'])} 个文件, {human(info['size'])}")
        for name, size, mtime in info["files"]:
            print(f"    {time.strftime('%Y-%m-%d %H:%M', time.localtime(mtime))}"
                  f"  {human(size):>8}  {name}")

    if not found:
        print("没有需要清理的 Beta 数据。")
        return 0

    print(f"合计: {total_files} 个文件, {human(total_size)}")
    print("正式账本 poker_ledger.db / ledger/ / reports/ 不在清理范围。")
    if not args.yes:
        print("\n这是预览。确认无误后执行:python3 tools/beta_cleanup.py --yes")
        return 0

    for path in TARGETS:
        if os.path.isdir(path):
            shutil.rmtree(path)
            print("已删除:", os.path.relpath(path, ROOT))
    print("Beta 测试数据已清理。")
    print("正式上线请先用 GAME_DATA_MODE=live 同时重启 8001 与 8787;")
    print("之后新数据写入 game/data/live,本脚本不会删除 live 数据。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())