/* 入口:加载登录态、登录、会话应用。 */
import { $ } from "../core/dom.js";
import { tt, loc } from "../core/i18n.js";
import { escapeHtml } from "../core/format.js";
import { IN_GAME_PATH, absFlask } from "../core/env.js";
import { rt } from "../state/rt.js";
import { connect } from "../net/ws.js";
import { showLobby } from "./lobby.js";
import { loadCloth, loadCardAppearance } from "./appearance.js";
import { loadTiming } from "../core/timing.js";
import { initFxPrefs } from "../core/fx.js";

/* ---------------- 身份/入口 ---------------- */
function safeNext() {
  const next = new URLSearchParams(location.search).get("next");
  if (!next) return null;
  try {
    const u = new URL(next, location.origin);
    if (u.origin === location.origin &&
        (u.pathname.startsWith("/game/hand-replayer/") ||
         u.pathname === "/game/replayer")) return u.href;
  } catch (e) { /* ignore */ }
  return null;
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


export function applySession() {
  if (rt.ME && rt.ME.logged_in) {
    rt.NAME = rt.ME.username;
    $("#lobbyUser").innerHTML = `已登录:<b>${escapeHtml(rt.NAME)}</b>` +
      (rt.ME.avatar_url ? ` <img src="${absFlask(rt.ME.avatar_url)}">` : "");
    $("#loginBox").hidden = true;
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
  rt.NAME = "";
  rt.inTable = false;
  rt.STATE = null;
  rt.currentTable = null;
  initFxPrefs("");
  $("#lobbyUser").textContent = "未登录";
  $("#refreshBtn").hidden = true;
  $("#loginBox").hidden = false;
  $("#emptyBox").hidden = true;
  $("#listBox").hidden = true;
  showLobby();
  if (rt.ws) {
    const old = rt.ws;
    rt.ws = null;
    try { old.close(); } catch (e) { /* ignore */ }
  }
}

export async function doLogin() {
  const u = ($("#loginUser").value || "").trim();
  const p = $("#loginPass").value || "";
  const err = $("#loginErr");
  err.textContent = "";
  if (!u || !p) { err.textContent = "请输入用户名和密码"; return; }
  const btn = $("#loginBtn");
  btn.disabled = true;
  btn.textContent = "登录中…";
  try {
    const r = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: u, password: p }),
    });
    let d = {};
    try { d = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) {
      err.textContent = tt(d.error || ("登录失败 (HTTP " + r.status + ")"));
      return;
    }
    rt.ME = await (await fetch("/api/me")).json();
    if (!rt.ME || !rt.ME.logged_in) {
      err.textContent = tt("登录状态异常,请重试");
      return;
    }
    $("#loginPass").value = "";
    const next = safeNext();
    if (next) { location.replace(next); return; }
    applySession();
  } catch (e) {
    err.textContent = tt("网络错误,请重试");
  } finally {
    btn.disabled = false;
    btn.textContent = "登录并进入牌桌";
  }
}
