/* 娱乐层:连胜火焰、底池筹码飞向赢家、Bad Beat 特效、战绩分享图。
   - 服务端事件:{t:"streak"} / {t:"badbeat"}
   - 筹码飞行与结算展示由 state.result 驱动
   - 分享图用 canvas 在本机绘制:手机优先系统分享(可发微信),否则下载/长按保存
*/
import { $, toast } from "../core/dom.js";
import { tt } from "../core/i18n.js";
import { parseCard, cardLabel } from "../core/cards.js";
import { playSfx } from "../core/sfx.js";
import { rt } from "../state/rt.js";
import { potFxOn, streakFxOn } from "../core/fx.js";
import { seatEls } from "./table/seats.js";
import { boardsRevealing } from "./table/board.js";

let streakTimer = null;
const streakTags = new Map();     // pid -> 常驻「火热手感」标签
let flyKey = "";
let bbTimer = null;
let shareCanvas = null;
let shareBlob = null;

function reduceMotion() {
  return !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function seatPos(pid) {
  const st = rt.STATE;
  const s = ((st && st.seats) || []).find((x) => x.pid === pid);
  const el = s && seatEls.get(s.seat);
  if (!el) return null;
  return { left: el.style.left, top: el.style.top, el };
}

function stageCenter() {
  const stage = $("#tableStage");
  const pot = $("#potLabel");
  if (!stage) return { x: 0, y: 0 };
  const sr = stage.getBoundingClientRect();
  if (!pot) return { x: sr.width / 2, y: sr.height / 2 };
  const pr = pot.getBoundingClientRect();
  return { x: pr.left + pr.width / 2 - sr.left, y: pr.top + pr.height / 2 - sr.top };
}

/* ---------------- 连胜:火焰环 + 侧边标签 ----------------
   火焰沿名牌四边燃烧(不向上升,不挡筹码);文字标签挂在名牌左右两侧。 */
const streakFx = new Map();      // pid -> { tag, canvas, ctx, boost, w, h, pad }

const FLAME_SVG =
  '<svg viewBox="0 0 16 20" aria-hidden="true">' +
  '<path d="M8 1c4 5 6 7 6 11a6 6 0 0 1-12 0c0-2 1-4 2.5-6 .3 1.6 1 2.6 2 3.2' +
  'C6.2 6.5 7 3.8 8 1z" fill="currentColor"/></svg>';

/* 每次获胜:给火焰环加一次"蹿高"的脉冲,并让名牌闪一下 */
let pendingStreaks = [];
let entHandKey = "";

function applyStreak(ev) {
  const fx = streakFx.get(ev.pid);
  if (fx) fx.boost = performance.now();
  const s = (rt.STATE.seats || []).find((x) => x.pid === ev.pid);
  const el = s && seatEls.get(s.seat);
  if (el && !reduceMotion()) {
    el.classList.remove("streak-hot");
    void el.offsetWidth;
    el.classList.add("streak-hot");
    setTimeout(() => el.classList.remove("streak-hot"), 1400);
  }
  playSfx("streak", 0, 0.6);
  // 「+N」只在牌局结束时露一下(2.6s),不再常驻
  showStreakTag(ev.pid, Number(ev.streak) || 3);
}

/* 跑马/结算揭晓完成前先挂起连胜事件,避免火焰与音效提前泄露结果 */
export function playStreak(ev) {
  if (!ev || !rt.STATE || !streakFxOn()) return;
  if (boardsRevealing(rt.STATE)) {
    pendingStreaks.push(ev);
    return;
  }
  applyStreak(ev);
}

function flushPendingStreaks(st) {
  if (!pendingStreaks.length || boardsRevealing(st)) return;
  const list = pendingStreaks;
  pendingStreaks = [];
  list.forEach(applyStreak);
}

/* 短暂显示「+N」:复用火焰环的跟随逻辑定位,2.6s 后淡出 */
function showStreakTag(pid, n) {
  const layer = $("#fxLayer");
  const s = (rt.STATE.seats || []).find((x) => x.pid === pid);
  const seatEl = s && seatEls.get(s.seat);
  if (!layer || !seatEl) return;
  let fx = streakFx.get(pid);
  if (!fx) {
    fx = { tag: null, canvas: null, ctx: null, boost: 0 };
    streakFx.set(pid, fx);
  }
  fx.seatEl = seatEl;
  if (!fx.tag) {
    const tag = document.createElement("div");
    tag.className = "streak-tag";
    tag.innerHTML = FLAME_SVG;
    tag.appendChild(document.createElement("span"));
    layer.appendChild(tag);
    fx.tag = tag;
  }
  const span = fx.tag.querySelector("span");
  const text = tt(`火热手感 +${n}`);
  if (span && span.textContent !== text) span.textContent = text;
  fx.tag.title = tt(`火热手感 ×${n}`);
  // 首帧先摆到位,避免出现在左上角再跳过去
  const plate = seatEl.querySelector(".pbox") || seatEl;
  layoutStreakTag(fx, plate);
  fx.tag.classList.remove("fade");
  requestAnimationFrame(() => { if (fx.tag) fx.tag.classList.add("show"); });
  clearTimeout(fx.tagTimer);
  fx.tagTimer = setTimeout(() => {
    const tag = fx.tag;
    fx.tag = null;
    if (!tag) return;
    tag.classList.remove("show");
    tag.classList.add("fade");
    setTimeout(() => tag.remove(), 340);
  }, 2600);
}

/* 标签自动换边:默认浮在名牌外侧上角,若会压到公共牌/底池就换到另一侧 */
function rectsOverlap(a, b, m = 2) {
  return !(a.right + m <= b.left || a.left - m >= b.right
    || a.bottom + m <= b.top || a.top - m >= b.bottom);
}

function layoutStreakTag(fx, plate) {
  const tag = fx.tag;
  const stage = $("#tableStage");
  if (!tag || !stage || !plate) return;
  const sr = stage.getBoundingClientRect();
  const pr = plate.getBoundingClientRect();
  const w = tag.offsetWidth || 90;
  const h = tag.offsetHeight || 18;
  // 只避开真实的牌与底池文字:公共牌容器含间距,比牌面大得多
  const obst = Array.from(document.querySelectorAll("#board .card"))
    .concat([$("#potLabel")].filter(Boolean))
    .map((el) => el.getBoundingClientRect());
  const topY = pr.top - 4 - h;
  const cands = [
    { left: pr.left, top: topY, cls: "tag-left" },
    { left: pr.right - w, top: topY, cls: "tag-right" },
    // 两侧都躲不开公共牌时,退到名牌内部顶部(短暂显示,不压牌面)
    { left: pr.left + 2, top: pr.top + 2, cls: "tag-inside" },
    { left: Math.max(pr.left + 2, pr.right - w - 2), top: pr.top + 2, cls: "tag-inside" },
  ];
  // 竖屏空间小,外侧容易压到牌:固定放名牌内部顶部
  const narrow = window.innerWidth <= 899 && window.innerHeight > window.innerWidth;
  let pick = cands[2];          // 外侧都躲不开时,退到名牌内部
  for (const c of (narrow ? [] : cands)) {
    const r = { left: c.left, right: c.left + w, top: c.top, bottom: c.top + h };
    if (!obst.some((o) => rectsOverlap(r, o))) { pick = c; break; }
  }
  tag.classList.toggle("tag-left", pick.cls === "tag-left");
  tag.classList.toggle("tag-right", pick.cls === "tag-right");
  tag.classList.toggle("tag-inside", pick.cls === "tag-inside");
  tag.style.left = (pick.left - sr.left) + "px";
  tag.style.top = (pick.top - sr.top) + "px";
}

function ensureRing(fx, layer, w, h) {
  if (fx.canvas) return;
  // 留足火舌长度 + 模糊的空间,同时保持紧凑不乱占牌桌
  const pad = 30;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.className = "streak-ring";
  canvas.width = Math.round((w + pad * 2) * dpr);
  canvas.height = Math.round((h + pad * 2) * dpr);
  canvas.style.width = w + pad * 2 + "px";
  canvas.style.height = h + pad * 2 + "px";
  layer.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  fx.canvas = canvas;
  fx.ctx = ctx;
  fx.pad = pad;
  fx.w = w;
  fx.h = h;
  fx.dpr = dpr;
  // 火星画在上层画布(牌面/手牌之上),火焰仍在手牌之下
  const fireLayer = $("#fxLayer") || layer;
  const sparks = document.createElement("canvas");
  sparks.className = "streak-sparks";
  sparks.width = canvas.width;
  sparks.height = canvas.height;
  sparks.style.width = canvas.style.width;
  sparks.style.height = canvas.style.height;
  fireLayer.appendChild(sparks);
  const sctx = sparks.getContext("2d");
  if (sctx) sctx.scale(dpr, dpr);
  fx.sparkCanvas = sparks;
  fx.sparkCtx = sctx;

  // 下一帧开始淡入,避免火焰和火星突然出现
  requestAnimationFrame(() => requestAnimationFrame(() => {
    canvas.classList.add("show");
    if (fx.sparkCanvas) fx.sparkCanvas.classList.add("show");
  }));

  const frame = (now) => {
    if (!fx.canvas) return;
    drawRing(fx, now);
    fx.raf = requestAnimationFrame(frame);
  };
  fx.raf = requestAnimationFrame(frame);
}

function resizeRing(fx, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (!fx.canvas || (fx.w === w && fx.h === h && fx.dpr === dpr)) return;
  fx.dpr = dpr;
  fx.w = w;
  fx.h = h;
  const cw = Math.round((w + fx.pad * 2) * dpr);
  const ch = Math.round((h + fx.pad * 2) * dpr);
  const sw = w + fx.pad * 2 + "px";
  const sh = h + fx.pad * 2 + "px";
  fx.canvas.width = cw; fx.canvas.height = ch;
  fx.canvas.style.width = sw; fx.canvas.style.height = sh;
  const ctx = fx.canvas.getContext("2d");
  if (ctx) {
    ctx.scale(dpr, dpr);
    fx.ctx = ctx;
  }
  if (fx.sparkCanvas) {
    fx.sparkCanvas.width = cw; fx.sparkCanvas.height = ch;
    fx.sparkCanvas.style.width = sw; fx.sparkCanvas.style.height = sh;
    const sctx = fx.sparkCanvas.getContext("2d");
    if (sctx) {
      sctx.scale(dpr, dpr);
      fx.sparkCtx = sctx;
    }
  }
}

/* 一条火舌:底部圆润、向上收成尖并带一点卷曲(卡通火苗的形状)。
   (dx,dy) 为火焰朝向(单位向量),切线垂直于它;stops 为渐变颜色。 */
function tongue(ctx, x, y, dx, dy, len, halfW, sway, stops) {
  const tx = -dy;
  const ty = dx;
  const tipX = x + dx * len + tx * sway;
  const tipY = y + dy * len + ty * sway;
  const g = ctx.createLinearGradient(x, y, tipX, tipY);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  ctx.beginPath();
  ctx.moveTo(x + tx * halfW, y + ty * halfW);
  ctx.bezierCurveTo(
    x + tx * halfW * 1.05 + dx * len * 0.32,
    y + ty * halfW * 1.05 + dy * len * 0.32,
    tipX + tx * halfW * 0.45, tipY + ty * halfW * 0.12,
    tipX, tipY);
  ctx.bezierCurveTo(
    tipX - tx * halfW * 0.4, tipY - ty * halfW * 0.06,
    x - tx * halfW * 1.05 + dx * len * 0.32,
    y - ty * halfW * 1.05 + dy * len * 0.32,
    x - tx * halfW, y - ty * halfW);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
}

function drawRing(fx, now) {
  if (!fx.ctx || !fx.canvas) return;
  // 座位有 .25s 位移过渡:每帧跟随;窗口缩放/浏览器缩放时同步重算画布尺寸与 DPR
  if (fx.seatEl && (!fx.lastLayout || now - fx.lastLayout > 80)) {
    fx.lastLayout = now;
    const stage = $("#tableStage");
    const plate = fx.seatEl.querySelector(".pbox") || fx.seatEl;
    if (stage && plate) {
      const pr = plate.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0) {
        resizeRing(fx, Math.round(pr.width), Math.round(pr.height));
      }
      if (fx.tag) {
        layoutStreakTag(fx, plate);
      }
      if (fx.canvas) {
        const lx = (pr.left - sr.left - fx.pad) + "px";
        const ly = (pr.top - sr.top - fx.pad) + "px";
        fx.canvas.style.left = lx;
        fx.canvas.style.top = ly;
        if (fx.sparkCanvas) {
          fx.sparkCanvas.style.left = lx;
          fx.sparkCanvas.style.top = ly;
        }
      }
    }
  }
  const { ctx, w, h, pad } = fx;
  if (!ctx) return;
  const t = now / 1000;
  const boost = fx.boost ? Math.max(0, 1 - (now - fx.boost) / 900) : 0;
  // 连赢越多火越旺:亮度与密度提升,但限制外扩长度,避免占据过多牌桌空间
  const heat = Math.max(0, Number(fx.streak || 3) - 3);
  const heatK = Math.min(1, heat * 0.22);
  const power = (1 + boost * 0.5) * (1 + heatK * 0.3);
  ctx.clearRect(0, 0, w + pad * 2, h + pad * 2);
  ctx.globalCompositeOperation = "lighter";

  const r = 8;
  const x0 = pad;
  const y0 = pad;
  const x1 = pad + w;
  const y1 = pad + h;

  // 贴边的发光描边,让火焰有"围着框烧"的底
  const framePath = () => {
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.lineTo(x1 - r, y0);
    ctx.quadraticCurveTo(x1, y0, x1, y0 + r);
    ctx.lineTo(x1, y1 - r);
    ctx.quadraticCurveTo(x1, y1, x1 - r, y1);
    ctx.lineTo(x0 + r, y1);
    ctx.quadraticCurveTo(x0, y1, x0, y1 - r);
    ctx.lineTo(x0, y0 + r);
    ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
    ctx.closePath();
  };
  // 外圈暖光(模糊,像金铲铲那种"整块在烧"的辉光)
  ctx.save();
  ctx.filter = "blur(5px)";
  ctx.strokeStyle = `rgba(255,88,16,${0.18 + heatK * 0.1 + boost * 0.1})`;
  ctx.lineWidth = 6 + heatK * 2.5;
  framePath();
  ctx.stroke();
  ctx.restore();
  // 贴边的亮描边
  framePath();
  ctx.strokeStyle = `rgba(255,204,95,${0.24 + boost * 0.18 + heatK * 0.1})`;
  ctx.lineWidth = 1.4 + boost * 1;
  ctx.shadowColor = "rgba(255,120,30,.95)";
  ctx.shadowBlur = 11 + boost * 8;
  ctx.stroke();
  // 贴边白热细线,烧得更透亮
  ctx.strokeStyle = `rgba(255,244,190,${0.12 + boost * 0.18})`;
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 四边采样点:火焰从边缘向外舔(更密更碎,增强燃烧感但不拉长)
  const step = Math.max(7, Math.round(12 - heatK * 3));
  // 名牌越小(竖屏手机),火焰按比例收小,别把名牌和标签吞掉
  const sizeK = Math.min(1, Math.max(0.55, w / 150));
  const flame = (x, y, dx, dy, phase, scale = 1) => {
    // 卡通火苗:更快的弹性抖动与卷曲,但长度封顶保持紧凑
    const rnd = Math.abs(Math.sin(phase * 12.9898 + 4.1) * 43758.5453 % 1);
    const vary = 0.72 + rnd * 0.62;
    const wob = 1 + 0.22 * Math.sin(t * 5.4 + phase) + 0.14 * Math.sin(t * 13.2 + phase * 1.7);
    const raw = (11.5 + 3.4 * Math.sin(t * 5.1 + phase) + 2.6 * Math.sin(t * 11.7 + phase * 2))
      * power * scale * wob * vary * sizeK;
    const len = Math.max(5.5 * sizeK, Math.min((19 + heatK * 3) * sizeK * scale, raw));
    const halfW = (5.0 + 1.1 * Math.sin(t * 6.3 + phase))
      * (1 + heatK * 0.28) * (0.85 + scale * 0.15) * sizeK;
    const sway = Math.sin(t * 4.1 + phase * 1.5) * (3.0 + heatK * 1.5) * scale * vary;
    const flick = 0.86 + 0.11 * Math.sin(t * 9.4 + phase) + 0.07 * Math.sin(t * 17.3 + phase * 2.1);
    const a = (0.74 + boost * 0.18 + heatK * 0.08) * flick;
    // ① 外焰:暗红、宽、模糊,负责燃烧的体积感
    ctx.filter = "blur(1.5px)";
    tongue(ctx, x, y, dx, dy, Math.max(6, len) * 1.12, halfW * 2.1, sway * 1.3, [
      [0, `rgba(255,62,10,${a * 0.62})`],
      [0.5, `rgba(224,30,4,${a * 0.38})`],
      [1, "rgba(110,0,0,0)"],
    ]);
    ctx.filter = "none";
    // ② 火身:橙红渐变主色
    tongue(ctx, x, y, dx, dy, Math.max(5.5, len), halfW * 1.35, sway, [
      [0, `rgba(255,202,62,${a * 0.98})`],
      [0.48, `rgba(255,118,18,${a * 0.9})`],
      [1, "rgba(204,34,0,0)"],
    ]);
    // ③ 焰心:白热亮芯
    tongue(ctx, x, y, dx, dy, Math.max(4, len) * 0.62, halfW * 0.62, sway * 0.45, [
      [0, `rgba(255,255,240,${Math.min(1, a * 1.7)})`],
      [0.55, `rgba(255,238,140,${Math.min(1, a * 1.15)})`],
      [1, "rgba(255,176,48,0)"],
    ]);
  };

  let i = 0;
  for (let x = x0 + r; x <= x1 - r; x += step) {
    flame(x, y0, 0, -1, i * 0.7, 1);       // 上边向上(最旺)
    // 两条大火舌之间补一条矮火,形成前后层次
    flame(x + step * 0.5, y0, 0, -1, i * 0.7 + 4.2, 0.55);
    // 下边不画:下面通常是筹码数字/底牌/操作栏,火焰向下会糊住它们
    i += 1;
  }
  i = 0;
  for (let y = y0 + r; y <= y1 - r; y += step) {
    flame(x0, y, -1, 0, i * 0.8 + 0.6, 0.6);   // 左边向左
    flame(x1, y, 1, 0, i * 0.8 + 2.4, 0.6);    // 右边向右
    // 半高小火苗补层次
    flame(x0, y + step * 0.5, -1, 0, i * 0.8 + 3.1, 0.4);
    flame(x1, y + step * 0.5, 1, 0, i * 0.8 + 5.2, 0.4);
    i += 1;
  }
  // 四个圆角补火舌,避免角上出现断口
  const d = Math.SQRT1_2;
  const cx0 = x0 + r * 0.42;
  const cy0 = y0 + r * 0.42;
  const cx1 = x1 - r * 0.42;
  const cy1 = y1 - r * 0.42;
  flame(cx0, cy0, -d, -d, 0.3, 0.72);
  flame(cx1, cy0, d, -d, 1.5, 0.72);
  flame(cx0, cy1, -d, d, 2.7, 0.45);
  flame(cx1, cy1, d, d, 3.9, 0.45);

  // 火星:连胜越多越密,从火环向上飘(绘制在牌面之上的独立画布)
  const sctx = fx.sparkCtx || ctx;
  if (fx.sparkCtx) {
    fx.sparkCtx.clearRect(0, 0, w + pad * 2, h + pad * 2);
    fx.sparkCtx.globalCompositeOperation = "lighter";
  }
  if (!fx.sparks) fx.sparks = [];
  const spawnP = 0.32 + heatK * 0.45;
  if (Math.random() < spawnP && fx.sparks.length < 36) {
    fx.sparks.push({
      x: x0 + Math.random() * w,
      y: y0 + Math.random() * Math.min(h, 18) + Math.random() * 4,
      vx: (Math.random() - 0.5) * 0.9,
      vy: -(0.9 + Math.random() * 1.3),
      life: 0,
      ttl: 360 + Math.random() * 420,
      r: 0.8 + Math.random() * 1.3,
    });
  }
  for (let k = fx.sparks.length - 1; k >= 0; k--) {
    const s = fx.sparks[k];
    s.life += 16.7;
    if (s.life > s.ttl) { fx.sparks.splice(k, 1); continue; }
    const pt = s.life / s.ttl;
    s.x += s.vx;
    s.y += s.vy;
    const a = (1 - pt) * (0.9 + heatK * 0.1);
    sctx.fillStyle = pt < 0.45
      ? `rgba(255,248,205,${a})`
      : `rgba(255,156,50,${a})`;
    sctx.beginPath();
    sctx.arc(s.x, s.y, s.r * (1 - pt * 0.4), 0, Math.PI * 2);
    sctx.fill();
  }
  if (fx.sparkCtx) fx.sparkCtx.globalCompositeOperation = "source-over";
  ctx.globalCompositeOperation = "source-over";
}

