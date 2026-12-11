# -*- coding: utf-8 -*-
"""玩家形象分类、优化建议与长期演进分析。

形象标签体系:
  疯狂型(Maniac) / 松凶(LAG) / 紧凶(TAG) / 平衡型 /
  跟注站(Calling Station) / 松弱(LP) / 紧弱(TP) / 极紧(Nit) / 样本不足
  (松+被动 按 WTSD 细分:≥38% 跟注站=跟到底型;<38% 松弱=跛入放弃型)
附加修饰: 高频3Bet、翻后偏软、跟注站倾向、上头倾向 等。
"""
from __future__ import annotations

MIN_HANDS_FOR_IMAGE = 15   # 少于此手数不下形象结论


def _f(v, default=None):
    """兼容 '' / None 的浮点转换。"""
    if v is None or v == "":
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def classify(stats: dict) -> tuple[str, dict, list[str], str]:
    """按单局或生涯聚合指标分类玩家形象。

    stats 需包含(可为 '' 表示缺失):
      hands vpip_pct pfr_pct threebet_pct af cbet_pct wtsd_pct wsd_pct
      bb100 net_ledger rebuys(可选) cbet_opp(可选) threebet_opp(可选)
    返回 (image, style, advice, summary)。
    """
    hands = int(stats.get("hands") or 0)
    vpip = _f(stats.get("vpip_pct"))
    pfr = _f(stats.get("pfr_pct"))
    tbt = _f(stats.get("threebet_pct"))
    af = _f(stats.get("af"))
    cbet = _f(stats.get("cbet_pct"))
    wtsd = _f(stats.get("wtsd_pct"))
    wsd = _f(stats.get("wsd_pct"))
    bb100 = _f(stats.get("bb100"))
    net = _f(stats.get("net_ledger"), 0.0) or 0.0
    rebuys = int(stats.get("rebuys") or 0)

    if hands < MIN_HANDS_FOR_IMAGE or vpip is None or pfr is None:
        label = "样本不足"
        style = {"looseness": "", "aggression": "", "vpip": vpip, "pfr": pfr}
        advice = []
        if rebuys >= 4 and net < 0:
            advice.append("重买频繁且总体亏损,存在上头风险,建议设定单场止损线。")
        summary = f"手数不足({hands}手),暂不给出形象结论。"
        return label, style, advice, summary

    # --- 松紧 ---
    if vpip >= 42:
        looseness, loose_tag = "极松", 2
    elif vpip >= 32:
        looseness, loose_tag = "松", 1
    elif vpip >= 22:
        looseness, loose_tag = "平衡", 0
    elif vpip >= 15:
        looseness, loose_tag = "紧", -1
    else:
        looseness, loose_tag = "极紧", -2

    # --- 凶弱 ---
    ratio = (pfr / vpip) if vpip else 0
    if ratio >= 0.7 and pfr >= 15:
        aggression, agg_tag = "凶", 1
    elif ratio >= 0.45:
        aggression, agg_tag = "半凶", 0
    else:
        aggression, agg_tag = "被动", -1

    # --- 主标签 ---
    if loose_tag >= 1 and agg_tag >= 1 and (vpip >= 45 or pfr >= 32 or (tbt or 0) >= 12):
        label = "疯狂型(Maniac)"
    elif loose_tag >= 1 and agg_tag >= 0:
        label = "松凶(LAG)"
    elif loose_tag <= -2:
        label = "极紧(Nit)"
    elif agg_tag >= 1 and loose_tag <= 0:
        label = "紧凶(TAG)"
    elif loose_tag >= 1 and agg_tag < 0:
        # 松+被动 细分:爱跟到底(WTSD 高)是跟注站;
        # 跛入/平跟后翻牌不中即弃、很少摊牌的是松弱
        label = ("跟注站(Calling Station)" if (wtsd or 0) >= 38
                 else "松弱(LP)")
    elif loose_tag < 0 and agg_tag < 0:
        label = "紧弱(TP)"
    else:
        label = "平衡型"

    # --- 修饰标签 ---
    traits = []
    if (tbt or 0) >= 10:
        traits.append("高频3Bet")
    elif tbt is not None and tbt <= 2 and _f(stats.get("threebet_opp"), 0) >= 10:
        traits.append("3Bet过少")
    if cbet is not None and cbet < 45 and _f(stats.get("cbet_opp"), 0) >= 8:
        traits.append("翻后偏软(CBet低)")
    if (wtsd or 0) >= 38 and (wsd or 0) < 48:
        traits.append("跟注站倾向(高WTSD低W$SD)")
    if af is not None and af < 1.0:
        traits.append("翻后被动(AF低)")
    if rebuys >= 4 and net < 0:
        traits.append("上头倾向(频繁重买)")

    style = {
        "looseness": looseness, "aggression": aggression,
        "vpip": vpip, "pfr": pfr, "ratio": round(ratio, 2),
        "threebet": tbt, "af": af, "cbet": cbet,
        "wtsd": wtsd, "wsd": wsd, "bb100": bb100,
        "traits": traits,
    }

    # --- 优化建议 ---
    advice = []
    if loose_tag >= 1 and agg_tag < 0:
        advice.append("入池过宽且以跟注为主:收紧开局范围,把跛入/平跟改为加注或弃牌,"
                      "避免用边缘牌多人底池打翻后。")
    if loose_tag >= 1 and agg_tag < 0 and (wtsd or 0) < 38:
        advice.append("松弱:翻后弃牌过多,对手可用持续下注反复剥削你的入池成本;"
                      "击中中等以上牌力时敢于跟注或过牌-加注反击,别白白放弃底池。")
    if loose_tag >= 2:
        advice.append("VPIP 超过 40%,长期会被盲注和强范围剥削:建议先降到 25~30%,"
                      "只打有位置或有机会成大牌的手牌。")
    if loose_tag <= -2:
        advice.append("过紧容易被识破并偷盲:在有利位置加入小对、同花连张的开局,"
                      "对晚位宽松开池者做更多3Bet。")
    if agg_tag < 0:
        advice.append("翻后偏被动:作为翻前加注者在干燥牌面提高持续下注频率;"
                      "有强牌时用下注/加注建立底池,减少慢打。")
    if tbt is not None and tbt <= 2 and _f(stats.get("threebet_opp"), 0) >= 10:
        advice.append("面对开池几乎不3Bet:对宽松开池者用强牌做价值3Bet,"
                      "并掺入少量同花Axs/同花连张做诈唬3Bet。")
    if (tbt or 0) >= 12:
        advice.append("3Bet 频率过高,容易被4Bet或跟注反制:收窄3Bet范围,"
                      "把诈唬3Bet控制在合理比例。")
    if cbet is not None and cbet < 45 and _f(stats.get("cbet_opp"), 0) >= 8:
        advice.append("持续下注率偏低,翻前优势没有转化成底池:在 A/K 高张面和"
                      "干燥面把 CBet 提到 55% 以上。")
    if (wtsd or 0) >= 38 and (wsd or 0) < 48:
        advice.append("摊牌多但胜率低:典型用弱成牌跟多条街的漏洞,"
                      "翻后面对连续下注时,顶对弱踢脚以下应考虑弃牌。")
    if af is not None and af < 1.0:
        advice.append("激进因子低于 1(下注加注少于跟注):主动进攻太少,"
                      "尝试把一部分跟注换成半诈唬加注。")
    if bb100 is not None and bb100 < -15:
        advice.append("百手亏损较大:优先排查最大漏洞(入池范围/翻后跟注),"
                      "短期内打更紧的ABC策略止血。")
    if rebuys >= 4 and net < 0:
        advice.append("单场重买多且亏损:建议设定止损(如3次重买)并严格执行,"
                      "避免情绪化追加买入。")
    if not advice:
        if bb100 is not None and bb100 > 10:
            advice.append("当前节奏盈利良好,保持纪律,避免赢钱后放浪形骸扩大范围。")
        else:
            advice.append("风格均衡,继续积累样本;重点观察不同位置与不同对手类型的表现差异。")

    win_desc = ""
    if bb100 is not None:
        if bb100 > 10:
            win_desc = "本场大赢家"
        elif bb100 > 0:
            win_desc = "本场小赢"
        elif bb100 > -10:
            win_desc = "本场小输"
        else:
            win_desc = "本场输得较多"
    summary = (f"{hands}手样本,{label}"
               + (f",{ '、'.join(traits) }" if traits else "")
               + (f",{win_desc}(bb/100={bb100})" if win_desc else "")
               + "。")
    return label, style, advice, summary


