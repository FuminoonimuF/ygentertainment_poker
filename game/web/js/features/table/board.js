/* 公共牌:普通逐张发牌与跑马两轮揭晓节奏。 */
import { $ } from "../../core/dom.js";
import { cardHtml } from "../../core/cards.js";
import { playSfx, isSfxReady } from "../../core/sfx.js";
import { rt } from "../../state/rt.js";
import { timing } from "../../core/timing.js";
import { dealFxOn } from "../../core/fx.js";

let ritCommonLen = 0;
const boardView = { hand: "", shown: 0, board2Shown: 0, timer: null,
  liveShown: 0, liveShown2: 0, finalizing: false, liveTimers: [],
  back1: -1, back2: -1, animIdx: -1, animIdx2: -1,
  iris1: -1, iris2: -1, ready: false };

function clearLiveTimers() {
  (boardView.liveTimers || []).forEach((id) => clearTimeout(id));
  boardView.liveTimers = [];
}

/* 结算时钟:最后一个玩家行动后等待 settle_remaining(常规 1s / 跑马河牌发完后 3s)
   才进入结算画面;结算画面开始时立即显示结果并触发筹码归属动画。 */
let settleClock = { key: "", until: 0, timer: null, mode: "normal" };

function resultKey(st) {
  if (!st || !st.result) return "";
  return st.result.hand_id || st.hand_id || "";
}

function settleClockActive(st) {
  if (!st || st.hand_state !== "idle" || !st.result) return false;
  const key = resultKey(st);
  return !!key && settleClock.key === key && performance.now() < settleClock.until;
}

function clearSettleClock() {
  if (settleClock.timer) { clearTimeout(settleClock.timer); settleClock.timer = null; }
  settleClock = { key: "", until: 0, timer: null, mode: "normal" };
}

function maybeStartSettleClock(st) {
  if (!st || st.hand_state !== "idle" || !st.result) return;
  const key = resultKey(st);
  if (!key || settleClock.key === key) return;
  clearSettleClock();
  const isRunout = !!(st.runout || st.two_runs ||
    (st.board2 && st.board2.length));
  const mode = isRunout ? "runout" : "normal";
  const raw = st.settle_remaining;
  const sec = raw == null ? 0 : Number(raw);
  const waitMs = Math.max(0, Number.isFinite(sec) ? sec * 1000 : 0);
  settleClock = { key, until: performance.now() + waitMs, timer: null, mode };
  if (waitMs > 0) {
    settleClock.timer = setTimeout(() => {
      settleClock.timer = null;
      const cur = rt.STATE;
      if (resultKey(cur) === key) onUpdate();
    }, waitMs + 20);
  }
}

export function showHoldActive() {
  // 仅常规摊牌结算前隐藏对手底牌;跑马发牌阶段保持原有展示
  return settleClock.mode === "normal" && settleClockActive(rt.STATE);
}

/* 发牌/跑马时长全部来自 core/timing.js(即 game/web/timing.json) */
function normalDealDelay(shown, target) {
  const d = timing().deal || {};
  if (shown === 0 && target >= 3) return Number(d.flop_first_delay_ms) || 1000;
  if (shown > 0 && shown < 3 && target >= 3) return Number(d.flop_card_interval_ms) || 300;
  if (shown === 3 && target >= 4) return Number(d.turn_reveal_delay_ms) || 1000;
  if (shown === 4 && target >= 5) return Number(d.river_reveal_delay_ms) || 1000;
  return Number(d.street_wait_ms) || 1000;
}
let onUpdate = () => {};
let onReveal = () => {};

export function initBoard(fn, revealFn) {
  onUpdate = fn;
  if (revealFn) onReveal = revealFn;
}

export function boardReveal() {
  // 牌型/胜率只按“翻转动画已经完成”的牌计算,不提前使用刚开始翻转的牌
  return { shown: boardView.liveShown, board2Shown: boardView.liveShown2 };
}