function syncStreakTags(st) {
  const layer = $("#streakLayer") || $("#fxLayer");
  const stage = $("#tableStage");
  if (!layer || !stage || !st || !st.seats) return;
  const sr = stage.getBoundingClientRect();
  const alive = new Set();
  // 关闭连胜特效或公共牌/结算揭晓中:不显示火焰,避免提前暴露本手结果
  const off = !streakFxOn() || boardsRevealing(st);

  st.seats.forEach((s) => {
    if (off) return;
    const n = Number(s.streak || 0);
    const seatEl = seatEls.get(s.seat);
    if (n < 3 || !seatEl) return;
    seatEl.classList.add("streak-burning");
    const plate = seatEl.querySelector(".pbox") || seatEl;
    const pr = plate.getBoundingClientRect();
    if (!pr.width) return;
    alive.add(s.pid);

    let fx = streakFx.get(s.pid);
    if (!fx) {
      fx = { tag: null, canvas: null, ctx: null, boost: 0 };
      streakFx.set(s.pid, fx);
    }
    fx.streak = n;                 // 连胜越多,火焰越旺


    // 「+N」不再常驻:由 playStreak 在牌局结束时短暂显示(见 showStreakTag)
    // 火焰环:围着名牌四边
    if (!reduceMotion()) {
      fx.seatEl = seatEl;
      ensureRing(fx, layer, Math.round(pr.width), Math.round(pr.height));
      resizeRing(fx, Math.round(pr.width), Math.round(pr.height));
      if (fx.canvas) {
        const lx = (pr.left - sr.left - fx.pad) + "px";
        const ly = (pr.top - sr.top - fx.pad) + "px";
        fx.canvas.style.left = lx;
        fx.canvas.style.top = ly;
        if (fx.sparkCanvas) {
          fx.sparkCanvas.style.left = lx;
          fx.sparkCanvas.style.top = ly;
        }
      }
    }
  });

  // 连胜结束/座位消失:淡出并停止火焰
  streakFx.forEach((fx, pid) => {
    if (alive.has(pid)) return;
    if (fx.seatEl) fx.seatEl.classList.remove("streak-burning");
    if (fx.tag) {
      fx.tag.classList.add("fade");
      const tag = fx.tag;
      setTimeout(() => tag.remove(), 340);
    }
    if (fx.raf) cancelAnimationFrame(fx.raf);
    if (fx.canvas) {
      const c = fx.canvas;
      c.classList.add("fade");
      setTimeout(() => c.remove(), 340);
    }
    if (fx.sparkCanvas) {
      const sc = fx.sparkCanvas;
      sc.classList.add("fade");
      setTimeout(() => sc.remove(), 340);
    }
    streakFx.delete(pid);
  });
  if (off) {
    document.querySelectorAll("#seats .seat.streak-burning")
      .forEach((el) => el.classList.remove("streak-burning"));
  }
}

