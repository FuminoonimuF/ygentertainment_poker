/* 底池火箭庆祝:底池严格大于 20000 时,服务端每手广播一次 {t:"rocket"}。
   火箭从画面左下升到右上,带烟雾与「底池突破 20,000!」提示;
   特效层 pointer-events: none,不挡点击;支持 prefers-reduced-motion。
*/
import { $ } from "../core/dom.js";
import { tt, loc } from "../core/i18n.js";
import { playSfx } from "../core/sfx.js";
import { BASE_PATH } from "../core/env.js";
import { tsec } from "../core/timing.js";
import { potFxOn } from "../core/fx.js";
/* 资源前缀:经 Flask 访问时挂在 /game/ 下 */
const A = (rel) => BASE_PATH + rel;

let played = new Set();      // 已放过的 hand_id,避免刷新/重连重复放
let lastShow = 0;
const minGapMs = () => tsec("interaction", "rocket_min_gap_ms", 5000);
const showMs = () => tsec("interaction", "rocket_show_ms", 5200);

function reduceMotion() {
  return !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function fmtPot(pot) {
  return Number(pot || 0).toLocaleString("en-US");
}

function caption(ev) {
  // 文案按规则阈值展示(交接要求「底池突破 20,000!」);实际底池放在 data-pot 上备查
  const limit = Number(ev.threshold || 10000);
  return tt(`底池突破 ${fmtPot(limit)}!`);
}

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
  const slow = reduceMotion();
  layer.innerHTML = "";
  layer.hidden = false;
  layer.classList.toggle("still", slow);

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

  // 飞行距离按牌桌实际尺寸计算:竖屏用 vh 会飞出画面
  const stageEl = $("#tableStage");
  if (stageEl) {
    const sr = stageEl.getBoundingClientRect();
    rocket.style.setProperty("--rk-tx", `${Math.round(sr.width * 0.66)}px`);
    rocket.style.setProperty("--rk-ty", `${-Math.round(sr.height * 0.82)}px`);
  }

  const cap = document.createElement("div");
  cap.className = "rk-caption";
  cap.textContent = caption(ev);
  cap.dataset.pot = String(Number(ev.pot || 0));
  layer.appendChild(cap);
  loc(layer);

  playSfx("rocket-launch", 60, 0.75);
  // 震屏与音效同步,特效结束时移除
  const stage = $("#tableStage");
  if (stage && !slow) {
    stage.classList.remove("rocket-shake");
    void stage.offsetWidth;
    stage.classList.add("rocket-shake");
  }
  const life = slow ? tsec("interaction", "rocket_show_reduced_ms", 2200) : showMs();
  clearTimeout(layer._t);
  layer._t = setTimeout(() => {
    layer.classList.add("out");
    clearTimeout(layer._t2);
    layer._t2 = setTimeout(() => {
      layer.classList.remove("out");
      layer.hidden = true;
      layer.innerHTML = "";
      if (stage) stage.classList.remove("rocket-shake");
    }, tsec("interaction", "rocket_fade_ms", 420));
  }, life);
}

export function initRocket() {
  const layer = $("#rocketLayer");
  if (layer) layer.hidden = true;
}
