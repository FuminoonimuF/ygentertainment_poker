/* 复局器数据加载:URL 解析、手牌记录、手牌列表与本机外观。 */
import { $ } from "../core/dom.js";
import { tt, loc } from "../common/i18n.js";
import { absFlask } from "../core/env.js";
import { rp } from "./state.js";

const params = new URLSearchParams(location.search);
const mm = location.pathname.match(
  /\/hand-replayer\/game\/([^/]+)\/hand\/([^/]+)/);
rp.table = mm ? decodeURIComponent(mm[1]) : (params.get("table") || "");
rp.handId = mm ? decodeURIComponent(mm[2]) : (params.get("hand") || "");
rp.currentTab = params.get("tab") === "replay" ? "replay" : "log";

function goLogin() {
  const here = location.pathname + location.search + location.hash;
  location.replace(absFlask("/login") + "?next=" + encodeURIComponent(here));
}
function showError(msg) {
  $("#errorText").textContent = tt(msg);
  $("#errorMask").hidden = false;
  loc($("#errorMask"));
}

/* 返回手牌记录;失败/未登录时自行展示对应界面。 */
export async function loadRecord() {
  if (!rp.table || !rp.handId) {
    showError("链接缺少牌桌或手牌 ID。");
    return null;
  }
  try {
    const r = await fetch("api/hand/" + encodeURIComponent(rp.table) +
      "/" + encodeURIComponent(rp.handId), { credentials: "same-origin" });
    if (r.status === 401) { goLogin(); return null; }
    if (!r.ok) { showError("这手牌不存在,可能已随 Beta 测试数据清理。"); return null; }
    const d = await r.json();
    return d.record;
  } catch (e) {
    showError("加载失败:" + e.message);
    return null;
  }
}

function handUrl(id) {
  return rp.BASE + "hand-replayer/game/" + encodeURIComponent(rp.table) +
    "/hand/" + encodeURIComponent(id) + "?tab=" + rp.currentTab;
}

export async function loadHands() {
  try {
    const r = await fetch("api/hands?table=" + encodeURIComponent(rp.table) +
      "&limit=100", { credentials: "same-origin" });
    if (r.status === 401) { goLogin(); return; }
    if (!r.ok) return;
    const d = await r.json();
    rp.hands = d.hands || [];
    rp.handIdx = rp.hands.findIndex((h) => h.hand_id === rp.handId);
    const hasPrev = rp.handIdx >= 0 && rp.handIdx + 1 < rp.hands.length;
    const hasNext = rp.handIdx > 0;
    $("#prevHand").disabled = !hasPrev;
    $("#nextHand").disabled = !hasNext;
    $("#prevHandLog").disabled = !hasPrev;
    $("#nextHandLog").disabled = !hasNext;
    $("#rpHandPos").textContent = rp.handIdx >= 0
      ? (I18N.lang === "en"
        ? `${rp.handIdx + 1} / ${rp.hands.length}`
        : (I18N.lang === "ja"
          ? `${rp.handIdx + 1} / ${rp.hands.length} 手目`
          : `第 ${rp.handIdx + 1} / ${rp.hands.length} 手`))
      : "";
    loc($("#logPane"));
  } catch (e) { /* ignore */ }
}

export function goHand(delta) {
  const h = rp.hands[rp.handIdx + delta];
  if (!h) return;
  location.href = handUrl(h.hand_id);
}

export async function loadCloth() {
  let me = null;
  for (const url of ["/api/me", "/me"]) {
    try {
      const r = await fetch(url);
      if (r.ok) { me = await r.json(); break; }
    } catch (e) { /* try next */ }
  }
  if (!me || !me.logged_in || !me.username) return;
  const lower = me.username.toLowerCase();
  try {
    const face = localStorage.getItem("ygepn_card_face_" + lower);
    const back = localStorage.getItem("ygepn_card_back_" + lower);
    if (["classic", "cream", "midnight", "four"].includes(face)) {
      document.body.dataset.cardFace = face;
    }
    if (["red", "blue", "green", "black", "wpt", "brand"].includes(back)) {
      document.body.dataset.cardBack = back;
    }
  } catch (e) { /* ignore */ }
  try {
    const raw = localStorage.getItem("ygepn_cloth_" + me.username.toLowerCase());
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || !d.value || (d.type !== "color" && d.type !== "image")) return;
    const el = $("#feltCloth");
    if (!el) return;
    const felt = document.querySelector("#replayPane .felt");
    if (felt) felt.classList.add("custom-cloth");
    if (d.type === "image") el.style.backgroundImage = `url("${d.value}")`;
    else el.style.backgroundColor = d.value;
    el.style.opacity = String(Math.max(0, Math.min(1, Number(d.opacity) || 0)));
  } catch (e) { /* ignore */ }
}