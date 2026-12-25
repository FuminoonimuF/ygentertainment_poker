/* 牌桌几何:观众顺序、UI 缩放、座位槽位与下注位置(按舞台尺寸缓存实测值)。 */
import { $ } from "./dom.js";

export function viewerOrder(seatList, youPid) {
  const arr = (seatList || []).slice().sort((a, b) => a.seat - b.seat);
  const idx = arr.findIndex((s) => s.pid === youPid);
  return idx > 0 ? arr.slice(idx).concat(arr.slice(0, idx)) : arr;
}

/* UI 缩放:铭牌/头像/字体/牌面随桌布面积增大而增大。
   横屏矮舞台纵向空间有限,指数压低高度权重,避免座位压住中央发牌区。 */
export function uiScale(w, h) {
  // 桌面横屏与竖屏手机(PokerNow 风格布局)按 CSS 断点固定尺寸,不再整体缩放
  if (w >= 900 && w > h) return 1;
  if (h >= w) return 1;
  const s = Math.pow(w / 390, 0.348) * Math.pow(h / 679, 0.142);
  return Math.max(0.9, Math.min(1.8, s));
}

/* 桌面端(PokerNow 布局)固定 10 个座位槽位百分比:
   自己固定在下方偏右,对手在下方偏左,其余绕椭圆顺时针分布 */
const DESKTOP_SEAT_SLOTS = [
  { left: 60.4, top: 75.2 },   // 0 自己:下右
  { left: 39.6, top: 75.2 },   // 1 下左
  { left: 22.5, top: 64.0 },   // 2 左下
  { left: 17.3, top: 38.0 },   // 3 左
  { left: 22.0, top: 17.5 },   // 4 左上
  { left: 39.8, top: 8.2 },    // 5 上左
  { left: 59.6, top: 8.2 },    // 6 上右
  { left: 78.5, top: 17.5 },   // 7 右上
  { left: 80.0, top: 38.0 },   // 8 右
  { left: 78.0, top: 64.0 },   // 9 右下
];
/* 宽屏(≥1180,配合 47-seat-max.css 的极限尺寸):座位贴向四角与外沿,
   同排保留 1vw 左右间隔,左侧牌位避开工具列与公共牌区。 */
const DESKTOP_SEAT_SLOTS_MAX = [
  { left: 60.4, top: 75.2 },   // 0 自己:下右
  { left: 39.6, top: 75.2 },   // 1 下左
  { left: 23.5, top: 63.0 },   // 2 左下
  { left: 14.5, top: 45.5 },   // 3 左
  { left: 23.8, top: 20.5 },   // 4 左上
  { left: 39.6, top: 8.2 },    // 5 上左
  { left: 60.4, top: 8.2 },    // 6 上右
  { left: 76.2, top: 20.5 },   // 7 右上
  { left: 85.5, top: 45.5 },   // 8 右
  { left: 76.5, top: 63.0 },   // 9 右下
];
const isDesktopTable = (w, h) => w >= 900 && w > h;

/* 竖屏手机端(PokerNow 移动端布局):10 个环形槽位按屏幕顺时针排列
   (自己下方居中 → 左侧由下往上 → 顶部 → 右侧由上往下);下注顺序与引擎座位号递增一致。 */
