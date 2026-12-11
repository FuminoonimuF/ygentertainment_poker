#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
PokerNow 对局分析脚本
=====================

输入一个 PokerNow 对局链接(或 game id),自动完成:

1. 下载该局的 Ledger(盈亏记录) CSV
2. 抓取该局每一手的完整日志(log_v3),解析出每位玩家的动作
3. 计算玩家的德州技术指标(标准 HUD):VPIP / PFR / 3Bet / AF / CBet / WTSD / W$SD 等
4. 输出:
   - stats_<gid>.xlsx   (Sheet1 技术指标表, Sheet2 盈亏Ledger)
   - stats_<gid>.csv    (技术指标表)
   - ledger_<gid>.csv   (原始下载的 ledger 表)

用法:
    python pokernow_stats.py <链接或game_id> [-o 输出目录]

示例:
    python pokernow_stats.py https://www.pokernow.com/games/pgl0T8YLb_9DIrfXi6BOTZQe2
    python pokernow_stats.py pgl0T8YLb_9DIrfXi6BOTZQe2 -o out
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import re
import sys
import time
from collections import defaultdict, Counter

import requests

BASE = "https://www.pokernow.com"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
}

# --------------------------------------------------------------------------- #
# 网络层:带重试的请求
# --------------------------------------------------------------------------- #

_session = requests.Session()
_session.headers.update(HEADERS)


def _get(url: str, *, params=None, referer: str | None = None,
         tries: int = 5, timeout: int = 25):
    """带退避重试的 GET,处理超时 / 429 / 503。"""
    for attempt in range(tries):
        headers = {"Referer": referer} if referer else None
        try:
            r = _session.get(url, params=params, headers=headers, timeout=timeout)
        except requests.RequestException as exc:
            if attempt == tries - 1:
                raise
            sys.stderr.write(f"[warn] 请求失败({exc.__class__.__name__}),重试 {attempt + 1}/{tries - 1}\n")
            time.sleep(1.5 * (attempt + 1))
            continue
        if r.status_code in (429, 503):
            wait = 3.0 * (attempt + 1)
            sys.stderr.write(f"[warn] HTTP {r.status_code},等待 {wait:.0f}s 后重试\n")
            time.sleep(wait)
            continue
        r.raise_for_status()
        return r
    raise RuntimeError(f"多次重试仍失败: {url}")


def parse_game_id(url_or_id: str) -> str:
    """从完整链接或裸 id 中提取 game id。"""
    m = re.search(r"/games/([A-Za-z0-9_\-]+)", url_or_id)
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9_\-]{6,}", url_or_id.strip()):
        return url_or_id.strip()
    raise ValueError(f"无法解析 game id: {url_or_id!r}")


# --------------------------------------------------------------------------- #
# 数据抓取
# --------------------------------------------------------------------------- #

def fetch_ledger(gid: str) -> tuple[str, list[dict]]:
    """下载 ledger CSV,返回(原始文本, 解析后的行列表)。"""
    url = f"{BASE}/games/{gid}/ledger_{gid}.csv"
    r = _get(url, referer=f"{BASE}/games/{gid}")
    text = r.content.decode("utf-8-sig", errors="replace")
    rows = list(csv.DictReader(io.StringIO(text)))
    return text, rows


def fetch_hand_numbers(gid: str) -> list[int]:
    """通过 replayer 接口拿到该局所有手牌编号;失败则返回空列表。"""
    url = f"{BASE}/api/hand-replayer/game/{gid}"
    try:
        r = _get(url, referer=f"{BASE}/hand-replayer/game/{gid}")
        data = r.json()
    except Exception as exc:  # noqa: BLE001 - 该接口不可用时回退到顺序探测
        sys.stderr.write(f"[warn] 无法获取手牌列表,将按序号探测: {exc}\n")
        return []
    nums = []
    for h in data.get("hands", []):
        try:
            nums.append(int(h["number"]))
        except (KeyError, TypeError, ValueError):
            continue
    return sorted(set(nums))


def fetch_hand_log(gid: str, hand_number: int) -> list[dict]:
    """抓取某一手的完整日志,返回按时间正序排列的条目。"""
    url = f"{BASE}/api/games/{gid}/log_v3"
    r = _get(url, params={"hand_number": hand_number},
             referer=f"{BASE}/games/{gid}")
    entries = r.json()
    if not isinstance(entries, list):
        return []
    entries.sort(key=lambda e: int(e.get("createdAt", 0)))
    return entries


