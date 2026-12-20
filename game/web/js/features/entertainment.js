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
import { seatEls } from "./table/seats.js";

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

/* ---------------- 连胜:徽章 + 火焰 ---------------- */
export function playStreak(ev) {
  if (!ev) return;
  const pos = seatPos(ev.pid);
  if (!pos) return;
  const layer = $("#fxLayer");
  const stage = $("#tableStage");
  if (!layer || !stage || !pos.el) return;
  const n = Number(ev.streak) || 3;
  // 用座位铭牌的实际位置定位:火焰从铭牌顶部升起
  const sr = stage.getBoundingClientRect();
  const rr = pos.el.getBoundingClientRect();
  const cx = rr.left + rr.width / 2 - sr.left;
  const topY = rr.top - sr.top;

  if (!reduceMotion()) {
    spawnFire(layer, cx, topY + 6);
    pos.el.classList.remove("streak-hot");
    void pos.el.offsetWidth;
    pos.el.classList.add("streak-hot");
    setTimeout(() => pos.el.classList.remove("streak-hot"), 2600);
  }
  playSfx("streak", 0, 0.6);
  // 连胜标签常驻显示,数字随 state 刷新(见 syncStreakTags)
  clearTimeout(streakTimer);
  streakTimer = setTimeout(() => {
    layer.querySelectorAll(".streak-fire").forEach((el) => el.remove());
  }, 2600);
}

/* 常驻标签:连胜 >= 3 一直显示,继续赢则 +1,输一手(state 里 streak=0)即消失 */
const FLAME_SVG =
  '<svg viewBox="0 0 16 20" aria-hidden="true">' +
  '<path d="M8 1c4 5 6 7 6 11a6 6 0 0 1-12 0c0-2 1-4 2.5-6 .3 1.6 1 2.6 2 3.2' +
  'C6.2 6.5 7 3.8 8 1z" fill="currentColor"/></svg>';

function syncStreakTags(st) {
  const layer = $("#fxLayer");
  const stage = $("#tableStage");
  if (!layer || !stage) return;
  if (!st || !st.seats) return;
  const sr = stage.getBoundingClientRect();
  const alive = new Set();
  st.seats.forEach((s) => {
    const n = Number(s.streak || 0);
    if (n < 3) return;
    alive.add(s.pid);
    let el = streakTags.get(s.pid);
    if (!el) {
      el = document.createElement("div");
      el.className = "streak-tag";
      el.innerHTML = FLAME_SVG;
      el.appendChild(document.createElement("span"));
      layer.appendChild(el);
      streakTags.set(s.pid, el);
    }
    const seatEl = seatEls.get(s.seat);
    if (!seatEl) return;
    const r = seatEl.getBoundingClientRect();
    el.style.left = (r.left + r.width / 2 - sr.left) + "px";
    el.style.top = (r.top - sr.top - 6) + "px";
    const span = el.querySelector("span");
    const text = tt(`火热手感 ×${n}`);
    if (span && span.textContent !== text) span.textContent = text;
    el.dataset.streak = String(n);
  });
  streakTags.forEach((el, pid) => {
    if (!alive.has(pid)) {
      el.classList.add("fade");
      setTimeout(() => el.remove(), 320);
      streakTags.delete(pid);
    }
  });
}

/* 粒子火焰:canvas 逐帧绘制,比 CSS 色块更接近真实火苗。
   火苗由大量短命粒子组成,叠加混合(ligher)产生发光核心与橙色边缘。 */
