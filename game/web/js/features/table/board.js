/* 公共牌:普通逐张发牌与跑马两轮揭晓节奏。 */
import { $ } from "../../core/dom.js";
import { cardHtml } from "../../core/cards.js";
import { playSfx, isSfxReady } from "../../core/sfx.js";
import { rt } from "../../state/rt.js";

let ritCommonLen = 0;
const boardView = { hand: "", shown: 0, board2Shown: 0, timer: null,
  back1: -1, back2: -1, animIdx: -1, animIdx2: -1,
  iris1: -1, iris2: -1, ready: false };

/* 跑马揭晓节奏(毫秒):翻转动画 0.4s 与 CSS .card.flip 保持一致 */
const FLIP_MS = 400;
const START_WAIT = 2000;      // 商量好发几次后先等 2s 再开始发牌
const FLOP_STAGGER = 300;     // 三张 flop 在 1s 内发完(0/0.3/0.6s,末张 1.0s 翻完)
const FLOP_WINDOW = FLIP_MS + 2 * FLOP_STAGGER; // 1s:末张 0.6s 开始翻转,0.4s 翻完
const WAIT_BEFORE_BACK = 3000; // 翻牌后等待 3s 再显示下一街牌背
const BACK_HOLD = 1000;        // 牌背显示 1s 后翻转
const RUN_GAP = 3000;          // 发两次时两轮之间间隔 3s
const RIVER_BACK_HOLD = 1600;  // 全下河牌:牌背多停 0.6s,给慢速揭晓做铺垫
const IRIS_MS = 1600;          // 与 CSS .iris-reveal 的 1.6s 保持一致
const LAST_CARD = 4;           // 第 5 张(河牌)是"最后一张牌"
let onUpdate = () => {};
let onReveal = () => {};

export function initBoard(fn, revealFn) {
  onUpdate = fn;
  if (revealFn) onReveal = revealFn;
}

export function boardReveal() {
  return { shown: boardView.shown, board2Shown: boardView.board2Shown };
}

function boardsRevealing(st) {
  if (boardView.back1 >= 0 || boardView.back2 >= 0) return true;
  if (boardView.shown < (st.board || []).length) return true;
  if (!(st.board2 && st.board2.length)) return false;
  return boardView.board2Shown < st.board2.length;
}

function renderBoard(st) {
  const handKey = st.hand_id || "";
  const target = (st.board || []).length;
  const target2 = (st.board2 || []).length;
  ritCommonLen = Math.max(0, Math.min(Number(st.rit_common_len) || 0,
    target, target2 || target));
  const common = target2 ? Math.min(ritCommonLen, target2) : 0;
  if (!boardView.ready) {
    boardView.ready = true;
    boardView.hand = handKey;
    boardView.shown = target;
    boardView.board2Shown = target2;
  } else if (handKey !== boardView.hand) {
    if (boardView.timer) { clearTimeout(boardView.timer); boardView.timer = null; }
    boardView.hand = handKey;
    boardView.shown = 0;
    boardView.board2Shown = 0;
    boardView.back1 = -1;
    boardView.back2 = -1;
    boardView.animIdx = -1;
    boardView.animIdx2 = -1;
    boardView.iris1 = -1;
    boardView.iris2 = -1;
    if (st.hand_state === "betting" && isSfxReady()) {
      // 新一手开局只播一次下注音效,不再连续播两次发牌音
      playSfx("chips", 0, 0.45);
    }
  }
  if (target < boardView.shown) boardView.shown = target;
  if (target2 < boardView.board2Shown) boardView.board2Shown = target2;
  // 第二轮公共牌在开跑时静态显示,只让新增牌逐张出现
  if (target2 && boardView.board2Shown < common) {
    boardView.board2Shown = common;
  }
  // 跑马确认阶段:上一街(如刚发的 flop)若还在逐张翻牌动画中,立即补齐显示并
  // 取消剩余的普通发牌定时器,避免确认条出现后仍有牌在“继续发”的观感
  if (target2 === 0 && st.hand_state === "rit") {
    if (boardView.timer) {
      clearTimeout(boardView.timer);
      boardView.timer = null;
    }
    boardView.shown = target;
    boardView.animIdx = -1;
  }
  // 跑马/全下发完剩余公共牌:发一次与发两次都走同一套揭晓节奏
  const runout = target2 > 0 || !!st.runout;
  if (runout) {
    if ((target > boardView.shown || target2 > boardView.board2Shown)
        && !boardView.timer) {
      scheduleRunout();
    }
  } else if (st.hand_state !== "rit" && target > boardView.shown && !boardView.timer) {
    const step = () => {
      boardView.timer = null;
      const cur = rt.STATE;
      if (!cur || (cur.hand_id || "") !== boardView.hand) return;
      const t = (cur.board || []).length;
      if (boardView.shown < t) {
        boardView.shown += 1;
        boardView.animIdx = boardView.shown - 1;
        playSfx("deal", 0, 0.5);
        try { drawBoard(cur); } finally {
          if (boardView.shown < t) {
            boardView.timer = setTimeout(step, 300);
          } else {
            // 发完最后一张重绘一次,否则操作条始终停留在「发牌中…」的禁用态
            onUpdate();
          }
        }
      }
    };
    // 一条街下注筹码达成一致后先停 1s 再开始发下一街
    boardView.timer = setTimeout(step, 1000);
  }
  drawBoard(st);
  $("#boardNote").textContent = "";
}