# --------------------------------------------------------------------------- #
# 牌局解析
# --------------------------------------------------------------------------- #

RE_PLAYER = re.compile(r'"([^"]*) @ ([^"]*)"')
RE_START = re.compile(
    r"-- starting hand #(\d+) \(id: (\w+)\)\s+(.*?)"
    r"\((?:dealer: (\"[^\"]*\"|none)|dead button)\) --"
)
RE_STACKS = re.compile(r'#(\d+) "([^"]*) @ ([^"]*)" \((\d+(?:\.\d+)?)\)')
RE_SB = re.compile(r'^"([^"]*) @ ([^"]*)" posts a small blind of ([\d.]+)')
RE_BB = re.compile(r'^"([^"]*) @ ([^"]*)" posts a big blind of ([\d.]+)')
RE_STRADDLE = re.compile(r'^"([^"]*) @ ([^"]*)" posts a straddle of ([\d.]+)')
RE_CALL = re.compile(r'^"([^"]*) @ ([^"]*)" calls ([\d.]+)')
RE_BET = re.compile(r'^"([^"]*) @ ([^"]*)" bets ([\d.]+)')
RE_RAISE = re.compile(r'^"([^"]*) @ ([^"]*)" raises to ([\d.]+)')
RE_CHECK = re.compile(r'^"([^"]*) @ ([^"]*)" checks')
RE_FOLD = re.compile(r'^"([^"]*) @ ([^"]*)" folds')
RE_FLOP = re.compile(r'^Flop:\s*\[(.+?)\]')
RE_TURN = re.compile(r'^Turn:.*\[(.+?)\]')
RE_RIVER = re.compile(r'^River:.*\[(.+?)\]')
RE_COLLECT = re.compile(r'^"([^"]*) @ ([^"]*)" collected ([\d.]+) from (pot|side pot|the pot)')
RE_UNCALLED = re.compile(r'^Uncalled bet of ([\d.]+) returned to "([^"]*) @ ([^"]*)"')
RE_SHOW = re.compile(r'^"([^"]*) @ ([^"]*)" shows a (.+?)\.?$')


class HandResult:
    """单手牌解析出的每位玩家记录。"""

    def __init__(self, hand_number: int, hand_id: str):
        self.hand_number = hand_number
        self.hand_id = hand_id
        self.players: dict[str, dict] = {}
        self.big_blind = None
        self.reached_flop = False
        self.showdown = False

    def p(self, pid: str, nick: str) -> dict:
        if pid not in self.players:
            self.players[pid] = {
                "nick": nick,
                "vpip": False,
                "pfr": False,
                "threebet": False,
                "threebet_opp": False,
                "saw_flop": False,
                "wtsd": False,
                "wsd": False,
                "cbet_opp": False,
                "cbet": False,
                "pf_bets": 0,
                "pf_raises": 0,
                "pf_calls": 0,
                "folds": 0,
                "vol_put": 0.0,   # 主动投入(不含盲注/跟注? 这里记录实际投入)
                "invested": 0.0,
                "collected": 0.0,
            }
        return self.players[pid]


