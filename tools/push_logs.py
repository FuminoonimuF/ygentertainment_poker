#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在有互联网的机器上抓取 PokerNow 数据并推送到分析服务
=========================================================

适用场景:分析服务所在主机无国际出口(抓不到 pokernow.com),
但你的电脑可以。在本机抓取后一键推送,服务端完成入库/复盘/统计。

用法(服务已改为管理员登录鉴权,token 已移除):
    python3 push_logs.py <url或gid> [<url或gid> ...] \
        --service http://101.34.67.45:8787 \
        --user admin --password <管理员密码>
    # 密码也可用环境变量 POKER_ADMIN_PASS,不落命令行历史

仅依赖 requests。抓取内容与 pokernow_stats.py 相同:
ledger CSV + 每手 log_v3 日志。
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import time

import requests

BASE = "https://www.pokernow.com"
HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) "
                   "Chrome/126.0.0.0 Safari/537.36"),
}


def parse_game_id(url_or_id: str) -> str:
    m = re.search(r"/games/([A-Za-z0-9_\-]+)", url_or_id)
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9_\-]{6,}", url_or_id.strip()):
        return url_or_id.strip()
    raise ValueError(f"无法解析 game id: {url_or_id!r}")


def get(session, url, *, params=None, referer=None, tries=5, timeout=25):
    for attempt in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout,
                            headers=dict(HEADERS, Referer=referer or ""))
        except requests.RequestException as exc:
            if attempt == tries - 1:
                raise
            time.sleep(1.5 * (attempt + 1))
            continue
        if r.status_code in (429, 503):
            time.sleep(3 * (attempt + 1))
            continue
        r.raise_for_status()
        return r
    raise RuntimeError(f"多次重试仍失败: {url}")


def fetch_all(gid: str, delay: float):
    s = requests.Session()
    s.headers.update(HEADERS)
    ledger = get(s, f"{BASE}/games/{gid}/ledger_{gid}.csv",
                 referer=f"{BASE}/games/{gid}").text
    try:
        data = get(s, f"{BASE}/api/hand-replayer/game/{gid}",
                   referer=f"{BASE}/hand-replayer/game/{gid}").json()
        nums = sorted({int(h["number"]) for h in data.get("hands", [])
                       if str(h.get("number", "")).isdigit()})
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 手牌列表不可得({exc}),仅推送 ledger")
        nums = []
    logs = {}
    for i, n in enumerate(nums, 1):
        entries = get(s, f"{BASE}/api/games/{gid}/log_v3",
                      params={"hand_number": n},
                      referer=f"{BASE}/games/{gid}").json()
        if isinstance(entries, list):
            entries.sort(key=lambda e: int(e.get("createdAt", 0)))
            logs[str(n)] = entries
        if i % 20 == 0 or i == len(nums):
            print(f"  已抓 {i}/{len(nums)} 手")
        time.sleep(delay)
    return ledger, logs


def admin_session(base: str, user: str, password: str) -> requests.Session:
    """管理员登录,返回带会话 Cookie 的 Session。"""
    s = requests.Session()
    r = s.post(base + "/api/login",
               json={"username": user, "password": password}, timeout=30)
    if r.status_code != 200:
        raise SystemExit(f"[error] 管理员登录失败 {r.status_code}: "
                         f"{r.text[:200]}")
    print(f"已登录管理员 {user}")
    return s


def main() -> int:
    ap = argparse.ArgumentParser(description="抓取并推送 PokerNow 数据")
    ap.add_argument("targets", nargs="+")
    ap.add_argument("--service", default="http://101.34.67.45:8787")
    ap.add_argument("--user", default="admin", help="管理员用户名")
    ap.add_argument("--password",
                    default=os.environ.get("POKER_ADMIN_PASS", ""),
                    help="管理员密码(或用环境变量 POKER_ADMIN_PASS)")
    ap.add_argument("--delay", type=float, default=0.25)
    args = ap.parse_args()

    base = args.service.rstrip("/")
    if not args.password:
        print("[error] 请用 --password 或环境变量 POKER_ADMIN_PASS "
              "提供管理员密码")
        return 2
    sess = admin_session(base, args.user, args.password)
    for t in args.targets:
        gid = parse_game_id(t)
        print(f"抓取 {gid} ...")
        ledger, logs = fetch_all(gid, args.delay)
        r = sess.post(
            base + "/api/upload",
            json={"gid": gid, "ledger_csv": ledger, "logs": logs},
            timeout=120)
        if r.status_code != 200:
            print(f"[error] 推送失败 {r.status_code}: {r.text[:200]}")
            return 2
        print(f"  已推送: ledger {len(ledger)}B, {len(logs)} 手日志 -> "
              f"{r.json().get('state')}")
        # 轮询任务
        for _ in range(200):
            j = sess.get(base + f"/api/jobs/{gid}", timeout=30).json()
            if j.get("state") in ("done", "failed"):
                print(f"  服务端: {j['state']} {j.get('stage')}"
                      + (f" note={j['note']}" if j.get("note") else "")
                      + (f" error={j.get('error')}" if j.get("error") else ""))
                break
            time.sleep(3)
    return 0


if __name__ == "__main__":
    sys.exit(main())
