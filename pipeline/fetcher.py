# -*- coding: utf-8 -*-
"""数据抓取层:从 PokerNow 拉取 ledger 与每手日志,带本地缓存与离线回退。

缓存目录 data/raw/<gid>/:
  ledger.csv        原始 ledger CSV 文本
  logs_cache.json   {hand_number: [log entries]} 每手完整日志
  meta.json         抓取时间等元信息

网络不可用时回退到本地 ledger/ledger_<gid>.csv(仅账本,无手牌日志)。
"""
from __future__ import annotations

import csv
import io
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import pokernow_stats as ps  # noqa: E402

RAW_DIR = os.path.join(ROOT, "data", "raw")
LEDGER_DIR = os.path.join(ROOT, "ledger")


def _cache_dir(gid: str) -> str:
    d = os.path.join(RAW_DIR, gid)
    os.makedirs(d, exist_ok=True)
    return d


def local_ledger_path(gid: str) -> str | None:
    """在本地 ledger/ 目录找 ledger_<gid>.csv。"""
    p = os.path.join(LEDGER_DIR, f"ledger_{gid}.csv")
    return p if os.path.exists(p) else None


def read_ledger_csv(path: str) -> list[dict]:
    """自动尝试多种编码读取 ledger CSV,返回行列表。"""
    for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030", "latin-1"):
        try:
            with open(path, "r", encoding=enc) as f:
                text = f.read()
            rows = list(csv.DictReader(io.StringIO(text)))
            if rows and "player_id" in (rows[0] or {}):
                return rows
        except (UnicodeDecodeError, csv.Error):
            continue
    return []


# 代理:服务启动时可设置 fetcher.PROXY(如 "http://user:pass@host:port")
PROXY: str | None = None


def _get(url: str, *, params=None, referer=None, tries=3, timeout=15):
    """错误类型感知的重试:

    - 路由不可达/DNS 不存在/拒绝连接:立即失败(重试无意义)
    - 超时/429/5xx:指数退避重试(1.5s, 3s, 6s…,上限 10s)
    - 设置 PROXY 时全部流量走代理
    """
    import requests
    last: Exception | None = None
    for attempt in range(tries):
        try:
            r = requests.get(
                url, params=params, timeout=timeout,
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)",
                         "Referer": referer or ""},
                proxies=({"http": PROXY, "https": PROXY} if PROXY else None))
            if r.status_code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                last = requests.exceptions.HTTPError(
                    f"HTTP {r.status_code}", response=r)
                time.sleep(min(1.5 * (2 ** attempt), 10))
                continue
            r.raise_for_status()
            return r
        except requests.exceptions.ConnectionError as exc:
            s = str(exc).lower()
            last = exc
            if ("unreachable" in s or "name or service not known" in s
                    or "refused" in s or "no route" in s):
                raise
            time.sleep(min(1.5 * (2 ** attempt), 10))
        except requests.exceptions.Timeout as exc:
            last = exc
            time.sleep(min(1.5 * (2 ** attempt), 10))
    if last:
        raise last
    raise RuntimeError("unreachable code")


def _fetch_ledger_fast(gid: str) -> tuple[str, list[dict]]:
    """ledger 抓取(短超时,不可达立即失败回退)。"""
    url = f"{ps.BASE}/games/{gid}/ledger_{gid}.csv"
    r = _get(url, referer=f"{ps.BASE}/games/{gid}", tries=2, timeout=8)
    text = r.content.decode("utf-8-sig", errors="replace")
    return text, list(csv.DictReader(io.StringIO(text)))


def _fetch_hand_numbers_fast(gid: str) -> list[int]:
    url = f"{ps.BASE}/api/hand-replayer/game/{gid}"
    r = _get(url, referer=f"{ps.BASE}/hand-replayer/game/{gid}",
             tries=2, timeout=8)
    data = r.json()
    nums = []
    for h in data.get("hands", []):
        try:
            nums.append(int(h["number"]))
        except (KeyError, TypeError, ValueError):
            continue
    return sorted(set(nums))


