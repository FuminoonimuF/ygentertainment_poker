/* 复局器渲染:完全复用实时牌桌的座位/牌面/底池样式与布局。 */
import { $ } from "../core/dom.js";
import { cardHtml, sortHole, escapeHtml, fmt } from "../common/cards.js";
import { tt, loc } from "../common/i18n.js";
import { playSfx } from "../common/sfx.js";
import { layoutPositions, layoutBetPositions } from "./layout.js";
import { rp } from "./state.js";

const streetName = (s) =>
  ({ preflop: "翻牌前", flop: "翻牌", turn: "转牌", river: "河牌" }[s] || s || "");

const BACK_CARD = '<div class="card back mini"></div>';

export function render(silent) {
  if (!rp.frames.length) return;
  rp.idx = Math.max(0, Math.min(rp.idx, rp.frames.length - 1));
  const f = rp.frames[rp.idx];
  const posMap = layoutPositions(f);
  const wrap = $("#seats");
  const seen = new Set();
  const winTypes = new Set();   // `${pid}:${run}` — 该轮分到底池的玩家
  ((rp.REC && rp.REC.pots) || []).forEach((pot) => {
    const run = Number(pot.run) || 1;
    (pot.winners || []).forEach((pid) => winTypes.add(`${pid}:${run}`));
  });

  f.players.forEach((p) => {
    seen.add(p.pid);
    let el = rp.seatEls.get(p.pid);
    if (!el) {
      el = document.createElement("div");
      el.className = "seat";
      wrap.appendChild(el);
      rp.seatEls.set(p.pid, el);
    }
    const pos = posMap.get(p.pid) || { left: 50, top: 50 };
    el.style.left = pos.left + "%";
    el.style.top = pos.top + "%";
    el.classList.toggle("upper", pos.top < 50);
    el.classList.toggle("topmost", pos.top < 15);
    el.classList.toggle("folded", p.folded);
    el.classList.toggle("allin", p.allin);
    el.classList.toggle("winner", p.winner);
    el.classList.toggle("actor", f.acting === p.seat);

    /* 已 Show 的牌显示牌面;其余在场玩家用牌背,与实时牌桌一致 */
    const reveal = f.reveal || !!f.resultText;
    const showFace = reveal && p.hole.length > 0;
    el.classList.toggle("faces-up", showFace);
    el.classList.toggle("has-cards", showFace || !p.folded || p.hole.length > 0);
    let hole = "";
    if (showFace) {
      hole = `<div class="hole">` +
        sortHole(p.hole).map((c) => cardHtml(c, true, false)).join("") + `</div>`;
    } else {
      hole = `<div class="hole">${BACK_CARD}${BACK_CARD}</div>`;
    }
    const myTypes = reveal
      ? ((rp.REC && rp.REC.showdown_hands) || []).filter((h) => h.pid === p.pid) : [];
    const multiRun = myTypes.some((h) => h.run === 2);
    const typesHtml = myTypes.length
      ? `<div class="hand-types">${myTypes.map((h) => {
        const run = h.run || 1;
        const won = winTypes.has(`${p.pid}:${run}`);
        const cls = won
          ? `ht-win ht-r${Math.max(0, Math.min(8, Number(h.rank) || 0))}`
          : "ht-lose";
        return `<span class="ht ${cls}">` +
          `${multiRun ? `#${run} ` : ""}${escapeHtml(h.cat)}</span>`;
      }).join("")}</div>` : "";
    const holeHtml = `<div class="hole-wrap">${hole}${typesHtml}</div>`;
    const av = escapeHtml((p.name || "?").slice(0, 1).toUpperCase());
    el.innerHTML =
      `<span class="seat-no">${p.seat}</span>` +
      `${p.allin ? '<span class="badge">ALL IN</span>' : ""}` +
      `${f.button === p.seat ? '<span class="dealer">D</span>' : ""}` +
      `<div class="pbox">` +
      `<div class="av">${av}</div>` +
      `<div class="info"><div class="nm" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>` +
      `<div class="st">${fmt(p.stack)}</div></div>` +
      `</div>` +
      holeHtml;
  });
  rp.seatEls.forEach((el, pid) => {
    if (!seen.has(pid)) { el.remove(); rp.seatEls.delete(pid); }
  });

  // 下注(桌内):与实时牌桌使用同一套下注筹码定位
  const betMap = layoutBetPositions(f);
  $("#bets").innerHTML = f.players.filter((p) => p.bet > 0).map((p) => {
    const pos = betMap.get(p.seat) || posMap.get(p.pid);
    if (!pos) return "";
    return `<span class="bet-chip" style="left:${pos.left.toFixed(2)}%;top:${pos.top.toFixed(2)}%">` +
      `${fmt(p.bet)}</span>`;
  }).join("");

  // 公共牌:跑马时已发公共牌不动,两轮新增牌在右侧上下叠放
  const boardEl = $("#board");
  let boardHtml = "";
  if (f.board2 && f.board2.length) {
    const common = Math.max(0, Math.min(Number(rp.H.rit_common_len) || 0,
      f.board.length, f.board2.length));
    if (common > 0) {
      boardHtml = f.board.slice(0, common)
        .map((c, i) => cardHtml(c, false, i === f.flip)).join("");
      const runLen = Math.max(f.board.length, f.board2.length);
      for (let j = common; j < runLen; j++) {
        const c1 = j < f.board.length
          ? cardHtml(f.board[j], false, j === f.flip, "rit-a") : "";
        const c2 = j < f.board2.length
          ? cardHtml(f.board2[j], false, j === f.flip2, "rit-b") : "";
        boardHtml += `<div class="rit-col">${c1}${c2}</div>`;
      }
    } else {
      const row1 = f.board.map((c, i) => cardHtml(c, false, i === f.flip)).join("");
      const row2 = f.board2.map((c, i) => cardHtml(c, false, i === f.flip2)).join("");
      boardHtml = `<div class="run-row run1">${row1}</div>` +
        `<div class="run-row run2">${row2}</div>`;
    }
    boardEl.classList.toggle("two-runs", common === 0);
    boardEl.classList.toggle("rit-split", common > 0);
  } else {
    boardEl.classList.remove("two-runs", "rit-split");
    boardHtml = f.board.map((c, i) => cardHtml(c, false, i === f.flip)).join("");
  }
  boardEl.innerHTML = boardHtml;
  const note = $("#boardNote");
  if (note) note.textContent = "";

  // 底池:主池=已收集底池(不含本街下注),右上角总计=含本街下注总额
  const total = Number(f.pot) || 0;
  const streetBets = f.players.reduce((sum, p) => sum + (Number(p.bet) || 0), 0);
  const mainPot = Math.max(0, total - streetBets);
  const potWrap = $("#potWrap");
  const potLabel = $("#potLabel");
  const potTotal = $("#potTotal");
  if (potWrap) potWrap.hidden = total <= 0;
  if (potLabel) potLabel.textContent = total > 0 ? fmt(mainPot) : "";
  if (potTotal) {
    potTotal.hidden = !(total > 0 && streetBets > 0);
    if (!potTotal.hidden) potTotal.textContent = tt("总计") + " " + fmt(total);
  }

  // 牌桌水印(房主/盲注),与实时牌桌一致
  const rec = rp.REC || {};
  const ownerEl = $("#tableOwner");
  if (ownerEl) ownerEl.textContent = "OWNER: " + (rec.owner || rec.host || "YGEPN");
  const blindsEl = $("#tableBlinds");
  const stg = rec.settings || {};
  if (blindsEl && stg.bb) {
    blindsEl.textContent = `NLH ~ ${fmt(stg.sb || 0)} / ${fmt(stg.bb)}`;
  }

  const result = $("#rpResult");
  if (f.resultText) {
    result.textContent = f.resultText;
    result.hidden = false;
  } else {
    result.hidden = true;
  }
  $("#rpLog").innerHTML = `<span class="street">${escapeHtml(streetName(f.street))}</span>` +
    " " + escapeHtml(f.label || "");
  $("#rpSlider").max = String(Math.max(0, rp.frames.length - 1));
  $("#rpSlider").value = String(rp.idx);
  $("#rpStep").textContent = `${rp.idx + 1} / ${rp.frames.length}`;
  $("#prevStep").disabled = rp.idx <= 0;
  $("#nextStep").disabled = rp.idx >= rp.frames.length - 1;
  $("#playBtn").textContent = rp.playing ? tt("暂停") : tt("播放");

  if (!silent && !rp.playing && rp.idx !== rp.lastSoundIdx) {
    rp.lastSoundIdx = rp.idx;
    if (f.sound) playSfx(f.sound);
  } else if (rp.playing) {
    rp.lastSoundIdx = rp.idx;
    if (f.sound) playSfx(f.sound);
  }
  loc($("#replayPane"));
}
