/* 道具互动:选择道具 → 点玩家头像 → 服务端广播 → 全桌播放飞行/命中动画。
   - 入口:牌桌右上角「🎯 互动」与玩家资料卡底部
   - 选择栏在底部操作栏内,不遮挡公共牌;支持 ×、Esc、点空白收起
   - 服务端权威:白名单/目标/1.5 秒冷却由 game/interactions.py 校验,
     本模块只用冷却做按钮态提示,收到 {t:"throw"} 事件后播放动画
*/
import { $, toast } from "../../core/dom.js";
import { tt, loc } from "../../core/i18n.js";
import { playSfx } from "../../core/sfx.js";
import { rt } from "../../state/rt.js";
import { send } from "../../net/ws.js";
import { seatEls } from "./seats.js";
/* 资源前缀:经 Flask 访问时页面在 /game/,素材也要挂在 /game/ 下 */
import { BASE_PATH } from "../../core/env.js";
const A = (rel) => BASE_PATH + rel;

const ITEMS = [
  { id: "tomato", icon: A("throw/tomato.svg") },
  { id: "poop", icon: A("throw/poop.svg") },
  { id: "cappuccino", icon: A("throw/cappuccino.svg") },
];
const FALLBACK_ITEMS = ITEMS.map((i) => i.id);
const COOLDOWN_MS = 1500;

let active = false;              // 选择栏是否展开
let item = "tomato";             // 当前选中的道具
let lastSentAt = 0;              // 最近一次发出的投掷时间(冷却用)
let played = new Set();          // 已播放过的投掷 key,去重(同一条事件可能重放)
let flightSeq = 0;
let onPickCb = null;             // 资料卡入口打开选择栏后的回调(用于关掉弹窗)

export function isThrowActive() { return active; }

function itemsOf(st) {
  const ids = (st && st.throw_items) || FALLBACK_ITEMS;
  return ids.map((id) => ITEMS.find((i) => i.id === id) || { id, icon: `throw/${id}.svg` });
}

function iconOf(id) {
  const found = ITEMS.find((i) => i.id === id);
  return found ? found.icon : A(`throw/${id}.svg`);
}

