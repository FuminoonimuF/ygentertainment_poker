/* 牌力评估:与服务端 pipeline/handparse.eval5 同口径(7 选 5)。
   score5 返回可比较数值,便于胜率枚举;eval5 返回 (类别, 关键大小...) 元组。 */

export const CAT_NAMES = ["高牌", "一对", "两对", "三条", "顺子",
  "同花", "葫芦", "四条", "同花顺"];

const RANK_STR = { 10: "10", 11: "J", 12: "Q", 13: "K", 14: "A" };
const B = 15;

function pack(cat, r0, r1, r2, r3, r4) {
  return ((((cat * B + (r0 || 0)) * B + (r1 || 0)) * B + (r2 || 0)) * B +
    (r3 || 0)) * B + (r4 || 0);
}

function countsOf(ranks) {
  const map = new Map();
  for (const v of ranks) map.set(v, (map.get(v) || 0) + 1);
  return [...map.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
}

function straightHigh(uniq) {
  if (uniq.length !== 5) return 0;
  if (uniq[0] - uniq[4] === 4) return uniq[0];
  if (uniq[0] === 14 && uniq[1] === 5 && uniq[2] === 4 &&
      uniq[3] === 3 && uniq[4] === 2) return 5;
  return 0;
}

export function score5(cs) {
  const r = [cs[0].v, cs[1].v, cs[2].v, cs[3].v, cs[4].v]
    .sort((a, b) => b - a);
  const suit = cs[0].s;
  const flush = cs[1].s === suit && cs[2].s === suit &&
    cs[3].s === suit && cs[4].s === suit;
  const uniq = r.filter((v, i) => i === 0 || v !== r[i - 1]);
  const sh = straightHigh(uniq);
  if (flush && sh) return pack(8, sh);
  const by = countsOf(r);
  if (by[0][1] === 4) return pack(7, by[0][0], by[1][0]);
  if (by[0][1] === 3 && by[1][1] === 2) {
    return pack(6, by[0][0], by[1][0]);
  }
  if (flush) return pack(5, r[0], r[1], r[2], r[3], r[4]);
  if (sh) return pack(4, sh);
  if (by[0][1] === 3) return pack(3, by[0][0], by[1][0], by[2][0]);
  if (by[0][1] === 2 && by[1][1] === 2) {
    const hi = Math.max(by[0][0], by[1][0]);
    const lo = Math.min(by[0][0], by[1][0]);
    return pack(2, hi, lo, by[2][0]);
  }
  if (by[0][1] === 2) {
    const ks = by.slice(1).map((x) => x[0]);
    return pack(1, by[0][0], ks[0], ks[1], ks[2]);
  }
  return pack(0, r[0], r[1], r[2], r[3], r[4]);
}

const COMBOS = {};
function combosOf(n) {
  const out = [];
  const idx = [];
  (function rec(start, depth) {
    if (depth === 5) { out.push(idx.slice()); return; }
    for (let i = start; i <= n - (5 - depth); i++) {
      idx[depth] = i;
      rec(i + 1, depth + 1);
    }
  })(0, 0);
  return out;
}
for (const n of [5, 6, 7]) COMBOS[n] = combosOf(n);

export function bestScore(cards) {
  const n = cards.length;
  if (n < 5) return -1;
  if (n === 5) return score5(cards);
  const five = new Array(5);
  let best = -1;
  for (const idx of COMBOS[n]) {
    for (let i = 0; i < 5; i++) five[i] = cards[idx[i]];
    const sc = score5(five);
    if (sc > best) best = sc;
  }
  return best;
}

export function eval5(cs) {
  const r = [cs[0].v, cs[1].v, cs[2].v, cs[3].v, cs[4].v]
    .sort((a, b) => b - a);
  const suit = cs[0].s;
  const flush = cs[1].s === suit && cs[2].s === suit &&
    cs[3].s === suit && cs[4].s === suit;
  const uniq = r.filter((v, i) => i === 0 || v !== r[i - 1]);
  const sh = straightHigh(uniq);
  if (flush && sh) return [8, sh];
  const by = countsOf(r);
  if (by[0][1] === 4) return [7, by[0][0], by[1][0]];
  if (by[0][1] === 3 && by[1][1] === 2) {
    return [6, by[0][0], by[1][0]];
  }
  if (flush) return [5, ...r];
  if (sh) return [4, sh];
  if (by[0][1] === 3) return [3, by[0][0], by[1][0], by[2][0]];
  if (by[0][1] === 2 && by[1][1] === 2) {
    const hi = Math.max(by[0][0], by[1][0]);
    const lo = Math.min(by[0][0], by[1][0]);
    return [2, hi, lo, by[2][0]];
  }
  if (by[0][1] === 2) {
    return [1, by[0][0], ...by.slice(1).map((x) => x[0])];
  }
  return [0, ...r];
}

export function bestEv(cards) {
  const n = cards.length;
  if (n < 5) return null;
  let best = null;
  for (const idx of COMBOS[n]) {
    const ev = eval5(idx.map((i) => cards[i]));
    if (!best || cmpEv(ev, best) > 0) best = ev;
  }
  return best;
}

export function cmpEv(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

const rp = (v) => RANK_STR[v] || String(v);

export function catLabel(ev) {
  if (!ev || !ev.length) return "";
  const cat = ev[0];
  let detail = "";
  if (cat === 2) detail = `${rp(ev[2])} ${rp(ev[1])}`;
  else if (cat === 6) detail = `${rp(ev[1])} ${rp(ev[2])}`;
  else if (ev.length > 1) detail = rp(ev[1]);
  const name = CAT_NAMES[cat] || "";
  return detail ? `${name} ${detail}`.trim() : name;
}