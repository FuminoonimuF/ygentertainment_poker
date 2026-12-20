/* 道具互动:选道具 → 投给目标 → 服务端广播 → 全桌播放飞行/命中动画。
   - 入口:牌桌右上角「互动」;玩家资料卡底部「互动」会直接锁定该玩家为目标
   - 目标已锁定(资料卡进入 / 已点过座位)时,点道具立即投出,不用再选一次玩家
   - 选择栏在底部操作栏内,不遮挡公共牌;支持 ×、Esc、点空白收起
   - 额度:每人开局 0 个,每手赢最多筹码的玩家 +1,整轮累积;服务端权威
*/
import { $, toast } from "../../core/dom.js";
import { tt, loc } from "../../core/i18n.js";
import { playSfx } from "../../core/sfx.js";
import { rt } from "../../state/rt.js";
import { send } from "../../net/ws.js";
import { seatEls } from "./seats.js";
/* 资源前缀:经 Flask 访问时页面在 /game/,素材也要挂在 /game/ 下 */
import { BASE_PATH } from "../../core/env.js";
import { tsec } from "../../core/timing.js";
const A = (rel) => BASE_PATH + rel;

/* 与服务端 interactions.THROW_ITEMS 对应;真实列表以 state.throw_items 为准 */
const ITEMS = [
  { id: "tomato", icon: A("throw/tomato.svg"), name: "番茄" },
  { id: "egg", icon: A("throw/egg.svg"), name: "鸡蛋" },
  { id: "slipper", icon: A("throw/slipper.svg"), name: "拖鞋" },
  { id: "water", icon: A("throw/water.svg"), name: "泼水" },
  { id: "poop", icon: A("throw/poop.svg"), name: "便便" },
  { id: "cappuccino", icon: A("throw/cappuccino.svg"), name: "卡布奇诺" },
];
const FALLBACK_ITEMS = ITEMS.map((i) => i.id);
const cooldownMs = () => tsec("interaction", "throw_cooldown_seconds", 1.5) * 1000;

let active = false;              // 选择栏是否展开
let item = "tomato";             // 当前选中的道具
let targetPid = null;            // 已锁定的目标(资料卡进入 / 点过座位)
let lastSentAt = 0;              // 最近一次发出的投掷时间(冷却用)
let played = new Set();          // 已播放过的投掷 key,去重(同一条事件可能重放)
let flightSeq = 0;

export function isThrowActive() { return active; }

function itemsOf(st) {
  const ids = (st && st.throw_items) || FALLBACK_ITEMS;
  return ids.map((id) => ITEMS.find((i) => i.id === id) || { id, icon: A(`throw/${id}.svg`) });
}

function iconOf(id) {
  const found = ITEMS.find((i) => i.id === id);
  return found ? found.icon : A(`throw/${id}.svg`);
}

function itemName(id) {
  const found = ITEMS.find((i) => i.id === id);
  return found ? found.name : id;
}

function creditsOf(st) {
  const n = st && st.throw_credits;
  return Number.isFinite(Number(n)) ? Math.max(0, Number(n)) : 0;
}

function seatName(pid) {
  const s = ((rt.STATE && rt.STATE.seats) || []).find((x) => x.pid === pid);
  return s ? s.name : "";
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

  const credits = creditsOf(st);
  const target = targetPid && seatName(targetPid);
  const hint = $("#throwHint");
  if (!credits) {
    hint.textContent = tt("没有道具了:赢下最大底池可获得");
  } else if (target) {
    hint.textContent = tt(`点道具扔给 ${target}`);
  } else {
    hint.textContent = tt("选道具后点玩家头像");
  }
  $("#throwBar").classList.toggle("pick", !!target);
  $("#throwBar").classList.toggle("no-credit", !credits);
  const chip = $("#throwTarget");
  if (chip) {
    chip.hidden = !target;
    chip.textContent = target ? `→ ${target} ×` : "";
    chip.title = tt("点击取消目标");
  }
  const cnt = $("#throwCredits");
  if (cnt) {
    cnt.textContent = `×${credits}`;
    cnt.classList.toggle("zero", !credits);
  }
  syncCooldown();
}

function syncCooldown() {
  const left = Math.max(0, cooldownMs() - (Date.now() - lastSentAt));
  const btn = $("#throwBtn");
  document.querySelectorAll(".throw-item").forEach((b) => {
    b.classList.toggle("cooling", left > 0);
  });
  if (btn) btn.classList.toggle("cooling", left > 0);
  return left;
}

