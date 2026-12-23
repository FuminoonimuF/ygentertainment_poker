/* 座位:铭牌、底牌、状态徽标与 Show 底牌按钮组。 */
import { $ } from "../../core/dom.js";
import {
  SUIT, cardLabel, parseCard, cardHtml, backCards, sortHole,
} from "../../core/cards.js";
import { escapeHtml, fmtChips } from "../../core/format.js";
import { absFlask } from "../../core/env.js";
import { tt } from "../../core/i18n.js";
import { emptySeatSlots, seatPositionsFor, viewerOrder } from "../../core/geometry.js";
import { rt } from "../../state/rt.js";
import { boardsRevealing, showHoldActive } from "./board.js";

export const seatEls = new Map();
let emptyEls = [];
let showChoices = [];
let showClock = { key: "", until: 0 };

export function getShowChoices() { return showChoices; }
export function showClockState() { return showClock; }

/* 每个称号一个专属图标;牌桌上只挂图标,数量只在周榜里体现 */
const TITLE_ICONS = {
  "赌神": '<path d="M4 18h16l2-10-5 3-5-6-5 6-5-3z"/>',
  "河神": '<path d="M3 8c3 0 3 3 6 3s3-3 6-3 3 3 6 3" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M3 15c3 0 3 3 6 3s3-3 6-3 3 3 6 3" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  "卷王": '<path d="M6 3h8l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M14 3v4h4" fill="none" stroke="currentColor" stroke-width="2"/>',
  "梭哈狂魔": '<path d="M12 2c3 4 7 6 7 10a4 4 0 01-7 2c0 2-1 4-3 6h6v2H9v-2c2-2 3-4 3-6a4 4 0 01-7-2c0-4 4-6 7-10z"/>',
  "大冤种": '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="10" r="1.2"/><circle cx="15" cy="10" r="1.2"/><path d="M8 16c3-2 5-2 8 0" fill="none" stroke="currentColor" stroke-width="2"/>',
  "散财童子": '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 8l3 4 3-4M12 12v5M9 15h6" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  "锦鲤": '<path d="M3 12c4-5 10-5 13 0-3 5-9 5-13 0z"/><path d="M16 12l5-3.5v7z"/><circle cx="7" cy="11" r="1" fill="#fff"/>',
};

function titleHtml(s) {
  const list = s.titles || [];
  if (!list.length) return "";
  const icons = list.slice(0, 3).map((t) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true">${TITLE_ICONS[t] || ""}</svg>`).join("");
  return `<i class="seat-title" title="${escapeHtml(list.join(" · "))}">${icons}</i>`;
}

function renderSeats(st) {
  const wrap = $("#seats");
  const list = st.seats || [];
  wrap.classList.toggle("many", list.length >= 9);
  const posMap = seatPositionsFor(viewerOrder(list, st.you));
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
    el.classList.toggle("topmost", pos.top < 12);
    el.classList.toggle("actor", st.actor === s.pid);
    el.classList.toggle("folded", !!s.folded);
    el.classList.toggle("allin", !!s.all_in);
    el.classList.toggle("me", !!s.is_me);
    el.classList.toggle("out", !!s.sitting_out && !s.in_hand);
    el.classList.toggle("has-cards",
      !!s.in_hand || !!(s.hole && s.hole.length));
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
    const hole = s.hole && s.hole.length
      ? (showHoldActive() && !s.is_me
        ? `<div class="hole">${backCards(2, true)}</div>`
        : `<div class="hole">${sortHole(s.hole).map((c) => cardHtml(c, true, false)).join("")}</div>`)
      : (s.in_hand ? `<div class="hole">${backCards(2, true)}</div>` : "");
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
    const holeHtml = (hole || typesHtml)
      ? `<div class="hole-wrap">${hole}${typesHtml}</div>` : "";
    const shownStack = stackOf(s);
    const needsRebuy = !revealing && shownStack <= 0 && !s.in_hand;
    const statusBadge = needsRebuy
      ? '<span class="status-badge rebuy-badge">待补码</span>'
      : (s.next_hand
        ? '<span class="status-badge next-hand-badge">下一手加入</span>'
        : (s.away ? '<span class="away-badge">AWAY</span>' : ""));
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
        holeHtml;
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

  // 未坐人的槽位保留一个浅色「空座」占位(竖屏由几何模块按已占座位避让)
  const emptySlots = emptySeatSlots(list.length);
  for (let j = 0; j < emptySlots.length; j++) {
    const i = list.length + j;
    let ph = emptyEls[i];
    if (!ph) {
      ph = document.createElement("div");
      ph.className = "seat empty";
      ph.innerHTML = `<div class="pbox"><div class="av">${i + 1}</div></div>`;
      wrap.appendChild(ph);
      emptyEls[i] = ph;
    }
    ph.style.left = emptySlots[j].left + "%";
    ph.style.top = emptySlots[j].top + "%";
    ph.classList.toggle("upper", emptySlots[j].top < 50);
  }
  for (let i = 0; i < Math.min(list.length, emptyEls.length); i++) {
    const ph = emptyEls[i];
    if (ph) { ph.remove(); emptyEls[i] = null; }
  }
  for (let i = list.length + emptySlots.length; i < emptyEls.length; i++) {
    const ph = emptyEls[i];
    if (ph) { ph.remove(); emptyEls[i] = null; }
  }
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
