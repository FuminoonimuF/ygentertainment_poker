/* 跑马实时数据:按已亮出的公共牌计算各玩家胜率与当前牌型。
   胜率用已翻开的牌做精确枚举(剩余公共牌 ≤2 张),领跑者绿色、其余灰色;
   牌型随每张公共牌即时刷新,揭晓结束后交还给服务端的最终牌型展示。 */
import { parseCard } from "../../core/cards.js";
import { bestEv, bestScore, cmpEv, catLabel } from "../../core/evaluator.js";
import { boardReveal, boardsRevealing } from "./board.js";
import { tsec } from "../../core/timing.js";

const FULL_DECK = [];
for (let v = 2; v <= 14; v++) {
  for (const s of ["s", "h", "d", "c"]) FULL_DECK.push({ v, s });
}

let eqKey = "";
let eqShares = null;

const cardKey = (c) => c.v + c.s;

function participantsOf(st) {
  return (st.seats || [])
    .filter((s) => !s.folded && s.hole && s.hole.length === 2)
    .map((s) => ({ pid: s.pid, cards: s.hole.map(parseCard).filter(Boolean) }))
    .filter((p) => p.cards.length === 2);
}

function revealState(st) {
  const rv = boardReveal();
  const board = st.board || [];
  const board2 = st.board2 || [];
  const two = board2.length > 0;
  const common = two
    ? Math.min(Number(st.rit_common_len) || 0, board.length, board2.length) : 0;
  const shown1 = Math.min(rv.shown, board.length);
  const shown2 = Math.min(rv.board2Shown, board2.length);
  const run = two && shown2 > common ? 2 : 1;
  const cards = (run === 2 ? board2.slice(0, shown2) : board.slice(0, shown1))
    .map(parseCard).filter(Boolean);
  const parsed1 = board.map(parseCard).filter(Boolean);
  const parsed2 = board2.map(parseCard).filter(Boolean);
  return { two, common, board1: parsed1, board2: parsed2,
    shown1, shown2, run, cards };
}

function equities(players, board) {
  const used = new Set(board.map(cardKey));
  players.forEach((p) => p.cards.forEach((c) => used.add(cardKey(c))));
  const deck = FULL_DECK.filter((c) => !used.has(cardKey(c)));
  const shares = new Map(players.map((p) => [p.pid, 0]));
  const need = 5 - board.length;
  let total = 0;
  const settle = (extra) => {
    total += 1;
    let best = -1;
    let winners = [];
    for (const p of players) {
      const sc = bestScore(p.cards.concat(board, extra));
      if (sc > best) { best = sc; winners = [p.pid]; }
      else if (sc === best) winners.push(p.pid);
    }
    const share = 1 / winners.length;
    for (const pid of winners) shares.set(pid, shares.get(pid) + share);
  };
  if (need <= 0) settle([]);
  else if (need === 1) deck.forEach((c) => settle([c]));
  else {
    for (let i = 0; i < deck.length; i++) {
      for (let j = i + 1; j < deck.length; j++) settle([deck[i], deck[j]]);
    }
  }
  for (const [pid, v] of shares) shares.set(pid, v / Math.max(1, total));
  return shares;
}

function sharesFor(st, players, board) {
  const key = [
    (st.result && st.result.hand_id) || "",
    board.map(cardKey).join(""),
    players.map((p) => p.pid + ":" + p.cards.map(cardKey).join(""))
      .sort().join("|"),
  ].join("#");
  if (key !== eqKey) {
    eqKey = key;
    eqShares = equities(players, board);
  }
  return eqShares;
}

function clearBadges() {
  document.querySelectorAll("#seats .eq-badge").forEach((e) => {
    if (e._raf) cancelAnimationFrame(e._raf);
    e.remove();
  });
}

/* 胜率数字滚动:从当前显示值缓动到新值,翻牌时百分比平滑变化 */
function rollBadge(b, next) {
  if (b._shown === next) {
    const want = next + "%";
    if (b.textContent !== want) b.textContent = want;
    return;
  }
  if (b._raf) cancelAnimationFrame(b._raf);
  const from = b._shown == null ? next : b._shown;
  b._shown = from;
  const start = performance.now();
  const dur = tsec("feedback", "equity_roll_ms", 380);
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const cur = Math.round(from + (next - from) * e);
    b._shown = cur;
    b.textContent = cur + "%";
    b._raf = t < 1 ? requestAnimationFrame(step) : null;
  };
  b._raf = requestAnimationFrame(step);
}

function paintBadges(players, shares) {
  let max = -1;
  shares.forEach((v) => { if (v > max) max = v; });
  document.querySelectorAll("#seats .seat").forEach((seatEl) => {
    const pid = Number(seatEl.dataset.pid);
    const v = shares.get(pid);
    const box = seatEl.querySelector(".pbox");
    const av = seatEl.querySelector(".av");
    if (v == null || !box || !av) {
      seatEl.querySelectorAll(".eq-badge").forEach((e) => {
        if (e._raf) cancelAnimationFrame(e._raf);
        e.remove();
      });
      return;
    }
    let b = seatEl.querySelector(".eq-badge");
    if (!b) {
      b = document.createElement("span");
      b.className = "eq-badge";
      b._shown = 0;   // 首次出现从 0 滚到当前胜率
      b.textContent = "0%";
      // 挂在座位节点上,位于铭牌右上角(z-index 高于手牌/铭牌)
      seatEl.appendChild(b);
    }
    rollBadge(b, Math.round(v * 100));
    b.style.removeProperty("left");
    b.style.removeProperty("top");
    b.classList.toggle("hot", v >= max - 1e-9);
  });
}

