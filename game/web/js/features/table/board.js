/* 公共牌:普通逐张发牌与跑马两轮揭晓节奏。 */
import { $ } from "../../core/dom.js";
import { cardHtml } from "../../core/cards.js";
import { playSfx, isSfxReady } from "../../core/sfx.js";
import { rt } from "../../state/rt.js";

let ritCommonLen = 0;
const boardView = { hand: "", shown: 0, board2Shown: 0, timer: null,
  dealTimer: null, animIdx: -1, animIdx2: -1, ready: false };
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
    if (boardView.dealTimer) {
      clearTimeout(boardView.dealTimer);
      boardView.dealTimer = null;
    }
    boardView.hand = handKey;
    boardView.shown = 0;
    boardView.board2Shown = 0;
    boardView.animIdx = -1;
    boardView.animIdx2 = -1;
    if (st.hand_state === "betting" && isSfxReady()) {
      playSfx("deal", 0, 0.38);
      playSfx("deal", 430, 0.34);
    }
  }
  if (target < boardView.shown) boardView.shown = target;
  if (target2 < boardView.board2Shown) boardView.board2Shown = target2;
  // 第二轮公共牌在开跑时静态显示,只让新增牌逐张出现
  if (target2 && boardView.board2Shown < common) {
    boardView.board2Shown = common;
  }
  if (target2 > 0) {
    // 跑马:先第一轮、间隔 3 秒后第二轮,各自按翻牌→2s→转牌→2s→河牌发
    if ((target > boardView.shown || target2 > boardView.board2Shown)
        && !boardView.timer) {
      scheduleRunout();
    }
  } else if (target > boardView.shown && !boardView.timer) {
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
    boardView.timer = setTimeout(step, boardView.shown ? 300 : 280);
  }
  drawBoard(st);
  $("#boardNote").textContent = "";
}

/* 跑马揭晓节奏:先发第一轮(翻牌→2s→转牌→2s→河牌),间隔 3 秒后
   再发第二轮,同样节奏;第二轮河牌 2 秒后宣布结果(底池全程保持显示)。
   已经发出的公共牌原地不动,两轮新增牌在右侧上下叠放,后发的下层压住上层。 */
function scheduleRunout() {
  if (boardView.timer) return;
  const STEP = 2000;
  const RUN_GAP = 3000;
  const RESULT_WAIT = 2000;
  const queue = [];
  const run1 = [3, 4, 5].filter((n) => n > boardView.shown);
  run1.forEach((n, i) => queue.push({ at: i * STEP, which: 1, n }));
  const base2 = (run1.length ? (run1.length - 1) * STEP : 0) + RUN_GAP;
  const done2 = Math.max(boardView.board2Shown,
    Math.min(ritCommonLen, (rt.STATE.board || []).length,
      (rt.STATE.board2 || []).length));
  [3, 4, 5].filter((n) => n > done2)
    .forEach((n, i) => queue.push({ at: base2 + i * STEP, which: 2, n }));
  if (!queue.length) return;
  const lastAt = queue[queue.length - 1].at;

  // 翻前全下时第一轮/第二轮的翻牌要一次亮 3 张:按普通翻牌节奏逐张发,
  // 每张各响一次发牌音,保持与常规翻牌一致的频率。
  const apply = (which, n) => {
    const cur = rt.STATE;
    if (!cur) return;
    const shown = which === 1 ? boardView.shown : boardView.board2Shown;
    const t = Math.min(n, ((which === 1 ? cur.board : cur.board2) || []).length);
    if (t <= shown) return;
    const revealOne = (i, last) => {
      const cc = rt.STATE;
      if (!cc || (cc.hand_id || "") !== boardView.hand) return;
      if (which === 1) {
        boardView.shown = i + 1;
        boardView.animIdx = i;
      } else {
        boardView.board2Shown = i + 1;
        boardView.animIdx2 = i;
      }
      playSfx("deal", 0, 0.5);
      drawBoard(cc);
      boardView.dealTimer = last
        ? null : setTimeout(() => revealOne(i + 1, i + 2 >= t), 300);
    };
    revealOne(shown, shown + 1 >= t);
  };

  const step = (idx) => {
    boardView.timer = null;
    const cur = rt.STATE;
    if (!cur || (cur.hand_id || "") !== boardView.hand ||
        !(cur.board2 && cur.board2.length)) return;
    if (idx < queue.length) {
      apply(queue[idx].which, queue[idx].n);
      const nextAt = idx + 1 < queue.length
        ? queue[idx + 1].at : lastAt + RESULT_WAIT;
      boardView.timer = setTimeout(() => step(idx + 1),
        nextAt - queue[idx].at);
    } else {
      if (boardView.dealTimer) {
        clearTimeout(boardView.dealTimer);
        boardView.dealTimer = null;
      }
      boardView.shown = (cur.board || []).length;
      boardView.board2Shown = (cur.board2 || []).length;
      boardView.animIdx = -1;
      boardView.animIdx2 = -1;
      drawBoard(cur);
      onUpdate();
    }
  };
  boardView.timer = setTimeout(() => step(0), 350);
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
            "rit-a" + (w ? " " + dimCls(w.w1, j) : ""))
          : "";
        const c2 = j < boardView.board2Shown
          ? cardHtml(board2[j], false, j === boardView.animIdx2,
            "rit-b" + (w ? " " + dimCls(w.w2, j) : ""))
          : "";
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
            w ? dimCls(w.w1, i) : "")
          : '<span class="card-slot"></span>';
      }
      let row2 = "";
      for (let i = 0; i < 5; i++) {
        row2 += i < boardView.board2Shown
          ? cardHtml(board2[i], false, i === boardView.animIdx2,
            w ? dimCls(w.w2, i) : "")
          : '<span class="card-slot"></span>';
      }
      html = `<div class="run-row run1">${row1}</div>` +
        `<div class="run-row run2">${row2}</div>`;
    }
    if (felt) felt.classList.toggle("rit-mode", common > 0);
  } else {
    box.classList.remove("two-runs", "rit-split");
    if (felt) felt.classList.remove("rit-mode");
    board.slice(0, boardView.shown).forEach((c, i) => {
      html += cardHtml(c, false, i === boardView.animIdx,
        w ? dimCls(w.w1, i) : "");
    });
  }
  box.innerHTML = html;
  boardView.animIdx = -1;
  boardView.animIdx2 = -1;
  onReveal();
}


export function boardDealing(st) {
  return boardView.shown < (st.board || []).length;
}
export { boardsRevealing, renderBoard };
