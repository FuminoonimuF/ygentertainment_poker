# -*- coding: utf-8 -*-
"""图表生成(matplotlib PNG,用于 Markdown 报告)。

配色采用 dataviz 校验过的 8 色 categorical 调色板(固定槽位顺序,
颜色跟随玩家实体而非名次);超过 8 人时循环但强制直接标注。
文字使用墨色 token,不用系列色;不使用双 y 轴(不同量纲拆分子图)。
"""
from __future__ import annotations

import os
from collections import defaultdict

import matplotlib
matplotlib.use("Agg")
import matplotlib.dates as mdates  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
from datetime import datetime  # noqa: E402

# --- 校验过的 categorical 调色板(固定顺序,勿改序)---
PALETTE = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100",
           "#e87ba4", "#008300", "#6250d6", "#e34948"]

INK = "#1a1a19"        # 主文字
INK2 = "#5c5c57"       # 次文字
GRID = "#e3e2dc"       # 网格
SURFACE = "#ffffff"

plt.rcParams.update({
    "axes.unicode_minus": False,
    "font.family": "sans-serif",
    "font.sans-serif": ["WenQuanYi Zen Hei", "DejaVu Sans"],
    "text.color": INK,
    "axes.labelcolor": INK2,
    "axes.edgecolor": GRID,
    "xtick.color": INK2,
    "ytick.color": INK2,
    "axes.titlecolor": INK,
    "figure.facecolor": SURFACE,
    "axes.facecolor": SURFACE,
    "axes.grid": True,
    "grid.color": GRID,
    "grid.alpha": 0.7,
    "grid.linewidth": 0.6,
    "legend.frameon": False,
})


LINESTYLES = ["-", "--", (0, (3, 1, 1, 1))]  # 超过 8 人时的辅助编码


def assign_colors(keys: list[str]) -> dict[str, str]:
    """按稳定排序为每个实体分配固定槽位颜色(颜色跟随实体)。"""
    return {k: PALETTE[i % len(PALETTE)] for i, k in enumerate(sorted(keys))}


def assign_styles(keys: list[str]) -> dict[str, tuple[str, str]]:
    """(颜色, 线型):>8 个实体时不再生成新色,用线型做辅助编码。"""
    out = {}
    for i, k in enumerate(sorted(keys)):
        out[k] = (PALETTE[i % len(PALETTE)],
                  LINESTYLES[min(i // len(PALETTE), len(LINESTYLES) - 1)])
    return out


def _style_ax(ax):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)


# --------------------------------------------------------------------------- #
# 单局图表
# --------------------------------------------------------------------------- #

def chart_game_cumulative(conn, gid: str, out_path: str) -> bool:
    """单局每人累计盈亏曲线(x=手牌#);同名玩家的多个平台 ID 合并为一条。"""
    rows = conn.execute(
        "SELECT hp.hand_number, hp.player_id, hp.nick, hp.net, "
        "COALESCE(a.identity, hp.player_id) AS identity "
        "FROM hand_players hp LEFT JOIN player_aliases a "
        "ON a.player_id = hp.player_id "
        "WHERE hp.gid=? ORDER BY hp.hand_number", (gid,)).fetchall()
    if not rows:
        return False
    from .db import display_nick
    by_hand: dict[str, dict] = defaultdict(lambda: defaultdict(float))
    nicks = {}
    for r in rows:
        by_hand[r["identity"]][r["hand_number"]] += r["net"] or 0
        if r["nick"]:
            nicks[r["identity"]] = display_nick(r["nick"])
    series = {}
    for ident, hands_map in by_hand.items():
        cum, pts = 0.0, []
        for h in sorted(hands_map):
            cum += hands_map[h]
            pts.append((h, cum))
        series[ident] = pts
    for ident in series:
        nicks.setdefault(ident, ident)

    styles = assign_styles(list(series.keys()))
    fig, ax = plt.subplots(figsize=(11, 6), dpi=110)
    for pid, pts in sorted(series.items(),
                           key=lambda kv: -kv[1][-1][1]):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        color, ls = styles[pid]
        ax.plot(xs, ys, color=color, ls=ls, lw=2,
                label=f"{nicks[pid]} ({ys[-1]:+,.0f})")
        ax.annotate(nicks[pid], (xs[-1], ys[-1]),
                    textcoords="offset points", xytext=(6, 0),
                    fontsize=8.5, color=INK2)
    ax.axhline(0, color=INK2, lw=0.8, ls="--", alpha=0.5)
    ax.set_xlabel("手牌 #")
    ax.set_ylabel("累计净盈亏(筹码)")
    ax.set_title(f"单局累计盈亏曲线 — {gid}")
    ax.legend(loc="upper left", fontsize=9)
    _style_ax(ax)
    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)
    return True


def chart_style_map(conn, gid: str, out_path: str) -> bool:
    """单局 VPIP/PFR 风格散点(每点直接标注玩家名)。"""
    rows = conn.execute(
        "SELECT player_id, nick, vpip_pct, pfr_pct, hands, net_ledger "
        "FROM game_player_stats WHERE gid=? AND vpip_pct IS NOT NULL",
        (gid,)).fetchall()
    if not rows:
        return False
    colors = assign_colors([r["player_id"] for r in rows])
    fig, ax = plt.subplots(figsize=(8.5, 6.5), dpi=110)
    for r in rows:
        ax.scatter(r["vpip_pct"], r["pfr_pct"],
                   s=max(70, r["hands"] * 3.5),
                   color=colors[r["player_id"]], alpha=0.75,
                   edgecolors=SURFACE, linewidths=2, zorder=3)
        ax.annotate(f"{r['nick']}\n{r['net_ledger']:+,.0f}",
                    (r["vpip_pct"], r["pfr_pct"]),
                    textcoords="offset points", xytext=(9, 7),
                    fontsize=9, color=INK)
    ax.set_xlabel("VPIP %(入池率)")
    ax.set_ylabel("PFR %(翻前加注率)")
    ax.set_title(f"风格地图 VPIP×PFR(气泡大小=手数)— {gid}")
    _style_ax(ax)
    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)
    return True