/* 按钮上的额度角标(牌桌收起时也看得到) */
function renderBadge(st) {
  const btn = $("#throwBtn");
  if (!btn) return;
  let badge = btn.querySelector(".throw-badge");
  const credits = creditsOf(st);
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "throw-badge";
    btn.appendChild(badge);
  }
  badge.textContent = String(credits);
  badge.classList.toggle("zero", !credits);
  btn.classList.toggle("no-credit", !credits);
  btn.title = credits
    ? tt(`互动(剩余 ${credits} 个)`)
    : tt("互动:赢下最大底池可获得道具");
}

/* opts.targetPid: 直接锁定目标(资料卡入口用) */
export function openThrow(opts) {
  if (!rt.STATE) return;
  active = true;
  const o = typeof opts === "object" && opts ? opts : {};
  if (o.targetPid != null) targetPid = Number(o.targetPid);
  $("#throwWrap").hidden = false;
  $("#tableStage").classList.add("picking");
  renderBar(rt.STATE);
  loc($("#throwWrap"));
  setTimeout(syncCooldown, cooldownMs() + tsec("interaction", "throw_cooldown_extra_ms", 30));
}

export function closeThrow() {
  active = false;
  targetPid = null;
  const wrap = $("#throwWrap");
  if (wrap) wrap.hidden = true;
  const stage = $("#tableStage");
  if (stage) stage.classList.remove("picking");
  document.querySelectorAll(".seat").forEach((el) => el.classList.remove("throw-target"));
  return null;
}

function toggleThrow() {
  if (active) closeThrow();
  else openThrow();
}

/* 真正发出一条投掷 */
function throwTo(pid) {
  const st = rt.STATE;
  if (!st || !pid) return false;
  if (!creditsOf(st)) {
    toast("没有道具了:赢下最大底池可获得");
    return false;
  }
  if (pid === st.you) {
    toast("不能扔自己");
    return false;
  }
  const left = syncCooldown();
  if (left > 0) {
    toast(`投掷太快了,请稍候 ${(left / 1000).toFixed(1)}s`);
    return false;
  }
  if (!send({ t: "throw", item, to: pid })) return false;
  lastSentAt = Date.now();
  st.throw_credits = Math.max(0, creditsOf(st) - 1);   // 乐观扣减,服务端事件会再校准
  renderBadge(st);
  closeThrow();
  renderBadge(rt.STATE);
  setTimeout(syncCooldown, cooldownMs() + tsec("interaction", "throw_cooldown_extra_ms", 30));
  return true;
}

/* 点玩家头像:选择栏展开时投掷,平时打开资料卡 */
export function handleSeatPick(seatEl, openProfile) {
  if (!active) {
    if (openProfile) openProfile();
    return;
  }
  const st = rt.STATE;
  if (!st || !seatEl) return;
  const pid = Number(seatEl.dataset.pid);
  targetPid = pid;
  throwTo(pid);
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
  const dur = reduceMotion()
    ? tsec("interaction", "throw_flight_reduced_ms", 120)
    : tsec("interaction", "throw_flight_ms", 460);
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
    setTimeout(() => spl.remove(), tsec("interaction", "throw_splash_remove_ms", 900));
  }
  const s = ((rt.STATE && rt.STATE.seats) || []).find((x) => x.pid === ev.to);
  const el = s && seatEls.get(s.seat);
  if (el) {
    el.classList.remove("thrown");
    void el.offsetWidth;
    el.classList.add("thrown");
    setTimeout(() => el.classList.remove("thrown"), tsec("interaction", "throw_shake_ms", 700));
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
  // 自己投出的事件带回剩余额度,以此校准服务端权威值
  if (ev.from === (rt.STATE && rt.STATE.you) && ev.credits != null && rt.STATE) {
    rt.STATE.throw_credits = Number(ev.credits);
    renderBadge(rt.STATE);
    if (active) renderBar(rt.STATE);
  }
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
    if (e.target.closest("#throwTarget")) {
      targetPid = null;
      if (rt.STATE) renderBar(rt.STATE);
      return;
    }
    const b = e.target.closest(".throw-item");
    if (!b) return;
    item = b.dataset.item;
    boxSelect(item);
    // 已锁定目标:点道具直接投出,不用再点一次玩家
    if (targetPid) { throwTo(targetPid); return; }
    setTimeout(syncCooldown, cooldownMs() + tsec("interaction", "throw_cooldown_extra_ms", 30));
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

function boxSelect(id) {
  document.querySelectorAll(".throw-item").forEach((x) => {
    const on = x.dataset.item === id;
    x.classList.toggle("on", on);
    x.setAttribute("aria-checked", String(on));
  });
}

/* 每次 state 渲染时刷新选择栏与按钮角标 */
export function renderThrow(st) {
  if (!st) return;
  renderBadge(st);
  if (!active) return;
  renderBar(st);
}
