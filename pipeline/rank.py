# -*- coding: utf-8 -*-
"""PNPP(PokerNow Performance Point)v1.2:德扑水平分数系统(局本位技术分 + osu!式最佳场次加权)。

v1.2 调整(在 v1.1 每局得分公式不变的基础上,改变总分聚合方式):
- **PNPP = 历史最佳 50 场的加权总和**:每场按该局 PNPP(经验PP+技术PP)从高到低排序,
  第 k 高场次权重 = 0.95^(k-1)(osu! PP 同款衰减:第 1 场 100%、第 2 场 95%、
  第 10 场约 63%、第 50 场约 8%),**前 10 场权重最高、之后依次递减**;
- **50 场以外的场次不参与计数**(不再线性累加——无限堆局数不再无限涨分,
  只有不断刷出更高分的对局才能提升总分);
- 经验/技术 PP 的加权分解仍满足 总分 = 加权经验PP + 加权技术PP(精确可加和)。

v1.1 每局得分公式(保留):
- **经验 PP**:按「参与的局数」阶梯计,第 1~10 局每局 +15、11~25 局 +10、
  26 局起 +6,奖励出勤但边际递减;
- **每局技术 PP**:由该局六项技术指标(VPIP/PFR/AF/W$SD/C-Bet/全下时刻权益)
  按权重合成 0~100 的局技术分 GQ,再乘「折扣/加成因子」,乘以满标尺度 GAME_PTS;
  净盈亏(bb)**不进**技术分,赢最多 ≠ 分最高;
- **折扣/加成(用户规则,以此类推)**:
  · 入池率(VPIP)过高 → 折扣:>50% 起每 +1% ×(1-0.012),最多 ×0.70;
  · 摊牌胜率(W$SD)高 → 加成:>50% 起每 +1% ×(1+0.015),最多 ×1.25;
  · 摊牌率(WTSD)过高(跟注站) → 折扣:>35% 起每 +1% ×(1-0.012),最多 ×0.80;
  · 翻前攻击性(PFR)高 → 加成:>18% 起每 +1% ×(1+0.012),最多 ×1.15;
- **EV 决策数据**:每手全下时刻用牌面+亮牌重建各方权益(能精确枚举就精确,
  否则定种子蒙特卡洛),「全下时刻平均权益」作为 c_ev 组件入分——
  钱打得好不好看决策时刻的权益,不看结算结果;
- **小样本收缩**:局技术分按手数向中性 50 收缩(先验 12 手),
  防止 5 手短局刷出极端 GQ;
- 只统计有手牌日志的局;每局入库后全量重算,确定性、可回溯;
- 运气调整 bb/100 仍保留为**展示列**(不进分),供对照运气成分。

精确分解(用于「查看详情」):score = 加权经验 PP + 加权技术 PP,
取历史最佳 50 场,各组件/因子局均值存 player_rank.comp_json 供明细展示。
"""
from __future__ import annotations

import itertools
import json
import math
import random
import zlib

from . import db, handparse as hp

VERSION = "v1.2"
ALGO_NAME = "PNPP"
ALGO_FULL = "PokerNow Performance Point"