const PORTRAIT_RING = [
  { left: 49.5, top: 86.0 },   // 0 自己:下方居中
  { left: 16.5, top: 78.0 },   // 1 左下
  { left: 16.5, top: 64.0 },   // 2 左中下
  { left: 16.5, top: 33.5 },   // 3 左中上
  { left: 16.5, top: 20.0 },   // 4 左上
  { left: 49.5, top: 13.5 },   // 5 顶部居中
  { left: 83.5, top: 20.0 },   // 6 右上
  { left: 83.5, top: 33.5 },   // 7 右中上
  { left: 83.5, top: 64.0 },   // 8 右中下
  { left: 83.5, top: 78.0 },   // 9 右下
];
/* 按人数选槽:保持左右对称,并且顺时针依次递增;满 10 人时正好占满整圈。 */
function portraitSlotsFor(n) {
  const R = PORTRAIT_RING;
  switch (n) {
    case 0: return [];
    case 1: return [R[0]];
    case 2: return [R[0], R[5]];
    case 3: return [R[0], R[2], R[8]];
    case 4: return [R[0], R[2], R[5], R[8]];
    case 5: return [R[0], R[2], R[3], R[7], R[8]];
    case 6: return [R[0], R[2], R[3], R[5], R[7], R[8]];
    case 7: return [R[0], R[2], R[3], R[4], R[6], R[7], R[8]];
    case 8: return [R[0], R[1], R[2], R[3], R[5], R[7], R[8], R[9]];
    case 9: return [R[0], R[1], R[2], R[3], R[4], R[6], R[7], R[8], R[9]];
    default: return R.slice();
  }
}
/* 竖屏空座占位:按环形槽位本身的顺时针顺序排列剩余槽位,
   占位编号才不会绕桌乱序(与已占座位的顺时针排布一致)。 */
function portraitEmptySlots(n) {
  if (n <= 0) return PORTRAIT_RING.slice();
  if (n >= PORTRAIT_RING.length) return [];
  const used = portraitSlotsFor(n);
  return PORTRAIT_RING.filter((p) => !used.includes(p));
}
const isPortraitTable = (w, h) => w < 900 && h >= w;

/* 牌桌几何:牌面尺寸随 CSS 断点变化,这里实测一次并按舞台尺寸缓存。
   中央发牌区宽度 = 5 张公共牌 + 间隙,高度 = 1 张牌 + 跑马第二排的叠牌偏移。 */
let tableMetricsCache = { key: "", value: null };
export function tableMetrics() {
  const stage = $("#tableStage");
  const w = (stage && stage.clientWidth) || 390;
  const h = (stage && stage.clientHeight) || 560;
  const key = w + "x" + h;
  if (tableMetricsCache.key === key) return tableMetricsCache.value;

  const s = uiScale(w, h);
  if (stage) stage.style.setProperty("--ui", String(s));

  let cardW = 54, cardH = 66, gap = 5, runShift = 24;
  let seatW = 84, seatH = 36, holeW = 86, holeH = 60, miniW = 0;
  if (stage) {
    const boardProbe = document.createElement("div");
    boardProbe.className = "board";
    boardProbe.style.cssText =
      "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
    const cardProbe = document.createElement("div");
    cardProbe.className = "card";
    boardProbe.appendChild(cardProbe);
    stage.appendChild(boardProbe);
    const cardCss = getComputedStyle(cardProbe);
    cardW = (parseFloat(cardCss.width) || cardW) * s;
    cardH = (parseFloat(cardCss.height) || cardH) * s;
    gap = (parseFloat(getComputedStyle(boardProbe).columnGap) || gap) * s;
    boardProbe.remove();

    const runProbe = document.createElement("div");
    runProbe.className = "board two-runs";
    runProbe.style.cssText =
      "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
    stage.appendChild(runProbe);
    const shiftRaw = parseFloat(
      getComputedStyle(runProbe).getPropertyValue("--shift-y"));
    runShift = shiftRaw ? shiftRaw * s : Math.round(cardH * 0.36);
    runProbe.remove();

    const seatProbe = document.createElement("div");
    seatProbe.className = "seat";
    seatProbe.style.cssText =
      "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
    seatProbe.innerHTML = '<div class="pbox"><div class="av"></div>' +
      '<div class="info"><div class="nm">W</div><div class="st">0</div></div></div>' +
      '<div class="hole-wrap"><div class="hole">' +
      '<div class="card mini"></div><div class="card mini"></div></div></div>';
    ($("#seats") || stage).appendChild(seatProbe);
    // 座位带 --ui 缩放,取变换后的实际尺寸
    seatW = seatProbe.getBoundingClientRect().width || seatW;
    seatH = (seatProbe.querySelector(".pbox") || seatProbe).getBoundingClientRect().height || seatH;
    const holeRect = (seatProbe.querySelector(".hole-wrap") || seatProbe).getBoundingClientRect();
    holeW = holeRect.width || holeW;
    holeH = holeRect.height || holeH;
    const miniProbe = seatProbe.querySelector(".card.mini");
    miniW = miniProbe ? parseFloat(getComputedStyle(miniProbe).width) || 0 : 0;
    seatProbe.remove();
  }

  let felt = { left: 0, top: 0, width: w, height: h };
  const feltEl = stage && stage.querySelector(".felt");
  if (stage && feltEl) {
    const sr = stage.getBoundingClientRect();
    const fr = feltEl.getBoundingClientRect();
    if (fr.width > 0 && fr.height > 0) {
      felt = {
        left: fr.left - sr.left, top: fr.top - sr.top,
        width: fr.width, height: fr.height,
      };
    }
  }

  const reserveH = cardH + runShift;
  const value = {
    w, h, cardW, cardH, gap, seatW, seatH, holeW, holeH, miniW, ui: s,
    cx: w / 2, cy: h / 2, felt,
    reserveTop: h / 2 - reserveH / 2,
    reserveBottom: h / 2 + reserveH / 2,
  };
  tableMetricsCache = { key, value };
  return value;
}