function boardsRevealing(st) {
  if (settleClockActive(st)) return true;
  if (boardView.finalizing) return true;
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
    boardView.liveShown = target;
    boardView.liveShown2 = target2;
    boardView.finalizing = false;
  } else if (handKey !== boardView.hand) {
    if (boardView.timer) { clearTimeout(boardView.timer); boardView.timer = null; }
    clearLiveTimers();
    clearSettleClock();
    boardView.finalizing = false;
    boardView.hand = handKey;
    boardView.shown = 0;
    boardView.board2Shown = 0;
    boardView.liveShown = 0;
    boardView.liveShown2 = 0;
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
  // 必须在本手 key 初始化/重置之后再建立结算时钟(否则重连/直达结算态会被清掉)
  maybeStartSettleClock(st);
  if (target < boardView.shown) boardView.shown = target;
  if (target2 < boardView.board2Shown) boardView.board2Shown = target2;
  if (target < boardView.liveShown) boardView.liveShown = target;
  if (target2 < boardView.liveShown2) boardView.liveShown2 = target2;
  // 第二轮公共牌在开跑时静态显示,只让新增牌逐张出现
  if (target2 && boardView.board2Shown < common) {
    boardView.board2Shown = common;
  }
  if (target2 && boardView.liveShown2 < common) {
    boardView.liveShown2 = common;
  }
  // 跑马确认阶段:上一街(如刚发的 flop)若还在逐张翻牌动画中,立即补齐显示并
  // 取消剩余的普通发牌定时器,避免确认条出现后仍有牌在“继续发”的观感
  if (target2 === 0 && st.hand_state === "rit") {
    if (boardView.timer) {
      clearTimeout(boardView.timer);
      boardView.timer = null;
    }
    boardView.shown = target;
    boardView.liveShown = target;
    boardView.liveShown2 = boardView.board2Shown;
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
            boardView.timer = setTimeout(step,
              normalDealDelay(boardView.shown, t));
          } else {
            // 发完最后一张重绘一次,否则操作条始终停留在「发牌中…」的禁用态
            onUpdate();
          }
        }
      }
    };
    // 一条街下注筹码达成一致后先按配置等待,再开始发下一街
    boardView.timer = setTimeout(step, normalDealDelay(boardView.shown, target));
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
  boardView.finalizing = true;
  const dCfg = timing().deal || {};
  const rCfg = timing().rit || {};
  const FLIP_MS = Number(dCfg.flip_duration_ms) || 400;
  const START_WAIT = Number(rCfg.start_wait_ms) || 2000;
  const FLOP_STAGGER = Number(rCfg.flop_stagger_ms) || 300;
  const FLOP_WINDOW = FLIP_MS + 2 * FLOP_STAGGER;
  const WAIT_BEFORE_BACK = Number(rCfg.back_wait_ms) || 3000;
  const BACK_HOLD = Number(rCfg.back_hold_ms) || 1000;
  const RUN_GAP = Number(rCfg.run_gap_ms) || 3000;
  const target1 = (st.board || []).length;
  const target2 = (st.board2 || []).length;
  const common = target2
    ? Math.min(ritCommonLen, target1, target2)
    : Math.min(ritCommonLen, target1);
  const events = [];
  const push = (at, kind, which, idx, slow = false) =>
    events.push({ at, kind, which, idx, slow });
  // 仅发两次(跑马)的河牌放慢并用中心扩散特效;普通单轮河牌按普通翻牌
  const IRIS_MS = Number(rCfg.iris_duration_ms) || 1600;
  const RIVER_SLOW_HOLD = IRIS_MS;
  const twoRuns = target2 > 0;

  /* 某一张跑的揭晓时间线,返回最后一张开始翻转的时刻 */
  const addRun = (which, from, target, startAt) => {
    let t = startAt;
    let lastFlip = startAt;
    const pending = [];
    for (let i = from; i < target; i++) pending.push(i);
    if (!pending.length) return null;
    // 河牌揭晓节奏固定,保证多端与服务端结算开始时间一致;
    // 中心扩散特效仅用于发两次的跑马河牌,且受 dealFxOn() 开关控制
    const slowIdx = (twoRuns && target === 5 && pending.includes(4)) ? 4 : -1;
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
        t += slowIdx === 4 ? Math.max(BACK_HOLD, RIVER_SLOW_HOLD) : BACK_HOLD;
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
        t += slow ? Math.max(BACK_HOLD, RIVER_SLOW_HOLD) : BACK_HOLD;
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
        boardView.iris1 = ev.slow && dealFxOn() ? ev.idx : -1;
      } else {
        boardView.back2 = -1;
        boardView.board2Shown = Math.max(boardView.board2Shown, ev.idx + 1);
        boardView.animIdx2 = ev.idx;
        boardView.iris2 = ev.slow && dealFxOn() ? ev.idx : -1;
      }
      playSfx("deal", 0, 0.52);
      // 等这张牌翻转动画完成后再更新实时胜率与牌型
      const flipMs = Number((timing().deal || {}).flip_duration_ms) || 400;
      const handKey = boardView.hand;
      const liveId = setTimeout(() => {
        boardView.liveTimers = boardView.liveTimers.filter((id) => id !== liveId);
        const now = rt.STATE;
        if (!now || (now.hand_id || "") !== handKey) return;
        if (ev.which === 1) {
          boardView.liveShown = Math.max(boardView.liveShown, ev.idx + 1);
        } else {
          boardView.liveShown2 = Math.max(boardView.liveShown2, ev.idx + 1);
        }
        onReveal();
      }, flipMs);
      boardView.liveTimers.push(liveId);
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
      // 最后一张牌翻完(等待翻牌动画结束);停顿 3s 进入结算由 settleClock 控制
      const tail = ev.kind === "flip"
        ? (ev.slow ? Math.max(FLIP_MS, IRIS_MS) : FLIP_MS) : 0;
      boardView.timer = setTimeout(finishRunout, tail);
    }
  };
  boardView.timer = setTimeout(step, events[0].at);
}

/* 揭晓结束:补齐显示张数并恢复操作条/结算展示 */
function finishRunout() {
  if (boardView.timer) { clearTimeout(boardView.timer); boardView.timer = null; }
  clearLiveTimers();
  const cur = rt.STATE;
  if (!cur || (cur.hand_id || "") !== boardView.hand) return;
  boardView.finalizing = false;
  boardView.shown = (cur.board || []).length;
  boardView.board2Shown = (cur.board2 || []).length;
  boardView.liveShown = boardView.shown;
  boardView.liveShown2 = boardView.board2Shown;
  boardView.back1 = -1;
  boardView.back2 = -1;
  boardView.animIdx = -1;
  boardView.animIdx2 = -1;
  boardView.iris1 = -1;
  boardView.iris2 = -1;
  drawBoard(cur);
  // settleClock 未到点时 render 仍保持派彩前状态;到点由 settleClock 定时器触发结算画面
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
/* 全下河牌的中心扩散动画类(样式在 05-cards.css) */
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
        html += cardHtml(board[i], false, i === boardView.animIdx,
          (irisCls(boardView.iris1, i) + " " + dim).trim());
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
  boardView.iris1 = -1;
  boardView.iris2 = -1;
  onReveal();
}


export function boardDealing(st) {
  return boardView.shown < (st.board || []).length;
}
export { boardsRevealing, renderBoard };