/* 跑马揭晓节奏:
   - 翻前(common=0):先等 2s;1s 内发完三张 flop(0/0.3/0.6s 翻转);
     等 3s 显示 turn 牌背,1s 后翻转;等 3s 显示 river 牌背,1s 后翻转。
   - 翻后(已有 flop):先等 2s;直接显示 turn 牌背,1s 后翻转;
     等 3s 显示 river 牌背,1s 后翻转(只剩 river 时直接显示 river 牌背)。
   - 发两次:第一轮最后一张翻转后间隔 3s,第二轮重复同样节奏。
   已经发出的公共牌原地不动,未翻开的牌先以牌背占位。 */
function scheduleRunout() {
  if (boardView.timer) return;
  const st = rt.STATE;
  if (!st) return;
  const target1 = (st.board || []).length;
  const target2 = (st.board2 || []).length;
  const common = target2
    ? Math.min(ritCommonLen, target1, target2)
    : Math.min(ritCommonLen, target1);
  const events = [];
  const push = (at, kind, which, idx, slow = false) =>
    events.push({ at, kind, which, idx, slow });

  /* 某一张跑的揭晓时间线,返回最后一张开始翻转的时刻 */
  const addRun = (which, from, target, startAt) => {
    let t = startAt;
    let lastFlip = startAt;
    const pending = [];
    for (let i = from; i < target; i++) pending.push(i);
    if (!pending.length) return null;
    // 全下跑马的河牌(第 5 张)放慢:牌背多停一会,翻转改用中心扩散动画
    const slowIdx = (target === LAST_CARD + 1 && pending.includes(LAST_CARD))
      ? LAST_CARD : -1;
    const flop = pending.filter((i) => i < 3);
    if (flop.length) {
      flop.forEach((idx, k) => push(t + k * FLOP_STAGGER, "flip", which, idx));
      lastFlip = t + (flop.length - 1) * FLOP_STAGGER;
      t += FLOP_WINDOW;
      if (pending.includes(3)) {
        t += WAIT_BEFORE_BACK;
        push(t, "back", which, 3);
        t += BACK_HOLD;
        push(t, "flip", which, 3);
        lastFlip = t;
      }
      if (pending.includes(4)) {
        t += WAIT_BEFORE_BACK;
        push(t, "back", which, 4);
        t += slowIdx === 4 ? RIVER_BACK_HOLD : BACK_HOLD;
        push(t, "flip", which, 4, slowIdx === 4);
        lastFlip = t;
      }
    } else {
      // 翻后:第一张剩余街直接亮牌背;后续街道各等 3s
      const streets = pending.filter((i) => i >= 3);
      streets.forEach((idx, k) => {
        if (k > 0) t += WAIT_BEFORE_BACK;
        push(t, "back", which, idx);
        const slow = idx === slowIdx;
        t += slow ? RIVER_BACK_HOLD : BACK_HOLD;
        push(t, "flip", which, idx, slow);
        lastFlip = t;
      });
    }
    return lastFlip;
  };

  const from1 = boardView.shown;
  const from2 = common > 0
    ? Math.max(boardView.board2Shown, common) : boardView.board2Shown;
  const end1 = addRun(1, from1, target1, START_WAIT);
  if (target2 > 0) {
    addRun(2, from2, target2, (end1 != null ? end1 : START_WAIT) + RUN_GAP);
  }
  if (!events.length) {
    finishRunout();
    return;
  }
  events.sort((a, b) => a.at - b.at);

  const applyEvent = (ev) => {
    const cur = rt.STATE;
    if (!cur || (cur.hand_id || "") !== boardView.hand) return;
    if (ev.kind === "back") {
      // 牌背以过渡动画出现,不播发牌/翻牌音效
      if (ev.which === 1) boardView.back1 = ev.idx;
      else boardView.back2 = ev.idx;
    } else {
      if (ev.which === 1) {
        boardView.back1 = -1;
        boardView.shown = Math.max(boardView.shown, ev.idx + 1);
        boardView.animIdx = ev.idx;
        boardView.iris1 = ev.slow ? ev.idx : -1;
      } else {
        boardView.back2 = -1;
        boardView.board2Shown = Math.max(boardView.board2Shown, ev.idx + 1);
        boardView.animIdx2 = ev.idx;
        boardView.iris2 = ev.slow ? ev.idx : -1;
      }
      playSfx("deal", 0, 0.52);
    }
    drawBoard(cur);
  };

  let idx = 0;
  const step = () => {
    boardView.timer = null;
    const cur = rt.STATE;
    if (!cur || (cur.hand_id || "") !== boardView.hand ||
        (!(cur.board2 && cur.board2.length) && !cur.runout)) return;
    const ev = events[idx];
    applyEvent(ev);
    idx += 1;
    if (idx < events.length) {
      boardView.timer = setTimeout(step, Math.max(0, events[idx].at - ev.at));
    } else {
      // 最后一手牌动画播完再重绘结算态;全下河牌用 1.5s 慢速动画
      const tail = ev.kind === "flip" && ev.slow ? IRIS_MS : FLIP_MS;
      boardView.timer = setTimeout(finishRunout, tail);
    }
  };
  boardView.timer = setTimeout(step, events[0].at);
}