def get_ledger(gid: str, *, use_network: bool = True,
               force: bool = False) -> tuple[list[dict], str]:
    """获取 ledger 行。返回 (rows, source)。

    source: cache / fetch / local_csv;失败抛 RuntimeError。
    """
    d = _cache_dir(gid)
    cached = os.path.join(d, "ledger.csv")
    cache_ok = os.path.exists(cached) and not force
    lp = local_ledger_path(gid)

    def _use_local():
        rows = read_ledger_csv(lp)
        if not rows:
            return None
        # 统一转成 UTF-8 复制进缓存(本地 CSV 可能是 GBK)
        text = None
        for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030", "latin-1"):
            try:
                with open(lp, "r", encoding=enc) as src:
                    text = src.read()
                break
            except UnicodeDecodeError:
                continue
        if text is not None:
            with open(cached, "w", encoding="utf-8-sig", newline="") as f:
                f.write(text)
        return rows

    # ledger/ 下的文件比缓存新(管理员手动上传/更正过):优先本地并刷新缓存,
    # 否则上传功能永远读不到新文件(旧缓存优先)
    if lp and (not cache_ok
               or os.path.getmtime(lp) > os.path.getmtime(cached)):
        rows = _use_local()
        if rows:
            return rows, "local_csv"

    if cache_ok:
        rows = read_ledger_csv(cached)
        if rows:
            return rows, "cache"

    if use_network:
        try:
            text, rows = _fetch_ledger_fast(gid)
            with open(cached, "w", encoding="utf-8-sig", newline="") as f:
                f.write(text)
            _touch_meta(d)
            return rows, "fetch"
        except Exception as exc:  # noqa: BLE001
            sys.stderr.write(f"[warn] 网络抓取 ledger 失败({gid}): "
                             f"{exc.__class__.__name__}: {exc}\n")

    if lp:
        rows = _use_local()
        if rows:
            return rows, "local_csv"
    raise RuntimeError(f"无法获取 {gid} 的 ledger(网络失败且本地无 CSV)")


def get_hand_logs(gid: str, *, use_network: bool = True, force: bool = False,
                  delay: float = 0.25) -> dict[str, list[dict]] | None:
    """获取每手日志 {hand_number(str): entries}。返回 None 表示不可得。"""
    d = _cache_dir(gid)
    cached = os.path.join(d, "logs_cache.json")
    if os.path.exists(cached) and not force:
        try:
            with open(cached, encoding="utf-8") as f:
                logs = json.load(f)
            if logs:
                return logs
        except (json.JSONDecodeError, OSError):
            pass

    if not use_network:
        return None

    try:
        nums = _fetch_hand_numbers_fast(gid)
        if not nums:
            sys.stderr.write(f"[warn] {gid}: 手牌列表为空\n")
            return None
        logs = {}
        for i, n in enumerate(nums, 1):
            url = f"{ps.BASE}/api/games/{gid}/log_v3"
            r = _get(url, params={"hand_number": n},
                     referer=f"{ps.BASE}/games/{gid}", tries=4, timeout=15)
            entries = r.json()
            if isinstance(entries, list):
                entries.sort(key=lambda e: int(e.get("createdAt", 0)))
            logs[str(n)] = entries
            if i % 20 == 0 or i == len(nums):
                print(f"    已抓取 {i}/{len(nums)} 手日志")
            time.sleep(delay)
        with open(cached, "w", encoding="utf-8") as f:
            json.dump(logs, f, ensure_ascii=False)
        _touch_meta(d)
        return logs
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"[warn] 网络抓取手牌日志失败({gid}): "
                         f"{exc.__class__.__name__}: {exc}\n")
        return None


def _touch_meta(d: str) -> None:
    meta_path = os.path.join(d, "meta.json")
    meta = {}
    if os.path.exists(meta_path):
        try:
            meta = json.load(open(meta_path, encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            meta = {}
    from .db import now_str
    meta["last_fetch"] = now_str()
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)


def discover_local_gids() -> list[str]:
    """扫描本地 ledger/ 目录,返回所有可离线导入的 gid。"""
    gids = []
    if not os.path.isdir(LEDGER_DIR):
        return gids
    for name in sorted(os.listdir(LEDGER_DIR)):
        if name.startswith("ledger_") and name.endswith(".csv"):
            gid = name[len("ledger_"):-len(".csv")]
            if gid:
                gids.append(gid)
    return gids
