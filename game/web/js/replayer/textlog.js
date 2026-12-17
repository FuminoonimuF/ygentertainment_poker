/* 文字日志页签与回放/日志切换。 */
import { $ } from "../core/dom.js";
import { escapeHtml } from "../common/cards.js";
import { loc } from "../common/i18n.js";
import { stopPlay } from "./controls.js";
import { render } from "./render.js";
import { rp } from "./state.js";

export function renderTextLog(lines) {
  const box = $("#rpTextLog");
  if (!lines || !lines.length) {
    box.innerHTML = '<p class="up-hint">暂无文字日志。</p>';
    return;
  }
  box.innerHTML = lines.map((l) =>
    `<div class="lg lg-${escapeHtml(l.t)}">${escapeHtml(l.text)}</div>`).join("");
  box.scrollTop = 0;
  loc(box);
}

export function applyTab(tab) {
  rp.currentTab = tab === "replay" ? "replay" : "log";
  if (rp.currentTab !== "replay") stopPlay();
  $("#replayPane").hidden = rp.currentTab !== "replay";
  $("#logPane").hidden = rp.currentTab !== "log";
  $("#tabLog").classList.toggle("active", rp.currentTab === "log");
  $("#tabReplay").classList.toggle("active", rp.currentTab === "replay");
  try {
    const u = new URL(location.href);
    u.searchParams.set("tab", rp.currentTab);
    history.replaceState(null, "", u);
  } catch (e) { /* ignore */ }
  if (rp.currentTab === "replay") {
    render(true);
  } else {
    $("#rpTextLog").scrollTop = 0;
  }
  loc($("#rpApp"));
}