/* 揭晓结束:补齐显示张数并恢复操作条/结算展示 */
function finishRunout() {
  if (boardView.timer) { clearTimeout(boardView.timer); boardView.timer = null; }
  const cur = rt.STATE;
  if (!cur || (cur.hand_id || "") !== boardView.hand) return;
  boardView.shown = (cur.board || []).length;
  boardView.board2Shown = (cur.board2 || []).length;
  boardView.back1 = -1;
  boardView.back2 = -1;
  boardView.animIdx = -1;
  boardView.animIdx2 = -1;
  boardView.iris1 = -1;
  boardView.iris2 = -1;
  drawBoard(cur);
  onUpdate();
}

/* 结算高亮:赢家最佳牌型用到的公共牌保持原色,其余淡出。 */
function winSets(st) {
  if (!st.result || boardsRevealing(st)) return null;
  const w1 = st.result.win_board1 || [];
  const w2 = st.result.win_board2 || [];
  if (!w1.length && !w2.length) return null;
  return { w1: new Set(w1), w2: new Set(w2) };
}

const dimCls = (set, i) => (set && set.size && !set.has(i) ? "dim" : "");
/* 全下河牌的慢速中心扩散动画类(动画本身在 05-cards.css 的 .iris-reveal) */
const irisCls = (idx, i) => (idx === i ? "iris-reveal" : "");