# --------------------------------------------------------------------------- #
# 长期图表
# --------------------------------------------------------------------------- #

def chart_all_trend(conn, out_path: str) -> bool:
    """所有玩家跨场次累计盈亏趋势(x=对局日期)。"""
    rows = conn.execute(
        "SELECT a.identity AS pid, l.player_nickname AS nick, "
        "g.game_date AS d, SUM(l.net) AS net "
        "FROM ledger_records l "
        "JOIN games g ON g.gid = l.gid "
        "JOIN player_aliases a ON a.player_id = l.player_id "
        "WHERE g.game_date IS NOT NULL AND g.game_date != '' "
        "GROUP BY g.game_date, a.identity ORDER BY g.game_date").fetchall()
    if not rows:
        return False
    # 按 (player, 日期) 聚合
    from .db import display_nick
    per_player = defaultdict(lambda: defaultdict(float))
    nicks = {}
    for r in rows:
        per_player[r["pid"]][r["d"]] += r["net"] or 0
        if r["nick"]:
            nicks[r["pid"]] = display_nick(r["nick"])

    styles = assign_styles(list(per_player.keys()))
    fig, ax = plt.subplots(figsize=(12, 6), dpi=110)
    for pid, byday in sorted(per_player.items(),
                             key=lambda kv: -sum(kv[1].values())):
        cum, xs, ys = 0.0, [], []
        for d in sorted(byday):
            cum += byday[d]
            xs.append(datetime.strptime(d, "%Y-%m-%d"))
            ys.append(cum)
        nick = nicks.get(pid, pid)
        color, ls = styles[pid]
        ax.plot(xs, ys, color=color, ls=ls, lw=2, marker="o", markersize=3.5,
                label=f"{nick} ({ys[-1]:+,.0f})")
        ax.annotate(nick, (xs[-1], ys[-1]),
                    textcoords="offset points", xytext=(6, 0),
                    fontsize=8.5, color=INK2)
    ax.axhline(0, color=INK2, lw=0.8, ls="--", alpha=0.5)
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%m-%d"))
    ax.set_xlabel("对局日期")
    ax.set_ylabel("累计净盈亏(筹码)")
    ax.set_title("全员长期盈亏趋势")
    ax.legend(loc="upper left", fontsize=9)
    _style_ax(ax)
    fig.tight_layout()
    fig.savefig(out_path, bbox_inches="tight")
    plt.close(fig)
    return True