C = {
    "BASE": 0.0,
    # osu! 式最佳场次加权:只取历史最高的 TOP_N 场,
    # 第 k 高场次权重 = DECAY^(k-1);50 场以外不计
    "TOP_N": 50,
    "DECAY": 0.95,
    # 经验 PP:按「局」阶梯计点(序数局 → 每局分),不按手数
    "EXP_TIERS": [[0, 15.0], [10, 10.0], [25, 6.0]],
    # 每局技术 PP 满标尺度:GQ=100 且无折扣/加成时的单局分
    "GAME_PTS": 60.0,
    # 小样本收缩:GQ = (hands×GQ_raw + SHRINK_H×50) / (hands + SHRINK_H)
    "SHRINK_H": 12.0,
    # 组件带(0~1):[满标下界, 满标上界, 零分下界, 零分上界],带外线性衰减;
    # 指标缺失(无机会)记中性 0.5,不惩罚
    "BAND_VPIP": [25.0, 45.0, 8.0, 80.0],
    "BAND_PFR": [12.0, 26.0, 0.0, 45.0],
    "BAND_AF": [1.5, 3.5, 0.4, 6.0],
    "BAND_CBET": [35.0, 65.0, 10.0, 90.0],
    # 单调线性组件:[0 分位, 满分位]
    "WSD_FLOOR": 30.0, "WSD_CEIL": 60.0,    # 摊牌胜率:越高越好
    "EV_FLOOR": 40.0, "EV_CEIL": 65.0,      # 全下时刻平均权益 %:越高越好
    "EV_NEUTRAL": 0.5,                      # 该局无全下 → 中性
    # 六组件权重(和为 1)
    "W": {"vpip": 0.20, "wsd": 0.20, "ev": 0.20,
          "pfr": 0.15, "af": 0.15, "cbet": 0.10},
    # 折扣/加成因子:AT=起效阈值, RATE=每 1% 幅度, MAX=最大幅度
    "LOOSE_AT": 50.0, "LOOSE_RATE": 0.012, "LOOSE_MAX": 0.30,    # VPIP 过高折扣
    "STATION_AT": 35.0, "STATION_RATE": 0.012, "STATION_MAX": 0.20,  # WTSD 过高折扣
    "SDWIN_AT": 50.0, "SDWIN_RATE": 0.015, "SDWIN_MAX": 0.25,    # W$SD 高加成
    "AGGR_AT": 18.0, "AGGR_RATE": 0.012, "AGGR_MAX": 0.15,       # PFR 高加成
    "PROV_GAMES": 5,     # 少于该局数标记暂定分
    "MC_TRIALS": 300,    # 蒙特卡洛权益模拟次数(组合数过大时)
    "EXACT_MAX": 1200,   # 补牌组合数 ≤ 此值时精确枚举
    "DEFAULT_BB": 20.0,
}

SUITS = "♠♥♦♣"
FULL_DECK = [(r, s) for r in range(2, 15) for s in SUITS]


def public_config() -> dict:
    """给前端展示算法参数的精简配置。"""
    return {"version": VERSION, "name": ALGO_NAME, "full_name": ALGO_FULL,
            "base": C["BASE"], "top_n": C["TOP_N"], "decay": C["DECAY"],
            "exp_tiers": C["EXP_TIERS"],
            "game_pts": C["GAME_PTS"], "shrink_h": C["SHRINK_H"],
            "bands": {"vpip": C["BAND_VPIP"], "pfr": C["BAND_PFR"],
                      "af": C["BAND_AF"], "cbet": C["BAND_CBET"],
                      "wsd": [C["WSD_FLOOR"], C["WSD_CEIL"]],
                      "ev": [C["EV_FLOOR"], C["EV_CEIL"]]},
            "weights": C["W"],
            "mults": {
                "loose": [C["LOOSE_AT"], C["LOOSE_RATE"], C["LOOSE_MAX"]],
                "station": [C["STATION_AT"], C["STATION_RATE"],
                            C["STATION_MAX"]],
                "sdwin": [C["SDWIN_AT"], C["SDWIN_RATE"], C["SDWIN_MAX"]],
                "aggr": [C["AGGR_AT"], C["AGGR_RATE"], C["AGGR_MAX"]]},
            "provisional_games": C["PROV_GAMES"],
            "mc_trials": C["MC_TRIALS"], "exact_max": C["EXACT_MAX"]}


# --------------------------------------------------------------------------- #
# 组件打分:指标 → 0~1
# --------------------------------------------------------------------------- #

def _band(v, lo, hi, zlo, zhi):
    """带内满分 1,带外向零分界线性衰减;缺失记中性 0.5。"""
    if v is None:
        return 0.5
    if lo <= v <= hi:
        return 1.0
    if v < lo:
        return 0.0 if lo <= zlo else max(0.0, (v - zlo) / (lo - zlo))
    return 0.0 if zhi <= hi else max(0.0, (zhi - v) / (zhi - hi))


def _lin(v, floor, ceil):
    """单调线性:floor→0,ceil→1,截断;缺失记中性 0.5。"""
    if v is None:
        return 0.5
    return max(0.0, min(1.0, (v - floor) / (ceil - floor)))


def components(g: dict, ev_eq) -> dict:
    """六组件 0~1。g 为 game_player_stats 行;ev_eq 为该局全下平均权益 %。"""
    b = C
    return {
        "vpip": _band(g.get("vpip_pct"), *b["BAND_VPIP"]),
        "pfr": _band(g.get("pfr_pct"), *b["BAND_PFR"]),
        "af": _band(g.get("af"), *b["BAND_AF"]),
        "cbet": _band(g.get("cbet_pct"), *b["BAND_CBET"]),
        "wsd": _lin(g.get("wsd_pct"), b["WSD_FLOOR"], b["WSD_CEIL"]),
        "ev": _lin(ev_eq, b["EV_FLOOR"], b["EV_CEIL"])
        if ev_eq is not None else b["EV_NEUTRAL"],
    }


