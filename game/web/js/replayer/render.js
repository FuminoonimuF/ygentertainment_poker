/* 复局器渲染:座位、下注、公共牌、结果条与进度。 */
import { $ } from "../core/dom.js";
import { cardHtml, sortHole, escapeHtml, fmt } from "../common/cards.js";
import { tt, loc } from "../common/i18n.js";
import { playSfx } from "../common/sfx.js";
import { layoutPositions } from "./layout.js";
import { rp } from "./state.js";

const streetName = (s) =>
  ({ preflop: "翻牌前", flop: "翻牌", turn: "转牌", river: "河牌" }[s] || s || "");

export function render(silent) {
  if (!rp.frames.length) return;
  rp.idx = Math.max(0, Math.min(rp.idx, rp.frames.length - 1));
  const f = rp.frames[rp.idx];
  const posMap = layoutPositions(f);
  const wrap = $("#rpSeats");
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
    el.classList.toggle("folded", p.folded);
    el.classList.toggle("allin", p.allin);
    el.classList.toggle("winner", p.winner);
    el.classList.toggle("actor", f.acting === p.seat);

    /* 只显示日志中已 Show 的牌;不再翻看未 Show 底牌 */
    const reveal = f.reveal || !!f.resultText;
    let hole = "";
    if (p.hole.length && reveal) {
      hole = `<div class="hole">` + sortHole(p.hole).map((c) => cardHtml(c, true)).join("") + `</div>`;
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
    const holeHtml = (hole || typesHtml)
      ? `<div class="hole-wrap">${hole}${typesHtml}</div>` : "";
    el.classList.toggle("has-cards", p.hole.length > 0);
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

  // 下注(桌内)
  const stageEl = $("#tableStage");
  const sw = (stageEl && stageEl.clientWidth) || 390;
  const sh = (stageEl && stageEl.clientHeight) || 560;
  const nPlayers = f.players.length;
  $("#rpBets").innerHTML = f.players.filter((p) => p.bet > 0).map((p) => {
    const pos = posMap.get(p.pid);
    if (!pos) return "";
    let left, top;
    if (nPlayers >= 9) {
      const sx = pos.left / 100 * sw, sy = pos.top / 100 * sh;
      const dx = sx - sw / 2, dy = sy - sh / 2;
      const len = Math.hypot(dx, dy) || 1;
      left = (sx - dx / len * 125) / sw * 100;
      top = (sy - dy / len * 125) / sh * 100;
    } else {
      left = 50 + (pos.left - 50) * 0.62;
      top = 50 + (pos.top - 50) * 0.62;
    }
    return `<span class="bet-chip" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%">` +
      `${fmt(p.bet)}</span>`;
  }).join("");

  // 公共牌:跑马时已发公共牌不动,两轮新增牌在右侧上下叠放
  const boardEl = $("#rpBoard");
  let boardHtml = "";
  if (f.board2 && f.board2.length) {
    const common = Math.max(0, Math.min(Number(rp.H.rit_common_len) || 0,
      f.board.length, f.board2.length));
    if (common > 0) {
      boardHtml = f.board.slice(0, common)
        .map((c) => cardHtml(c, false)).join("");
      const runLen = Math.max(f.board.length, f.board2.length);
      for (let j = common; j < runLen; j++) {
        const c1 = j < f.board.length
          ? cardHtml(f.board[j], false, false, "rit-a") : "";
        const c2 = j < f.board2.length
          ? cardHtml(f.board2[j], false, false, "rit-b") : "";
        boardHtml += `<div class="rit-col">${c1}${c2}</div>`;
      }
    } else {
      const row1 = f.board.map((c) => cardHtml(c, false)).join("");
      const row2 = f.board2.map((c) => cardHtml(c, false)).join("");
      boardHtml = `<div class="run-row run1">${row1}</div>` +
        `<div class="run-row run2">${row2}</div>`;
    }
    boardEl.classList.toggle("two-runs", common === 0);
    boardEl.classList.toggle("rit-split", common > 0);
  } else {
    boardEl.classList.remove("two-runs", "rit-split");
    boardHtml = f.board.map((c) => cardHtml(c, false)).join("");
  }
  boardEl.innerHTML = boardHtml;
  $("#rpNote").textContent = f.street ? streetName(f.street) : "";
  $("#rpPot").textContent = f.pot > 0 ? fmt(f.pot) : "";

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
  loc($("#rpApp"));
}