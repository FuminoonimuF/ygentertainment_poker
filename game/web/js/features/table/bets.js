/* 下注筹码展示:按座位复用元素,金额变化时轻弹一下。 */
import { $ } from "../../core/dom.js";
import { fmtChips } from "../../core/format.js";
import { betPositions } from "../../core/geometry.js";
import { rt } from "../../state/rt.js";

const chipEls = new Map();

function renderBets(st) {
  const box = $("#bets");
  const me = (st.seats || []).find((s) => s.is_me);
  const posMap = betPositions(st.seats || [], me ? me.seat : 1);
  const seen = new Set();
  (st.seats || []).forEach((s) => {
    const bet = Number(s.bet) || 0;
    const p = posMap.get(s.seat);
    if (!(bet > 0) || !p) return;
    seen.add(s.seat);
    let el = chipEls.get(s.seat);
    if (!el) {
      el = document.createElement("span");
      el.className = "bet-chip";
      box.appendChild(el);
      chipEls.set(s.seat, el);
    }
    const text = fmtChips(bet);
    if (el.textContent !== text) {
      el.textContent = text;
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    }
    el.style.left = p.left.toFixed(2) + "%";
    el.style.top = p.top.toFixed(2) + "%";
  });
  chipEls.forEach((el, seat) => {
    if (!seen.has(seat)) { el.remove(); chipEls.delete(seat); }
  });
}

export { renderBets };