function drawBoard(st) {
  const box = $("#board");
  const felt = box.closest(".felt");
  const board = st.board || [];
  const board2 = st.board2 || [];
  const w = winSets(st);
  let html = "";
  if (board2.length) {
    const common = Math.min(ritCommonLen, board.length, board2.length);
    if (common > 0) {
      // 共享公共牌沿用普通 5 张公共牌的槽位;两轮转/河在右侧两列
      // 按同尺寸上下居中叠放,后发的下层压住上层
      box.classList.remove("two-runs");
      box.classList.add("rit-split");
      for (let i = 0; i < Math.min(boardView.shown, common); i++) {
        const dim = w && !w.w1.has(i) && !w.w2.has(i) ? "dim" : "";
        html += cardHtml(board[i], false, i === boardView.animIdx, dim);
      }
      const runLen = Math.max(board.length, board2.length);
      for (let j = common; j < runLen; j++) {
        const c1 = j < boardView.shown
          ? cardHtml(board[j], false, j === boardView.animIdx,
            ("rit-a " + irisCls(boardView.iris1, j) +
             (w ? " " + dimCls(w.w1, j) : "")).trim())
          : (j === boardView.back1 ? '<div class="card back rit-a"></div>' : "");
        const c2 = j < boardView.board2Shown
          ? cardHtml(board2[j], false, j === boardView.animIdx2,
            ("rit-b " + irisCls(boardView.iris2, j) +
             (w ? " " + dimCls(w.w2, j) : "")).trim())
          : (j === boardView.back2 ? '<div class="card back rit-b"></div>' : "");
        html += `<div class="rit-col">${c1}${c2}</div>`;
      }
    } else {
      // 还没发出公共牌:两轮各占一整行,后发的下层压住上层
      box.classList.remove("rit-split");
      box.classList.add("two-runs");
      let row1 = "";
      for (let i = 0; i < 5; i++) {
        row1 += i < boardView.shown
          ? cardHtml(board[i], false, i === boardView.animIdx,
            (irisCls(boardView.iris1, i) + (w ? " " + dimCls(w.w1, i) : "")).trim())
          : (i === boardView.back1
            ? '<div class="card back"></div>'
            : '<span class="card-slot"></span>');
      }
      let row2 = "";
      for (let i = 0; i < 5; i++) {
        row2 += i < boardView.board2Shown
          ? cardHtml(board2[i], false, i === boardView.animIdx2,
            (irisCls(boardView.iris2, i) + (w ? " " + dimCls(w.w2, i) : "")).trim())
          : (i === boardView.back2
            ? '<div class="card back"></div>'
            : '<span class="card-slot"></span>');
      }
      html = `<div class="run-row run1">${row1}</div>` +
        `<div class="run-row run2">${row2}</div>`;
    }
    if (felt) felt.classList.toggle("rit-mode", common > 0);
  } else {
    box.classList.remove("two-runs", "rit-split");
    if (felt) felt.classList.remove("rit-mode");
    for (let i = 0; i < board.length; i++) {
      if (i < boardView.shown) {
        html += cardHtml(board[i], false, i === boardView.animIdx,
          (irisCls(boardView.iris1, i) + (w ? " " + dimCls(w.w1, i) : "")).trim());
      } else if (i === boardView.back1) {
        html += '<div class="card back"></div>';
      }
    }
  }
  box.innerHTML = html;
  boardView.animIdx = -1;
  boardView.animIdx2 = -1;
  // iris 标记只用于这一帧(动画由 CSS 播完),避免重绘重复触发
  boardView.iris1 = -1;
  boardView.iris2 = -1;
  onReveal();
}


export function boardDealing(st) {
  return boardView.shown < (st.board || []).length;
}
export { boardsRevealing, renderBoard };
