/* 周排行榜:按钮位置 + 弹窗表格 */
import { $ } from "../core/dom.js";
import { BASE_PATH } from "../core/env.js";
import { tt } from "../core/i18n.js";
import { rt } from "../state/rt.js";

let week = "cur";
let seq = 0;

export function initWeekly() {
  const btn = $("#weeklyBtn");
  if (btn) btn.addEventListener("click", openWeekly);
  const entry = $("#openWeeklyBtn");
  if (entry) {
    entry.addEventListener("click", () => {
      // 从设置里打开时,先收起设置,避免两层弹窗叠着
      const admin = $("#adminMask");
      if (admin) admin.hidden = true;
      openWeekly();
    });
  }
  if (!btn && !entry) return;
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
  loadPref();
}

/* 「我的称号是否展示」:只在牌桌里有自己座位时可用 */
function myName() {
  const st = rt.STATE;
  const me = (st && st.seats || []).find((s) => s.is_me);
  return me ? me.name : "";
}

async function loadPref() {
  const box = $("#weeklyPref");
  const input = $("#weeklyPrefBox");
  const name = myName();
  if (!box || !input) return;
  if (!name) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  try {
    const r = await fetch(`${BASE_PATH}api/title_pref?name=${encodeURIComponent(name)}`,
      { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    input.checked = !!d.show;
  } catch (e) {
    input.checked = true;
  }
  input.onchange = async () => {
    try {
      await fetch(`${BASE_PATH}api/title_pref`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ name, show: input.checked }),
      });
    } catch (e) {
      input.checked = !input.checked;
    }
  };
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
  renderTitles(d);
  const rows = d.rows || [];
  const titleCounts = {};
  for (const t of d.titles || []) {
    titleCounts[`${t.title}|${t.name}`] = t.won_times || 1;
  }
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
    const badges = (r.titles || []).map((t) => {
      const n = titleCounts[`${t}|${r.name}`] || 1;
      return `<span class="wk-badge">${escapeHtml(t)} ×${n}</span>`;
    }).join("");
    return `<div class="weekly-row${medal}">
      <span class="wk-rank">${r.rank}</span>
      <span class="wk-name"><b class="wk-nick">${escapeHtml(r.name)}</b>${badges}</span>
      <span class="wk-num">${r.hands}</span>
      <span class="wk-num">${r.wins}</span>
      <span class="wk-net ${cls}">${fmtNet(net)}</span>
    </div>`;
  }).join("");
  list.innerHTML = head + body;
}

/* 称号:本周看上周结算结果,上周则把称号挂到对应行上 */
function renderTitles(d) {
  const box = $("#weeklyTitles");
  if (!box) return;
  const list = d.titles || [];
  if (!list.length) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  const head = d.current ? tt("上周称号") : tt("本周称号");
  box.innerHTML = `<span class="weekly-titles-label">${head}</span>` +
    list.map((t) => `<span class="wk-chip" title="${escapeHtml(t.detail)}">` +
      `${escapeHtml(t.name)} · ${escapeHtml(t.title)} ×${t.won_times || 1}</span>`).join("");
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
