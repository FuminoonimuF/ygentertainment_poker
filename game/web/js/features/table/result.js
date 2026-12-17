/* 本手结果横幅。 */
import { $ } from "../../core/dom.js";
import { escapeHtml, fmtChips } from "../../core/format.js";
import { rt } from "../../state/rt.js";
import { boardsRevealing } from "./board.js";

let lastResultKey = "";

function renderResult(st) {
  const box = $("#resultBanner");
  if (!st.result || boardsRevealing(st)) { box.hidden = true; return; }
  const key = st.result.hand_id;
  if (key !== lastResultKey) {
    lastResultKey = key;
    const parts = [];
    (st.result.pots || []).forEach((p) => {
      const names = (p.winners || []).map((pid) => {
        const s = st.seats.find((x) => x.pid === pid);
        return s ? s.name : pid;
      }).join("/");
      parts.push(`${p.run > 1 ? "第2轮 " : ""}${names} 赢 ${fmtChips(p.amount)}` +
        (p.name ? `(${p.name})` : ""));
    });
    box.innerHTML = escapeHtml("本手结束:" + (parts.join(" · ") || "-")) +
      ` <span class="replay-link" data-hand="${escapeHtml(key)}">回放 ›</span>`;
    box.hidden = false;
  }
}

export { renderResult };
