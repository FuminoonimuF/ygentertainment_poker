/* 手牌历史:文字日志页签、已结束手牌列表与回放入口。 */
import { $ } from "../../core/dom.js";
import { cardsInline, escapeHtml, fmtChips } from "../../core/format.js";
import { loc } from "../../core/i18n.js";
import { API_BASE } from "../../core/env.js";
import { rt } from "../../state/rt.js";

let histTab = "log";

function renderHistoryLog(st) {
  const box = $("#historyLog");
  if (!box) return;
  const lines = (st && st.text_log) || [];
  box.innerHTML = lines.length
    ? lines.map((l) =>
      `<div class="lg lg-${escapeHtml(l.t)}">${escapeHtml(l.text)}</div>`).join("")
    : '<p class="up-hint">暂无文字日志。</p>';
  box.scrollTop = box.scrollHeight;
  loc(box);
}

function setHistoryTab(tab) {
  histTab = tab === "replay" ? "replay" : "log";
  $("#histLogTab").classList.toggle("active", histTab === "log");
  $("#histReplayTab").classList.toggle("active", histTab === "replay");
  $("#historyLogPane").hidden = histTab !== "log";
  $("#historyReplayPane").hidden = histTab !== "replay";
  if (histTab === "log") renderHistoryLog(rt.STATE);
  loc($("#historyMask"));
}

/* ---------------- 手牌历史 / 回放 ---------------- */
function replayUrl(handId, tab) {
  const tid = (rt.STATE && rt.STATE.table) || rt.currentTable || "";
  return API_BASE + "/hand-replayer/game/" + encodeURIComponent(tid) +
    "/hand/" + encodeURIComponent(handId) +
    "?tab=" + (tab === "replay" ? "replay" : "log");
}
function openReplay(handId, tab) {
  if (!handId) return;
  location.href = replayUrl(handId, tab);
}
async function loadHistoryList() {
  if (!rt.STATE) return;
  $("#historyList").innerHTML = '<p class="up-hint">加载中…</p>';
  try {
    const r = await fetch(API_BASE + "/api/hands?table=" +
      encodeURIComponent(rt.STATE.table) + "&limit=100", { credentials: "same-origin" });
    if (r.status === 401) {
      $("#historyList").innerHTML = '<p class="up-hint">登录已失效,请刷新页面重新登录。</p>';
      return;
    }
    const d = await r.json();
    const rows = d.hands || [];
    if (!rows.length) {
      $("#historyList").innerHTML = '<p class="up-hint">本桌暂无已结束的手牌。</p>';
      return;
    }
    $("#historyList").innerHTML = rows.map((h) => `
      <button class="history-row" data-hand="${escapeHtml(h.hand_id)}">
        <span class="hr-top"><b>${escapeHtml((h.winners || []).join("/") || "-")}</b>
          <span class="hr-pot">底池 ${fmtChips(h.pot)}</span></span>
        <span class="hr-mid">${cardsInline(h.board)}${h.two_runs ? ' <i>跑马两次</i>' : ""}</span>
        <span class="hr-sub">${escapeHtml(h.at || "")} · ${h.players} 人 · 查看 ›</span>
      </button>`).join("");
  } catch (e) {
    $("#historyList").innerHTML = '<p class="up-hint">加载失败,请重试。</p>';
  }
}

async function openHistory() {
  if (!rt.STATE) return;
  $("#historyMask").hidden = false;
  setHistoryTab(histTab);
  renderHistoryLog(rt.STATE);
  await loadHistoryList();
  loc($("#historyMask"));
}


export function maybeRenderHistoryLog(st) {
  if (!$("#historyMask").hidden && histTab === "log") renderHistoryLog(st);
}
export { setHistoryTab, openReplay, loadHistoryList, openHistory };