function spawnFire(layer, cx, baseY) {
  const W = 180;
  const H = 170;
  const canvas = document.createElement("canvas");
  canvas.className = "streak-fire";
  canvas.width = W;
  canvas.height = H;
  canvas.style.left = cx - W / 2 + "px";
  // 火苗从座位上沿向上燃烧,不遮挡名字与筹码
  canvas.style.top = baseY - H + 6 + "px";
  layer.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const parts = [];
  const DURATION = 2600;
  const start = performance.now();
  let lastSpawn = 0;
  let raf = 0;

  // 火星:从火舌里窜出的小亮点,数量少、速度快
  const spawn = (now) => {
    const rate = 0.22;
    const n = Math.min(3, Math.max(0, (now - lastSpawn) * rate));
    lastSpawn = now;
    for (let i = 0; i < n; i++) {
      parts.push({
        x: W / 2 + (Math.random() - 0.5) * 20,
        y: H - 18 - Math.random() * 30,
        vx: (Math.random() - 0.5) * 1.1,
        vy: 1.8 + Math.random() * 1.6,
        r: 1.2 + Math.random() * 1.4,
        life: 0,
        ttl: 480 + Math.random() * 420,
        seed: Math.random() * 6.28,
      });
    }
  };

  // 一簇火舌:外焰(橙红) + 内焰(金黄) + 焰心(近白)
  const tongue = (x, baseY2, h, w, sway, stops) => {
    const topX = x + sway;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, baseY2);
    ctx.bezierCurveTo(x - w * 0.66, baseY2 - h * 0.34,
      topX - w * 0.2, baseY2 - h * 0.74, topX, baseY2 - h);
    ctx.bezierCurveTo(topX + w * 0.22, baseY2 - h * 0.7,
      x + w * 0.66, baseY2 - h * 0.32, x + w / 2, baseY2);
    ctx.closePath();
    const g = ctx.createLinearGradient(x, baseY2, topX, baseY2 - h);
    stops.forEach(([at, color]) => g.addColorStop(at, color));
    ctx.fillStyle = g;
    ctx.fill();
  };

  const frame = (now) => {
    const age = now - start;
    ctx.clearRect(0, 0, W, H);
    if (age < DURATION - 500) spawn(now);
    ctx.globalCompositeOperation = "lighter";

    // 整体火势:先弱后旺再收,带随机抖动
    const ramp = Math.min(1, age / 260) * Math.max(0, 1 - (age - (DURATION - 700)) / 700);
    const flick = 1 + 0.07 * Math.sin(age * 0.021) + 0.05 * Math.sin(age * 0.047);
    const baseY2 = H - 8;
    const t = age / 1000;

    // 火焰整体辉光:填补火舌之间的缝隙,让外轮廓更柔和
    const halo = ctx.createRadialGradient(W / 2, baseY2 - 34, 4,
      W / 2, baseY2 - 34, 58);
    halo.addColorStop(0, `rgba(255,170,60,${0.22 * ramp})`);
    halo.addColorStop(0.55, `rgba(255,110,25,${0.11 * ramp})`);
    halo.addColorStop(1, "rgba(200,50,8,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.ellipse(W / 2, baseY2 - 34, 50, 62, 0, 0, Math.PI * 2);
    ctx.fill();

    // 外焰(3 条,宽、暗)
    for (let i = 0; i < 3; i++) {
      const ph = i * 2.1 + 0.4;
      const h = (86 + i * 10) * ramp * flick * (0.92 + 0.08 * Math.sin(t * 5.5 + ph));
      const sway = Math.sin(t * 2.6 + ph) * (7 + i * 1.5);
      tongue(W / 2 + (i - 1) * 17, baseY2, h, 30 - i * 3, sway, [
        [0, `rgba(255,150,40,${0.5 * ramp})`],
        [0.45, `rgba(240,90,18,${0.34 * ramp})`],
        [1, "rgba(160,30,6,0)"],
      ]);
    }
    // 内焰(2 条)
    for (let i = 0; i < 2; i++) {
      const ph = i * 2.7 + 1.2;
      const h = 58 * ramp * flick * (0.9 + 0.12 * Math.sin(t * 6.6 + ph));
      const sway = Math.sin(t * 3.1 + ph) * 5;
      tongue(W / 2 + (i - 0.5) * 12, baseY2 - 2, h, 17, sway, [
        [0, `rgba(255,226,150,${0.75 * ramp})`],
        [0.5, `rgba(255,170,50,${0.5 * ramp})`],
        [1, "rgba(220,80,10,0)"],
      ]);
    }
    // 焰心
    tongue(W / 2, baseY2 - 4, 38 * ramp * flick, 9,
      Math.sin(t * 4.2) * 3, [
        [0, `rgba(255,252,230,${0.9 * ramp})`],
        [0.6, `rgba(255,220,120,${0.55 * ramp})`],
        [1, "rgba(255,180,60,0)"],
      ]);

    // 火星
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      const dt = 16.7;
      p.life += dt;
      if (p.life > p.ttl) { parts.splice(i, 1); continue; }
      const pt = p.life / p.ttl;
      const k = dt / 16.7;
      p.x += p.vx * k + Math.sin(p.life * 0.02 + p.seed) * 0.5;
      p.y -= p.vy * k * (1.1 - pt * 0.4);
      const alpha = (1 - pt) * 0.9;
      ctx.fillStyle = pt < 0.4
        ? `rgba(255,236,170,${alpha})`
        : `rgba(255,140,40,${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - pt * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    // 底部持续的火心
    const baseAlpha = Math.max(0, 1 - age / DURATION) * 0.46;
    if (baseAlpha > 0) {
      const glow = ctx.createRadialGradient(W / 2, H - 6, 2, W / 2, H - 6, 28);
      glow.addColorStop(0, `rgba(255,240,190,${baseAlpha})`);
      glow.addColorStop(0.5, `rgba(255,150,40,${baseAlpha * 0.55})`);
      glow.addColorStop(1, "rgba(255,90,10,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(W / 2, H - 6, 28, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    if (age < DURATION) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  // 兜底清理,避免标签页切后台时 rAF 停住留下画布
  setTimeout(() => {
    cancelAnimationFrame(raf);
    canvas.remove();
  }, DURATION + 200);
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
  if (!layer || !stage || reduceMotion()) return;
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
export function playBadBeat(ev) {
  if (!ev) return;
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
  syncStreakTags(st);
  if (!st.result) {
    flyKey = "";
    return;
  }
  const key = st.result.hand_id || "";
  if (key && key !== flyKey) {
    flyKey = key;
    flyChips(st.result);
  }
  const btn = $("#shareBtn");
  if (btn) btn.classList.toggle("ready", !!st.result);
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
