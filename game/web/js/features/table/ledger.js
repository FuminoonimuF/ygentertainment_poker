/* 本桌账本。 */
import { $ } from "../../core/dom.js";
import { escapeHtml, fmtChips } from "../../core/format.js";
import { loc } from "../../core/i18n.js";
import { rt } from "../../state/rt.js";

/* ---------------- 本桌账本 ---------------- */
function renderLedger(st) {
  const box = $("#ledgerList");
  const rows = st.ledger || [];
  box.innerHTML = rows.map((r) => {
    const cls = r.net > 0 ? "pos" : (r.net < 0 ? "neg" : "zero");
    const sign = r.net > 0 ? "+" : "";
    return `<tr class="ledger-row${r.online ? "" : " offline"}">` +
      `<td class="lg-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</td>` +
      `<td class="num">${fmtChips(r.buyin)}</td>` +
      `<td class="num">${fmtChips(r.buyout)}</td>` +
      `<td class="num">${fmtChips(r.stack)}</td>` +
      `<td class="num net ${cls}">${sign}${fmtChips(r.net)}</td>` +
      `</tr>`;
  }).join("");
  loc($("#ledgerMask"));
}

export { renderLedger };
