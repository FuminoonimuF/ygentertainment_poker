/* 顶栏:桌号复制、会话胶囊、底池与暂停提示。 */
import { $, copyText } from "../core/dom.js";
import { fmtChips } from "../core/format.js";
import { BASE_PATH } from "../core/env.js";
import { rt } from "../state/rt.js";
import { sessionLabel } from "./lobby.js";

export function renderHeader(st) {
  $("#tableId").textContent = st.table;
  const pill = $("#sessionPill");
  pill.textContent = sessionLabel(st.session);
  pill.className = "pill s-" + st.session;
  $("#adminBtn").hidden = false;
  $("#potLabel").textContent = st.pot > 0 ? fmtChips(st.pot) : "";
  const pauseBanner = $("#pauseBanner");
  if (pauseBanner) pauseBanner.hidden = st.session !== "paused";
}

export function copyTableLink() {
  const tid = (rt.STATE && rt.STATE.table) || rt.currentTable;
  if (!tid) return;
  const url = `${location.origin}${BASE_PATH}?table=${encodeURIComponent(tid)}`;
  copyText(url, "牌桌链接已复制");
}