def multipliers(g: dict) -> dict:
    """折扣/加成因子:入池过高折扣、跟注站折扣、摊牌胜率加成、翻前攻击加成。"""
    b = C

    def _cut(v, at, rate, cap):
        return min(cap, max(0.0, (v or 0.0) - at) * rate) if v is not None \
            else 0.0

    return {
        "loose": 1.0 - _cut(g.get("vpip_pct"), b["LOOSE_AT"],
                            b["LOOSE_RATE"], b["LOOSE_MAX"]),
        "station": 1.0 - _cut(g.get("wtsd_pct"), b["STATION_AT"],
                              b["STATION_RATE"], b["STATION_MAX"]),
        "sdwin": 1.0 + _cut(g.get("wsd_pct"), b["SDWIN_AT"],
                            b["SDWIN_RATE"], b["SDWIN_MAX"]),
        "aggr": 1.0 + _cut(g.get("pfr_pct"), b["AGGR_AT"],
                           b["AGGR_RATE"], b["AGGR_MAX"]),
    }


def _exp_pts(ordinal: int) -> float:
    """第 ordinal(1 起)局的经验分:阶梯递减。"""
    pts = C["EXP_TIERS"][0][1]
    for at, p in C["EXP_TIERS"]:
        if ordinal - 1 >= at:
            pts = p
    return pts


def _weighted(gs: list) -> tuple:
    """osu! 式最佳场次加权:按单场 PNPP(经验+技术)降序取前 TOP_N 场,
    第 k 高场次权重 DECAY^(k-1);50 场以外不计。

    返回 (加权总分, 加权经验PP, 加权技术PP)。
    """
    ranked = sorted(gs, key=lambda r: r["exp"] + r["tech"],
                    reverse=True)[:C["TOP_N"]]
    total = wexp = wtech = 0.0
    for k, r in enumerate(ranked):
        w = C["DECAY"] ** k
        total += (r["exp"] + r["tech"]) * w
        wexp += r["exp"] * w
        wtech += r["tech"] * w
    return total, wexp, wtech


# --------------------------------------------------------------------------- #
# 权益计算(全下时刻多方 equity:能精确就精确,否则定种子 MC)
# --------------------------------------------------------------------------- #

def _parse_hand(s: str):
    return hp.parse_cards(s or "")


def _parse_board(s: str):
    out = []
    for t in (s or "").split():
        t = t.strip()
        if not t:
            continue
        try:
            out.append((hp.RANK_MAP[t[:-1]], t[-1]))
        except KeyError:
            continue
    return out


def equities(holes: list, board: list, seed: int) -> list:
    """多方权益:返回与 holes 等长的胜率列表(和为 1,平分算份额)。"""
    known = set(board)
    for h in holes:
        known.update(h)
    pool = [c for c in FULL_DECK if c not in known]
    need = 5 - len(board)
    if need <= 0:
        runouts = [()]
    else:
        total = math.comb(len(pool), need)
        if total <= C["EXACT_MAX"]:
            runouts = list(itertools.combinations(pool, need))
        else:
            rng = random.Random(seed)
            runouts = [tuple(rng.sample(pool, need))
                       for _ in range(C["MC_TRIALS"])]
    wins = [0.0] * len(holes)
    n = 0
    for ro in runouts:
        full = board + list(ro)
        evs = []
        for h in holes:
            ev = hp.eval_best(list(h) + full)
            evs.append(ev if ev else (0,))
        best = max(evs)
        k = evs.count(best)
        for i, ev in enumerate(evs):
            if ev == best:
                wins[i] += 1.0 / k
        n += 1
    n = n or 1
    return [w / n for w in wins]


# --------------------------------------------------------------------------- #
# 累计引擎:全量重算(确定性,可从手牌日志完整重建)
# --------------------------------------------------------------------------- #

