/* 大底池庆祝:底池严格大于阈值时,服务端每手广播一次 {t:"rocket"}。
   客户端按设置播放火箭 / 火山 / 地震 / 海啸 / 黑洞特效与对应音效;
   特效层 pointer-events: none,不挡点击;支持 prefers-reduced-motion。 */
import { $ } from "../core/dom.js";
import { tt, loc } from "../core/i18n.js";
import { playBigPotSound } from "../core/sfx.js";
import { BASE_PATH } from "../core/env.js";
import { tsec } from "../core/timing.js";
import { potFxOn, potFxStyle } from "../core/fx.js";
/* 资源前缀:经 Flask 访问时挂在 /game/ 下 */
const A = (rel) => BASE_PATH + rel;

let played = new Set();      // 已放过的 hand_id,避免刷新/重连重复放
let lastShow = 0;
const minGapMs = () => tsec("interaction", "rocket_min_gap_ms", 5000);
const showMs = () => tsec("interaction", "rocket_show_ms", 5200);
const STYLE_MS = { volcano: 4600, earthquake: 4400, tsunami: 4800, blackhole: 4800 };
const SHAKE_CLASS = {
  rocket: "rocket-shake",
  volcano: "bfx-shake",
  earthquake: "bfx-quake-shake",
  tsunami: "bfx-shake",
  blackhole: "bfx-shake-soft",
};

function reduceMotion() {
  return !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function fmtPot(pot) {
  return Number(pot || 0).toLocaleString("en-US");
}

function caption(ev) {
  const limit = Number(ev.threshold || 10000);
  return tt(`底池突破 ${fmtPot(limit)}!`);
}

function rand(a, b) { return a + Math.random() * (b - a); }

function smoke(layer, n) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    const p = document.createElement("span");
    p.className = "rk-smoke";
    p.style.setProperty("--i", String(i));
    p.style.setProperty("--r", (Math.random() * 40 - 20).toFixed(1));
    frag.appendChild(p);
  }
  layer.appendChild(frag);
}

function buildRocket(layer, slow) {
  const rocket = document.createElement("div");
  rocket.className = "rk-rocket";
  rocket.innerHTML =
    '<span class="rk-flame"><img src="' + A("rocket/flame.svg") + '" alt="" draggable="false"></span>' +
    '<img class="rk-body" src="' + A("rocket/rocket.svg") + '" alt="" draggable="false">';
  const flash = document.createElement("div");
  flash.className = "rk-flash";
  layer.appendChild(flash);
  layer.appendChild(rocket);
  smoke(layer, slow ? 5 : 22);
  const stageEl = $("#tableStage");
  if (stageEl) {
    const sr = stageEl.getBoundingClientRect();
    rocket.style.setProperty("--rk-tx", `${Math.round(sr.width * 0.66)}px`);
    rocket.style.setProperty("--rk-ty", `${Math.round(-sr.height * 0.82)}px`);
  }
}

function buildVolcano(layer, slow) {
  const wrap = document.createElement("div");
  wrap.className = "bfx-volcano";
  wrap.innerHTML =
    '<span class="bfx-v-glow"></span>' +
    '<span class="bfx-v-cone"></span>' +
    '<span class="bfx-v-plume p1"></span>' +
    '<span class="bfx-v-plume p2"></span>' +
    '<span class="bfx-v-ash"></span>';
  const n = slow ? 8 : 34;
  for (let i = 0; i < n; i++) {
    const s = document.createElement("span");
    s.className = "bfx-ember";
    s.style.setProperty("--x", (rand(-18, 18)).toFixed(1) + "vw");
    s.style.setProperty("--d", rand(0, 0.9).toFixed(2) + "s");
    s.style.setProperty("--s", rand(0.55, 1.35).toFixed(2));
    s.style.setProperty("--dur", rand(1.5, 3.0).toFixed(2) + "s");
    wrap.appendChild(s);
  }
  layer.appendChild(wrap);
}

function buildEarthquake(layer, slow) {
  const wrap = document.createElement("div");
  wrap.className = "bfx-quake";
  const cracks =
    '<svg class="bfx-cracks" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">' +
    '<path d="M500 320 L430 250 L460 200 L370 150 L395 90 L310 30"/>' +
    '<path d="M500 320 L590 260 L560 195 L665 148 L640 82 L735 24"/>' +
    '<path d="M500 320 L430 392 L452 452 L360 505 L382 590"/>' +
    '<path d="M500 320 L585 390 L558 458 L660 512 L642 595"/>' +
    '<path d="M430 250 L320 236 L248 178 L152 190"/>' +
    '<path d="M590 260 L700 235 L760 168 L860 176"/>' +
    '<path d="M430 392 L306 404 L242 470 L128 492"/>' +
    '<path d="M585 390 L708 402 L766 468 L886 486"/>' +
    '<path d="M500 320 L470 190 L505 120 L468 40"/>' +
    '<path d="M500 320 L520 460 L492 535 L510 600"/>' +
    "</svg>" +
    '<span class="bfx-q-ring r1"></span><span class="bfx-q-ring r2"></span>' +
    '<span class="bfx-q-glow"></span>';
  wrap.innerHTML = cracks;
  const dust = slow ? 6 : 26;
  for (let i = 0; i < dust; i++) {
    const d = document.createElement("span");
    d.className = "bfx-q-dust";
    d.style.setProperty("--x", rand(0, 100).toFixed(1) + "%");
    d.style.setProperty("--d", rand(0, 1.2).toFixed(2) + "s");
    d.style.setProperty("--s", rand(0.6, 1.8).toFixed(2));
    d.style.setProperty("--dr", rand(1.2, 2.6).toFixed(2) + "s");
    wrap.appendChild(d);
  }
  layer.appendChild(wrap);
}