/* ---------------- 结算:底池筹码飞向赢家 ---------------- */
function winningsByPid(res) {
  const out = new Map();
  (res.pots || []).forEach((pot) => {
    const winners = pot.winners || [];
    if (pot.awards) {
      Object.entries(pot.awards).forEach(([pid, amt]) => {
        const n = Number(pid);
        out.set(n, (out.get(n) || 0) + (Number(amt) || 0));
      });
      return;
    }
    const share = Math.floor((Number(pot.amount) || 0) / Math.max(1, winners.length));
    winners.forEach((pid) => out.set(pid, (out.get(pid) || 0) + share));
  });
  return out;
}

function flyChips(res) {
  const layer = $("#fxLayer");
  const stage = $("#tableStage");
  if (!layer || !stage || reduceMotion() || !potFxOn()) return;
  const start = stageCenter();
  const sr = stage.getBoundingClientRect();
  const gains = winningsByPid(res);
  let n = 0;
  gains.forEach((amt, pid) => {
    if (!(amt > 0)) return;
    const pos = seatPos(pid);
    if (!pos) return;
    const el = seatEls.get(Number((((rt.STATE || {}).seats || [])
      .find((s) => s.pid === pid) || {}).seat));
    if (!el) return;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2 - sr.left;
    const ty = r.top + r.height / 2 - sr.top;
    const count = Math.min(6, 3 + Math.floor(Math.log10(Math.max(10, amt))));
    for (let i = 0; i < count; i++) {
      n += 1;
      const chip = document.createElement("span");
      chip.className = "fly-chip";
      chip.style.left = start.x + "px";
      chip.style.top = start.y + "px";
      chip.style.setProperty("--dx", `${(tx - start.x).toFixed(1)}px`);
      chip.style.setProperty("--dy", `${(ty - start.y).toFixed(1)}px`);
      chip.style.setProperty("--d", `${(i * 0.05).toFixed(2)}s`);
      chip.style.setProperty("--s", `${(0.85 + Math.random() * 0.35).toFixed(2)}`);
      layer.appendChild(chip);
      setTimeout(() => chip.remove(), 1100 + i * 50);
    }
  });
  if (n) playSfx("chips", 120, 0.5);
}

