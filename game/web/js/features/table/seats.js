/* 座位:铭牌、底牌、状态徽标与 Show 底牌按钮组。 */
import { $ } from "../../core/dom.js";
import {
  SUIT, cardLabel, parseCard, cardHtml, backCards, sortHole,
} from "../../core/cards.js";
import { escapeHtml, fmtChips } from "../../core/format.js";
import { absFlask } from "../../core/env.js";
import { tt } from "../../core/i18n.js";
import { seatPositionsFor } from "../../core/geometry.js";
import { rt } from "../../state/rt.js";
import { boardsRevealing, showHoldActive } from "./board.js";

export const seatEls = new Map();
const emptyEls = new Map();
let showChoices = [];
let showClock = { key: "", until: 0 };

export function getShowChoices() { return showChoices; }
export function showClockState() { return showClock; }

/* 名牌上挂称号文字;多个称号并排显示,过长自动换行 */
function titleHtml(s) {
  const list = s.titles || [];
  if (!list.length) return "";
  return `<i class="seat-title" title="${escapeHtml(list.join(" · "))}">` +
    `${escapeHtml(list.join(" "))}</i>`;
}

/* 称号徽章自动选位:四角里挑第一个不压底牌/公共牌/筹码的 */
function placeTitleBadge(el) {
  const tag = el.querySelector(".seat-title");
  if (!tag) return;
  const box = el.querySelector(".pbox");
  if (!box) return;
  const br = box.getBoundingClientRect();
  const w = tag.offsetWidth || 60;
  const h = tag.offsetHeight || 16;
  const obstacles = [];
  document.querySelectorAll(".seat .hole .card, #board .card, .bet-chip")
    .forEach((x) => {
      const r = x.getBoundingClientRect();
      if (r.width && r.height) obstacles.push(r);
    });
  // 别人的名牌也算障碍,别把称号盖到别人头上
  document.querySelectorAll(".seat .pbox").forEach((x) => {
    if (x === box) return;
    const r = x.getBoundingClientRect();
    if (r.width && r.height) obstacles.push(r);
  });
  const cx = br.left + (br.width - w) / 2;
  const cands = [
    { left: br.right - w + 6, top: br.top - h - 4 },
    { left: br.left - 6, top: br.top - h - 4 },
    { left: cx, top: br.top - h - 4 },
    { left: br.right - w + 6, top: br.bottom + 4 },
    { left: br.left - 6, top: br.bottom + 4 },
    { left: cx, top: br.bottom + 4 },
  ];
  const parent = tag.offsetParent || el;
  const pr = parent.getBoundingClientRect();
  const hit = (c) => obstacles.some((o) =>
    !(c.left + w <= o.left || c.left >= o.right
      || c.top + h <= o.top || c.top >= o.bottom));
  const pick = cands.find((c) => !hit(c)) || cands[0];
  tag.style.right = "auto";
  tag.style.left = (pick.left - pr.left) + "px";
  tag.style.top = (pick.top - pr.top) + "px";
}