def parse_hand(entries: list[dict]) -> HandResult | None:
    """解析单手日志(时间正序),返回 HandResult。"""
    hr = None
    street_street_invested: dict[str, float] = defaultdict(float)
    street = "preflop"
    raise_count = 0
    preflop_aggressor = None
    opener_seen = False

    def reset_street_bets():
        street_street_invested.clear()

    for e in entries:
        msg = e.get("msg", "")

        m = RE_START.match(msg)
        if m:
            hr = HandResult(int(m.group(1)), m.group(2))
            street, raise_count, preflop_aggressor = "preflop", 0, None
            reset_street_bets()
            continue
        if hr is None:
            continue

        if msg.startswith("Player stacks:"):
            for _, nick, pid, stack in RE_STACKS.findall(msg):
                hr.p(pid, nick)  # 上榜即视为参与该手
            continue

        if msg.startswith("-- ending hand"):
            break

        # --- 盲注 ---
        m = RE_SB.match(msg) or RE_BB.match(msg) or RE_STRADDLE.match(msg)
        if m:
            nick, pid, amt = m.group(1), m.group(2), float(m.group(3))
            rec = hr.p(pid, nick)
            rec["invested"] += amt
            street_street_invested[pid] += amt
            if RE_BB.match(msg):
                hr.big_blind = amt
            continue

        # --- 街道推进 ---
        if RE_FLOP.match(msg):
            street = "flop"
            reset_street_bets()
            if not hr.reached_flop:
                hr.reached_flop = True
                for pid, rec in hr.players.items():
                    if rec["folds"] == 0:
                        rec["saw_flop"] = True
                if preflop_aggressor and preflop_aggressor in hr.players \
                        and hr.players[preflop_aggressor]["folds"] == 0:
                    hr.players[preflop_aggressor]["cbet_opp"] = True
            continue
        if RE_TURN.match(msg):
            street = "turn"
            reset_street_bets()
            continue
        if RE_RIVER.match(msg):
            street = "river"
            reset_street_bets()
            continue

        # --- 玩家动作 ---
        m = RE_FOLD.match(msg)
        if m:
            nick, pid = m.group(1), m.group(2)
            hr.p(pid, nick)["folds"] += 1
            if street == "preflop" and raise_count == 1 and pid != preflop_aggressor:
                hr.p(pid, nick)["threebet_opp"] = True
            continue

        m = RE_CHECK.match(msg)
        if m:
            hr.p(m.group(2), m.group(1))
            continue

        m = RE_CALL.match(msg)
        if m:
            nick, pid, amt = m.group(1), m.group(2), float(m.group(3))
            rec = hr.p(pid, nick)
            # PokerNow 的 "calls X" 为本条街跟注到的总额;
            # 已投过盲注/已跛入的玩家只应补足差额(经 pot 零和校验)
            delta = max(0.0, amt - street_street_invested[pid])
            rec["invested"] += delta
            street_street_invested[pid] = max(street_street_invested[pid], amt)
            if street == "preflop":
                rec["vpip"] = True
                if raise_count == 1 and pid != preflop_aggressor:
                    rec["threebet_opp"] = True
            else:
                rec["pf_calls"] += 1
            continue

        m = RE_BET.match(msg)
        if m:
            nick, pid, amt = m.group(1), m.group(2), float(m.group(3))
            rec = hr.p(pid, nick)
            rec["invested"] += amt
            street_street_invested[pid] += amt
            if street == "preflop":
                rec["vpip"] = True
                rec["pfr"] = True
                if raise_count == 1:   # 第二次加注=3bet(少数日志格式记作 bets)
                    rec["threebet"] = True
                    rec["threebet_opp"] = True
                preflop_aggressor = pid
                raise_count += 1
            else:
                rec["pf_bets"] += 1
                if street == "flop" and pid == preflop_aggressor:
                    rec["cbet"] = True
            continue

        m = RE_RAISE.match(msg)
        if m:
            nick, pid, to = m.group(1), m.group(2), float(m.group(3))
            rec = hr.p(pid, nick)
            delta = to - street_street_invested[pid]
            if delta > 0:
                rec["invested"] += delta
                street_street_invested[pid] = to
            if street == "preflop":
                rec["vpip"] = True
                rec["pfr"] = True
                if raise_count == 1:
                    rec["threebet"] = True
                    # 实施者自己也面对过单次加注:机会分母必须含已实施的手,
                    # 否则 3Bet% = 3bet/(opp-3bet) 系统性虚高
                    rec["threebet_opp"] = True
                raise_count += 1
                preflop_aggressor = pid
            else:
                rec["pf_raises"] += 1
            continue

        m = RE_UNCALLED.match(msg)
        if m:
            amt, nick, pid = float(m.group(1)), m.group(2), m.group(3)
            if pid in hr.players:
                hr.players[pid]["invested"] -= amt
            continue

        m = RE_COLLECT.match(msg)
        if m:
            nick, pid, amt = m.group(1), m.group(2), float(m.group(3))
            hr.p(pid, nick)["collected"] += amt
            continue

        m = RE_SHOW.match(msg)
        if m:
            hr.p(m.group(2), m.group(1))
            continue

    if hr is None:
        return None

    # --- 摊牌判定:未弃牌人数 >= 2 且翻牌后成局 ---
    live = [pid for pid, r in hr.players.items() if r["folds"] == 0]
    if hr.reached_flop and len(live) >= 2:
        hr.showdown = True
        for pid in live:
            hr.players[pid]["wtsd"] = True
            if hr.players[pid]["collected"] > 0:
                hr.players[pid]["wsd"] = True

    # --- 每手净盈亏 ---
    for rec in hr.players.values():
        rec["net"] = round(rec["collected"] - rec["invested"], 4)

    return hr


