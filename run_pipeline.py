#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PokerNow 全流程数据分析统一入口
===================================

提供对局 URL 或桌子 ID 即可自动完成:
  1. 抓取 ledger 与每手日志(网络不可用时回退本地 ledger/ 目录 CSV)
  2. 解析并刷入 SQLite(poker_ledger.db)
  3. 每手深度复盘,生成复盘文档(关键牌局/摊牌/All-in/每人点评)
  4. 统计每人技术数据(单局 + 生涯长期),生成玩家形象档案与演进分析
  5. 全部结果汇总到 reports/<YYYY-MM-DD>/ 目录

用法:
  # 单局/多局全流程(URL 或裸 gid 均可)
  python3 run_pipeline.py https://www.pokernow.com/games/pglXXXX
  python3 run_pipeline.py pglXXXX pglYYYY --date 2026-10-17

  # 离线导入本地 ledger/ 目录下全部 CSV 并重建报告
  python3 run_pipeline.py --import-local

  # 不抓取,仅用库内数据重建当天报告
  python3 run_pipeline.py --rebuild-reports

选项:
  -o/--outdir    报告根目录(默认 reports)
  --date         报告目录日期(默认今天, UTC+8)
  --no-network   离线模式(只用缓存与本地 CSV)
  --force-fetch  忽略缓存强制重新抓取
  --delay        每手日志抓取间隔秒数(默认 0.25)
  --db           SQLite 数据库路径(默认 poker_ledger.db)