function renderSeats(st) {
  const wrap = $("#seats");
  const list = st.seats || [];
  wrap.classList.toggle("many", list.length >= 9);
  const meSeat = list.find((s) => s.is_me);
  const youSeat = meSeat ? Number(meSeat.seat) : 1;
  const posMap = seatPositionsFor(list, youSeat);
  const seen = new Set();
  const revealing = boardsRevealing(st);
  // 揭晓(跑马/Show 停驻)结束前沿用派彩前筹码,不能提前从筹码数看出赢家
  const preStacks = revealing && st.result ? (st.result.pre_stacks || null) : null;
  const stackOf = (s) => {
    const v = preStacks ? preStacks[String(s.pid)] : undefined;
    return v == null ? s.stack : Number(v);
  };
  const typesMap = new Map();
  if (!revealing) {
    ((st.result && st.result.showdown_hands) || []).forEach((h) => {
      if (!typesMap.has(h.pid)) typesMap.set(h.pid, []);
      typesMap.get(h.pid).push(h);
    });
  }
  const winPids = new Set();
  const winTypes = new Set();      // `${pid}:${run}` — 该轮分到底池的玩家
  if (!revealing) {
    (st.result && st.result.pots || []).forEach((pot) => {
      const run = Number(pot.run) || 1;
      (pot.winners || []).forEach((pid) => {
        winPids.add(pid);
        winTypes.add(`${pid}:${run}`);
      });
    });
  }
  for (const s of list) {
    const seat = s.seat;
    let el = seatEls.get(seat);
    if (!el) {
      el = document.createElement("div");
      el.className = "seat";
      el.dataset.seat = String(seat);
      wrap.appendChild(el);
      seatEls.set(seat, el);
    }
    seen.add(seat);
    const pend = s.chip_pending;
    const pos = posMap.get(seat) || { left: 50, top: 50 };
    el.style.left = pos.left + "%";
    el.style.top = pos.top + "%";
    el.classList.remove("empty");
    el.classList.toggle("upper", pos.top < 50);
    el.classList.toggle("topmost", pos.top < 15);
    el.classList.toggle("actor", st.actor === s.pid);
    el.classList.toggle("folded", !!s.folded);
    el.classList.toggle("allin", !!s.all_in);
    el.classList.toggle("me", !!s.is_me);
    el.classList.toggle("out", !!s.sitting_out && !s.in_hand);
    el.classList.toggle("has-cards",
      !!s.in_hand || !!s.folded || !!(s.hole && s.hole.length));
    el.classList.toggle("winner", winPids.has(s.pid));
    el.classList.toggle("away", !!s.away);
    // 手牌已翻开(明牌/Show/跑马摊牌)时用 faces-up 类,移动端把牌从铭牌后提起来
    el.classList.toggle("faces-up", !!(s.hole && s.hole.length));
    el.classList.toggle("offline", !s.online);
    el.classList.toggle("has-pending", !!(pend && (pend.buyin || pend.buyout)));
    el.title = s.online ? "" : "离线";
    el.dataset.pid = String(s.pid);
    el.dataset.identity = s.identity || "";
    el.dataset.name = s.name || "";
    el.dataset.avatar = s.avatar || "";
    const av = s.avatar ? `<img src="${absFlask(s.avatar)}">` :
      escapeHtml((s.name || "?").slice(0, 1).toUpperCase());
    // 弃牌后不清空底牌:自己仍看到自己的牌,其他人保留牌背,统一置灰
    // 普通摊牌的 river_to_show 停留期间:对手底牌先用牌背,停留结束后再翻开
    // 弃牌玩家也保留牌位(牌背/自己的牌),只随铭牌一起置灰半透明,不再直接消失
    const hole = s.hole && s.hole.length
      ? (showHoldActive() && !s.is_me
        ? `<div class="hole">${backCards(2, true)}</div>`
        : `<div class="hole">${sortHole(s.hole).map((c) => cardHtml(c, true, false)).join("")}</div>`)
      : ((s.in_hand || s.folded)
        ? `<div class="hole">${backCards(2, true)}</div>` : "");
    const types = typesMap.get(s.pid) || [];
    const multiRun = types.some((h) => h.run === 2);
    const typesHtml = types.length
      ? `<div class="hand-types">${types.map((h) => {
        const run = h.run || 1;
        // 只有真正分到该轮底池的玩家高亮;未分到的仅淡色显示牌型
        const won = winTypes.has(`${s.pid}:${run}`);
        const cls = won
          ? `ht-win ht-r${Math.max(0, Math.min(8, Number(h.rank) || 0))}`
          : "ht-lose";
        return `<span class="ht ${cls}">` +
          `${multiRun ? `#${run} ` : ""}${escapeHtml(h.cat)}</span>`;
      }).join("")}</div>` : "";
    const holeHtml = hole ? `<div class="hole-wrap">${hole}</div>` : "";
    const shownStack = stackOf(s);
    const needsRebuy = !revealing && shownStack <= 0 && !s.in_hand;
    const statusBadge = s.away
      ? '<span class="away-badge">AWAY</span>'
      : (!s.online
        ? '<span class="offline-badge">OFFLINE</span>'
        : (needsRebuy
          ? '<span class="status-badge rebuy-badge">待补码</span>'
          : (s.next_hand
            ? '<span class="status-badge next-hand-badge">下一手加入</span>'
            : "")));
    el.classList.toggle("has-status", !!statusBadge);
    let pendHtml = "";
    if (pend && (pend.buyin || pend.buyout)) {
      const rows = [];
      if (pend.buyin) rows.push(`Buy in ${fmtChips(pend.buyin)}`);
      if (pend.buyout === -1) rows.push("Buy out all");
      else if (pend.buyout) rows.push(`Buy out ${fmtChips(pend.buyout)}`);
      if (rows.length) {
        pendHtml = `<div class="chip-pending">${rows.map(escapeHtml).join("<br>")}` +
          `<span class="cp-next">${tt("下一手生效")}</span></div>`;
      }
    }
    const key = [seat, s.pid, s.name, shownStack, s.folded, s.all_in,
      s.is_me, s.sitting_out, s.in_hand, s.hole.join(","), s.away,
      s.online, s.next_hand, st.button === seat, typesHtml,
      pendHtml, (s.titles || []).join(",")].join("|");
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      el.innerHTML =
        `<span class="seat-no">${seat}</span>` +
        `${s.all_in ? '<span class="badge">ALL IN</span>' : ""}` +
        statusBadge +
        (st.button === seat ? '<span class="dealer">D</span>' : "") +
        `<div class="pbox">` +
        `<div class="av">${av}</div>` +
        `<div class="info"><div class="nm" title="${escapeHtml(s.name)}">` +
        `${escapeHtml(s.name)}</div>` +
        `<div class="st">${fmtChips(shownStack)}</div></div>` +
        titleHtml(s) +
        `</div>` +
        pendHtml +
        holeHtml +
        typesHtml;
      placeTitleBadge(el);
      // 座位有 0.25s 位移过渡,等动画结束后再按最终位置校正一次
      requestAnimationFrame(() => setTimeout(() => {
        if (el.querySelector(".seat-title")) placeTitleBadge(el);
      }, 320));
    } else {
      const stEl = el.querySelector(".st");
      if (stEl) stEl.textContent = fmtChips(shownStack);
    }
    const wrapEl = el.querySelector(".hole-wrap");
    if (wrapEl) {
      wrapEl.style.removeProperty("--hx");
      wrapEl.style.removeProperty("--hy");
    }
  }
  seatEls.forEach((el, seat) => {
    if (!seen.has(seat)) { el.remove(); seatEls.delete(seat); }
  });

  // 固定的 1..10 座位槽:未坐人的真实座位号按同一顺时针几何显示空座
  const occupied = new Set(list.map((s) => Number(s.seat)));
  const emptySeats = [];
  for (let seat = 1; seat <= 10; seat++) {
    if (!occupied.has(seat)) emptySeats.push({ seat });
  }
  const emptyPos = seatPositionsFor(emptySeats, youSeat);
  const emptySeen = new Set();
  for (const { seat } of emptySeats) {
    let ph = emptyEls.get(seat);
    if (!ph) {
      ph = document.createElement("div");
      ph.className = "seat empty";
      ph.dataset.seat = String(seat);
      ph.innerHTML = `<div class="pbox"><div class="av">${seat}</div></div>`;
      wrap.appendChild(ph);
      emptyEls.set(seat, ph);
    }
    emptySeen.add(seat);
    const pos = emptyPos.get(seat) || { left: 50, top: 50 };
    ph.style.left = pos.left + "%";
    ph.style.top = pos.top + "%";
    ph.classList.toggle("upper", pos.top < 50);
    ph.classList.toggle("topmost", pos.top < 15);
  }
  emptyEls.forEach((ph, seat) => {
    if (!emptySeen.has(seat)) { ph.remove(); emptyEls.delete(seat); }
  });
}

