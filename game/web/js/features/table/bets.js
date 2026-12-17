/* 下注筹码展示。 */
import { $ } from "../../core/dom.js";
import { fmtChips } from "../../core/format.js";
import { betPositions, viewerOrder } from "../../core/geometry.js";
import { rt } from "../../state/rt.js";

function renderBets(st) {
  const posMap = betPositions(viewerOrder(st.seats || [], st.you));
  const html = (st.seats || []).filter((s) => s.bet > 0).map((s) => {
    const p = posMap.get(s.seat);
    if (!p) return "";
    return `<span class="bet-chip" style="left:${p.left.toFixed(2)}%;top:${p.top.toFixed(2)}%">` +
      `${fmtChips(s.bet)}</span>`;
  }).join("");
  $("#bets").innerHTML = html;
}

export { renderBets };
