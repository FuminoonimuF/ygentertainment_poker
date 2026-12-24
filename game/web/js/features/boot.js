/* 入口:加载登录态、会话应用;未登录统一跳转独立登录页 /login。 */
import { $ } from "../core/dom.js";
import { loc } from "../core/i18n.js";
import { escapeHtml } from "../core/format.js";
import { IN_GAME_PATH, absFlask } from "../core/env.js";
import { rt } from "../state/rt.js";
import { connect } from "../net/ws.js";
import { showLobby } from "./lobby.js";
import { loadCloth, loadCardAppearance } from "./appearance.js";
import { loadTiming } from "../core/timing.js";
import { initFxPrefs } from "../core/fx.js";

/* ---------------- 身份/入口 ---------------- */
function goLogin() {
  const here = IN_GAME_PATH
    ? location.pathname + location.search + location.hash
    : "/game/" + location.search + location.hash;
  location.replace(absFlask("/login") + "?next=" + encodeURIComponent(here));
}

export async function boot() {
  await loadTiming();
  try {
    rt.ME = await (await fetch(IN_GAME_PATH ? "/api/me" : "/me")).json();
  } catch (e) { rt.ME = {}; }
  const q = new URLSearchParams(location.search).get("table");
  if (q) rt.pendingTable = q;
  applySession();
}

function applyUserUi() {
  const name = rt.NAME || "";
  const avatar = rt.ME && rt.ME.avatar_url ? absFlask(rt.ME.avatar_url) : "";
  const initial = Array.from(name.trim())[0] || "?";
  document.querySelectorAll(".g-avatar-btn").forEach((btn) => {
    if (name) {
      btn.title = name;
      btn.setAttribute("aria-label", name);
    }
    const img = btn.querySelector(".g-avatar-img");
    const ini = btn.querySelector(".g-avatar-initial");
    if (img) {
      if (avatar) {
        if (img.getAttribute("src") !== avatar) img.src = avatar;
        img.hidden = false;
      } else {
        img.hidden = true;
        img.removeAttribute("src");
      }
    }
    if (ini) {
      ini.textContent = initial.toUpperCase();
      ini.hidden = !!avatar;
    }
  });
  document.querySelectorAll(".g-user-name").forEach((el) => { el.textContent = name; });
}

export async function doLogout() {
  try {
    await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
  } catch (e) { /* 网络失败也回登录页 */ }
  location.replace(absFlask("/login") + "?logout=1");
}

export function applySession() {
  if (rt.ME && rt.ME.logged_in) {
    rt.NAME = rt.ME.username;
    $("#lobbyUser").innerHTML = `已登录:<b>${escapeHtml(rt.NAME)}</b>`;
    applyUserUi();
    $("#refreshBtn").hidden = false;
    loadCloth();
    loadCardAppearance();
    initFxPrefs(rt.NAME);
    if (window.I18N) {
      $("#langSelect").value = I18N.lang;
      loc($("#lobbyView"));
    }
    if (!rt.ws || rt.ws.readyState > 1) connect("");
    return;
  }
  /* 未登录 / 会话失效:关闭连接并跳转统一登录页,登录后回跳当前页面 */
  rt.NAME = "";
  rt.inTable = false;
  rt.STATE = null;
  rt.currentTable = null;
  initFxPrefs("");
  $("#lobbyUser").textContent = "正在跳转登录…";
  $("#refreshBtn").hidden = true;
  $("#emptyBox").hidden = true;
  $("#listBox").hidden = true;
  showLobby();
  if (rt.ws) {
    const old = rt.ws;
    rt.ws = null;
    try { old.close(); } catch (e) { /* ignore */ }
  }
  goLogin();
}