# --------------------------------------------------------------------------- #
# 指标聚合
# --------------------------------------------------------------------------- #

def aggregate(hands: list[HandResult]) -> dict[str, dict]:
    agg: dict[str, dict] = {}

    def slot(pid, nick):
        if pid not in agg:
            agg[pid] = {
                "nick": nick, "hands": 0,
                "vpip": 0, "pfr": 0, "threebet": 0, "threebet_opp": 0,
                "saw_flop": 0, "wtsd": 0, "wsd": 0,
                "cbet_opp": 0, "cbet": 0,
                "pf_bets": 0, "pf_raises": 0, "pf_calls": 0, "folds": 0,
                "net": 0.0, "bb_sum": 0.0, "bb_hands": 0,
            }
        return agg[pid]

    for hr in hands:
        for pid, rec in hr.players.items():
            a = slot(pid, rec["nick"])
            a["nick"] = rec["nick"]
            a["hands"] += 1
            a["vpip"] += rec["vpip"]
            a["pfr"] += rec["pfr"]
            a["threebet"] += rec["threebet"]
            a["threebet_opp"] += rec["threebet_opp"]
            a["saw_flop"] += rec["saw_flop"]
            a["wtsd"] += rec["wtsd"]
            a["wsd"] += rec["wsd"]
            a["cbet_opp"] += rec["cbet_opp"]
            a["cbet"] += rec["cbet"]
            a["pf_bets"] += rec["pf_bets"]
            a["pf_raises"] += rec["pf_raises"]
            a["pf_calls"] += rec["pf_calls"]
            a["folds"] += rec["folds"]
            a["net"] += rec["net"]
            if hr.big_blind:
                a["bb_sum"] += hr.big_blind
                a["bb_hands"] += 1
    return agg


def pct(num, den):
    return round(100.0 * num / den, 1) if den else ""


def build_stats_table(agg: dict[str, dict], ledger_net: dict[str, float]) -> list[dict]:
    rows = []
    for pid, a in agg.items():
        hands = a["hands"]
        calls = a["pf_calls"]
        aggr = a["pf_bets"] + a["pf_raises"]
        avg_bb = (a["bb_sum"] / a["bb_hands"]) if a["bb_hands"] else 20.0
        net = ledger_net.get(pid, a["net"])
        rows.append({
            "玩家": a["nick"],
            "玩家ID": pid,
            "参与手数": hands,
            "入池率VPIP%": pct(a["vpip"], hands),
            "翻前加注率PFR%": pct(a["pfr"], hands),
            "3Bet%": pct(a["threebet"], a["threebet_opp"]),
            "翻后激进因子AF": round(aggr / calls, 2) if calls else (round(float(aggr), 2) if aggr else ""),
            "持续下注率CBet%": pct(a["cbet"], a["cbet_opp"]),
            "摊牌率WTSD%": pct(a["wtsd"], a["saw_flop"]),
            "摊牌胜率W$SD%": pct(a["wsd"], a["wtsd"]),
            "下注+加注次数": aggr,
            "跟注次数": calls,
            "弃牌次数": a["folds"],
            "净盈亏(筹码)": round(net, 2),
            "百手盈利bb/100": round(net / avg_bb / hands * 100, 2) if hands and avg_bb else "",
        })
    rows.sort(key=lambda r: r["净盈亏(筹码)"], reverse=True)
    return rows


# --------------------------------------------------------------------------- #
# 输出
# --------------------------------------------------------------------------- #

STATS_HEADERS = [
    "玩家", "玩家ID", "参与手数", "入池率VPIP%", "翻前加注率PFR%", "3Bet%",
    "翻后激进因子AF", "持续下注率CBet%", "摊牌率WTSD%", "摊牌胜率W$SD%",
    "下注+加注次数", "跟注次数", "弃牌次数", "净盈亏(筹码)", "百手盈利bb/100",
]

LEDGER_HEADERS_CN = {
    "player_nickname": "玩家",
    "player_id": "玩家ID",
    "session_start_at": "进场时间",
    "session_end_at": "离场时间",
    "buy_in": "买入",
    "buy_out": "离桌",
    "stack": "当前筹码",
    "nit_escrow": "托管",
    "net": "净盈亏",
}