/* ---------------- 选择栏 ---------------- */
function renderBar(st) {
  const wrap = $("#throwWrap");
  if (!wrap) return;
  const list = itemsOf(st);
  const box = $("#throwItems");
  const sig = list.map((i) => i.id).join(",");
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.innerHTML = list.map((i) =>
      `<button type="button" class="throw-item" data-item="${i.id}" role="radio" ` +
      `aria-checked="${i.id === item}" title="${tt(itemName(i.id))}">` +
      `<img src="${i.icon}" alt="" draggable="false"></button>`).join("");
    loc(box);
  }
  // 切换道具只改类名,避免每次 state 回包都重建按钮(冷却高亮不闪)
  box.querySelectorAll(".throw-item").forEach((b) => {
    const on = b.dataset.item === item;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
  const pend = pendingCount();
  $("#throwBar").classList.toggle("pick", pend > 0);
  $("#throwHint").textContent = pend > 0
    ? tt("点玩家头像投掷")
    : tt("先选道具,再点玩家头像");
  syncCooldown();
}

function pendingCount() {
  return rt.STATE ? (rt.STATE.seats || []).filter((s) => !s.is_me).length : 0;
}

function itemName(id) {
  if (id === "tomato") return "番茄";
  if (id === "poop") return "便便";
  if (id === "cappuccino") return "卡布奇诺";
  return id;
}

function syncCooldown() {
  const left = Math.max(0, COOLDOWN_MS - (Date.now() - lastSentAt));
  const btn = $("#throwBtn");
  document.querySelectorAll(".throw-item").forEach((b) => {
    b.classList.toggle("cooling", left > 0);
  });
  if (btn) btn.classList.toggle("cooling", left > 0);
  return left;
}

export function openThrow(picked) {
  if (!rt.STATE) return;
  active = true;
  onPickCb = typeof picked === "function" ? picked : null;
  $("#throwWrap").hidden = false;
  $("#tableStage").classList.add("picking");
  renderBar(rt.STATE);
  loc($("#throwWrap"));
  setTimeout(syncCooldown, COOLDOWN_MS + 30);
}

export function closeThrow() {
  active = false;
  const cb = onPickCb;
  onPickCb = null;
  const wrap = $("#throwWrap");
  if (wrap) wrap.hidden = true;
  const stage = $("#tableStage");
  if (stage) stage.classList.remove("picking");
  document.querySelectorAll(".seat").forEach((el) => el.classList.remove("throw-target"));
  return cb;
}

function toggleThrow() {
  if (active) closeThrow();
  else openThrow();
}

/* 点玩家头像:在选择栏展开时投掷,平时打开资料卡 */
export function handleSeatPick(seatEl, openProfile) {
  if (!active) {
    if (openProfile) openProfile();
    return;
  }
  const st = rt.STATE;
  if (!st || !seatEl) return;
  const pid = Number(seatEl.dataset.pid);
  if (pid === st.you) {
    toast("不能扔自己");
    return;
  }
  const left = syncCooldown();
  if (left > 0) {
    toast(`投掷太快了,请稍候 ${(left / 1000).toFixed(1)}s`);
    return;
  }
  if (!send({ t: "throw", item, to: pid })) return;
  lastSentAt = Date.now();
  closeThrow();
  syncCooldown();
  // 收起后「互动」按钮上显示冷却;冷却结束再刷新一次按钮态
  setTimeout(syncCooldown, COOLDOWN_MS + 30);
}

/* ---------------- 动画 ---------------- */
function stageRect() {
  const el = $("#tableStage");
  return el ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
}

function seatCenter(pid) {
  const st = rt.STATE;
  const s = ((st && st.seats) || []).find((x) => x.pid === pid);
  const el = s && seatEls.get(s.seat);
  const host = $("#seats");
  if (!el || !host) return null;
  const r = el.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  return { x: r.left + r.width / 2 - h.left, y: r.top + r.height / 2 - h.top };
}

function reduceMotion() {
  return !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/* 从画面左下角飞向目标座位;只改 transform/opacity,不触发重排 */
function playFlight(ev) {
  const target = seatCenter(ev.to);
  if (!target) return;
  const layer = $("#fxLayer");
  if (!layer) return;
  const sender = ev.from === (rt.STATE && rt.STATE.you)
    ? seatCenter(ev.from) : null;
  const start = sender
    ? { x: sender.x, y: sender.y + 34 }
    : { x: stageRect().width * 0.12, y: -60 };
  const n = ++flightSeq;
  const fly = document.createElement("div");
  fly.className = `throw-fly t-${ev.item} n${n & 1}`;
  fly.style.left = target.x + "px";
  fly.style.top = target.y + "px";
  fly.style.setProperty("--dx", `${start.x - target.x}px`);
  fly.style.setProperty("--dy", `${start.y - target.y}px`);
  fly.innerHTML = `<img src="${iconOf(ev.item)}" alt="" draggable="false">`;
  layer.appendChild(fly);
  const dur = reduceMotion() ? 120 : 460;
  setTimeout(() => {
    fly.remove();
    hit(ev, target);
  }, dur);
  setTimeout(() => loc(layer), 0);
}

function hit(ev, pos) {
  const layer = $("#fxLayer");
  if (!layer) return;
  playSfx(`throw-${ev.item}`, 0);
  if (!reduceMotion()) {
    const spl = document.createElement("div");
    spl.className = `throw-splash t-${ev.item}`;
    spl.style.left = pos.x + "px";
    spl.style.top = pos.y + "px";
    spl.innerHTML = `<img src="${A("throw/splash-" + ev.item + ".svg")}" alt="" draggable="false">`;
    layer.appendChild(spl);
    setTimeout(() => spl.remove(), 900);
  }
  const s = ((rt.STATE && rt.STATE.seats) || []).find((x) => x.pid === ev.to);
  const el = s && seatEls.get(s.seat);
  if (el) {
    el.classList.remove("thrown");
    void el.offsetWidth;
    el.classList.add("thrown");
    setTimeout(() => el.classList.remove("thrown"), 700);
  }
}

/* 播放一条投掷事件;同一条只播一次 */
export function playThrow(ev, opts) {
  if (!ev || !ev.item) return;
  const key = ev.seq ? `${ev.from}:${ev.seq}` : `${ev.from}:${ev.ts}:${ev.to}`;
  if (played.has(key)) return;
  played.add(key);
  if (played.size > 200) played = new Set(Array.from(played).slice(-100));
  const opt = opts || {};
  if (!opt.silentWhoosh) playSfx("throw-whoosh", 0, 0.45);
  playFlight(ev);
}

/* ---------------- 接线 ---------------- */
export function initThrow() {
  const btn = $("#throwBtn");
  if (btn) btn.onclick = toggleThrow;
  const wrap = $("#throwWrap");
  if (!wrap) return;
  wrap.addEventListener("click", (e) => {
    if (e.target.closest(".throw-cancel")) { closeThrow(); return; }
    const b = e.target.closest(".throw-item");
    if (!b) return;
    item = b.dataset.item;
    wrap.querySelectorAll(".throw-item").forEach((x) => {
      const on = x.dataset.item === item;
      x.classList.toggle("on", on);
      x.setAttribute("aria-checked", String(on));
    });
    setTimeout(syncCooldown, COOLDOWN_MS + 30);
  });
  // 点舞台空白处收起(选择栏本身与座位不算空白)
  $("#tableStage").addEventListener("click", (e) => {
    if (!active) return;
    if (e.target.closest("#throwWrap, .seat")) return;
    closeThrow();
  });
  // Esc 收起
  window.addEventListener("keydown", (e) => {
    if (active && (e.key === "Escape" || e.key === "Esc")) {
      e.stopPropagation();
      closeThrow();
    }
  }, true);
}

/* 每次 state 渲染时刷新选择栏(道具列表/冷却提示) */
export function renderThrow(st) {
  if (!active) return;
  renderBar(st);
}
