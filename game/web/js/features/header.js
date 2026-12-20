/* 顶栏:桌号复制、会话胶囊、底池与暂停提示。 */
import { $, copyText } from "../core/dom.js";
import { tt } from "../core/i18n.js";
import { fmtChips, escapeHtml } from "../core/format.js";
import { BASE_PATH } from "../core/env.js";
import { rt } from "../state/rt.js";
import { sessionLabel } from "./lobby.js";

export function renderHeader(st) {
  $("#tableId").textContent = st.table;
  const pill = $("#sessionPill");
  pill.textContent = sessionLabel(st.session);
  pill.className = "pill s-" + st.session;
  const ownerEl = $("#tableOwner");
  if (ownerEl) ownerEl.textContent = "OWNER: " + (st.host || "");
  const blindsEl = $("#tableBlinds");
  if (blindsEl && st.settings) {
    blindsEl.textContent = `NLH ~ ${fmtChips(st.settings.sb)} / ${fmtChips(st.settings.bb)}`;
  }
  const chatBox = $("#pnChatMessages");
  if (chatBox) {
    const msgs = st.chat || [];
    const key = msgs.length ? String(msgs[msgs.length - 1].id) : "0";
    if (chatBox.dataset.key !== key) {
      chatBox.dataset.key = key;
      chatBox.innerHTML = msgs.length
        ? msgs.map((m) => {
          const cls = m.pid === st.you ? " me" : "";
          return `<div class="pn-chat-msg${cls}">` +
            `<span class="pn-chat-name">${escapeHtml(m.name || "")}</span>` +
            `<span class="pn-chat-text">${escapeHtml(m.text || "")}</span></div>`;
        }).join("")
        : `<div class="pn-chat-empty">${escapeHtml(tt("暂无聊天消息"))}</div>`;
      chatBox.scrollTop = chatBox.scrollHeight;
    }
  }
  $("#adminBtn").hidden = false;
  const pot = $("#potLabel");
  const potWrap = $("#potWrap");
  const potTotal = $("#potTotal");
  const total = Number(st.pot) || 0;
  const liveHand = st.hand_state === "betting" || st.hand_state === "rit";
  const streetBets = liveHand
    ? (st.seats || []).reduce((sum, s) => sum + (Number(s.bet) || 0), 0) : 0;
  const mainPot = Math.max(0, total - streetBets);
  if (potWrap) potWrap.hidden = total <= 0;
  const potText = total > 0 ? fmtChips(mainPot) : "";
  if (pot.textContent !== potText) {
    pot.textContent = potText;
    if (potText) {
      pot.classList.remove("bump");
      void pot.offsetWidth;
      pot.classList.add("bump");
    }
  }
  if (potTotal) {
    potTotal.hidden = !(total > 0 && streetBets > 0);
    if (!potTotal.hidden) potTotal.textContent = tt("总计") + " " + fmtChips(total);
  }
  const pauseBanner = $("#pauseBanner");
  if (pauseBanner) pauseBanner.hidden = st.session !== "paused";
}

export function copyTableLink() {
  const tid = (rt.STATE && rt.STATE.table) || rt.currentTable;
  if (!tid) return;
  const url = `${location.origin}${BASE_PATH}?table=${encodeURIComponent(tid)}`;
  copyText(url, "牌桌链接已复制");
}