def rebuild_all(conn) -> int:
    """从全部有日志的对局重算每人 PNPP v1.2,写 player_rank/rank_history。

    每局先算单场 PNPP = 经验 PP(局序阶梯) + 技术 PP(六组件 GQ × 折扣/加成),
    总分 = 历史最佳 50 场按 DECAY^(k-1) 加权的总和(osu! PP 式);
    滚动加权总分逐局写入 rank_history(供曲线/上分/涨幅)。
    幂等:每次全量重算覆盖,结果只取决于库内数据。
    """
    alias = {r["player_id"]: r["identity"] for r in conn.execute(
        "SELECT player_id, identity FROM player_aliases")}
    games = conn.execute(
        "SELECT gid, game_date, started_at FROM games WHERE has_hand_logs=1 "
        "ORDER BY game_date, started_at, gid").fetchall()

    st: dict[str, dict] = {}

    def S(ident: str) -> dict:
        return st.setdefault(ident, {
            "score": C["BASE"], "games": 0, "hands": 0, "peak": C["BASE"],
            "wexp": 0.0, "wtech": 0.0,
            "gs": [], "hist": [],       # gs: 每局完整单场记录
            "adj_bb": 0.0, "raw_bb": 0.0,
        })

    for g in games:
        gid, gdate = g["gid"], g["game_date"]
        gps = {r["identity"]: dict(r) for r in conn.execute(
            "SELECT * FROM game_player_stats WHERE gid=? AND hands>0",
            (gid,))}
        if not gps:
            continue
        hands = conn.execute(
            "SELECT hand_number, bb, pot, luck_json FROM hands WHERE gid=? "
            "ORDER BY hand_number", (gid,)).fetchall()
        hp_rows: dict[int, list] = {}
        for r in conn.execute(
                "SELECT hand_number, player_id, nick, net "
                "FROM hand_players WHERE gid=?", (gid,)):
            hp_rows.setdefault(r["hand_number"], []).append(r)

        # --- 逐手 pass:原始/EV 调整净盈亏(展示列)+ 全下时刻权益(EV 决策) ---
        ai_sum: dict[str, float] = {}
        ai_n: dict[str, int] = {}
        game_raw: dict[str, float] = {}
        adj_g: dict[str, float] = {}

        def ident_of(pid: str, nick: str) -> str:
            return alias.get(pid) or db.identity_of(nick or "", pid)

        for h in hands:
            rows = hp_rows.get(h["hand_number"], [])
            if not rows:
                continue
            bb = float(h["bb"] or 0) or C["DEFAULT_BB"]
            if bb <= 0:
                bb = C["DEFAULT_BB"]
            pot = float(h["pot"] or 0)
            nets: dict[str, float] = {}
            for r in rows:
                ident = ident_of(r["player_id"], r["nick"] or "")
                nets[ident] = nets.get(ident, 0.0) + float(r["net"] or 0)
                game_raw[ident] = game_raw.get(ident, 0.0) \
                    + float(r["net"] or 0) / bb
            luck = json.loads(h["luck_json"] or "[]")
            if not luck:
                continue
            e = luck[0]
            wident = ident_of(e.get("pid") or "", e.get("nick") or "")
            board = _parse_board(e.get("board_at", ""))
            holes = [_parse_hand(e.get("cards", ""))]
            vidents = []
            for v in e.get("victims", []):
                vi = db.identity_of(v.get("nick", ""))
                vh = _parse_hand(v.get("cards", ""))
                if vi and vh and vi != wident:
                    vidents.append(vi)
                    holes.append(vh)
            if not holes[0] or len(holes) < 2:
                continue
            seed = zlib.crc32(f"{gid}:{h['hand_number']}:0".encode())
            eqs = equities(holes, board, seed)
            # 全下时刻权益 = EV 决策质量的原始数据
            ai_sum[wident] = ai_sum.get(wident, 0.0) + eqs[0] * 100.0
            ai_n[wident] = ai_n.get(wident, 0) + 1
            for vi, eqv in zip(vidents, eqs[1:]):
                ai_sum[vi] = ai_sum.get(vi, 0.0) + eqv * 100.0
                ai_n[vi] = ai_n.get(vi, 0) + 1
            # 运气调整净盈亏(仅展示列):以「期望到手」替代「实际到手」
            nets[wident] = nets.get(wident, 0.0) + (eqs[0] - 1.0) * pot
            for vi, eqv in zip(vidents, eqs[1:]):
                nets[vi] = nets.get(vi, 0.0) + eqv * pot
            for ident in nets:
                adj_g[ident] = adj_g.get(ident, 0.0) + nets[ident] / bb

        # --- 逐人:经验 PP + 技术 PP ---
        for ident, gr in gps.items():
            s0 = S(ident)
            nh = int(gr.get("hands") or 0)
            if nh <= 0:
                continue
            ev_eq = (ai_sum[ident] / ai_n[ident]) if ai_n.get(ident) else None
            comp = components(gr, ev_eq)
            mult = multipliers(gr)
            gq_raw = 100.0 * sum(C["W"][k] * comp[k] for k in C["W"])
            gq = (nh * gq_raw + C["SHRINK_H"] * 50.0) / (nh + C["SHRINK_H"])
            m = 1.0
            for k in mult:
                m *= mult[k]
            tech = C["GAME_PTS"] * (gq / 100.0) * m
            s0["games"] += 1
            exp = _exp_pts(s0["games"])
            s0["gs"].append({
                "gid": gid, "date": gdate, "exp": exp, "tech": tech,
                "comp": comp, "mult": mult, "gq": gq,
                "ai_eq": ai_sum.get(ident, 0.0),
                "ai_n": ai_n.get(ident, 0),
            })
            # osu! 式:截至本局的历史最佳 50 场加权总分(滚动)
            score, wexp, wtech = _weighted(s0["gs"])
            s0["score"], s0["wexp"], s0["wtech"] = score, wexp, wtech
            s0["hands"] += nh
            s0["adj_bb"] += adj_g.get(ident, 0.0)
            s0["raw_bb"] += game_raw.get(ident, 0.0)
            if s0["score"] > s0["peak"]:
                s0["peak"] = s0["score"]
            # 每局末快照:滚动总分 + 本局单场得分(供趋势/曲线/涨幅)
            s0["hist"].append((gid, gdate, round(s0["score"], 1), s0["hands"],
                               round(game_raw.get(ident, 0.0), 1),
                               round(exp + tech, 1)))
    # --- 落库 ---
    now = db.now_str()
    conn.execute("DELETE FROM player_rank")
    conn.execute("DELETE FROM rank_history")
    nick_of = {r["identity"]: r["nick"] for r in conn.execute(
        "SELECT identity, nick FROM player_career")}
    hist_rows = []
    for ident, s0 in st.items():
        if not s0["games"]:
            continue
        hist = s0["hist"]
        trend = round(hist[-1][2] - hist[max(0, len(hist) - 6)][2], 1) \
            if len(hist) >= 2 else 0.0
        games, hands = s0["games"], s0["hands"]
        # 组件/因子/全下权益:仅统计入选的「最佳 50 场」(与总分口径一致)
        ranked = sorted(s0["gs"], key=lambda r: r["exp"] + r["tech"],
                        reverse=True)[:C["TOP_N"]]
        nsel = len(ranked) or 1
        comp = {k: round(sum(r["comp"][k] for r in ranked) / nsel, 3)
                for k in C["W"]}
        comp.update({k: round(sum(r["mult"][k] for r in ranked) / nsel, 3)
                     for k in ("loose", "station", "sdwin", "aggr")})
        comp["gq"] = round(sum(r["gq"] for r in ranked) / nsel, 1)
        ai_n = sum(r["ai_n"] for r in ranked)
        comp["ai_n"] = ai_n
        comp["ai_eq"] = round(
            sum(r["ai_eq"] for r in ranked) / ai_n, 1) if ai_n else None
        db.upsert(conn, "player_rank", {
            "identity": ident,
            "nick": nick_of.get(ident) or ident,
            "score": round(s0["score"], 1),
            "games_ranked": games,
            "hands_ranked": hands,
            "provisional": 1 if games < C["PROV_GAMES"] else 0,
            "peak": round(s0["peak"], 1),
            "trend": trend,
            "adj_bb100": round(s0["adj_bb"] / hands * 100, 1) if hands
            else None,
            "bb100": round(s0["raw_bb"] / hands * 100, 1) if hands else None,
            "exp_pp": round(s0["wexp"], 1),
            "tech_pp": round(s0["wtech"], 1),
            "comp_json": json.dumps(comp, ensure_ascii=False),
            "updated_at": now,
        }, ["identity"])
        for gid, gdate, score, hh, net_bb, gain in hist:
            hist_rows.append((ident, gid, gdate, score, hh, net_bb, gain))
    conn.executemany(
        "INSERT OR REPLACE INTO rank_history (identity, gid, game_date, score, "
        "hands, net_bb, gain) VALUES (?,?,?,?,?,?,?)", hist_rows)
    conn.commit()
    return len([1 for s0 in st.values() if s0["games"]])
