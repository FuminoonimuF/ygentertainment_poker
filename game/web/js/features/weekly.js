/* 周排行榜:按钮位置 + 弹窗表格 */
import { $ } from "../core/dom.js";
import { BASE_PATH } from "../core/env.js";
import { tt } from "../core/i18n.js";

let week = "cur";
let seq = 0;

export function initWeekly() {
  const btn = $("#weeklyBtn");
  if (!btn) return;
  btn.addEventListener("click", openWeekly);
  const close = $("#weeklyClose");
  if (close) close.addEventListener("click", closeWeekly);
  const mask = $("#weeklyMask");
  if (mask) {
    mask.addEventListener("click", (e) => {
      if (e.target === mask) closeWeekly();
    });
  }
  const cur = $("#weeklyCur");
  const prev = $("#weeklyPrev");
  if (cur) cur.addEventListener("click", () => switchWeek("cur"));
  if (prev) prev.addEventListener("click", () => switchWeek("last"));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeWeekly();
  });
}

function openWeekly() {
  const mask = $("#weeklyMask");
  if (!mask) return;
  mask.hidden = false;
  load();
}

function closeWeekly() {
  const mask = $("#weeklyMask");
  if (mask) mask.hidden = true;
}

function switchWeek(w) {
  if (week === w) return;
  week = w;
  $("#weeklyCur").classList.toggle("on", w === "cur");
  $("#weeklyPrev").classList.toggle("on", w === "last");
  load();
}

function fmtNet(n) {
  const v = Math.round(Number(n) || 0);
  return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toLocaleString();
}

function render(d) {
  const list = $("#weeklyList");
  const label = $("#weeklyWeek");
  if (label) label.textContent = d.week || "";
  const rows = d.rows || [];
  if (!rows.length) {
    list.innerHTML = `<p class="weekly-empty">${tt("这周还没有战绩,先打几手吧")}</p>`;
    return;
  }
  const head = `<div class="weekly-row head">
      <span class="wk-rank">#</span>
      <span class="wk-name">${tt("玩家")}</span>
      <span class="wk-num">${tt("手数")}</span>
      <span class="wk-num">${tt("胜场")}</span>
      <span class="wk-net">${tt("盈亏")}</span>
    </div>`;
  const body = rows.map((r) => {
    const net = Number(r.net) || 0;
    const cls = net > 0 ? "up" : net < 0 ? "down" : "";
    const medal = r.rank <= 3 ? ` m${r.rank}` : "";
    return `<div class="weekly-row${medal}">
      <span class="wk-rank">${r.rank}</span>
      <span class="wk-name">${escapeHtml(r.name)}</span>
      <span class="wk-num">${r.hands}</span>
      <span class="wk-num">${r.wins}</span>
      <span class="wk-net ${cls}">${fmtNet(net)}</span>
    </div>`;
  }).join("");
  list.innerHTML = head + body;
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function load() {
  const list = $("#weeklyList");
  if (!list) return;
  const my = ++seq;
  list.innerHTML = `<p class="weekly-empty">${tt("加载中…")}</p>`;
  try {
    const r = await fetch(`${BASE_PATH}api/weekly?week=${week}&limit=20`,
      { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    if (my !== seq) return;
    render(d);
  } catch (e) {
    if (my !== seq) return;
    list.innerHTML = `<p class="weekly-empty">${tt("周榜暂时不可用")}</p>`;
  }
}
