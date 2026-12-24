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
const isDesktopTable = (w, h) => w >= 900 && w > h;

/* 竖屏手机端(PokerNow 移动端布局):10 个环形槽位按屏幕顺时针排列
   (自己下方居中 → 左侧由下往上 → 顶部 → 右侧由上往下);下注顺序与引擎座位号递增一致。 */
const PORTRAIT_RING = [
  { left: 49.5, top: 86.0 },   // 0 自己:下方居中
  { left: 14.0, top: 76.0 },   // 1 左下
  { left: 14.0, top: 62.0 },   // 2 左中下
  { left: 14.0, top: 31.0 },   // 3 左中上
  { left: 14.0, top: 16.0 },   // 4 左上
  { left: 49.5, top: 5.5 },    // 5 顶部居中
  { left: 86.0, top: 16.0 },   // 6 右上
  { left: 86.0, top: 31.0 },   // 7 右中上
  { left: 86.0, top: 62.0 },   // 8 右中下
  { left: 86.0, top: 76.0 },   // 9 右下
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
  let seatW = 84, seatH = 36, holeW = 86, holeH = 60;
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
    stage.appendChild(seatProbe);
    // 座位带 --ui 缩放,取变换后的实际尺寸
    seatW = seatProbe.getBoundingClientRect().width || seatW;
    seatH = (seatProbe.querySelector(".pbox") || seatProbe).getBoundingClientRect().height || seatH;
    const holeRect = (seatProbe.querySelector(".hole-wrap") || seatProbe).getBoundingClientRect();
    holeW = holeRect.width || holeW;
    holeH = holeRect.height || holeH;
    seatProbe.remove();
  }

  const reserveH = cardH + runShift;
  const value = {
    w, h, cardW, cardH, gap, seatW, seatH, holeW, holeH, ui: s,
    cx: w / 2, cy: h / 2,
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
  if (isDesktopTable(m.w, m.h)) return DESKTOP_SEAT_SLOTS;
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

/* 下注筹码:每个槽位固定在铭牌靠内一侧(方向写死),
   距铭牌的距离按铭牌/筹码实际尺寸计算,舞台变化时仍保持贴边,留出发牌区。 */
const BET_SLOTS = [
  { ax: 0, ay: -1 },   // 0 自己(下中):向上
  { ax: 0, ay: -1 },   // 1 左下:向上
  { ax: 1, ay: 0 },    // 2 左:向右
  { ax: 1, ay: 0 },    // 3 左上:向右
  { ax: 0, ay: 1 },    // 4 上左:向下
  { ax: 0, ay: 1 },    // 5 上中:向下
  { ax: 0, ay: 1 },    // 6 上右:向下
  { ax: -1, ay: 0 },   // 7 右:向左
  { ax: -1, ay: 0 },   // 8 右下:向左
  { ax: 0, ay: -1 },   // 9 下右:向上
];
export function betPositions(seatList, youSeat = 1) {
  const m = tableMetrics();
  const list = (seatList || []).slice().sort((a, b) => a.seat - b.seat);
  const anchor = Number(youSeat) || 1;
  if (isDesktopTable(m.w, m.h)) {
    // 桌面端:下注筹码放在座位与桌心之间(靠近椭圆桌沿)
    const seats = seatPositionsFor(list, anchor);
    const map = new Map();
    seats.forEach((p, seat) => {
      map.set(seat, {
        left: 50 + (p.left - 50) * 0.66,
        top: 43 + (p.top - 43) * 0.60,
      });
    });
    return map;
  }
  if (isPortraitTable(m.w, m.h)) {
    // 竖屏:沿用座位与桌心之间 0.62/0.68 的聚拢方式,再向桌心靠近 8px 避免压铭牌
    const seats = seatPositionsFor(list, anchor);
    const map = new Map();
    const centerX = m.w / 2;
    const centerY = m.h * 0.45;
    const extraPull = 8;
    seats.forEach((p, seat) => {
      let x = (50 + (p.left - 50) * 0.62) / 100 * m.w;
      let y = (45 + (p.top - 45) * 0.68) / 100 * m.h;
      const dx = centerX - x;
      const dy = centerY - y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        const k = Math.min(1, extraPull / dist);
        x += dx * k;
        y += dy * k;
      }
      // 左右下角(R1/R9)下移避开上方座位铭牌;左右上角(R4/R6)上移避开下方手牌
      const sideSeat = Math.abs(p.left - 50) >= 25;
      if (sideSeat && p.top >= 70 && p.top < 82) y += 22;
      else if (sideSeat && p.top <= 20) y -= 46;
      map.set(seat, {
        left: x / m.w * 100,
        top: Math.max(8, Math.min(m.h - 8, y)) / m.h * 100,
      });
    });
    return map;
  }
  const seats = seatPositionsFor(list, anchor);
  const ui = Math.max(0.9, Math.min(1.8, m.ui || 1));
  const chipW = 64 * ui;   // 筹码胶囊近似宽度(含图标与位数)
  const chipH = 20 * ui;
  const pad = 5 * ui;
  const map = new Map();
  list.forEach((s) => {
    const p = seats.get(s.seat);
    if (!p) return;
    const d = BET_SLOTS[anchorOffset(s.seat, anchor) % BET_SLOTS.length];
    let bx = p.left / 100 * m.w;
    let by = p.top / 100 * m.h;
    if (d.ax) bx += d.ax * (m.seatW / 2 + chipW / 2 + pad);
    if (d.ay) by += d.ay * (m.seatH / 2 + chipH / 2 + pad);
    bx = Math.max(chipW / 2, Math.min(m.w - chipW / 2, bx));
    by = Math.max(chipH / 2, Math.min(m.h - chipH / 2, by));
    map.set(s.seat, { left: bx / m.w * 100, top: by / m.h * 100 });
  });
  return map;
}