/* 固定 10 个座位槽:下半弧 5 个、上半弧 5 个,自己固定在下方正中。
   deg 为椭圆参数角(90°=正下方),side=+1 在下弧、-1 在上弧;
   参数顺序即从自己开始顺时针一圈(与引擎座位号递增方向一致)。
   中央始终留出 5 张牌宽的公共牌区。 */
const SEAT_SLOTS = [
  { deg: 90, side: 1 },    // 自己 · 下弧正中
  { deg: 126, side: 1 },
  { deg: 162, side: 1 },
  { deg: 162, side: -1 },
  { deg: 126, side: -1 },
  { deg: 90, side: -1 },   // 上弧正中
  { deg: 54, side: -1 },
  { deg: 18, side: -1 },
  { deg: 18, side: 1 },
  { deg: 54, side: 1 },
];
const SEAT_SLOT_COUNT = SEAT_SLOTS.length;

let slotCache = { key: "", value: null };
export function seatSlots() {
  const m = tableMetrics();
  if (isDesktopTable(m.w, m.h)) {
    return (m.w >= 1180 && m.w / m.h >= 1.55)
      ? DESKTOP_SEAT_SLOTS_MAX : DESKTOP_SEAT_SLOTS;
  }
  if (isPortraitTable(m.w, m.h)) return PORTRAIT_RING;
  const key = m.w + "x" + m.h;
  if (slotCache.key === key) return slotCache.value;

  // 横向半径按“铭牌 + 外侧底牌”留边,避免底牌被舞台裁掉
  const a = Math.max(1, m.cx - Math.max(m.seatW, m.holeW) / 2 - 6);
  // 底部留边除底牌外还要容纳牌型行,避免座位贴近舞台底边被裁切
  const b = Math.max(1, m.cy - m.seatH / 2 - m.holeH - 20);
  const reserveHalfH = (m.reserveBottom - m.reserveTop) / 2;
  // 铭牌必须完全落在中央留白带之外;若舞台太矮,以不裁掉底牌为准
  const fitY = m.h - m.cy - m.seatH / 2 - m.holeH - 14;
  const clearY = Math.max(reserveHalfH,
    Math.min(reserveHalfH + m.seatH / 2 + 4, fitY));
  // 左右两侧上下两槽至少留出半个铭牌的高度,避免重合
  const sepY = Math.min(m.cy, m.seatH / 2 + 8);
  // 公共牌区矩形半宽(5 张牌 + 间隙),铭牌与之横向重叠时不得进入留白带
  const bandHalfW = 2.5 * m.cardW + 2 * m.gap + 8;

  const value = SEAT_SLOTS.map(({ deg, side }) => {
    const th = deg * Math.PI / 180;
    const xOff = a * Math.cos(th);
    let off = Math.max(b * Math.sin(th), sepY);
    if (Math.abs(xOff) < bandHalfW + m.seatW / 2 + 2) {
      off = Math.max(off, clearY);
    }
    off = Math.min(off, fitY);
    return {
      left: (m.cx + xOff) / m.w * 100,
      top: (m.cy + side * off) / m.h * 100,
    };
  });
  slotCache = { key, value };
  return value;
}