function buildTsunami(layer, slow) {
  const wrap = document.createElement("div");
  wrap.className = "bfx-tsunami";
  wrap.innerHTML =
    '<span class="bfx-tsu-haze"></span>' +
    '<span class="bfx-wave w1"></span>' +
    '<span class="bfx-wave w2"></span>' +
    '<span class="bfx-wave w3"></span>' +
    '<span class="bfx-foam f1"></span>' +
    '<span class="bfx-foam f2"></span>';
  const n = slow ? 8 : 28;
  for (let i = 0; i < n; i++) {
    const b = document.createElement("span");
    b.className = "bfx-spray";
    b.style.setProperty("--x", rand(2, 98).toFixed(1) + "%");
    b.style.setProperty("--y", rand(35, 95).toFixed(1) + "%");
    b.style.setProperty("--d", rand(0.1, 1.3).toFixed(2) + "s");
    b.style.setProperty("--s", rand(0.6, 1.6).toFixed(2));
    b.style.setProperty("--dur", rand(1.1, 2.2).toFixed(2) + "s");
    wrap.appendChild(b);
  }
  layer.appendChild(wrap);
}

function buildBlackhole(layer, slow) {
  const wrap = document.createElement("div");
  wrap.className = "bfx-blackhole";
  wrap.innerHTML =
    '<span class="bfx-bh-vignette"></span>' +
    '<span class="bfx-bh-glow"></span>' +
    '<span class="bfx-bh-lens"></span>' +
    '<span class="bfx-bh-disk d1"></span>' +
    '<span class="bfx-bh-disk d2"></span>' +
    '<span class="bfx-bh-core"></span>';
  const n = slow ? 8 : 32;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    p.className = "bfx-bh-p";
    p.style.setProperty("--a", rand(0, 360).toFixed(1) + "deg");
    p.style.setProperty("--r", rand(34, 46).toFixed(1) + "vmin");
    p.style.setProperty("--d", rand(0, 1.4).toFixed(2) + "s");
    p.style.setProperty("--dur", rand(1.5, 2.8).toFixed(2) + "s");
    p.style.setProperty("--s", rand(0.6, 1.6).toFixed(2));
    wrap.appendChild(p);
  }
  layer.appendChild(wrap);
}

export function playRocket(ev) {
  if (!ev || !potFxOn()) return;
  const key = String(ev.hand_id || ev.ts || "");
  if (key && played.has(key)) return;
  if (Date.now() - lastShow < minGapMs()) return;
  played.add(key);
  if (played.size > 100) played = new Set(Array.from(played).slice(-50));
  lastShow = Date.now();

  const layer = $("#rocketLayer");
  if (!layer) return;
  const style = potFxStyle() || "rocket";
  const slow = reduceMotion();
  layer.innerHTML = "";
  layer.hidden = false;
  layer.dataset.fx = style;
  layer.className = "rocket-layer" + (slow ? " still" : "");

  if (style === "volcano") buildVolcano(layer, slow);
  else if (style === "earthquake") buildEarthquake(layer, slow);
  else if (style === "tsunami") buildTsunami(layer, slow);
  else if (style === "blackhole") buildBlackhole(layer, slow);
  else buildRocket(layer, slow);

  const cap = document.createElement("div");
  cap.className = "rk-caption";
  cap.textContent = caption(ev);
  cap.dataset.pot = String(Number(ev.pot || 0));
  layer.appendChild(cap);
  loc(layer);

  playBigPotSound(style === "rocket" ? "rocket" : style);
  const stage = $("#tableStage");
  const shakeCls = SHAKE_CLASS[style] || "rocket-shake";
  if (stage && !slow) {
    stage.classList.remove("rocket-shake", "bfx-shake", "bfx-quake-shake", "bfx-shake-soft");
    void stage.offsetWidth;
    stage.classList.add(shakeCls);
  }
  const baseLife = style === "rocket" ? showMs() : (STYLE_MS[style] || 4600);
  const life = slow ? tsec("interaction", "rocket_show_reduced_ms", 2200) : baseLife;
  clearTimeout(layer._t);
  layer._t = setTimeout(() => {
    layer.classList.add("out");
    clearTimeout(layer._t2);
    layer._t2 = setTimeout(() => {
      layer.classList.remove("out");
      layer.classList.remove("still");
      delete layer.dataset.fx;
      layer.hidden = true;
      layer.innerHTML = "";
      if (stage) {
        stage.classList.remove("rocket-shake", "bfx-shake", "bfx-quake-shake", "bfx-shake-soft");
      }
    }, tsec("interaction", "rocket_fade_ms", 420));
  }, life);
}

export function initRocket() {
  const layer = $("#rocketLayer");
  if (layer) layer.hidden = true;
}