"""
from __future__ import annotations

import argparse
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

import pokernow_stats as ps  # noqa: E402
from pipeline import charts, db, fetcher, handparse, ingest, rank, \
    report  # noqa: E402


def process_game(conn, gid: str, report_root: str, *,
                 use_network: bool, force: bool, delay: float,
                 force_logs: bool = False) -> dict:
    """单局全流程:抓取 → 解析 → 入库 → 复盘文档。返回局摘要。

    force: 连 ledger 一起强制重抓;force_logs: 仅强制重抓每手日志。
    """
    print(f"\n=== 处理对局 {gid} ===")

    # 数据完备(账本+每手日志均已入库)则跳过抓取,直接分析
    # (force=True 可强制重抓;force_logs 仅影响未完备时的日志缓存策略)
    if not force:
        g = conn.execute(
            "SELECT has_hand_logs, total_hands, game_date FROM games "
            "WHERE gid=?", (gid,)).fetchone()
        n_led = conn.execute(
            "SELECT COUNT(*) AS n FROM ledger_records WHERE gid=?",
            (gid,)).fetchone()["n"]
        if g and g["has_hand_logs"] and n_led:
            n_p = conn.execute(
                "SELECT COUNT(DISTINCT COALESCE(a.identity, l.player_id)) AS n "
                "FROM ledger_records l LEFT JOIN player_aliases a "
                "ON a.player_id = l.player_id WHERE l.gid=?",
                (gid,)).fetchone()["n"]
            print(f"  [skip] 数据已完备({g['total_hands']} 手日志在库),"
                  f"跳过抓取,直接分析")
            return {"gid": gid, "game_date": g["game_date"], "started": "",
                    "total_hands": g["total_hands"], "has_hand_logs": True,
                    "skipped_fetch": True, "n_players": n_p,
                    "total_buyin": 0, "total_net": 0, "stats_rows": [],
                    "identities": [], "admin_adjs": []}

    ledger_rows, src = fetcher.get_ledger(gid, use_network=use_network,
                                          force=force)
    print(f"  [1/4] ledger: {len(ledger_rows)} 条(来源: {src})")

    logs = fetcher.get_hand_logs(gid, use_network=use_network,
                                 force=force or force_logs, delay=delay)
    hands = hr_list = admin_adjs = None
    if logs:
        hands, hr_list, admin_adjs, warns = handparse.analyze_logs(gid, logs)
        print(f"  [2/4] 手牌日志: {len(hands)} 手解析完成"
              + (f",{len(warns)} 手零和校验异常" if warns else ",零和校验通过"))
    else:
        print("  [2/4] 手牌日志: 不可得(离线或抓取失败),仅入库账本")

    summary = ingest.ingest_game(conn, gid, ledger_rows, hands=hands,
                                 hr_list=hr_list, admin_adjs=admin_adjs,
                                 source=src if src != "cache" else "fetch")
    print(f"  [3/4] 已入库: {summary['n_players']} 名玩家,"
          f"总买入 {summary['total_buyin']:,.0f}")

    game_dir = os.path.join(report_root, "games", gid)
    md = report.game_review(conn, gid, game_dir)
    print(f"  [4/4] 复盘文档: {md}")
    summary["review_md"] = md
    return summary


def build_reports(conn, report_root: str, date_str: str,
                  processed_gids: list[str]) -> str:
    """生成玩家档案 + 汇总报告。"""
    print("\n=== 生成玩家形象档案与汇总报告 ===")
    ensure = os.makedirs
    ensure(os.path.join(report_root, "players"), exist_ok=True)

    idents = [r["identity"] for r in conn.execute(
        "SELECT identity FROM player_career ORDER BY nick").fetchall()]
    for ident in idents:
        md = report.player_profile(conn, ident,
                                   os.path.join(report_root, "players"))
        if md:
            print(f"  档案: {md}")

    path = report.summary_report(conn, date_str, report_root, processed_gids)
    print(f"  汇总: {path}")
    return path


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="PokerNow 全流程数据抓取、入库、复盘与统计",
        formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("targets", nargs="*",
                    help="对局 URL 或 gid(可多个)")
    ap.add_argument("-o", "--outdir", default=os.path.join(ROOT, "reports"),
                    help="报告根目录(默认 reports/)")
    ap.add_argument("--date", default=None,
                    help="报告目录日期 YYYY-MM-DD(默认今天 UTC+8)")
    ap.add_argument("--import-local", action="store_true",
                    help="导入本地 ledger/ 目录全部 CSV")
    ap.add_argument("--rebuild-reports", action="store_true",
                    help="不抓取,仅用库内数据重建报告")
    ap.add_argument("--no-network", action="store_true",
                    help="离线模式")
    ap.add_argument("--force-fetch", action="store_true",
                    help="忽略缓存强制重新抓取")
    ap.add_argument("--delay", type=float, default=0.25,
                    help="每手日志抓取间隔秒数")
    ap.add_argument("--db", default=db.DEFAULT_DB, help="SQLite 数据库路径")
    args = ap.parse_args(argv)

    conn = db.init_db(args.db)
    date_str = args.date or db.now_str()[:10]
    report_root = os.path.join(args.outdir, date_str)
    os.makedirs(report_root, exist_ok=True)

    # --- 解析目标 gid ---
    gids: list[str] = []
    for t in args.targets:
        try:
            gids.append(ps.parse_game_id(t))
        except ValueError as exc:
            print(f"[warn] 跳过无法解析的目标 {t!r}: {exc}")
    if args.import_local:
        local = fetcher.discover_local_gids()
        print(f"本地 ledger/ 目录发现 {len(local)} 个 CSV")
        for g in local:
            if g not in gids:
                gids.append(g)

    if args.rebuild_reports:
        all_gids = [r["gid"] for r in conn.execute(
            "SELECT gid FROM games ORDER BY game_date").fetchall()]
        n_p = ingest.rebuild_all_careers(conn)
        print(f"生涯数据已重算({n_p} 名玩家)")
        n_d = ingest.rebuild_day_stats(conn)
        print(f"每日 HUD 已重算({n_d} 条)")
        n_r = rank.rebuild_all(conn)
        print(f"PNPP 分数已重算({n_r} 人,仅有日志的手)")
        n = db.sync_legacy_player_records(conn)
        print(f"旧表 player_records 已同步({n} 条)")
        build_reports(conn, report_root, date_str, all_gids)
        _print_final(report_root, all_gids)
        return 0

    if not gids:
        ap.print_help()
        print("\n[错误] 请提供对局 URL / gid,或使用 --import-local / "
              "--rebuild-reports")
        return 1

    # --- 逐局处理 ---
    ok, failed = [], []
    for gid in gids:
        try:
            s = process_game(conn, gid, report_root,
                             use_network=not args.no_network,
                             force=args.force_fetch, delay=args.delay)
            ok.append(s)
        except Exception as exc:  # noqa: BLE001
            failed.append((gid, f"{exc.__class__.__name__}: {exc}"))
            print(f"[error] {gid} 处理失败: {exc}", file=sys.stderr)

    # --- 汇总 ---
    n_p = ingest.rebuild_all_careers(conn)
    print(f"\n生涯(长期)数据已重算:{n_p} 名玩家(按昵称归一化合并平台ID)")
    n_d = ingest.rebuild_day_stats(conn)
    print(f"每日 HUD(当日技术数据)已重算:{n_d} 条")
    n_r = rank.rebuild_all(conn)
    print(f"PNPP 分数已重算:{n_r} 人(仅统计有手牌日志的手)")
    n = db.sync_legacy_player_records(conn)
    print(f"旧表 player_records 已同步({n} 条,兼容 server.py/微信)")
    build_reports(conn, report_root, date_str, [s["gid"] for s in ok])
    _print_final(report_root, [s["gid"] for s in ok], failed)
    conn.close()
    return 0 if not failed else 2


def _print_final(report_root: str, gids: list[str],
                 failed: list[tuple[str, str]] | None = None):
    print("\n" + "=" * 60)
    print(f"✅ 全流程完成,结果目录: {report_root}")
    print(f"   - index.md / summary.md(汇总)")
    print(f"   - games/<gid>/复盘_<gid>.md(单局复盘,{len(gids)} 局)")
    print(f"   - players/<玩家>/形象档案_<玩家>.md(形象+长期数据+演进)")
    if failed:
        print(f"⚠️  失败 {len(failed)} 局:")
        for gid, err in failed:
            print(f"   - {gid}: {err}")
    print("=" * 60)


if __name__ == "__main__":
    sys.exit(main())