def chart_player_trend(conn, ident: str, nick: str, out_path: str) -> bool:
    """单个玩家长期趋势:三行子图(累计盈亏 / VPIP-PFR / bb100)。

    不同量纲不使用双 y 轴,拆分为堆叠子图。
    ident 为归一化身份(lower(nick)),聚合其名下所有 raw player_id。
    """
    from .db import utc_to_tz8
    ids = [r[0] for r in conn.execute(
        "SELECT player_id FROM player_aliases WHERE identity=?",
        (ident,)).fetchall()] or [ident]
    marks = ",".join("?" * len(ids))
    led = conn.execute(
        f"SELECT gid, MIN(session_start_at) AS d, SUM(net) AS net "
        f"FROM ledger_records WHERE player_id IN ({marks}) "
        f"GROUP BY gid ORDER BY d", ids).fetchall()
    if not led:
        return False
    stats = {r["gid"]: dict(r) for r in conn.execute(
        "SELECT * FROM game_player_stats WHERE identity=?", (ident,)).fetchall()}

    dates, cum_ys, gids = [], [], []
    cum = 0.0
    for r in led:
        d = utc_to_tz8(r["d"])[:10] if r["d"] else None
        if not d:
            continue
        cum += r["net"] or 0
        dates.append(datetime.strptime(d, "%Y-%m-%d"))
        cum_ys.append(cum)
        gids.append(r["gid"])

    color = PALETTE[0]
    n_rows = 1 + (1 if any(g in stats and stats[g]["vpip_pct"] is not None
                           for g in gids) else 0) \
             + (1 if any(g in stats and stats[g]["bb100"] is not None
                         for g in gids) else 0)
    fig, axes = plt.subplots(n_rows, 1, figsize=(11, 3.4 * n_rows), dpi=110,
                             sharex=True)
    if n_rows == 1:
        axes = [axes]

    ax = axes[0]
    ax.plot(dates, cum_ys, color=color, lw=2, marker="o", markersize=4)
    ax.axhline(0, color=INK2, lw=0.8, ls="--", alpha=0.5)
    ax.set_ylabel("累计净盈亏(筹码)")
    ax.set_title(f"{nick} 长期数据趋势(共 {len(gids)} 场)")
    _style_ax(ax)

    idx = 1
    hud_gids = [g for g in gids if g in stats and stats[g]["vpip_pct"] is not None]
    if hud_gids:
        ax = axes[idx]
        idx += 1
        xs = [dates[gids.index(g)] for g in hud_gids]
        ax.plot(xs, [stats[g]["vpip_pct"] for g in hud_gids],
                color=PALETTE[0], lw=2, marker="o", markersize=4, label="VPIP %")
        ax.plot(xs, [stats[g]["pfr_pct"] for g in hud_gids],
                color=PALETTE[1], lw=2, marker="s", markersize=4, label="PFR %")
        tbt = [(x, stats[g]["threebet_pct"]) for x, g in zip(xs, hud_gids)
               if stats[g]["threebet_pct"] is not None]
        if tbt:
            ax.plot([t[0] for t in tbt], [t[1] for t in tbt],
                    color=PALETTE[2], lw=2, marker="^", markersize=4,
                    label="3Bet %")
        ax.set_ylabel("百分比 %")
        ax.legend(fontsize=8.5, loc="best")
        _style_ax(ax)

    bb_gids = [g for g in gids if g in stats and stats[g]["bb100"] is not None]
    if bb_gids:
        ax = axes[idx]
        xs = [dates[gids.index(g)] for g in bb_gids]
        ys = [stats[g]["bb100"] for g in bb_gids]
        bar_colors = [PALETTE[2] if y >= 0 else PALETTE[7] for y in ys]
        ax.bar(xs, ys, width=max(0.5, 1.2), color=bar_colors, alpha=0.85)
        ax.axhline(0, color=INK2, lw=0.8, ls="--", alpha=0.5)
        ax.set_ylabel("bb/100")
        _style_ax(ax)

    axes[-1].xaxis.set_major_formatter(mdates.DateFormatter("%m-%d"))
    axes[-1].set_xlabel("对局日期")
    fig.tight_layout()
    fig.savefig(out_path, bbox_inches="tight")
    plt.close(fig)
    return True


def chart_career_style_map(conn, out_path: str) -> bool:
    """全体玩家生涯 VPIP/PFR 风格地图(仅有手牌日志的玩家)。"""
    rows = conn.execute(
        "SELECT c.identity, c.nick, c.hands, c.net_ledger, "
        "ROUND(100.0*c.vpip/c.hands,1) AS vpip_pct, "
        "ROUND(100.0*c.pfr/c.hands,1) AS pfr_pct "
        "FROM player_career c WHERE c.hands >= 15").fetchall()
    if len(rows) < 2:
        return False
    colors = assign_colors([r["identity"] for r in rows])
    fig, ax = plt.subplots(figsize=(9, 6.5), dpi=110)
    for r in rows:
        ax.scatter(r["vpip_pct"], r["pfr_pct"],
                   s=max(80, r["hands"] * 0.6),
                   color=colors[r["identity"]], alpha=0.75,
                   edgecolors=SURFACE, linewidths=2, zorder=3)
        ax.annotate(f"{r['nick']}\n{r['hands']}手 {r['net_ledger']:+,.0f}",
                    (r["vpip_pct"], r["pfr_pct"]),
                    textcoords="offset points", xytext=(9, 7),
                    fontsize=9, color=INK)
    ax.set_xlabel("生涯 VPIP %")
    ax.set_ylabel("生涯 PFR %")
    ax.set_title("生涯风格地图(气泡大小=有日志手数)")
    _style_ax(ax)
    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)
    return True