/* ---------------- Bad Beat 特效 ---------------- */
let pendingBadBeat = null;

export function playBadBeat(ev) {
  if (!ev) return;
  if (rt.STATE && boardsRevealing(rt.STATE)) { pendingBadBeat = ev; return; }
  applyBadBeat(ev);
}

function applyBadBeat(ev) {
  const layer = $("#badbeatLayer");
  if (!layer) return;
  const pot = Number(ev.pot || 0).toLocaleString("en-US");
  layer.innerHTML =
    '<div class="bb-card">' +
    `<div class="bb-title">${tt("天塌了")}</div>` +
    `<div class="bb-line">${escapeText(ev.name || "")} ${escapeText(ev.cat_turn || "")} ` +
    `被 ${escapeText(ev.lost_to || "")} 反超</div>` +
    `<div class="bb-line bb-sub">底池 ${pot}</div>` +
    "</div>";
  layer.hidden = false;
  layer.classList.remove("out");
  void layer.offsetWidth;
  layer.classList.add("show");
  if (!reduceMotion()) {
    const stage = $("#tableStage");
    if (stage) {
      stage.classList.remove("badbeat-shake");
      void stage.offsetWidth;
      stage.classList.add("badbeat-shake");
      setTimeout(() => stage.classList.remove("badbeat-shake"), 900);
    }
  }
  playSfx("badbeat", 0, 0.7);
  clearTimeout(bbTimer);
  bbTimer = setTimeout(() => {
    layer.classList.add("out");
    setTimeout(() => {
      layer.hidden = true;
      layer.innerHTML = "";
      layer.classList.remove("show", "out");
    }, 380);
  }, 3600);
}

