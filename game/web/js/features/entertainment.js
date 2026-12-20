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
  // 用座位铭牌的实际位置定位:徽章浮在铭牌上方,火焰从铭牌顶部升起
  const sr = stage.getBoundingClientRect();
  const rr = pos.el.getBoundingClientRect();
  const cx = rr.left + rr.width / 2 - sr.left;
  const topY = rr.top - sr.top;

  const badge = document.createElement("div");
  badge.className = "streak-badge";
  badge.textContent = tt(`火热手感 ×${n}`);
  badge.style.left = cx + "px";
  badge.style.top = (topY - 6) + "px";
  layer.appendChild(badge);

  if (!reduceMotion()) {
    for (let i = 0; i < 10; i++) {
      const flame = document.createElement("span");
      flame.className = "streak-flame";
      flame.style.left = cx + "px";
      flame.style.top = (topY + 6) + "px";
      flame.style.setProperty("--i", String(i));
      flame.style.setProperty("--dx", `${(Math.random() * 60 - 30).toFixed(0)}px`);
      layer.appendChild(flame);
    }
    pos.el.classList.remove("streak-hot");
    void pos.el.offsetWidth;
    pos.el.classList.add("streak-hot");
    setTimeout(() => pos.el.classList.remove("streak-hot"), 2600);
  }
  playSfx("streak", 0, 0.6);
  clearTimeout(streakTimer);
  streakTimer = setTimeout(() => {
    layer.querySelectorAll(".streak-badge, .streak-flame")
      .forEach((el) => el.remove());
  }, 2600);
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
    '<div class="bb-title">BAD BEAT</div>' +
    `<div class="bb-line">${escapeText(ev.name || "")} 在 turn 领先(${escapeText(ev.cat_turn || "")})</div>` +
    `<div class="bb-line bb-sub">却被 ${escapeText(ev.lost_to || "")} 反超 · 底池 ${pot}</div>` +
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
  if (!st || !st.result) {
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
