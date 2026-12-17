/* 主页:登录后的牌桌列表与视图切换。 */
import { $ } from "../core/dom.js";
import { loc } from "../core/i18n.js";
import { escapeHtml, fmtChips } from "../core/format.js";
import { rt } from "../state/rt.js";

/* ---------------- 主页 ---------------- */
function showLobby() {
  $("#lobbyView").classList.remove("hidden");
  $("#tableView").classList.add("hidden");
}
function showTable() {
  $("#lobbyView").classList.add("hidden");
  $("#tableView").classList.remove("hidden");
}
function sessionLabel(s) {
  return { waiting: "等待开始", running: "进行中", paused: "已暂停" }[s] || s;
}
function renderLobby() {
  if (rt.inTable || !rt.LOBBY || !(rt.ME && rt.ME.logged_in)) return;
  const tables = rt.LOBBY.tables || [];
  $("#emptyBox").hidden = tables.length > 0;
  $("#listBox").hidden = tables.length === 0;
  if (!tables.length) return;
  $("#tableCards").innerHTML = tables.map((t) => `
    <button class="table-card" data-id="${t.id}">
      <div class="tc-top">
        <span class="pill s-${t.session}">${sessionLabel(t.session)}</span>
        <span class="tc-id">${t.id}</span>
      </div>
      <div class="tc-main">${escapeHtml(t.host)} 的牌桌</div>
      <div class="tc-meta">${t.active} 人可行动 / ${t.players} 人在座 ·
        BB ${fmtChips(t.bb)}/${fmtChips(t.sb)} · 买入上限 ${fmtChips(t.buy_cap)}</div>
      <span class="tc-join">点击加入 →</span>
    </button>`).join("");
  loc($("#lobbyView"));
}


export { showLobby, showTable, sessionLabel, renderLobby };