function escapeText(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/* ---------------- 战绩分享图 ---------------- */
const CARD_W = 54;
const CARD_H = 78;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCard(ctx, x, y, text, scale = 1) {
  const c = parseCard(text);
  const w = CARD_W * scale;
  const h = CARD_H * scale;
  ctx.save();
  ctx.fillStyle = "#fbf7ee";
  ctx.strokeStyle = "rgba(0,0,0,.18)";
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 8 * scale);
  ctx.fill();
  ctx.stroke();
  if (c) {
    const red = c.s === "h" || c.s === "d";
    const suit = { s: "♠", h: "♥", d: "♦", c: "♣" }[c.s];
    ctx.fillStyle = red ? "#c0392b" : "#1d1d1f";
    ctx.font = `700 ${Math.round(20 * scale)}px "Mulish", "Segoe UI", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(cardLabel(c.v), x + 6 * scale, y + 4 * scale);
    ctx.font = `${Math.round(26 * scale)}px "Mulish", "Segoe UI", sans-serif`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(suit, x + w - 6 * scale, y + h - 4 * scale);
  }
  ctx.restore();
}

function buildShareCanvas(st) {
  const res = st && st.result;
  if (!res) return null;
  const W = 900;
  const H = 620;
  const dpr = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  // 背景
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#12352a");
  g.addColorStop(1, "#0a1f19");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(255,255,255,.06)";
  ctx.fillRect(28, 28, W - 56, H - 56);

  // 品牌
  ctx.fillStyle = "#f0c24e";
  ctx.font = '700 34px "Abril Fatface", Georgia, serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("♠ YGEPN", 56, 52);
  ctx.fillStyle = "rgba(255,255,255,.62)";
  ctx.font = '400 18px "Mulish", "Segoe UI", sans-serif';
  ctx.fillText(`手牌 ${res.hand_id || ""}`, 56, 96);

  // 公共牌
  const board = res.board || [];
  const bx = 56;
  const by = 140;
  board.forEach((c, i) => drawCard(ctx, bx + i * (CARD_W + 12), by, c));
  if (!board.length) {
    ctx.fillStyle = "rgba(255,255,255,.4)";
    ctx.font = '400 18px "Mulish", "Segoe UI", sans-serif';
    ctx.fillText(tt("无公共牌"), bx, by + 8);
  }

  // 底池
  const pot = Number(res.pot || 0);
  ctx.fillStyle = "#f0c24e";
  ctx.font = '700 26px "Mulish", "Segoe UI", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(`底池 ${pot.toLocaleString("en-US")}`, W - 56, 148);

  // 赢家
  const gains = winningsByPid(res);
  const names = res.players || {};
  const shown = res.shown || {};
  let y = 260;
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.font = '700 20px "Mulish", "Segoe UI", sans-serif';
  ctx.fillText(tt("本手结果"), 56, y);
  y += 36;
  const rows = Array.from(gains.entries()).filter(([, amt]) => amt > 0)
    .sort((a, b) => b[1] - a[1]);
  if (!rows.length) {
    ctx.fillStyle = "rgba(255,255,255,.5)";
    ctx.font = '400 18px "Mulish", "Segoe UI", sans-serif';
    ctx.fillText(tt("无赢家"), 56, y);
  }
  rows.slice(0, 4).forEach(([pid, amt]) => {
    const name = names[String(pid)] || `玩家 ${pid}`;
    ctx.fillStyle = "#ffffff";
    ctx.font = '700 22px "Mulish", "Segoe UI", sans-serif';
    ctx.fillText(name, 56, y);
    ctx.fillStyle = "#7ee2a8";
    ctx.font = '700 22px "Mulish", "Segoe UI", sans-serif';
    ctx.fillText(`+${Number(amt).toLocaleString("en-US")}`, 300, y);
    const cards = shown[String(pid)] || [];
    cards.forEach((c, i) => drawCard(ctx, 470 + i * (CARD_W * 0.8 + 8), y - 22, c, 0.8));
    y += 62;
  });

  // 页脚
  ctx.fillStyle = "rgba(255,255,255,.38)";
  ctx.font = '400 15px "Mulish", "Segoe UI", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText(tt("YGEPN 牌桌 · 自研德州"), 56, H - 62);
  return canvas;
}

export function openShare() {
  const st = rt.STATE;
  if (!st || !st.result) { toast("本手还没有结果"); return; }
  const canvas = buildShareCanvas(st);
  if (!canvas) { toast("暂时无法生成战绩图"); return; }
  shareCanvas = canvas;
  const mask = $("#shareMask");
  const box = $("#sharePreview");
  box.innerHTML = "";
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  canvas.style.borderRadius = "12px";
  box.appendChild(canvas);
  mask.hidden = false;
  $("#shareHint").textContent = navigator.share
    ? tt("点「分享」可发送到微信等应用")
    : tt("长按图片可保存,再发送给好友");
  canvas.toBlob((blob) => { shareBlob = blob; }, "image/png");
}

export function closeShare() {
  const mask = $("#shareMask");
  if (mask) mask.hidden = true;
  const box = $("#sharePreview");
  if (box) box.innerHTML = "";
  shareCanvas = null;
  shareBlob = null;
}

function shareFileName() {
  const st = rt.STATE || {};
  const id = String((st.result || {}).hand_id || "hand").replace(/[^\w-]+/g, "");
  return `ygepn-${id || "hand"}.png`;
}

export async function shareImage() {
  if (!shareCanvas) return;
  const name = shareFileName();
  const blob = shareBlob || await new Promise((resolve) => {
    shareCanvas.toBlob((b) => resolve(b), "image/png");
  });
  if (!blob) { toast("生成图片失败"); return; }
  const file = new File([blob], name, { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "YGEPN 战绩",
        text: tt("这手牌的战绩"),
      });
      return;
    }
  } catch (e) {
    if (e && e.name === "AbortError") return;   // 用户取消
  }
  downloadImage(blob, name);
}

export function downloadImage(blob, name) {
  try {
    const url = URL.createObjectURL(blob || shareBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name || shareFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("已保存图片");
  } catch (e) {
    toast("保存失败,可长按图片保存");
  }
}

export function saveShareImage() {
  if (!shareBlob) {
    if (!shareCanvas) return;
    shareCanvas.toBlob((b) => { if (b) downloadImage(b); }, "image/png");
    return;
  }
  downloadImage(shareBlob);
}

/* ---------------- 渲染入口 ---------------- */
export function renderEntertainment(st) {
  if (!st) return;
  const handKey = st.hand_id || "";
  if (entHandKey && handKey && handKey !== entHandKey) {
    pendingStreaks = [];
    pendingBadBeat = null;
  }
  if (handKey) entHandKey = handKey;
  syncStreakTags(st);
  flushPendingStreaks(st);
  if (pendingBadBeat && !boardsRevealing(st)) {
    const ev = pendingBadBeat;
    pendingBadBeat = null;
    applyBadBeat(ev);
  }
  const btn = $("#shareBtn");
  if (btn) btn.classList.toggle("ready", !!st.result);
  if (!st.result) {
    flyKey = "";
    return;
  }
  const key = st.result.hand_id || "";
  // 收池动画等公共牌揭晓(含跑马河牌与 Show 停驻)结束再飞,不能一拿到结果就飞
  if (key && key !== flyKey && !boardsRevealing(st)) {
    flyKey = key;
    flyChips(st.result);
  }
}

export function initEntertainment() {
  const share = $("#shareBtn");
  if (share) share.onclick = openShare;
  const close = $("#shareClose");
  if (close) close.onclick = closeShare;
  const mask = $("#shareMask");
  if (mask) mask.onclick = (e) => { if (e.target === e.currentTarget) closeShare(); };
  const doShare = $("#shareDo");
  if (doShare) doShare.onclick = shareImage;
  const save = $("#shareSave");
  if (save) save.onclick = saveShareImage;
  const bbMask = $("#badbeatLayer");
  if (bbMask) bbMask.hidden = true;
}