function renderShowGroup(st) {
  const group = $("#showGroup");
  if (!group) return;
  const me = st.seats.find((s) => s.pid === st.you);
  const showKey = (st.result && st.result.hand_id) || st.hand_id || "";
  if ((st.show_remaining || 0) > 0) {
    if (showClock.key !== showKey) {
      showClock = { key: showKey,
        until: Date.now() + (st.show_remaining || 0) * 1000 };
    }
  } else {
    showClock = { key: "", until: 0 };
  }
  const remain = (st.show_remaining || 0) > 0 && showClock.until
    ? Math.max(0, (showClock.until - Date.now()) / 1000) : 0;
  const can = !!me && !me.away && st.hand_state === "idle" &&
    remain > 0 && !boardsRevealing(st) && !showHoldActive() &&
    (st.show_choices || []).length > 0 &&
    (me.hole || []).length > 0;
  showChoices = can ? (st.show_choices || []).slice() : [];
  group.hidden = !can;
  if (!can) return;
  const cards = sortHole(me.hole || []);
  const mk = (btn, card) => {
    btn.dataset.card = card || "";
    const parsed = parseCard(card);
    btn.innerHTML = parsed
      ? `<span class="show-card-label${(parsed.s === "h" || parsed.s === "d") ? " red" : ""}">` +
        `${cardLabel(parsed.v)}${SUIT[parsed.s]}</span>` : "";
    btn.disabled = !card || !showChoices.includes(card);
    btn.title = card ? `Show ${card}` : "";
  };
  mk($("#showLeft"), cards[0]);
  mk($("#showRight"), cards[1]);
  const both = $("#showBoth");
  both.disabled = !showChoices.length;
  both.textContent = showChoices.length > 1 ? "Show 2" : "Show 1";
}


export { renderSeats, renderShowGroup };