/* 第一人称固定座位几何:当前玩家座位固定到锚点槽位(竖屏下方居中/桌面右下),
   其他座位按真实座位号顺时针相对旋转;编号始终按顺时针递增,不随人数压缩。 */
function anchorOffset(seat, anchorSeat) {
  return (((Number(seat) - Number(anchorSeat)) % 10) + 10) % 10;
}
export function seatPositionsFor(seatList, youSeat = 1) {
  const list = (seatList || []).slice(0, SEAT_SLOT_COUNT);
  const m = tableMetrics();
  const slots = isPortraitTable(m.w, m.h) ? PORTRAIT_RING : seatSlots();
  const anchor = Number(youSeat) || 1;
  const map = new Map();
  for (const s of list) {
    const idx = anchorOffset(s.seat, anchor);
    map.set(s.seat, slots[idx] || slots[0]);
  }
  return map;
}

/* 空座占位槽位(按真实座位号过滤;保留导出兼容旧调用)。 */
export function emptySeatSlots(occupiedSeats, youSeat = 1) {
  const taken = new Set((occupiedSeats || []).map((x) =>
    typeof x === "object" ? x.seat : Number(x)));
  const slots = seatPositionsFor(
    Array.from({ length: 10 }, (_, i) => ({ seat: i + 1 })), youSeat);
  const out = [];
  for (let seat = 1; seat <= 10; seat++) {
    if (!taken.has(seat)) out.push({ seat, ...(slots.get(seat) || {}) });
  }
  return out;
}

/* 下注筹码:横屏固定在铭牌中心与牌桌中心连线的 1/2 处;
   竖屏按座位所在位置特判(见 betPositions)。 */
