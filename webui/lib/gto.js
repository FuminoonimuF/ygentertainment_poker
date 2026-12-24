/* GTO 策略实验室(纯前端启发式模型,零外部依赖)
 * - 翻前 13×13 热力图:位置场景 × 对手类型 → 每手牌的行动概率
 * - 对手类型与看板「玩家档案」的形象体系一致(平衡/疯狂/松凶/紧凶/跟注站/松弱/紧弱/极紧)
 * - 模拟器:翻前 / FLOP / TURN / RIVER 逐街决策 + 全街模拟(7 张牌手牌评估 + 听牌补牌)
 * - 说明文档:window.PN_GTO_DOC(markdown,由 app.js 的 md() 渲染)
 * 注意:频率为教学用启发式近似(基于公开 GTO 图表方向 + 剥削逻辑),非 solver 精确解。
 */
(function (global) {
  "use strict";

  const RANKS = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];
  const SUITS = ["♠", "♥", "♦", "♣"];
  const RIDX = {};
  RANKS.forEach((r, i) => { RIDX[r] = i; });

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const pctTxt = (v) => Math.round(v * 100) + "%";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ================================================================== */
  /* 1. 手牌记号(range notation)解析:如 "88+, ATs+, A9s-A6s, KQo"       */
  /* ================================================================== */
  function expandToken(tok) {
    tok = tok.trim();
    if (!tok) return [];
    const out = [];
    let m;
    /* 对子区间:99-22 */
    if ((m = tok.match(/^([AKQJT2-9])\1-([AKQJT2-9])\2$/))) {
      const a = RIDX[m[1]], b = RIDX[m[2]];
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
        out.push(RANKS[i] + RANKS[i]);
      }
      return out;
    }
    /* 对子加/减:88+ / 88- */
    if ((m = tok.match(/^([AKQJT2-9])\1([+-])$/))) {
      const a = RIDX[m[1]];
      if (m[2] === "+") {
        for (let i = a; i >= 0; i--) out.push(RANKS[i] + RANKS[i]);
      } else {
        for (let i = a; i <= 12; i++) out.push(RANKS[i] + RANKS[i]);
      }
      return out;
    }
    /* 同高张区间:A9s-A6s / K2o-K8o(要求高张与花色类别一致) */
    if ((m = tok.match(/^([AKQJT2-9])([AKQJT2-9])([so])-([AKQJT2-9])([AKQJT2-9])([so])$/))) {
      if (m[1] !== m[4] || m[3] !== m[6]) return [];
      const a = RIDX[m[2]], b = RIDX[m[5]];
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
        out.push(m[1] + RANKS[i] + m[3]);
      }
      return out;
    }
    /* 单牌加/减:ATs+ / K9o- / A2o+ */
    if ((m = tok.match(/^([AKQJT2-9])([AKQJT2-9])([so])([+-])$/))) {
      const hi = RIDX[m[1]], k = RIDX[m[2]];
      const self = m[1] + m[2] + m[3];
      if (m[4] === "+") {
        for (let i = k - 1; i > hi; i--) out.push(m[1] + RANKS[i] + m[3]);
        out.push(self);
      } else {
        out.push(self);
        for (let i = k + 1; i <= 12; i++) out.push(m[1] + RANKS[i] + m[3]);
      }
      return out;
    }
    /* 普通单牌:AKs / AKo / AA / T9s */
    if ((m = tok.match(/^([AKQJT2-9])([AKQJT2-9])([so]?)$/))) {
      if (m[1] === m[2]) { out.push(m[1] + m[2]); return out; }
      if (!m[3]) return [];
      const a = RIDX[m[1]], b = RIDX[m[2]];
      const hi = a < b ? m[1] : m[2];
      const lo = a < b ? m[2] : m[1];
      out.push(hi + lo + m[3]);
      return out;
    }
    return out;
  }

  function expandRange(str) {
    const set = [];
    String(str).split(",").forEach((t) =>
      expandToken(t).forEach((h) => { if (!set.includes(h)) set.push(h); }));
    return set;
  }

  /* 手牌组合数(加权频率用):对子 6、同花 4、杂花 12,合计 1326 */
  function combosOf(hk) {
    if (hk[0] === hk[1]) return 6;
    return hk.endsWith("s") ? 4 : 12;
  }

  /* 手牌结构信息 */
  function handInfo(hk) {
    const i1 = RIDX[hk[0]], i2 = RIDX[hk[1]];
    const pair = hk[0] === hk[1];
    const suited = !pair && hk.endsWith("s");
    return { i1, i2, pair, suited, gap: pair ? 0 : Math.abs(i1 - i2) - 1 };
  }

  /* 牌型类别(剥削规则按类别命中) */
  const CAT_NAMES = {
    premium: "超 Premium(AA/KK/QQ/AK)",
    "pair-big": "大对(JJ/TT)",
    "pair-mid": "中对(66~99)",
    "pair-small": "小对(22~55)",
    "bway-s": "同花百老汇(两张 T 以上,同花)",
    "bway-o": "杂花百老汇(两张 T 以上,不同花)",
    "suited-ace": "同花 A(AJs~A2s)",
    connector: "同花连张(T9s~43s 一类)",
    "suited-gap": "同花隔张(隔 1~2 张)",
    "suited-rag": "同花远隔张(差距大)",
    "off-ace": "杂花 A(A9o~A2o)",
    "off-connect": "杂花连张(T9o~43o 一类)",
    "weak-off": "杂花中隔张(K9o/Q9o 一类)",
    "trash-off": "杂花垃圾牌(差距大)",
  };

  function catOf(hk) {
    const { i1, i2, pair, suited, gap } = handInfo(hk);
    if (["AA", "KK", "QQ", "AKs", "AKo"].includes(hk)) return "premium";
    if (pair) {
      if (i1 <= 4) return "pair-big";      /* TT JJ(QQ+ 已入 premium) */
      if (i1 <= 8) return "pair-mid";      /* 66~99 */
      return "pair-small";                 /* 22~55 */
    }
    if (hk[0] === "A" && suited && i2 >= 3) return "suited-ace";
    if (suited && i1 <= 4 && i2 <= 4) return "bway-s";
    if (!suited && i1 <= 4 && i2 <= 4) return "bway-o";
    if (suited && gap <= 1) return "connector";
    if (suited && gap <= 3) return "suited-gap";
    if (suited) return "suited-rag";
    if (hk[0] === "A") return "off-ace";
    if (gap <= 1) return "off-connect";
    if (gap <= 3) return "weak-off";
    return "trash-off";
  }

  /* ================================================================== */
  /* 2. 翻前场景数据(6-max 100bb,近似公开 GTO 开局图表)                 */
  /*    tiers 顺序:先粗后细,同一手牌后写的 tier 覆盖先写的               */
  /* ================================================================== */
  const SCENARIOS = [
    {
      key: "UTG", label: "UTG 开局",
      acts: [["raise", "开局加注"], ["fold", "弃牌"]],
      hint: "枪口位(6 人桌首位)开局:身后还有 5 人,只用最强的一批牌,约前 15%。",
      tiers: [
        { a: { raise: 1 }, h: "88+, ATs+, KJs+, QJs, JTs, AKo, AQo" },
        { a: { raise: 0.6 }, h: "66-77, T9s, 98s, KQo" },
        { a: { raise: 0.4 }, h: "55, 87s, 76s, 65s, A5s, A4s" },
        { a: { raise: 0.25 }, h: "22-44, AJo, QTs, J9s" },
      ],
    },
    {
      key: "MP", label: "MP(HJ)开局",
      acts: [["raise", "开局加注"], ["fold", "弃牌"]],
      hint: "中位开局:比 UTG 略宽,加入更多同花连张与中对。",
      tiers: [
        { a: { raise: 1 }, h: "66+, ATs+, KTs+, QTs+, JTs, T9s, 98s, AKo, AQo, AJo, KQo" },
        { a: { raise: 0.6 }, h: "44-55, 87s, 76s, 65s, 54s, A9s, A8s, A5s" },
        { a: { raise: 0.35 }, h: "22-33, A7s-A2s, K9s, Q9s, J9s, T8s, 97s, KJo, QJo, JTo, ATo" },
      ],
    },
    {
      key: "CO", label: "CO 开局",
      acts: [["raise", "开局加注"], ["fold", "弃牌"]],
      hint: "关煞位开局:只剩 BTN 与盲注在身后,范围明显放宽,小对全部入池。",
      tiers: [
        { a: { raise: 1 }, h: "55+, ATs+, A5s, A4s, KTs+, QTs+, JTs, T9s, 98s, 87s, 76s, 65s, 54s, AJo+, KQo" },
        { a: { raise: 0.6 }, h: "22-44, A9s-A6s, K9s, Q9s, J9s, T8s, 97s, 86s, 75s, 64s, 43s, ATo, KJo, QJo, JTo" },
        { a: { raise: 0.35 }, h: "A3s-A2s, K8s-K2s, Q8s, J8s, T7s, 96s, 85s, 74s, 63s, 53s, 32s, K9o, Q9o, J9o, T9o, 98o, 87o" },
      ],
    },
    {
      key: "BTN", label: "BTN 开局",
      acts: [["raise", "开局加注"], ["fold", "弃牌"]],
      hint: "按钮位开局:翻后永远有位置,是全桌最宽的位置,可开到 ~45%。",
      tiers: [
        { a: { raise: 1 }, h: "22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 98s, 87s, 76s, 65s, 54s, A8o+, KTo+, QTo+, JTo" },
        { a: { raise: 0.7 }, h: "K2s-K8s, Q8s, J8s, T7s, 97s, 86s, 75s, 64s, 53s, 43s, 32s, A2o-A7o, K9o, Q9o, J9o, T9o" },
        { a: { raise: 0.4 }, h: "K2o-K8o, Q8o, J8o, T8o, 98o, 87o, 76o, 65o, 54o, 96s, 85s, 74s, 63s, 52s, 42s" },
      ],
    },
    {
      key: "SB", label: "SB vs BB(单挑)",
      acts: [["raise", "加注"], ["call", "跛入"], ["fold", "弃牌"]],
      hint: "小盲对大盲单挑:翻后永远没位置。主流打法以「加注或弃牌」为主,部分中等牌混入跛入控池。",
      tiers: [
        { a: { raise: 1 }, h: "77+, ATs+, KTs+, QTs+, JTs, T9s, AJo+, KQo" },
        { a: { raise: 0.75 }, h: "22-66, A2s-A9s, K9s-K2s, Q9s-Q2s, J9s-J8s, T8s, 97s, 87s, 76s, 65s, 54s, 43s, A2o-A9o, K9o-KTo, Q9o-QTo, J9o-JTo, T9o" },
        { a: { raise: 0.3, call: 0.5 }, h: "T8s, 97s, 86s, 75s, 64s, 53s, 42s, 32s, K6s-K2s, Q6s-Q2s, J7s, T7s, 96s, 85s, A6o-A2o" },
      ],
    },
    {
      key: "BB", label: "BB 防 BTN 开局",
      acts: [["raise", "3-Bet"], ["call", "跟注"], ["fold", "弃牌"]],
      hint: "大盲面对 BTN 2.5bb 开局:已投入 1bb,且跟注即结束翻前行动,防守范围全桌最宽;3-Bet 采用「价值 + 诈唬」极化结构。",
      tiers: [
        { a: { raise: 1 }, h: "TT+, AQs+, AKo" },
        { a: { raise: 0.5 }, h: "77-99, AJs, KQs" },
        { a: { raise: 0.3 }, h: "A5s-A2s, K9s, T8s, 97s, 75s, 54s, 43s" },
        { a: { call: 1 }, h: "22-66, ATs-A6s, KTs-K2s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, 76s, 65s, AJo, ATo, KQo, KJo, QJo, JTo" },
        { a: { call: 0.5 }, h: "Q8s-Q2s, J8s-J7s, T7s, 96s, 86s, 85s, 74s, 64s, 53s, 42s, 32s, A9o-A2o, K9o, Q9o, J9o, T9o, 98o" },
      ],
    },
  ];
  const SCEN_MAP = {};
  SCENARIOS.forEach((s) => { SCEN_MAP[s.key] = s; });

  /* 每个场景预展开:hand → {raise, call}(fold 为余量) */
  const SCEN_BASE = {};
  SCENARIOS.forEach((s) => {
    const map = {};
    s.tiers.forEach((t) => expandRange(t.h).forEach((hk) => {
      map[hk] = { raise: t.a.raise || 0, call: t.a.call || 0 };
    }));
    SCEN_BASE[s.key] = map;
  });

  function baseVec(scenKey, hk) {
    const v = (SCEN_BASE[scenKey] || {})[hk];
    const r = v ? v.raise : 0, c = v ? v.call : 0;
    return { raise: r, call: c, fold: Math.max(0, 1 - r - c) };
  }

  /* ================================================================== */
  /* 3. 对手类型(与 pipeline/profiles.py 的形象体系一致)                 */
  /*    rules:按牌型类别对翻前行动概率做剥削性偏移                       */
  /*    {scen?: 场景key(缺省=全部), c: 类别列表("*"=全部), act, d, why} */
  /* ================================================================== */
  const TYPES = [
    {
      key: "balanced", label: "平衡型(GTO 基准)",
      note: "对手接近 GTO:按平衡范围执行,混合频率保持不可预测,不做系统性偏离。适合陌生对手或对方也是常客玩家。",
      rules: [], pfNote: "按 GTO 基准频率执行,不做剥削偏离。", pf: {},
    },
    {
      key: "maniac", label: "疯狂型(Maniac)",
      note: "极松极凶(VPIP≥45 或 PFR≥32):收紧开局、强牌设陷阱(过牌-加注)、扩大抓诈范围;别跟他拼空气,让他的攻击性变成送钱。",
      rules: [
        { c: ["trash-off", "weak-off", "suited-rag"], act: "raise", d: -0.22, why: "边缘牌在其连续施压下无法实现权益,弃掉" },
        { c: ["off-ace"], act: "raise", d: -0.15, why: "杂花 A 易被其宽范围压制/反加,谨慎开局" },
        { c: ["suited-gap"], act: "raise", d: -0.10, why: "中低同花隔张难以对抗高频 3-bet" },
        { c: ["pair-mid", "pair-big", "bway-s", "bway-o"], act: "raise", d: +0.08, why: "大牌力/高张保留,准备线性反击" },
        { c: ["pair-small", "connector"], act: "raise", d: +0.05, why: "隐含赔率牌保留:命中大牌他会疯狂支付" },
        { scen: "SB", c: ["trash-off", "weak-off"], act: "raise", d: -0.10, why: "无位置对抗疯狂玩家,最弱牌直接放弃" },
        { scen: "BB", c: ["pair-mid", "pair-big", "bway-s", "bway-o"], act: "raise", d: +0.14, why: "用线性范围 3-bet 隔离,抢回主动权" },
        { scen: "BB", c: ["connector", "suited-ace"], act: "call", d: +0.08, why: "可玩牌便宜跟注,翻后利用其过度下注" },
        { scen: "BB", c: ["trash-off", "weak-off"], act: "call", d: -0.12, why: "最弱牌面对挤压无利可图" },
      ],
      pfNote: "对手极凶:多设陷阱、扩大抓诈、少主动诈唬(他不会弃牌)。",
      pf: {
        checked: { nuts: { bet: -0.25 }, strong: { bet: -0.15 }, medium: { bet: -0.10 }, air: { bet: -0.20 }, drawS: { bet: -0.10 }, draw: { bet: -0.10 }, showdown: { bet: -0.05 } },
        facing: { nuts: { raise: +0.15 }, strong: { raise: +0.10 }, medium: { call: +0.10 }, weak: { call: +0.20 }, showdown: { call: +0.15 }, draw: { call: +0.05 } },
      },
    },
    {
      key: "lag", label: "松凶(LAG)",
      note: "松且凶,频繁 3-bet/挤压:收紧最边缘的开局,用更线性的范围反击,避免用弱牌进入其攻击半径。",
      rules: [
        { c: ["trash-off", "weak-off"], act: "raise", d: -0.15, why: "边缘牌惧怕高频 3-bet,弃掉" },
        { c: ["suited-rag", "suited-gap"], act: "raise", d: -0.08, why: "中低同花牌被反制成本高" },
        { c: ["off-ace"], act: "raise", d: -0.08, why: "杂花 A 易被其 A 高范围压制" },
        { c: ["pair-mid", "bway-s"], act: "raise", d: +0.06, why: "强可玩牌保留并准备 4-bet/跟注反击" },
        { scen: "BB", c: ["pair-mid", "pair-big", "bway-s", "bway-o"], act: "raise", d: +0.10, why: "用更线性的范围 3-bet 反击其宽开局" },
        { scen: "BB", c: ["trash-off"], act: "call", d: -0.10, why: "无位置对抗松凶,弱牌弃掉" },
      ],
      pfNote: "对手松凶:接近基准,略扩大抓诈;其下注范围宽,中等牌可以跟得更从容。",
      pf: {
        checked: { medium: { bet: -0.05 }, air: { bet: -0.05 } },
        facing: { weak: { call: +0.08 }, showdown: { call: +0.08 }, medium: { call: +0.05 } },
      },
    },
    {
      key: "tag", label: "紧凶(TAG)",
      note: "接近 GTO 但略紧:基本按基准执行;他的 3-bet 与翻后反击有分量,最边缘的牌略收紧即可。",
      rules: [
        { c: ["trash-off"], act: "raise", d: -0.05, why: "最差边缘牌略收,减少被 3-bet 惩罚" },
        { scen: "BB", c: ["weak-off", "trash-off"], act: "call", d: -0.05, why: "其开局范围强,最弱跟注弃权" },
      ],
      pfNote: "对手紧凶:其下注范围偏强,弱成牌与薄摊牌面对下注略谨慎;其余按基准。",
      pf: {
        checked: {},
        facing: { weak: { call: -0.05 }, showdown: { call: -0.05 } },
      },
    },
    {
      key: "station", label: "跟注站(Calling Station)",
      note: "松且被动、跟到底(WTSD≥38):弃牌率≈0 —— 诈唬归零、薄价值拉满、下注尺寸加大;只用便宜看翻牌的隐含赔率牌入池,命中就收钱。",
      rules: [
        { c: ["trash-off"], act: "raise", d: -0.30, why: "无弃牌权益,纯诈唬型开局全部撤回" },
        { c: ["weak-off"], act: "raise", d: -0.22, why: "边缘杂花牌命中率低,中了也难收钱" },
        { c: ["off-ace"], act: "raise", d: -0.15, why: "A 垃圾易被站桩的任意 Ax 压制" },
        { c: ["suited-rag"], act: "raise", d: -0.12, why: "远隔张同花成花概率低,弃" },
        { c: ["suited-gap"], act: "raise", d: -0.10, why: "中低同花隔张易被跟注压制" },
        { c: ["suited-ace"], act: "raise", d: -0.05, why: "A 高同花稍降:踢脚被压制风险" },
        { c: ["bway-s", "bway-o"], act: "raise", d: +0.15, why: "高张牌命中即可薄价值,站桩会用更差跟注" },
        { c: ["pair-mid"], act: "raise", d: +0.10, why: "中对直接价值化,别慢玩" },
        { c: ["pair-big"], act: "raise", d: +0.05, why: "大对加注建池,他什么都会跟" },
        { c: ["connector", "pair-small"], act: "raise", d: +0.05, why: "隐含赔率牌保留:命中大牌他会支付" },
        { scen: "SB", c: ["connector", "pair-small", "suited-gap"], act: "call", d: +0.15, why: "跛入便宜看翻牌,博隐含赔率" },
        { scen: "BB", c: ["pair-small", "connector", "suited-ace", "suited-gap"], act: "call", d: +0.12, why: "便宜防守,翻后靠成牌赢大池" },
        { scen: "BB", c: ["trash-off", "weak-off"], act: "call", d: -0.10, why: "最弱牌即使命中也被压制,弃" },
        { scen: "BB", c: ["bway-s", "bway-o", "pair-mid"], act: "raise", d: +0.10, why: "价值牌 3-bet 建池,他会用宽范围跟" },
      ],
      pfNote: "对手跟注站:诈唬归零、薄价值拉满、下注加大;面对其主动下注反而要警惕(站桩下注多为真牌)。",
      pf: {
        checked: { nuts: { bet: +0.05 }, strong: { bet: +0.08 }, medium: { bet: +0.25 }, weak: { bet: +0.15 }, showdown: { bet: -0.10 }, draw: { bet: -0.15 }, drawS: { bet: -0.10 }, air: { bet: -0.30 } },
        facing: { nuts: { raise: +0.10 }, strong: { raise: +0.08 }, medium: { call: -0.08 }, weak: { call: -0.12 }, showdown: { call: -0.12 } },
      },
    },
    {
      key: "lp", label: "松弱(LP)",
      note: "入池宽但翻后一压就弃(WTSD<38):扩大隔离加注与偷盲,翻后持续下注频率拉满,空气牌也敢于开火。",
      rules: [
        { c: ["connector", "suited-gap", "suited-ace"], act: "raise", d: +0.12, why: "扩大隔离:他翻后一压就弃" },
        { c: ["pair-small"], act: "raise", d: +0.08, why: "小对也加入隔离加注" },
        { c: ["weak-off", "off-connect"], act: "raise", d: +0.06, why: "边缘牌在位置上加注有利可图" },
        { c: ["trash-off"], act: "raise", d: +0.03, why: "最弱牌也略放宽尝试偷池" },
        { scen: "SB", c: ["*"], act: "raise", d: +0.06, why: "SB 扩大加注,不让其便宜跛入" },
        { scen: "BB", c: ["weak-off", "trash-off", "off-connect"], act: "call", d: +0.08, why: "宽防守:他翻后照样弃,便宜看翻牌就有利润" },
      ],
      pfNote: "对手松弱:翻后弃牌多——持续下注频率拉高,多偷池;弱成牌也可下注索取弃牌。",
      pf: {
        checked: { air: { bet: +0.22 }, showdown: { bet: +0.12 }, medium: { bet: +0.10 }, weak: { bet: +0.10 }, draw: { bet: +0.05 } },
        facing: { weak: { call: -0.10 }, medium: { call: -0.05 } },
      },
    },
    {
      key: "tp", label: "紧弱(TP)",
      note: "紧且被动:入池少、很少反击。适度扩大偷池与施压;但他罕见的主动下注=真牌,面对下注果断放掉边缘牌。",
      rules: [
        { c: ["suited-ace", "connector", "suited-gap"], act: "raise", d: +0.10, why: "可玩牌扩大偷池:他弃牌过多" },
        { c: ["pair-small"], act: "raise", d: +0.10, why: "小对便宜入池博暗三" },
        { c: ["weak-off", "off-connect"], act: "raise", d: +0.08, why: "边缘牌提高偷盲频率" },
        { c: ["trash-off"], act: "raise", d: +0.05, why: "最弱牌也值得试偷,没中即弃" },
        { scen: "BB", c: ["suited-ace", "connector"], act: "raise", d: +0.08, why: "3-bet 诈唬更多:他对 3-bet 弃牌率高" },
      ],
      pfNote: "对手紧弱:多下注偷池;但其罕见下注=强牌,面对下注弃掉中等与弱成牌。",
      pf: {
        checked: { air: { bet: +0.20 }, showdown: { bet: +0.10 }, weak: { bet: +0.10 }, medium: { bet: +0.05 } },
        facing: { medium: { call: -0.15 }, weak: { call: -0.25 }, showdown: { call: -0.25 }, strong: { call: -0.05, raise: -0.05 } },
      },
    },
    {
      key: "nit", label: "极紧(Nit / 岩石)",
      note: "入池极少(VPIP<15)、弃牌过多:偷盲与诈唬 3-bet 空间极大,薄牌也敢开火;但当他罕见地反击/加注时,只有坚果才继续。",
      rules: [
        { c: ["suited-ace", "connector", "suited-gap"], act: "raise", d: +0.18, why: "同花可玩牌扩大偷池:他弃牌率极高" },
        { c: ["pair-small"], act: "raise", d: +0.15, why: "小对便宜看翻牌,他常直接弃牌送你底池" },
        { c: ["weak-off", "off-connect", "suited-rag"], act: "raise", d: +0.12, why: "边缘牌大幅提高偷盲频率" },
        { c: ["trash-off"], act: "raise", d: +0.08, why: "最弱牌也可试偷,没中即放弃" },
        { scen: "SB", c: ["*"], act: "raise", d: +0.08, why: "SB 对 Nit 的 BB 大幅扩大加注偷盲" },
        { scen: "BB", c: ["suited-ace", "connector", "off-ace"], act: "raise", d: +0.15, why: "3-bet 诈唬频率提高:他对 3-bet 弃牌过多" },
        { scen: "BB", c: ["weak-off", "trash-off"], act: "call", d: -0.10, why: "与其平跟慢打,不如改 3-bet 或弃牌" },
      ],
      pfNote: "对手极紧:他弃牌过多——空气牌疯狂偷池;但他反击时你只有坚果才继续,中等牌面对下注果断弃。",
      pf: {
        checked: { air: { bet: +0.30 }, showdown: { bet: +0.15 }, weak: { bet: +0.15 }, medium: { bet: +0.10 }, strong: { bet: -0.10 }, nuts: { bet: -0.15 } },
        facing: { strong: { call: -0.10, raise: -0.05 }, medium: { call: -0.25 }, weak: { call: -0.30 }, showdown: { call: -0.30 }, draw: { call: -0.10 } },
      },
    },
  ];
  const TYPE_MAP = {};
  TYPES.forEach((t) => { TYPE_MAP[t.key] = t; });

  /* 应用剥削规则:返回调整后向量 + 命中的规则明细 */
  function preflopStrategy(scenKey, hk, typeKey) {
    const base = baseVec(scenKey, hk);
    const type = TYPE_MAP[typeKey] || TYPE_MAP.balanced;
    const cat = catOf(hk);
    const applied = [];
    let r = base.raise, c = base.call;
    type.rules.forEach((u) => {
      if (u.scen && u.scen !== scenKey) return;
      if (!(u.c.includes("*") || u.c.includes(cat))) return;
      if (u.act === "raise") r += u.d; else c += u.d;
      applied.push(u);
    });
    r = clamp01(r); c = clamp01(c);
    if (r + c > 1) { const s = 1 / (r + c); r *= s; c *= s; }
    return {
      vec: { raise: r, call: c, fold: Math.max(0, 1 - r - c) },
      base, cat, applied,
    };
  }

  /* ================================================================== */
  /* 4. 7 张牌手牌评估 + 听牌/补牌检测(模拟器用)                        */
  /*    牌:{r: 0~12(A~2), s: 0~3(♠♥♦♣)}                              */
  /*    类别 cls:8 同花顺 7 四条 6 葫芦 5 同花 4 顺子 3 三条 2 两对       */
  /*              1 一对 0 高牌;tie 为比较用数组(idx 越小越大)          */
  /* ================================================================== */
  function eval5(cs) {
    const cnt = {};
    cs.forEach((c) => { cnt[c.r] = (cnt[c.r] || 0) + 1; });
    const rs = Object.keys(cnt).map(Number).sort((a, b) => a - b); /* idx 升序=牌力降序 */
    const flush = cs.every((c) => c.s === cs[0].s);
    let straightHi = -1;
    if (rs.length === 5) {
      if (rs[4] - rs[0] === 4) straightHi = rs[0]; /* 顺子高张(idx 越小越大) */
      else if (rs.join(",") === "0,9,10,11,12") straightHi = 9; /* A2345 轮子,5 高 */
    }
    const groups = rs.slice().sort((a, b) => (cnt[b] - cnt[a]) || (a - b));
    const rest = groups.slice(1);
    if (flush && straightHi >= 0) return { cls: 8, tie: [straightHi], name: "同花顺" };
    if (cnt[groups[0]] === 4) return { cls: 7, tie: [groups[0], rest[0]], name: "四条" };
    if (cnt[groups[0]] === 3 && cnt[rest[0]] === 2) return { cls: 6, tie: [groups[0], rest[0]], name: "葫芦" };
    if (flush) return { cls: 5, tie: rs.slice().reverse(), name: "同花" };
    if (straightHi >= 0) return { cls: 4, tie: [straightHi], name: "顺子" };
    if (cnt[groups[0]] === 3) return { cls: 3, tie: [groups[0]].concat(rest), name: "三条", pairRank: groups[0] };
    if (cnt[groups[0]] === 2 && cnt[rest[0]] === 2) {
      return { cls: 2, tie: [groups[0], rest[0], rest[1]], name: "两对", pairRank: groups[0], pairRank2: rest[0] };
    }
    if (cnt[groups[0]] === 2) return { cls: 1, tie: [groups[0]].concat(rest), name: "一对", pairRank: groups[0] };
    return { cls: 0, tie: rs.slice().reverse(), name: "高牌" };
  }

  const cmpEv = (a, b) => {
    if (a.cls !== b.cls) return a.cls - b.cls; /* cls 越大越好,返回正数=a 更优 */
    for (let i = 0; i < Math.max(a.tie.length, b.tie.length); i++) {
      const x = a.tie[i] ?? 99, y = b.tie[i] ?? 99;
      if (x !== y) return y - x; /* idx 越小牌越大,返回正数=a 更优 */
    }
    return 0;
  };

  function evalBest(cards) {
    const n = cards.length;
    let best = null;
    const idx = [0, 1, 2, 3, 4];
    const combos = [];
    /* C(n,5) 组合(n=5~7 → 1~21 种) */
    const pick = (start, cur) => {
      if (cur.length === 5) { combos.push(cur.slice()); return; }
      for (let i = start; i < n; i++) { cur.push(cards[i]); pick(i + 1, cur); cur.pop(); }
    };
    pick(0, []);
    combos.forEach((c) => {
      const ev = eval5(c);
      if (!best || cmpEv(ev, best) > 0) best = ev;
    });
    void idx;
    return best;
  }

  /* 听牌检测(仅 board<5 有意义):同花听牌 / 顺子补牌 */
  function drawInfo(hole, board) {
    if (board.length >= 5) return null;
    const all = hole.concat(board);
    const out = { fd: false, straightRanks: [], outs: 0, backdoorFd: false, notes: [] };
    const suitCnt = [0, 0, 0, 0];
    all.forEach((c) => { suitCnt[c.s]++; });
    const holeSuits = hole.map((c) => c.s);
    suitCnt.forEach((n, s) => {
      if (n === 4 && holeSuits.includes(s)) out.fd = true;
      if (n === 3 && board.length === 3 && holeSuits.filter((x) => x === s).length === 2) out.backdoorFd = true;
    });
    /* 顺子补牌:逐个点数试补一张,看能否成顺(避开成同花的干扰花色) */
    for (let r = 0; r <= 12; r++) {
      if (all.some((c) => c.r === r) && all.filter((c) => c.r === r).length >= 4) continue;
      let makes = false;
      for (let s = 0; s < 4 && !makes; s++) {
        if (all.some((c) => c.r === r && c.s === s)) continue;
        const ev = evalBest(all.concat([{ r, s }]));
        if (ev.cls === 4 || ev.cls === 8) makes = true;
      }
      if (makes) out.straightRanks.push(r);
    }
    out.outs = (out.fd ? 9 : 0) + out.straightRanks.length * 4;
    if (out.fd && out.straightRanks.length) out.notes.push("同花+顺子双听(约 " + out.outs + " 张补牌)");
    else if (out.fd) out.notes.push("同花听牌(9 张补牌)");
    else if (out.straightRanks.length >= 2) out.notes.push("两头顺听牌 OESD(8 张补牌)");
    else if (out.straightRanks.length === 1) out.notes.push("卡张顺听牌(4 张补牌)");
    if (out.backdoorFd) out.notes.push("后门同花(需连来两张)");
    return out;
  }

  /* 牌面湿度:同花面/连张面/高张 → 影响下注频率与说明 */
  function texture(board) {
    let wet = 0;
    const suitCnt = [0, 0, 0, 0];
    board.forEach((c) => { suitCnt[c.s]++; });
    const maxSuit = Math.max.apply(null, suitCnt);
    if (maxSuit >= 4) wet += 2; else if (maxSuit === 3) wet += 1;
    const rs = Array.from(new Set(board.map((c) => c.r))).sort((a, b) => a - b);
    let adj = 0, near = 0;
    for (let i = 1; i < rs.length; i++) {
      const d = rs[i] - rs[i - 1];
      if (d === 1) adj++; else if (d === 2) near++;
    }
    /* A 与 2 的轮子连接 */
    if (rs.includes(0) && rs.includes(12) && rs.includes(11)) adj++;
    wet += Math.min(2, adj) + Math.min(1, near * 0.5);
    const hi = board.filter((c) => c.r <= 4).length;
    if (hi >= 2) wet += 0.5;
    const label = wet >= 3 ? "极湿" : wet >= 2 ? "湿润" : wet >= 1 ? "半湿" : "干燥";
    return { wet, label, maxSuit };
  }

  /* 相对牌力分类:结合成牌等级、对子相对位置与听牌 */
  function classify(hole, board) {
    const ev = evalBest(hole.concat(board));
    const boardRanks = Array.from(new Set(board.map((c) => c.r))).sort((a, b) => a - b);
    const holeIsPair = hole.length === 2 && hole[0].r === hole[1].r;
    const res = { cat: "air", name: "", ev, notes: [], outs: 0 };
    const kickName = (r) => RANKS[r];

    if (ev.cls >= 6) { res.cat = "nuts"; res.name = ev.name; return res; }
    if (ev.cls === 5) { res.cat = "nuts"; res.name = "同花"; return res; }
    if (ev.cls === 4) { res.cat = "nuts"; res.name = "顺子"; return res; }
    if (ev.cls === 3) {
      if (holeIsPair) { res.cat = "nuts"; res.name = "暗三(Set)"; }
      else { res.cat = "strong"; res.name = "三条(公共对+单张)"; }
      return res;
    }
    if (ev.cls === 2) {
      const both = hole.map((c) => c.r);
      if (both[0] !== both[1] && ev.pairRank !== undefined &&
          both.includes(ev.pairRank) && both.includes(ev.pairRank2)) {
        res.cat = "strong"; res.name = "两对(手牌双对)";
      } else if (holeIsPair) {
        res.cat = "strong"; res.name = "两对(口袋对+公共对)";
      } else {
        res.cat = "strong"; res.name = "两对";
      }
      return res;
    }
    if (ev.cls === 1) {
      const pr = ev.pairRank;
      const topBoard = boardRanks[0];
      const otherHole = hole.filter((c) => c.r !== pr).map((c) => c.r);
      const kicker = otherHole.length ? Math.min.apply(null, otherHole) :
        boardRanks.find((r) => r !== pr);
      if (holeIsPair && pr === hole[0].r && boardRanks.every((r) => r > pr)) {
        res.cat = "strong"; res.name = "超对(" + RANKS[pr] + RANKS[pr] + ")";
        return res;
      }
      if (pr === topBoard) {
        if (kicker !== undefined && kicker <= 2) { res.cat = "strong"; res.name = "顶对好踢脚(踢脚 " + kickName(kicker) + ")"; }
        else { res.cat = "medium"; res.name = "顶对普通踢脚(踢脚 " + (kicker !== undefined ? kickName(kicker) : "-") + ")"; }
      } else if (pr === boardRanks[1]) {
        res.cat = "medium"; res.name = "第二对(中对)";
      } else {
        res.cat = "weak"; res.name = "第三对/底对";
      }
      return res;
    }
    /* 高牌:看听牌 */
    const di = drawInfo(hole, board);
    if (di) {
      res.outs = di.outs;
      res.notes = res.notes.concat(di.notes);
      if (di.fd && di.straightRanks.length) { res.cat = "drawS"; res.name = "组合听牌(同花+顺子)"; return res; }
      if (di.fd) { res.cat = "draw"; res.name = "同花听牌"; return res; }
      if (di.straightRanks.length >= 2) { res.cat = "draw"; res.name = "两头顺听牌"; return res; }
      if (di.straightRanks.length === 1) { res.cat = "draw"; res.name = "卡张顺听牌"; res.notes.push("仅 4 张补牌,价值打折"); return res; }
      if (di.backdoorFd) res.notes.push("带后门同花,略有可玩性");
    }
    const hi = Math.min(hole[0].r, hole[1] ? hole[1].r : 99);
    if (hi <= 1) { res.cat = "showdown"; res.name = "A 高(薄摊牌+阻断)"; }
    else if (hi === 2) { res.cat = "showdown"; res.name = "K 高(薄摊牌)"; }
    else { res.cat = "air"; res.name = RANKS[hi] + " 高(空气)"; }
    return res;
  }

  /* ================================================================== */
  /* 5. 翻后策略引擎:街 × 局面 × 牌力类别 → 基准频率,再按对手类型剥削    */
  /*    局面: checked = 对手过牌给你/你首先行动;facing = 面对对手下注     */
  /*    假设:单加注底池、单挑、100bb 深筹                                */
  /* ================================================================== */
  const CAT_LABEL = {
    nuts: "坚果级", strong: "强价值", medium: "中等牌力", weak: "弱成牌",
    drawS: "强听牌", draw: "听牌", showdown: "薄摊牌", air: "空气",
  };

  const PF = {
    flop: {
      checked: {
        nuts: { bet: 0.80 }, strong: { bet: 0.85 }, medium: { bet: 0.40 },
        weak: { bet: 0.15 }, drawS: { bet: 0.55 }, draw: { bet: 0.35 },
        showdown: { bet: 0.10 }, air: { bet: 0.30 },
      },
      facing: {
        nuts: { raise: 0.30, call: 0.70 }, strong: { raise: 0.10, call: 0.90 },
        medium: { call: 0.65 }, weak: { call: 0.35 },
        drawS: { raise: 0.15, call: 0.60 }, draw: { call: 0.55 },
        showdown: { call: 0.25 }, air: { raise: 0.05 },
      },
    },
    turn: {
      checked: {
        nuts: { bet: 0.85 }, strong: { bet: 0.80 }, medium: { bet: 0.30 },
        weak: { bet: 0.10 }, drawS: { bet: 0.50 }, draw: { bet: 0.30 },
        showdown: { bet: 0.08 }, air: { bet: 0.35 },
      },
      facing: {
        nuts: { raise: 0.35, call: 0.65 }, strong: { raise: 0.10, call: 0.90 },
        medium: { call: 0.55 }, weak: { call: 0.25 },
        drawS: { raise: 0.15, call: 0.55 }, draw: { call: 0.40 },
        showdown: { call: 0.15 }, air: { raise: 0.05 },
      },
    },
    river: {
      checked: {
        nuts: { bet: 0.90 }, strong: { bet: 0.85 }, medium: { bet: 0.30 },
        weak: { bet: 0.05 }, showdown: { bet: 0.0 }, air: { bet: 0.30 },
      },
      facing: {
        nuts: { raise: 0.40, call: 0.60 }, strong: { raise: 0.10, call: 0.90 },
        medium: { call: 0.60 }, weak: { call: 0.45 },
        showdown: { call: 0.30 }, air: { raise: 0.03 },
      },
    },
  };

  /* 无位置(OOP)修正:控池为主,下注频率略降 */
  const OOP_ADJ = {
    checked: { medium: { bet: -0.08 }, showdown: { bet: -0.05 }, weak: { bet: -0.05 }, air: { bet: -0.05 } },
    facing: { weak: { call: -0.05 }, showdown: { call: -0.05 } },
  };

  /* 下注尺寸建议:按街 + 对手类型覆盖 */
  const SIZING = {
    flop: { bet: "1/3~1/2 底池(小注高频)", raise: "2.5~3 倍来注" },
    turn: { bet: "1/2~2/3 底池", raise: "2.5~3 倍来注" },
    river: { bet: "3/4~超池(极化:坚果与诈唬下大注)", raise: "全下或超池加注" },
  };
  const SIZING_TYPE = {
    station: "对跟注站:价值下注放大到 3/4~满池——他不看赔率,薄价值也下大;诈唬尺寸无意义(别诈)。",
    nit: "对极紧:小注(1/4~1/3 底池)即可偷池;价值下注别指望薄跟,中等尺寸即可。",
    maniac: "对疯狂型:陷阱过牌-加注从 1/2 底池起步,让他自己加注建池;别用大注把他吓跑或喂大。",
    lp: "对松弱:1/3 底池小注高频施压即可,他弃牌不看尺寸。",
    tp: "对紧弱:同松弱——小注高频率,他翻后弃牌过多。",
    lag: "对松凶:标准尺寸,价值牌下大提防被过牌-加注。",
    tag: "对紧凶:标准 GTO 尺寸即可。",
    balanced: "平衡型对手:按标准尺寸执行,保持范围不可读。",
  };

  function applyDeltas(base, deltas, cat) {
    const out = Object.assign({}, base);
    const list = [deltas];
    list.forEach((dset) => {
      if (!dset) return;
      const d = dset[cat];
      if (!d) return;
      for (const k in d) out[k] = Math.max(0, (out[k] || 0) + d[k]);
    });
    return out;
  }

  /* 翻后策略:返回 {acts:[{k,label,v}], sizing, notes[]} */
  function pfStrategy(street, mode, catIn, typeKey, ip, board, extraNotes) {
    const type = TYPE_MAP[typeKey] || TYPE_MAP.balanced;
    let cat = catIn;
    const notes = (extraNotes || []).slice();
    /* 河牌没有听牌:听牌 bust → 归入空气(带阻断说明) */
    if (street === "river" && (cat === "draw" || cat === "drawS")) {
      cat = "air";
      notes.push("听牌失败——若有阻断牌(挡对手顺/同花关键张)是优选诈唬候选。");
    }
    let base = (PF[street][mode] || {})[cat] || {};
    base = Object.assign({}, base);
    /* 基准频率:checked 补 check,facing 补 fold */
    if (mode === "checked") base.check = Math.max(0, 1 - (base.bet || 0));
    else base.fold = Math.max(0, 1 - (base.raise || 0) - (base.call || 0));

    /* 类型剥削修正 + 无位置修正 */
    let v = applyDeltas(base, (type.pf || {})[mode], cat);
    if (!ip) v = applyDeltas(v, OOP_ADJ[mode], cat);
    /* 牌面湿度微调(仅主动局面) */
    if (mode === "checked" && board && board.length >= 3) {
      const tx = texture(board);
      if (tx.wet >= 2.5 && ["air", "showdown", "medium"].includes(cat)) v.bet = Math.max(0, (v.bet || 0) - 0.05);
      if (tx.wet < 1 && ["air", "medium"].includes(cat)) v.bet = Math.min(1, (v.bet || 0) + 0.05);
    }

    /* 归一化 */
    let sum;
    if (mode === "checked") {
      v.bet = clamp01(v.bet || 0); v.check = Math.max(0, 1 - v.bet);
      sum = 1;
    } else {
      v.raise = Math.max(0, v.raise || 0); v.call = Math.max(0, v.call || 0);
      sum = v.raise + v.call;
      if (sum > 1) { v.raise /= sum; v.call /= sum; }
      v.fold = Math.max(0, 1 - v.raise - v.call);
    }
    void sum;

    const acts = mode === "checked"
      ? [{ k: "bet", label: "下注", v: v.bet, cls: "raise" },
         { k: "check", label: "过牌", v: v.check, cls: "check" }]
      : [{ k: "raise", label: "加注", v: v.raise, cls: "raise" },
         { k: "call", label: "跟注", v: v.call, cls: "call" },
         { k: "fold", label: "弃牌", v: v.fold, cls: "fold" }];

    notes.push("下注尺寸参考:" + SIZING[street][mode === "checked" ? "bet" : "raise"] + "。");
    if (SIZING_TYPE[type.key]) notes.push(SIZING_TYPE[type.key]);
    if (!ip) notes.push("你在无位置(OOP)行动:控池优先,下注频率较有位置略降。");
    return { acts, cat, notes };
  }

  /* 成牌概率速查(补牌数 × 街数) */
  function equityHint(outs, street) {
    if (!outs) return "";
    if (street === "flop") return "补牌 " + outs + " 张,到河牌成牌概率 ≈ " + Math.min(99, outs * 4) + "%(4-2 法则)。";
    if (street === "turn") return "补牌 " + outs + " 张,河牌成牌概率 ≈ " + Math.min(99, outs * 2) + "%。";
    return "";
  }

  /* ================================================================== */
  /* 6. UI:热力图                                                       */
  /* ================================================================== */
  const STATE = {
    type: "balanced",
    pos: "BTN",
    pctMode: false,
    selected: null,       /* 选中的 hand key */
    simSub: "preflop",
    hole: [null, null],
    board: [null, null, null, null, null],
    facing: false,
    ip: true,
    walkPos: "BTN",
    picker: null,         /* {target:"hole"|"board", idx} */
  };
  let CELLS = [];         /* 13×13 DOM 引用 */
  let PAINT_TIMERS = [];
  let ROOT = null;
  let MD = null;

  const $ = (s) => ROOT.querySelector(s);

  /* 单元格背景:行动概率从上到下 raise→call→fold 的分段渐变 */
  function cellBg(v) {
    const stops = [];
    let acc = 0;
    const seg = (color, p) => {
      if (p <= 0.0001) return;
      stops.push(color + " " + (acc * 100).toFixed(1) + "% " + ((acc + p) * 100).toFixed(1) + "%");
      acc += p;
    };
    seg("var(--gto-raise)", v.raise);
    seg("var(--gto-call)", v.call);
    seg("var(--gto-fold)", Math.max(0, 1 - acc));
    if (!stops.length) stops.push("var(--gto-fold) 0% 100%");
    return "linear-gradient(180deg, " + stops.join(", ") + ")";
  }

  /* 网格坐标 → 手牌 key:对角线对子,右上同花,左下杂花(高张在前) */
  function cellHand(r, c) {
    if (r === c) return RANKS[r] + RANKS[c];
    if (c > r) return RANKS[r] + RANKS[c] + "s";
    return RANKS[c] + RANKS[r] + "o";
  }

  function buildGrid() {
    const g = $("#gtoGrid");
    g.innerHTML = "";
    CELLS = [];
    for (let r = 0; r < 13; r++) {
      CELLS.push([]);
      for (let c = 0; c < 13; c++) {
        const hk = cellHand(r, c);
        const d = document.createElement("div");
        d.className = "gto-cell";
        d.dataset.hand = hk;
        d.innerHTML = '<span class="hc">' + esc(hk) + '</span><span class="pc" hidden></span>';
        d.addEventListener("click", () => selectHand(hk));
        d.addEventListener("mouseenter", (e) => showTip(e, hk));
        d.addEventListener("mousemove", (e) => moveTip(e));
        d.addEventListener("mouseleave", hideTip);
        g.appendChild(d);
        CELLS[r].push(d);
      }
    }
  }

  /* 当前场景 + 类型下,某手牌的完整结果 */
  function cellData(hk) {
    return preflopStrategy(STATE.pos, hk, STATE.type);
  }

  function paintCell(cell, hk) {
    const d = cellData(hk);
    const v = d.vec;
    cell.style.background = cellBg(v);
    const pc = cell.querySelector(".pc");
    if (STATE.pctMode) {
      const dom = v.raise >= v.call && v.raise >= v.fold ? v.raise
        : v.call >= v.fold ? v.call : v.fold;
      pc.textContent = Math.round(dom * 100);
      pc.hidden = false;
    } else {
      pc.hidden = true;
    }
    cell.classList.toggle("sel", STATE.selected === hk);
  }

  /* 全量重绘;animate=true 时按 (行+列) 逐格波纹刷新 —— 行动概率「依次发生改变」 */
  function paintGrid(animate) {
    PAINT_TIMERS.forEach((t) => clearTimeout(t));
    PAINT_TIMERS = [];
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const cell = CELLS[r] && CELLS[r][c];
        if (!cell) continue;
        const hk = cell.dataset.hand;
        if (!animate) { paintCell(cell, hk); continue; }
        const delay = (r + c) * 7;
        PAINT_TIMERS.push(setTimeout(() => {
          cell.classList.add("flip");
          PAINT_TIMERS.push(setTimeout(() => {
            paintCell(cell, hk);
            cell.classList.remove("flip");
          }, 130));
        }, delay));
      }
    }
  }

  function rangeSummary() {
    const scen = SCEN_MAP[STATE.pos];
    let enter = 0, total = 0;
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const hk = cellHand(r, c);
        const w = combosOf(hk);
        total += w;
        const v = cellData(hk).vec;
        enter += w * (v.raise + v.call);
      }
    }
    const pctv = (enter / total * 100).toFixed(1);
    const type = TYPE_MAP[STATE.type];
    $("#gtoSummary").innerHTML =
      "<b>" + esc(scen.label) + "</b> · 对手:<b>" + esc(type.label) + "</b> · 入池频率 ≈ <b>" +
      pctv + "%</b>(按 1326 组合加权)" +
      '<span class="gto-hint">' + esc(scen.hint) + "</span>";
  }

  /* 悬浮提示 */
  function showTip(e, hk) {
    const tip = $("#gtoTip");
    const scen = SCEN_MAP[STATE.pos];
    const d = cellData(hk);
    const parts = scen.acts.map(([k, label]) => {
      const v = d.vec[k] != null ? d.vec[k] : 0;
      return label + " " + pctTxt(v);
    });
    tip.innerHTML = "<b>" + esc(hk) + "</b> · " + esc(CAT_NAMES[d.cat] || d.cat) +
      "<br>" + parts.join(" / ");
    tip.hidden = false;
    moveTip(e);
  }
  function moveTip(e) {
    const tip = $("#gtoTip");
    const wrap = tip.parentElement.getBoundingClientRect();
    let x = e.clientX - wrap.left + 14;
    let y = e.clientY - wrap.top + 14;
    if (x + tip.offsetWidth > wrap.width) x = Math.max(4, x - tip.offsetWidth - 28);
    if (y + tip.offsetHeight > wrap.height) y = Math.max(4, y - tip.offsetHeight - 28);
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }
  function hideTip() { $("#gtoTip").hidden = true; }

  /* 条形概率图 HTML */
  function barsHtml(acts) {
    const segs = acts.filter((a) => a.v > 0.004).map((a) =>
      '<div class="bar-seg seg-' + a.cls + '" style="width:' +
      (a.v * 100).toFixed(1) + '%" title="' + esc(a.label) + " " + pctTxt(a.v) + '">' +
      (a.v >= 0.12 ? pctTxt(a.v) : "") + "</div>").join("");
    const legend = acts.map((a) =>
      '<span class="lg-item"><i class="sw seg-' + a.cls + '"></i>' +
      esc(a.label) + " <b>" + pctTxt(a.v) + "</b></span>").join("");
    return '<div class="gto-bar">' + segs + '</div><div class="gto-legend-row">' + legend + "</div>";
  }

  /* 单牌详情面板 */
  function selectHand(hk) {
    STATE.selected = hk;
    for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) {
      if (CELLS[r] && CELLS[r][c]) {
        CELLS[r][c].classList.toggle("sel", CELLS[r][c].dataset.hand === hk);
      }
    }
    renderDetail();
  }

  function renderDetail() {
    const box = $("#gtoDetail");
    if (!STATE.selected) {
      box.innerHTML = '<p class="up-hint">点击热力图中任意方块,查看该手的行动概率、牌型类别与针对当前对手类型的调整理由。</p>';
      return;
    }
    const hk = STATE.selected;
    const scen = SCEN_MAP[STATE.pos];
    const type = TYPE_MAP[STATE.type];
    const d = cellData(hk);
    const acts = scen.acts.map(([k, label]) => ({
      k, label, v: d.vec[k] != null ? d.vec[k] : 0,
      cls: k === "raise" ? "raise" : k === "call" ? "call" : "fold",
    }));
    let html = '<div class="gd-head"><span class="gd-hand">' + esc(hk) + "</span>" +
      '<span class="gd-cat">' + esc(CAT_NAMES[d.cat] || d.cat) + "</span></div>";
    html += '<p class="up-hint">' + esc(scen.label) + " · 对手:" + esc(type.label) + "</p>";
    html += barsHtml(acts);
    /* 基准 vs 当前 */
    const baseActs = scen.acts.map(([k, label]) => ({
      k, label, v: d.base[k] != null ? d.base[k] : 0,
      cls: k === "raise" ? "raise" : k === "call" ? "call" : "fold",
    }));
    const changed = scen.acts.some(([k]) =>
      Math.abs((d.vec[k] || 0) - (d.base[k] || 0)) > 0.005);
    if (changed) {
      html += '<div class="gd-base"><p class="up-hint">GTO 基准(平衡型):</p>' +
        barsHtml(baseActs) + "</div>";
    }
    if (d.applied.length) {
      html += '<div class="gd-rules"><b>针对「' + esc(type.label) + "」的调整:</b><ul>" +
        d.applied.map((u) => {
          const sign = u.d > 0 ? "+" : "";
          const actLabel = (scen.acts.find(([k]) => k === u.act) || [])[1] || u.act;
          return "<li>" + esc(actLabel) + " " + sign + Math.round(u.d * 100) +
            "% —— " + esc(u.why) + (u.scen ? '(仅 ' + esc(SCEN_MAP[u.scen].label) + ")" : "") + "</li>";
        }).join("") + "</ul></div>";
    } else if (type.key !== "balanced") {
      html += '<p class="up-hint">该类别对此对手类型无系统性调整,按 GTO 基准执行。</p>';
    }
    box.innerHTML = html;
  }

  /* ================================================================== */
  /* 7. UI:模拟器(发牌区 + 逐街决策 + 全街模拟)                        */
  /* ================================================================== */
  const isRed = (c) => c.s === 1 || c.s === 2;

  /* 扑克牌面:点数在上、花色在下(白底高对比,深浅主题通用)。
     类名用 gcard(档案页已有 .pcard,互不干扰) */
  function cardHtml(c) {
    if (!c) return "";
    return '<span class="gcard' + (isRed(c) ? " red" : "") + '">' +
      '<span class="gc-r">' + RANKS[c.r] + '</span>' +
      '<span class="gc-s">' + SUITS[c.s] + "</span></span>";
  }

  function usedCards(exceptTarget, exceptIdx) {
    const set = new Set();
    const add = (arr, target) => arr.forEach((c, i) => {
      if (c && !(target === exceptTarget && i === exceptIdx)) set.add(c.r * 4 + c.s);
    });
    add(STATE.hole, "hole");
    add(STATE.board, "board");
    return set;
  }

  function slotsHtml(target, n, dimFrom) {
    let h = '<div class="gto-cards">';
    for (let i = 0; i < n; i++) {
      const c = STATE[target][i];
      const dim = dimFrom != null && i >= dimFrom;
      h += '<button type="button" class="card-slot' +
        (c ? " filled" : "") + (dim ? " dim" : "") + '" data-slot="' + target +
        '" data-idx="' + i + '" title="' + (c ? "点击更换" : "点击选牌") + '">' +
        (c ? cardHtml(c) : '<span class="cs-ph">+</span>') + "</button>";
    }
    h += '<button type="button" class="btn text sm" data-rand="' + target + '">随机</button>';
    h += '<button type="button" class="btn text sm" data-clear="' + target + '">清空</button>';
    return h + "</div>";
  }

  function pickerHtml() {
    if (!STATE.picker) return "";
    const used = usedCards(STATE.picker.target, STATE.picker.idx);
    let h = '<div class="gto-picker"><div class="gp-title">选择一张牌(再次点击已选牌位可更换;灰牌已被占用)</div><div class="gp-grid">';
    for (let s = 0; s < 4; s++) {
      for (let r = 0; r < 13; r++) {
        const id = r * 4 + s;
        const dis = used.has(id);
        h += '<button type="button" class="pk-card' + ((s === 1 || s === 2) ? " red" : "") +
          (dis ? " dis" : "") + '" data-pick="' + id + '"' +
          (dis ? " disabled" : "") + ">" + RANKS[r] + SUITS[s] + "</button>";
      }
    }
    return h + "</div></div>";
  }

  function randomCard(exclude) {
    const pool = [];
    for (let id = 0; id < 52; id++) {
      if (!exclude.has(id)) pool.push({ r: Math.floor(id / 4), s: id % 4 });
    }
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function dealRandom(target) {
    const n = target === "hole" ? 2 : 5;
    for (let i = 0; i < n; i++) {
      const c = randomCard(usedCards(target, i));
      if (c) STATE[target][i] = c;
    }
  }

  function handKeyOf(hole) {
    if (!hole[0] || !hole[1]) return null;
    let a = hole[0].r, b = hole[1].r;
    if (a === b) return RANKS[a] + RANKS[b];
    if (a > b) { const t = a; a = b; b = t; }
    return RANKS[a] + RANKS[b] + (hole[0].s === hole[1].s ? "s" : "o");
  }

  /* 主行动(概率最高的一个) */
  function mainAct(acts) {
    return acts.slice().sort((x, y) => y.v - x.v)[0];
  }

  function reasonsHtml(notes) {
    if (!notes || !notes.length) return "";
    return '<ul class="gto-why">' + notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>";
  }

  /* ---- 翻前模拟面板 ---- */
  function simPreflop() {
    const scen = SCEN_MAP[STATE.pos];
    const hk = handKeyOf(STATE.hole);
    let body = '<div class="gto-simctl">' +
      '<span class="up-hint">位置场景与上方热力图共用:</span><select class="btn sel" data-simpos="1">' +
      SCENARIOS.map((s) => '<option value="' + s.key + '"' +
        (s.key === STATE.pos ? " selected" : "") + ">" + esc(s.label) + "</option>").join("") +
      "</select></div>";
    body += '<div class="gto-cardrow"><span class="gc-label">你的手牌</span>' +
      slotsHtml("hole", 2) + "</div>";
    body += pickerHtml();
    if (!hk) {
      body += '<p class="up-hint gto-need">请先选择两张手牌(或点「随机」)。</p>';
      return body;
    }
    const d = preflopStrategy(STATE.pos, hk, STATE.type);
    const acts = scen.acts.map(([k, label]) => ({
      k, label, v: d.vec[k] != null ? d.vec[k] : 0,
      cls: k === "raise" ? "raise" : k === "call" ? "call" : "fold",
    }));
    const type = TYPE_MAP[STATE.type];
    const notes = [];
    notes.push("牌型类别:" + (CAT_NAMES[d.cat] || d.cat) + "。");
    notes.push("场景假设:" + scen.hint);
    if (type.key !== "balanced") notes.push("对手倾向:" + type.note);
    d.applied.forEach((u) => {
      const sign = u.d > 0 ? "+" : "";
      notes.push("剥削调整:" + sign + Math.round(u.d * 100) + "% —— " + u.why);
    });
    const m = mainAct(acts);
    body += '<div class="gto-result"><div class="gr-head"><b>' + esc(hk) + "</b>" +
      '<span class="gto-badge">' + esc(CAT_NAMES[d.cat] || "") + "</span>" +
      '<span class="gr-main">建议:' + esc(m.label) + " " + pctTxt(m.v) + "</span></div>" +
      barsHtml(acts) + reasonsHtml(notes) + "</div>";
    return body;
  }

  /* ---- FLOP/TURN/RIVER 面板 ---- */
  function simStreet(street) {
    const need = { flop: 3, turn: 4, river: 5 }[street];
    const type = TYPE_MAP[STATE.type];
    let body = '<div class="gto-simctl">' +
      '<label class="gto-radio"><input type="radio" name="gtoFacing" value="0"' +
      (!STATE.facing ? " checked" : "") + ">对手过牌给你(你首先行动)</label>" +
      '<label class="gto-radio"><input type="radio" name="gtoFacing" value="1"' +
      (STATE.facing ? " checked" : "") + ">面对对手下注</label>" +
      '<label class="gto-radio"><input type="radio" name="gtoIp" value="1"' +
      (STATE.ip ? " checked" : "") + ">有位置(IP)</label>" +
      '<label class="gto-radio"><input type="radio" name="gtoIp" value="0"' +
      (!STATE.ip ? " checked" : "") + ">无位置(OOP)</label>" +
      '<button type="button" class="btn outlined sm" data-deal="all">随机发一手</button>' +
      "</div>";
    body += '<div class="gto-cardrow"><span class="gc-label">手牌</span>' +
      slotsHtml("hole", 2) + "</div>";
    body += '<div class="gto-cardrow"><span class="gc-label">公共牌</span>' +
      slotsHtml("board", 5, need) +
      '<span class="up-hint">' + street.toUpperCase() + " 只用前 " + need + ' 张,其余为后续街(变暗)</span></div>';
    body += pickerHtml();
    const hole = STATE.hole;
    const board = STATE.board.slice(0, need);
    if (!hole[0] || !hole[1] || board.some((c) => !c)) {
      body += '<p class="up-hint gto-need">请补全手牌(2 张)与该街公共牌(' + need + " 张),或点「随机发一手」。</p>";
      return body;
    }
    const cls = classify(hole, board);
    const tx = texture(board);
    const mode = STATE.facing ? "facing" : "checked";
    const notes = [];
    notes.push("牌力类别:" + cls.name + "(" + CAT_LABEL[cls.cat] + ")。");
    notes.push("牌面" + tx.label + (tx.wet >= 2 ? ":听牌可能性高,价值牌快打、诈唬注意阻断" : ":范围下注空间大") + "。");
    if (cls.outs) notes.push(equityHint(cls.outs, street));
    cls.notes.forEach((n) => notes.push(n));
    if (type.key !== "balanced") notes.push("对手倾向:" + type.pfNote);
    const st = pfStrategy(street, mode, cls.cat, STATE.type, STATE.ip, board, notes);
    const m = mainAct(st.acts);
    body += '<div class="gto-result"><div class="gr-head">' +
      '<span class="gto-street">' + street.toUpperCase() + "</span>" +
      '<span class="gto-badge cat-' + cls.cat + '">' + esc(cls.name) + "</span>" +
      '<span class="gr-main">建议:' + esc(m.label) + " " + pctTxt(m.v) + "</span></div>" +
      '<div class="gr-cards">' + hole.map(cardHtml).join("") +
      '<span class="gr-sep">|</span>' + board.map(cardHtml).join("") + "</div>" +
      barsHtml(st.acts) + reasonsHtml(st.notes) + "</div>";
    return body;
  }

  /* ---- 全街模拟:一手牌从翻前打到河牌,四条街的行动概率并排展示 ---- */
  function simWalk() {
    const type = TYPE_MAP[STATE.type];
    let body = '<div class="gto-simctl">' +
      '<span class="up-hint">局面:</span><select class="btn sel" data-walkmode="1">' +
      '<option value="checked"' + (!STATE.facing ? " selected" : "") + ">对手过牌给你(你首先行动)</option>" +
      '<option value="facing"' + (STATE.facing ? " selected" : "") + ">面对对手下注</option></select>" +
      '<select class="btn sel" data-walkip="1">' +
      '<option value="1"' + (STATE.ip ? " selected" : "") + ">有位置(IP)</option>" +
      '<option value="0"' + (!STATE.ip ? " selected" : "") + ">无位置(OOP)</option></select>" +
      '<button type="button" class="btn outlined sm" data-deal="all">随机发一手</button>' +
      '<button type="button" class="btn text sm" data-deal="hole">换手牌</button>' +
      '<button type="button" class="btn text sm" data-deal="board">换公共牌</button>' +
      '<span class="up-hint">对手:' + esc(type.label) + "(顶部下拉切换)</span>" +
      "</div>";
    body += '<div class="gto-cardrow"><span class="gc-label">手牌</span>' +
      slotsHtml("hole", 2) + "</div>";
    body += '<div class="gto-cardrow"><span class="gc-label">公共牌</span>' +
      slotsHtml("board", 5) + "</div>";
    body += pickerHtml();
    const hole = STATE.hole;
    const hk = handKeyOf(hole);
    if (!hole[0] || !hole[1] || STATE.board.some((c) => !c)) {
      body += '<p class="up-hint gto-need">请点「随机发一手」或手动补全 2 张手牌 + 5 张公共牌。</p>';
      return body;
    }
    const mode = STATE.facing ? "facing" : "checked";
    const panels = [];
    /* 翻前 */
    {
      const scen = SCEN_MAP[STATE.pos];
      const d = preflopStrategy(STATE.pos, hk, STATE.type);
      const acts = scen.acts.map(([k, label]) => ({
        k, label, v: d.vec[k] != null ? d.vec[k] : 0,
        cls: k === "raise" ? "raise" : k === "call" ? "call" : "fold",
      }));
      const m = mainAct(acts);
      panels.push('<div class="gto-panel"><div class="gp-head"><b>翻前</b>' +
        '<span class="gp-scen">' + esc(scen.label) + "</span></div>" +
        '<div class="gp-cards">' + hole.map(cardHtml).join("") + "</div>" +
        '<div class="gp-cat">' + esc(CAT_NAMES[d.cat] || "") + "</div>" +
        barsHtml(acts) +
        '<div class="gp-main">建议:' + esc(m.label) + " " + pctTxt(m.v) + "</div></div>");
    }
    /* flop / turn / river */
    [["flop", "FLOP", 3], ["turn", "TURN", 4], ["river", "RIVER", 5]].forEach(([street, title, need]) => {
      const board = STATE.board.slice(0, need);
      const cls = classify(hole, board);
      const st = pfStrategy(street, mode, cls.cat, STATE.type, STATE.ip, board, []);
      const m = mainAct(st.acts);
      const tx = texture(board);
      panels.push('<div class="gto-panel"><div class="gp-head"><b>' + title + "</b>" +
        '<span class="gp-scen">' + esc(tx.label) + "牌面 · " +
        (STATE.facing ? "面对下注" : "率先行动") + "</span></div>" +
        '<div class="gp-cards">' + board.map(cardHtml).join("") + "</div>" +
        '<div class="gp-cat">' + esc(cls.name) + (cls.outs ? "(补牌 " + cls.outs + ")" : "") + "</div>" +
        barsHtml(st.acts) +
        '<div class="gp-main">建议:' + esc(m.label) + " " + pctTxt(m.v) + "</div></div>");
    });
    body += '<div class="gto-panels">' + panels.join("") + "</div>";
    body += '<p class="up-hint gto-walk-note">四条街为独立决策快照(假设单加注底池、单挑、' +
      (STATE.facing ? "每条街都面对对手下注" : "每条街都由你率先行动") +
      ");真实对局请按对手的实际行动逐街对照「FLOP/TURN/RIVER」页签计算。</p>";
    return body;
  }

  /* ---- 模拟器渲染与事件 ---- */
  function renderSim() {
    const box = $("#gtoSimBody");
    if (!box) return;
    const sub = STATE.simSub;
    if (sub === "preflop") box.innerHTML = simPreflop();
    else if (sub === "walk") box.innerHTML = simWalk();
    else box.innerHTML = simStreet(sub);
    bindSimEvents(box);
  }

  function bindSimEvents(box) {
    /* 子页签 */
    box.querySelectorAll("[data-simpos]").forEach((sel) =>
      sel.addEventListener("change", (e) => setPos(e.target.value)));
    box.querySelectorAll("[data-walkmode]").forEach((sel) =>
      sel.addEventListener("change", (e) => {
        STATE.facing = e.target.value === "facing";
        renderSim();
      }));
    box.querySelectorAll("[data-walkip]").forEach((sel) =>
      sel.addEventListener("change", (e) => {
        STATE.ip = e.target.value === "1";
        renderSim();
      }));
    box.querySelectorAll('input[name="gtoFacing"]').forEach((r) =>
      r.addEventListener("change", (e) => {
        STATE.facing = e.target.value === "1";
        renderSim();
      }));
    box.querySelectorAll('input[name="gtoIp"]').forEach((r) =>
      r.addEventListener("change", (e) => {
        STATE.ip = e.target.value === "1";
        renderSim();
      }));
    /* 发牌按钮 */
    box.querySelectorAll("[data-deal]").forEach((b) =>
      b.addEventListener("click", () => {
        const t = b.dataset.deal;
        if (t === "all") {
          STATE.hole = [null, null];
          STATE.board = [null, null, null, null, null];
          dealRandom("hole");
          dealRandom("board");
        } else {
          dealRandom(t);
        }
        renderSim();
      }));
    box.querySelectorAll("[data-rand]").forEach((b) =>
      b.addEventListener("click", () => {
        dealRandom(b.dataset.rand);
        renderSim();
      }));
    box.querySelectorAll("[data-clear]").forEach((b) =>
      b.addEventListener("click", () => {
        const t = b.dataset.clear;
        const n = t === "hole" ? 2 : 5;
        for (let i = 0; i < n; i++) STATE[t][i] = null;
        renderSim();
      }));
    /* 牌位点击 → 选牌器 */
    box.querySelectorAll("[data-slot]").forEach((s) =>
      s.addEventListener("click", () => {
        const t = s.dataset.slot, i = Number(s.dataset.idx);
        if (STATE.picker && STATE.picker.target === t && STATE.picker.idx === i) {
          STATE.picker = null;      /* 再点一次收起 */
        } else {
          STATE.picker = { target: t, idx: i };
        }
        renderSim();
      }));
    /* 选牌 */
    box.querySelectorAll("[data-pick]").forEach((b) =>
      b.addEventListener("click", () => {
        if (!STATE.picker) return;
        const id = Number(b.dataset.pick);
        STATE[STATE.picker.target][STATE.picker.idx] = { r: Math.floor(id / 4), s: id % 4 };
        STATE.picker = null;
        renderSim();
      }));
  }

  /* ================================================================== */
  /* 8. 挂载与全局工具栏                                                 */
  /* ================================================================== */
  function renderLegend() {
    const scen = SCEN_MAP[STATE.pos];
    const colorOf = { raise: "var(--gto-raise)", call: "var(--gto-call)", fold: "var(--gto-fold)" };
    $("#gtoLegend").innerHTML = scen.acts.map(([k, label]) =>
      '<span class="lg-item"><i class="sw" style="background:' + colorOf[k] + '"></i>' +
      esc(label) + "</span>").join("") +
      '<span class="lg-item lg-mix"><i class="sw" style="background:linear-gradient(180deg, var(--gto-raise) 0 60%, var(--gto-fold) 60% 100%)"></i>混合频率(色块按概率分段)</span>';
  }

  function renderTypeNote() {
    const t = TYPE_MAP[STATE.type];
    $("#gtoTypeNote").innerHTML = "<b>" + esc(t.label) + "</b> — " + esc(t.note);
  }

  /* ================================================================== */
  /* 9. 位置说明:6 人桌圆桌 SVG(座位与热力图场景联动)                  */
  /* ================================================================== */
  const POS_INFO = [
    { key: "UTG", cn: "枪口位", short: "枪口位", en: "Under the Gun",
      desc: "翻前**第一个**行动,身后还有 5 人未表态,范围必须最紧;翻后也在前列行动,全程被动。" },
    { key: "MP", cn: "中位/劫持位", short: "中位", en: "Middle / Hijack",
      desc: "翻前第二~三个行动,身后压力略小,范围比 UTG 略宽;仍属「前位」,以强牌为主。" },
    { key: "CO", cn: "关煞位", short: "关煞位", en: "Cutoff",
      desc: "按钮右手第一家,可抢先开局「关住」按钮位的偷盲;身后只剩 BTN 与盲注,范围第二宽。" },
    { key: "BTN", cn: "按钮位/庄家", short: "按钮位", en: "Button / Dealer",
      desc: "桌上「D」牌所在;**翻后每条街都最后行动**=位置优势最大,开局范围最宽(约 45%)。" },
    { key: "SB", cn: "小盲", short: "小盲", en: "Small Blind",
      desc: "已盲投 0.5bb;翻前倒数第二行动,翻后却**第一个**行动,是全桌最别扭的位置。" },
    { key: "BB", cn: "大盲", short: "大盲", en: "Big Blind",
      desc: "已盲投 1bb;翻前最后行动且钱已入池,防守赔率最好(本页「BB 防 BTN」场景);翻后第一个行动。" },
  ];
  /* 圆桌座位几何:viewBox 500×344,顺时针 = 行动顺序 */
  const SEAT_GEO = {
    UTG: { x: 250, y: 58, lx: 250, ly: 14, anchor: "middle" },
    MP: { x: 407.6, y: 114, lx: 440.6, ly: 110, anchor: "start" },
    CO: { x: 407.6, y: 226, lx: 440.6, ly: 222, anchor: "start" },
    BTN: { x: 250, y: 282, lx: 250, ly: 326, anchor: "middle" },
    SB: { x: 92.4, y: 226, lx: 59.4, ly: 222, anchor: "end" },
    BB: { x: 92.4, y: 114, lx: 59.4, ly: 110, anchor: "end" },
  };

  function seatSvg(p) {
    const g = SEAT_GEO[p.key];
    const on = STATE.pos === p.key;
    const opener = STATE.pos === "BB" && p.key === "BTN";
    let s = '<g class="gto-seat' + (on ? " on" : "") + '" data-pos="' + p.key + '">' +
      '<title>' + esc(p.key + " " + p.cn + " " + p.en) + "</title>";
    if (opener) {
      s += '<circle cx="' + g.x + '" cy="' + g.y + '" r="33" fill="none" ' +
        'stroke="var(--primary)" stroke-width="2" stroke-dasharray="5 4"/>';
    }
    s += '<circle cx="' + g.x + '" cy="' + g.y + '" r="27" ' +
      'fill="' + (on ? "var(--primary)" : "var(--surface)") + '" ' +
      'stroke="' + (on ? "var(--primary)" : "var(--outline)") + '" stroke-width="1.5"/>' +
      '<text x="' + g.x + '" y="' + (g.y + 5) + '" text-anchor="middle" font-size="14" ' +
      'font-weight="800" fill="' + (on ? "var(--on-primary)" : "var(--ink)") + '">' +
      p.key + "</text>" +
      '<text x="' + g.lx + '" y="' + g.ly + '" text-anchor="' + g.anchor +
      '" font-size="12" font-weight="' + (on ? "700" : "500") + '" fill="' +
      (on ? "var(--primary)" : "var(--ink-2)") + '">' + esc(p.short || p.cn) + "</text>" +
      "</g>";
    return s;
  }

  function renderPosCard() {
    const box = $("#gtoTable");
    if (!box) return;
    const scen = SCEN_MAP[STATE.pos];
    let svg = '<svg viewBox="0 0 500 344" role="img" aria-label="6 人桌圆桌位置图">';
    /* 桌面 */
    svg += '<ellipse cx="250" cy="170" rx="150" ry="98" fill="var(--gto-felt)" ' +
      'stroke="var(--line)" stroke-width="2"/>';
    /* 行动顺序:内圈虚线 + 顺时针箭头(右侧向下、左侧向上) */
    svg += '<ellipse cx="250" cy="170" rx="96" ry="56" fill="none" ' +
      'stroke="var(--ink-2)" stroke-width="1.2" stroke-dasharray="4 5" opacity=".55"/>';
    svg += '<polygon points="342,163 350,163 346,172" fill="var(--ink-2)" opacity=".7"/>';
    svg += '<polygon points="150,177 158,177 154,168" fill="var(--ink-2)" opacity=".7"/>';
    /* 中心文字 */
    svg += '<text x="250" y="150" text-anchor="middle" font-size="11" fill="var(--ink-2)">' +
      "6 人桌 · 行动顺时针(UTG→MP→CO→BTN→SB→BB)</text>";
    svg += '<text x="250" y="172" text-anchor="middle" font-size="13" font-weight="700" ' +
      'fill="var(--ink)">当前场景:' + esc(scen.label) + "</text>";
    if (STATE.pos === "BB") {
      svg += '<text x="250" y="190" text-anchor="middle" font-size="10.5" fill="var(--ink-2)">' +
        "虚线圈 = 开局者 BTN(2.5bb),BB 选择 3-Bet/跟注/弃牌</text>";
    }
    /* 按钮 D 与盲注标记 */
    svg += '<circle cx="288" cy="243" r="10" fill="#fff" stroke="var(--outline)"/>' +
      '<text x="288" y="247" text-anchor="middle" font-size="10" font-weight="800" ' +
      'fill="#202124">D</text>';
    svg += '<text x="163" y="238" text-anchor="middle" font-size="10" fill="var(--ink-2)">0.5bb</text>';
    svg += '<text x="163" y="106" text-anchor="middle" font-size="10" fill="var(--ink-2)">1bb</text>';
    /* 座位 */
    POS_INFO.forEach((p) => { svg += seatSvg(p); });
    svg += "</svg>";
    box.innerHTML = svg;
    box.querySelectorAll(".gto-seat").forEach((g) =>
      g.addEventListener("click", () => setPos(g.dataset.pos)));

    /* 右侧位置释义列表 */
    const list = $("#gtoPosList");
    const emph = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    list.innerHTML = POS_INFO.map((p) =>
      '<div class="gpl-item' + (STATE.pos === p.key ? " on" : "") + '" data-pos="' + p.key +
      '" title="' + esc(p.en) + '"><b>' + p.key + "</b>" + esc(p.cn) +
      "<span>" + emph(p.desc) + "</span></div>").join("");
    list.querySelectorAll(".gpl-item").forEach((it) =>
      it.addEventListener("click", () => setPos(it.dataset.pos)));

    $("#gtoPosNote").innerHTML = emph(
      "**按钮(D)每手牌顺时针移动一位**,盲注跟随按钮摆放——长期看每人位置均等;" +
      "翻后行动顺序与翻前**相反**(SB→BB→UTG→…→BTN),「翻后最后行动」正是 BTN 的位置优势来源。");
  }

  /* 切换位置场景(下拉 / 圆桌座位 / 列表 共用) */
  function setPos(key) {
    if (!SCEN_MAP[key] || key === STATE.pos) return;
    STATE.pos = key;
    STATE.selected = null;
    const sel = $("#gtoPos");
    if (sel) sel.value = key;
    refreshAll(true);
  }

  function refreshAll(animate) {
    renderLegend();
    rangeSummary();
    renderTypeNote();
    renderPosCard();
    paintGrid(animate);
    renderDetail();
    renderSim();
  }

  function mount(root, opts) {
    ROOT = root;
    MD = (opts && opts.md) || null;

    /* 对手类型下拉(全局:同时作用于热力图与模拟器) */
    const typeSel = $("#gtoType");
    typeSel.innerHTML = TYPES.map((t) =>
      '<option value="' + t.key + '"' + (t.key === STATE.type ? " selected" : "") +
      ">" + esc(t.label) + "</option>").join("");
    typeSel.addEventListener("change", () => {
      STATE.type = typeSel.value;
      refreshAll(true);       /* 波纹式依次刷新行动概率 */
    });

    /* 位置场景下拉 */
    const posSel = $("#gtoPos");
    posSel.innerHTML = SCENARIOS.map((s) =>
      '<option value="' + s.key + '"' + (s.key === STATE.pos ? " selected" : "") +
      ">" + esc(s.label) + "</option>").join("");
    posSel.addEventListener("change", () => setPos(posSel.value));

    /* 频率数字模式切换 */
    const pctBtn = $("#gtoPctMode");
    pctBtn.addEventListener("click", () => {
      STATE.pctMode = !STATE.pctMode;
      pctBtn.textContent = STATE.pctMode ? "隐藏频率" : "显示频率";
      /* 独立 is-on 类:避免 .primary+.outlined 文字色被覆盖成背景同色而隐形 */
      pctBtn.classList.toggle("is-on", STATE.pctMode);
      pctBtn.setAttribute("aria-pressed", STATE.pctMode ? "true" : "false");
      paintGrid(false);
    });

    /* 模拟器子页签 */
    const tabs = $("#gtoSimTabs");
    tabs.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-sim]");
      if (!b) return;
      STATE.simSub = b.dataset.sim;
      STATE.picker = null;
      tabs.querySelectorAll("button").forEach((x) =>
        x.classList.toggle("active", x === b));
      renderSim();
    });

    buildGrid();
    refreshAll(false);

    /* 说明文档 */
    const doc = $("#gtoDoc");
    if (doc && MD && global.PN_GTO_DOC) {
      const d = global.PN_GTO_DOC;
      const txt = typeof d === "string" ? d
        : (d[(global.I18N && I18N.lang) || "zh"] || d.zh || "");
      doc.innerHTML = MD(txt);
    }
  }

  global.PNGto = {
    mount,
    /* 供测试:内部引擎 */
    _engine: {
      expandRange, catOf, combosOf, baseVec, preflopStrategy, pfStrategy,
      evalBest, classify, drawInfo, texture, handKeyOf, cellHand,
      SCENARIOS, TYPES, RANKS, SUITS,
    },
  };
})(window);