def write_csv(path: str, headers: list[str], rows: list[dict]):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({h: r.get(h, "") for h in headers})


def write_xlsx(path: str, stats_rows: list[dict], ledger_rows: list[dict]):
    import pandas as pd
    df_stats = pd.DataFrame(stats_rows)[STATS_HEADERS]
    ledger_cn = [{LEDGER_HEADERS_CN.get(k, k): v for k, v in r.items()} for r in ledger_rows]
    df_ledger = pd.DataFrame(ledger_cn)
    with pd.ExcelWriter(path, engine="openpyxl") as xw:
        df_stats.to_excel(xw, sheet_name="技术指标表", index=False)
        df_ledger.to_excel(xw, sheet_name="盈亏Ledger", index=False)
    return df_stats, df_ledger


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #

def main(argv=None):
    ap = argparse.ArgumentParser(description="PokerNow 对局技术指标 + 盈亏分析")
    ap.add_argument("url", help="对局链接或 game id")
    ap.add_argument("-o", "--outdir", default="output", help="输出目录(默认 ./output)")
    ap.add_argument("--delay", type=float, default=0.35, help="抓取每手之间的间隔秒数")
    args = ap.parse_args(argv)

    gid = parse_game_id(args.url)
    os.makedirs(args.outdir, exist_ok=True)
    print(f"[1/4] 对局 ID: {gid}")

    # --- ledger ---
    ledger_text, ledger_rows = fetch_ledger(gid)
    ledger_path = os.path.join(args.outdir, f"ledger_{gid}.csv")
    with open(ledger_path, "w", encoding="utf-8-sig", newline="") as f:
        f.write(ledger_text)
    ledger_net = defaultdict(float)
    ledger_buyin = defaultdict(float)
    for r in ledger_rows:
        pid = r.get("player_id", "")
        try:
            ledger_net[pid] += float(r.get("net") or 0)
        except ValueError:
            pass
        try:
            ledger_buyin[pid] += float(r.get("buy_in") or 0)
        except ValueError:
            pass
    print(f"[2/4] Ledger 已下载: {ledger_path} ({len(ledger_rows)} 条)")

    # --- 手牌列表 ---
    numbers = fetch_hand_numbers(gid)
    if numbers:
        print(f"[3/4] 共发现 {len(numbers)} 手牌,开始抓取日志...")
    else:
        print("[3/4] 未拿到手牌列表,按序号探测...")

    hand_results = []
    if numbers:
        seq = numbers
    else:
        seq = list(range(1, 500))

    empty_streak = 0
    for i, n in enumerate(seq, 1):
        entries = fetch_hand_log(gid, n)
        hr = parse_hand(entries) if entries else None
        if hr is None or not hr.players:
            empty_streak += 1
            if not numbers and empty_streak >= 3:
                break
            continue
        empty_streak = 0
        hand_results.append(hr)
        if i % 10 == 0 or i == len(seq):
            print(f"    已解析 {len(hand_results)} 手 (最新 #{n})")
        time.sleep(args.delay)

    print(f"    解析完成,共 {len(hand_results)} 手有效牌局")

    # --- 聚合 ---
    agg = aggregate(hand_results)
    stats_rows = build_stats_table(agg, ledger_net)

    # --- 输出 ---
    stats_csv = os.path.join(args.outdir, f"stats_{gid}.csv")
    xlsx_path = os.path.join(args.outdir, f"stats_{gid}.xlsx")
    write_csv(stats_csv, STATS_HEADERS, stats_rows)
    write_xlsx(xlsx_path, stats_rows, ledger_rows)
    print(f"[4/4] 完成:\n    - {stats_csv}\n    - {xlsx_path}\n    - {ledger_path}")

    # 控制台预览(ASCII-safe)
    print("\n玩家          手数  VPIP%  PFR%  3Bet%  AF   WTSD%  W$SD%   净盈亏")
    for r in stats_rows:
        print(f"{str(r['玩家']):<12} {r['参与手数']:>4}  "
              f"{str(r['入池率VPIP%']):>5}  {str(r['翻前加注率PFR%']):>5}  "
              f"{str(r['3Bet%']):>5}  {str(r['翻后激进因子AF']):>4}  "
              f"{str(r['摊牌率WTSD%']):>5}  {str(r['摊牌胜率W$SD%']):>5}  "
              f"{r['净盈亏(筹码)']:>8}")
    return 0


if __name__ == "__main__":
    sys.exit(main())