export function betPositions(seatList, youSeat = 1) {
  const m = tableMetrics();
  const list = (seatList || []).slice().sort((a, b) => a.seat - b.seat);
  const anchor = Number(youSeat) || 1;
  const f = m.felt || { left: 0, top: 0, width: m.w, height: m.h };
  const fcx = f.left + f.width / 2;
  const fcy = f.top + f.height / 2;
  if (isDesktopTable(m.w, m.h)) {
    const seats = seatPositionsFor(list, anchor);
    const chipH = Math.max(34, Math.min(46, m.h * 0.044));
    const font = Math.max(14, Math.min(19, m.w * 0.011));
    const pad = Math.max(8, Math.min(14, m.w * 0.008));
    const minW = Math.max(42, Math.min(58, m.w * 0.035));
    const info = new Map(list.map((s) => [Number(s.seat), s]));
    // 极端宽屏下中点仍可能落在桌布椭圆外,按椭圆边界向桌心收拢
    const edge = Math.max(10, Math.min(22, m.h * 0.022));
    const map = new Map();
    seats.forEach((p, seat) => {
      const s = info.get(Number(seat));
      const digits = String(Math.max(0, Math.round(Number(s && s.bet) || 0))).length;
      const chipW = Math.max(minW, digits * font * 0.74 + 2 * pad);
      let cx = (p.left / 100 * m.w + fcx) / 2;
      let by = (p.top / 100 * m.h + fcy) / 2;
      const rx = Math.max(1, f.width / 2 - edge - chipW / 2);
      const ry = Math.max(1, f.height / 2 - edge - chipH / 2);
      by = Math.max(fcy - ry, Math.min(fcy + ry, by));
      const k = Math.min(1, Math.abs(by - fcy) / ry);
      const chord = rx * Math.sqrt(Math.max(0, 1 - k * k));
      cx = Math.max(fcx - chord, Math.min(fcx + chord, cx));
      map.set(seat, {
        left: cx / m.w * 100,
        top: by / m.h * 100,
      });
    });
    return map;
  }
  if (isPortraitTable(m.w, m.h)) {
    // 竖屏:筹码贴在铭牌角/边朝外 2%,自己贴在底牌上方 2%。
    const seats = seatPositionsFor(list, anchor);
    const info = new Map(list.map((s) => [Number(s.seat), s]));
    const chipH = 30;
    const seatW = m.seatW || 125;
    const seatH = m.seatH || 42;
    const holeH = m.holeH || 57;
    const offX = m.w * 0.02;
    const offY = m.h * 0.02;
    const map = new Map();
    seats.forEach((p, seat) => {
      const slot = anchorOffset(seat, anchor);
      const s = info.get(Number(seat));
      const cx = p.left / 100 * m.w;
      const cy = p.top / 100 * m.h;
      const digits = String(Math.max(0, Math.round(Number(s && s.bet) || 0))).length;
      const chipW = Math.max(36, 22 + digits * 7.5);
      const halfW = chipW / 2;
      const halfH = chipH / 2;
      const plateL = cx - seatW / 2;
      const plateR = cx + seatW / 2;
      const plateT = cy - seatH / 2;
      const plateB = cy + seatH / 2;
      let bx = cx, by = cy;
      switch (slot) {
        case 0: // 自己:手牌上方(自己底牌只压铭牌上沿 6px)
          by = plateT + 6 - holeH - offY - halfH;
          break;
        case 1: // 左下:铭牌右上角外
          bx = plateR + offX + halfW;
          by = plateT - offY - halfH - m.h * 0.03;
          break;
        case 2: // 左中下:铭牌右上角外
          bx = plateR + offX + halfW;
          by = plateT - offY - halfH;
          break;
        case 3: // 左中上:铭牌右边中心外
          bx = plateR + offX + halfW;
          by = cy + m.h * 0.03;
          break;
        case 4: // 左上:铭牌右下角外
          bx = plateR + offX + halfW;
          by = plateB + offY + halfH;
          break;
        case 5: // 顶部居中:铭牌正下方外
          by = plateB + offY + halfH;
          break;
        case 6: // 右上:铭牌左下角外
          bx = plateL - offX - halfW;
          by = plateB + offY + halfH;
          break;
        case 7: // 右中上:铭牌左边中心外
          bx = plateL - offX - halfW;
          by = cy + m.h * 0.03;
          break;
        case 8: // 右中下:铭牌左上角外
          bx = plateL - offX - halfW;
          by = plateT - offY - halfH;
          break;
        case 9: // 右下:铭牌左上角外
          bx = plateL - offX - halfW;
          by = plateT - offY - halfH - m.h * 0.03;
          break;
      }
      map.set(seat, {
        left: Math.max(8, Math.min(m.w - 8, bx)) / m.w * 100,
        top: Math.max(8, Math.min(m.h - 8, by)) / m.h * 100,
      });
    });
    return map;
  }
  const seats = seatPositionsFor(list, anchor);
  const ui = Math.max(0.9, Math.min(1.8, m.ui || 1));
  const chipW = 64 * ui;   // 筹码胶囊近似宽度(含图标与位数)
  const chipH = 20 * ui;
  const edge = Math.max(4, Math.min(12, m.h * 0.02));
  const minX = f.left + edge + chipW / 2;
  const maxX = f.left + f.width - edge - chipW / 2;
  const minY = f.top + edge + chipH / 2;
  const maxY = f.top + f.height - edge - chipH / 2;
  const map = new Map();
  list.forEach((s) => {
    const p = seats.get(s.seat);
    if (!p) return;
    let bx = (p.left / 100 * m.w + fcx) / 2;
    let by = (p.top / 100 * m.h + fcy) / 2;
    bx = maxX > minX
      ? Math.max(minX, Math.min(maxX, bx)) : fcx;
    by = maxY > minY
      ? Math.max(minY, Math.min(maxY, by)) : fcy;
    map.set(s.seat, { left: bx / m.w * 100, top: by / m.h * 100 });
  });
  return map;
}