function clearLiveTypes() {
  document.querySelectorAll(".hand-types.live").forEach((e) => e.remove());
}

function runHands(players, board) {
  const evs = new Map();
  let best = null;
  for (const p of players) {
    const ev = bestEv(p.cards.concat(board));
    evs.set(p.pid, ev);
    if (!best || cmpEv(ev, best) > 0) best = ev;
  }
  return { evs, best };
}

function paintLiveTypes(rows) {
  document.querySelectorAll("#seats .seat").forEach((seatEl) => {
    const pid = Number(seatEl.dataset.pid);
    const wrap = seatEl.querySelector(".hole-wrap");
    let ht = seatEl.querySelector(".hand-types.live");
    const html = rows.filter((r) => r.evs.has(pid)).map((r) => {
      const ev = r.evs.get(pid);
      const won = cmpEv(ev, r.best) === 0;
      const cls = won ? `ht-win ht-r${ev[0]}` : "ht-lose";
      const prefix = r.multiRun ? `#${r.run} ` : "";
      return `<span class="ht ${cls}">${prefix}${catLabel(ev)}</span>`;
    }).join("");
    if (!html) { if (ht) ht.remove(); return; }
    if (!wrap) return;
    if (!ht) {
      ht = document.createElement("div");
      ht.className = "hand-types live";
      wrap.appendChild(ht);
    }
    ht.innerHTML = html;
  });
}

/* 自己的当前牌型:翻牌后常驻显示在底牌下方;换街时淡出再淡入。 */
function paintOwnType(st) {
  const seatEl = document.querySelector("#seats .seat.me");
  const me = (st.seats || []).find((s) => s.is_me);
  const board = (st.board || []).map(parseCard).filter(Boolean);
  const cards = me ? (me.hole || []).map(parseCard).filter(Boolean) : [];
  const show = !!seatEl && !!me && !me.folded && st.hand_state === "betting" &&
    !st.result && cards.length === 2 && board.length >= 3;
  let box = seatEl && seatEl.querySelector(".hand-types.own");
  if (!show) {
    if (box) {
      const span = box.firstElementChild;
      if (span && span._t) clearTimeout(span._t);
      box.remove();
    }
    return;
  }
  const wrap = seatEl.querySelector(".hole-wrap");
  if (!wrap) return;
  const ev = bestEv(cards.concat(board));
  if (!ev) return;
  const text = catLabel(ev);
  const key = (st.hand_id || "") + "|" + text;
  if (!box) {
    box = document.createElement("div");
    box.className = "hand-types own";
    box.innerHTML = '<span class="ht own-ht"></span>';
    const span = box.firstElementChild;
    span.textContent = text;
    span._txt = text;
    wrap.appendChild(box);
    // 座位因筹码变化重建时不重复淡入,只有真正换牌型才播动画
    if (seatEl.dataset.ownKey !== key) {
      seatEl.dataset.ownKey = key;
      span.style.opacity = "0";
      span.style.transform = "translateY(-3px)";
      requestAnimationFrame(() => {
        span.style.opacity = "1";
        span.style.transform = "translateY(0)";
      });
    }
    return;
  }
  const span = box.firstElementChild;
  if (!span || span._txt === text) return;
  span._txt = text;
  seatEl.dataset.ownKey = key;
  clearTimeout(span._t);
  // 先淡出,在几乎不可见时换字,再淡入
  span.style.opacity = "0";
  span.style.transform = "translateY(-3px)";
  span._t = setTimeout(() => {
    span.textContent = text;
    span.style.opacity = "1";
    span.style.transform = "translateY(0)";
  }, tsec("feedback", "own_type_fade_ms", 140));
}

export function renderLive(st) {
  paintOwnType(st);
  const res = st && st.result;
  if (!res || !res.showdown) {
    clearBadges();
    clearLiveTypes();
    return;
  }
  const reveal = boardsRevealing(st);
  if (!reveal) clearLiveTypes();
  // 普通摊牌结果是确定的,不显示胜率;只有跑马(含只发一次)才实时计算胜率
  const isRunout = !!(st.runout || (st.board2 && st.board2.length));
  if (!isRunout) { clearBadges(); }
  const players = participantsOf(st);
  if (players.length < 2) { clearBadges(); return; }
  const rv = revealState(st);
  if (isRunout && rv.cards.length >= 3) {
    paintBadges(players, sharesFor(st, players, rv.cards));
  }
  if (!reveal) return;
  const rows = [];
  if (rv.shown1 >= 3) {
    const board1 = rv.board1.slice(0, rv.shown1);
    rows.push({ run: 1, multiRun: rv.two, ...runHands(players, board1) });
  }
  if (rv.two && rv.shown2 > rv.common && rv.shown2 >= 3) {
    const board2 = rv.board2.slice(0, rv.shown2);
    rows.push({ run: 2, multiRun: true, ...runHands(players, board2) });
  }
  paintLiveTypes(rows);
}