def fmt_pct(v) -> str:
    return f"{v:.1f}%" if isinstance(v, (int, float)) else "-"


def describe_evolution(history: list[dict]) -> tuple[str, list[str]]:
    """对比形象快照序列(按时间升序),生成演进描述。

    history 每行: game_date image vpip_pct pfr_pct threebet_pct bb100 net hands gid
    返回 (演进总结文本, 变化要点列表)。
    """
    valid = [h for h in history if (h.get("hands") or 0) >= MIN_HANDS_FOR_IMAGE
             and h.get("vpip_pct") is not None]
    if len(valid) < 2:
        if history:
            return "已有形象快照不足 2 场,暂无法判断长期演变趋势。", []
        return "尚无形象快照记录。", []

    first, last = valid[0], valid[-1]
    points = []

    def delta(name, a, b, unit="%", better=None):
        if a is None or b is None:
            return
        d = b - a
        if abs(d) < 0.05:
            points.append(f"{name} 基本持平({a:.1f}{unit} → {b:.1f}{unit})")
            return
        arrow = "↑" if d > 0 else "↓"
        note = ""
        if better == "down" and d < 0:
            note = "(改善)"
        elif better == "up" and d > 0:
            note = "(改善)"
        elif better == "down" and d > 0:
            note = "(恶化)"
        elif better == "up" and d < 0:
            note = "(恶化)"
        points.append(f"{name} {a:.1f}{unit} → {b:.1f}{unit} {arrow}{abs(d):.1f}{unit}{note}")

    delta("VPIP", first.get("vpip_pct"), last.get("vpip_pct"))
    delta("PFR", first.get("pfr_pct"), last.get("pfr_pct"))
    delta("3Bet", first.get("threebet_pct"), last.get("threebet_pct"))
    delta("bb/100", first.get("bb100"), last.get("bb100"), unit="", better="up")

    images = []
    for h in valid:
        img = h.get("image") or "?"
        if not images or images[-1][0] != img:
            images.append((img, h.get("game_date"), 1))
        else:
            images[-1] = (img, images[-1][1], images[-1][2] + 1)
    img_desc = " → ".join(
        f"{img}({d}起{n}场)" if n > 1 else f"{img}({d})"
        for img, d, n in images)

    changed = first.get("image") != last.get("image")
    trend = "形象发生转变" if changed else "形象保持稳定"
    total_net = sum(h.get("net") or 0 for h in history)
    summary = (f"自 {first.get('game_date')} 至 {last.get('game_date')} 共 "
               f"{len(history)} 场快照:{trend}。演变路径:{img_desc}。"
               f"期间账本累计净盈亏 {total_net:+,.0f}。")
    return summary, points
