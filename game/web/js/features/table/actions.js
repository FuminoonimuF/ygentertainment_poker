/* 行动区:弃牌/过牌/跟注/加注、预输入、全下确认、房主控制。整体保持单模块。 */
import { $, toast } from "../../core/dom.js";
import { tt, loc } from "../../core/i18n.js";
import { fmtChips } from "../../core/format.js";
import { rt } from "../../state/rt.js";
import { send } from "../../net/ws.js";
import { boardDealing } from "./board.js";
import { tsec } from "../../core/timing.js";
import { renderShowGroup } from "./seats.js";

let raiseLimits = null;
let preAction = null;
let preHand = "";
let actionLockUntil = 0;
let allInBypass = false;
let allInConfirm = null;

function allInAmount(st, action, amount) {
  const me = st.seats.find((s) => s.pid === st.you);
  const legal = st.legal;
  if (!me || !legal) return 0;
  const stack = Number(me.stack) || 0;
  if (action === "call") {
    const call = Number(legal.call) || 0;
    return call > 0 && stack > 0 && call >= stack ? stack : 0;
  }
  if (action === "raise_to") {
    const max = legal.raise && Number(legal.raise.max_to);
    return max && stack > 0 && Number(amount) >= max ? stack : 0;
  }
  return 0;
}

function askAllIn(amountText, onConfirm) {
  allInConfirm = onConfirm;
  $("#allinAmount").textContent = amountText;
  $("#allinMask").hidden = false;
  loc($("#allinMask"));
}

function performAction(action, amount) {
  if (Date.now() < actionLockUntil) return false;
  if (rt.STATE && !allInBypass) {
    const allin = allInAmount(rt.STATE, action, amount);
    if (allin > 0) {
      askAllIn(fmtChips(allin), () => {
        allInBypass = true;
        try { performAction(action, amount); } finally { allInBypass = false; }
      });
      return false;
    }
  }
  const msg = { t: "action", action: action };
  if (amount !== undefined) msg.amount = amount;
  if (!send(msg)) return false;
  // 防止移动端连点在状态回包前重复发送行动
  actionLockUntil = Date.now() + tsec("feedback", "action_lock_ms", 650);
  const lock = actionLockUntil;
  setTimeout(() => {
    if (actionLockUntil === lock && rt.STATE) renderActions(rt.STATE);
  }, tsec("feedback", "action_lock_refresh_ms", 680));
  return true;
}


function controlIcon(kind) {
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  if (kind === "pause") {
    return svg('<rect x="6" y="5" width="4" height="14" rx="1"/>' +
      '<rect x="14" y="5" width="4" height="14" rx="1"/>');
  }
  if (kind === "stop") {
    return svg('<rect x="6" y="6" width="12" height="12" rx="2"/>');
  }
  return svg('<path d="M7 5l12 7-12 7z"/>');
}

function streetHasBet(st) {
  return !!(st && (st.seats || []).some((s) => Number(s.bet) > 0));
}

function betRaiseLabel(st) {
  return tt(streetHasBet(st) ? "加注" : "下注");
}

function setRaiseValue(value) {
  if (!raiseLimits) return;
  const n = Math.max(raiseLimits.min, Math.min(raiseLimits.max,
    Math.round(Number(value) || raiseLimits.min)));
  $("#raiseSlider").value = n;
  $("#raiseInput").value = n;
  const bb = Number(rt.STATE && rt.STATE.settings && rt.STATE.settings.bb) || 1;
  const bbVal = n / bb;
  const bbText = (Number.isInteger(bbVal) ? bbVal : Number(bbVal.toFixed(2))) + "BB";
  const bbEl = $("#raiseBB");
  if (bbEl) bbEl.textContent = bbText;
  $("#raiseHint").textContent =
    `${betRaiseLabel(rt.STATE)} ${fmtChips(n)}`;
  loc($("#raiseWrap"));
  loc($("#raiseHint"));
}

function openRaisePanel(st) {
  if (!st.legal || !st.legal.raise) return;
  raiseLimits = { min: st.legal.raise.min_to, max: st.legal.raise.max_to };
  const sl = $("#raiseSlider");
  const inp = $("#raiseInput");
  sl.min = inp.min = raiseLimits.min;
  sl.max = inp.max = raiseLimits.max;
  $("#raiseWrap").hidden = false;
  $("#raiseHint").hidden = false;
  $("#actionBar").classList.add("raising");
  const tv = $("#tableView");
  if (tv) tv.classList.add("raising");
  const confirmBtn = $("#raiseConfirm");
  if (confirmBtn) confirmBtn.textContent = betRaiseLabel(st);
  setRaiseValue(raiseLimits.min);
}

function closeRaisePanel() {
  $("#raiseWrap").hidden = true;
  $("#raiseHint").hidden = true;
  $("#actionBar").classList.remove("raising");
  const tv = $("#tableView");
  if (tv) tv.classList.remove("raising");
}

function potRaiseValue(fraction) {
  const st = rt.STATE;
  if (!st || !raiseLimits) return raiseLimits ? raiseLimits.min : 0;
  const me = st.seats.find((s) => s.pid === st.you);
  const ownBet = Number(me && me.bet) || 0;
  const call = Number(st.legal && st.legal.call) || 0;
  const potAfterCall = (Number(st.pot) || 0) + call;
  // 先跟注,再按跟注后的底池比例加注;返回值为本街总注额
  return ownBet + call + Math.round(potAfterCall * fraction);
}

function actionClick(action) {
  const st = rt.STATE;
  if (!st) return;
  const me = st.seats.find((s) => s.pid === st.you);
  if (!me || me.away || me.folded || me.all_in) return;
  const dealing = boardDealing(st);
  const myTurn = st.actor === st.you && st.hand_state === "betting" &&
    st.legal && Object.keys(st.legal).length && !dealing;
  if (myTurn) {
    if (action === "check" && !st.legal.check) return;
    if (action === "call" && !st.legal.call) return;
    if (!performAction(action)) return;
    preAction = null;
    renderActions(st);
    return;
  }
  if (st.hand_state === "betting" && me.in_hand) {
    preAction = preAction === action ? null : action;
    renderActions(st);
  }
}

function renderActions(st) {
  const dealing = boardDealing(st);
  const me = st.seats.find((s) => s.pid === st.you);
  const meAway = !!(me && me.away);
  const inHand = !!(me && me.in_hand && !me.folded && !me.all_in);
  const activeCount = (st.seats || []).filter((x) => x.stack > 0 && !x.sitting_out).length;
  const awayWaiting = (st.seats || []).some((x) => x.away && x.stack > 0);
  const bustedWaiting = (st.seats || []).some((x) => x.stack <= 0 && !x.is_bot);
  const locked = Date.now() < actionLockUntil;
  const paused = st.session === "paused";
  const mine = !paused && st.actor === st.you && st.hand_state === "betting" &&
    st.legal && Object.keys(st.legal).length && !locked;
  $("#actionBar").classList.toggle("your-turn", !!mine && !dealing);
  $("#actionBar").classList.toggle("pre-mode",
    st.hand_state === "betting" && inHand && !mine && !meAway);
  if (st.hand_id !== preHand) { preHand = st.hand_id || ""; preAction = null; }
  if (!inHand || meAway || st.hand_state !== "betting" || paused) preAction = null;
  const bFold = $("#actFold"), bCheck = $("#actCheck"),
    bCall = $("#actCall"), bRaise = $("#actRaise");
  [bFold, bCheck, bCall, bRaise].forEach((b) => (b.disabled = true));
  bRaise.textContent = betRaiseLabel(st);
  closeRaisePanel();
  $("#waitLabel").textContent = "";
  let preSent = false, preFailed = false;
  if (mine && !dealing) {
    const legal = st.legal;
    if (preAction) {
      let act = preAction, ok = false;
      if (act === "fold") ok = true;
      else if (act === "check" && legal.check) ok = true;
      else if (act === "call" && legal.call) ok = true;
      else if (act === "call" && legal.check) { act = "check"; ok = true; }
      if (ok) {
        preSent = performAction(act);
      } else {
        preFailed = true;
      }
      preAction = null;
    }
    if (!preSent) {
      bFold.disabled = false;
      bCheck.disabled = !legal.check;
      bCall.disabled = !legal.call;
      bCall.textContent = legal.call ? `跟注 ${fmtChips(legal.call)}` : "跟注";
      bRaise.disabled = !legal.raise;
      bRaise.textContent = betRaiseLabel(st);
      if (legal.raise) {
        bRaise.onclick = () => openRaisePanel(st);
      }
    }
  } else if (st.hand_state === "betting" && inHand && !meAway && !dealing &&
             !locked && !paused) {
    // 预输入:未轮到时可提前选择 弃牌/过牌/跟注(互斥)
    bFold.disabled = false;
    bCheck.disabled = false;
    bCall.disabled = false;
    bRaise.disabled = true;
    bRaise.textContent = betRaiseLabel(st);
    bCheck.textContent = tt("过牌");
    bCall.textContent = tt("跟注");
  }
  if (meAway) {
    [bFold, bCheck, bCall, bRaise].forEach((b) => (b.disabled = true));
    preAction = null;
  }
  bFold.classList.toggle("pre", !mine && preAction === "fold");
  bCheck.classList.toggle("pre", !mine && preAction === "check");
  bCall.classList.toggle("pre", !mine && preAction === "call");
  bFold.setAttribute("aria-pressed", String(preAction === "fold"));
  bCheck.setAttribute("aria-pressed", String(preAction === "check"));
  bCall.setAttribute("aria-pressed", String(preAction === "call"));
  const awayBtn = $("#awayBtn");
  if (awayBtn) {
    awayBtn.textContent = meAway ? tt("回座") : tt("暂离");
    awayBtn.classList.toggle("active", meAway);
  }

  // 房主:右上角「开始/暂停/继续」+「结束」
  const sessionBtn = $("#sessionBtn");
  const endBtn = $("#endGameBtn");
  sessionBtn.hidden = !st.is_host;
  endBtn.hidden = !st.is_host;
  if (st.is_host) {
    const active = st.seats.filter((s) => s.stack > 0 && !s.sitting_out).length;
    const sessLabel = st.session === "running" ? "暂停" :
      (st.session === "paused" ? "继续" : "开始");
    sessionBtn.innerHTML = controlIcon(st.session === "running" ? "pause" : "play");
    sessionBtn.title = tt(sessLabel);
    sessionBtn.setAttribute("aria-label", tt(sessLabel));
    endBtn.innerHTML = controlIcon("stop");
    endBtn.title = tt("结束");
    endBtn.setAttribute("aria-label", tt("结束"));
    const handBusy = st.hand_state === "betting" || st.hand_state === "rit";
    // 对局中暂停时房主仍可点「继续」恢复本手,只有等待开始才需满足人数
    sessionBtn.disabled = st.session === "waiting" && (handBusy || active < 2);
    // 终止游戏随时可用(对局中结束会作废当前手牌并退还本手筹码)
    endBtn.disabled = false;
    if (st.session === "waiting" && active < 2) {
      $("#waitLabel").textContent = "至少 2 名玩家买入后可开始";
    }
  }

  if (meAway) {
    $("#waitLabel").textContent = "已暂离,点击「回座」返回牌桌";
  } else if (paused) {
    $("#waitLabel").textContent = st.is_host
      ? "游戏已暂停,点击右上角「继续」恢复"
      : "游戏已暂停,等待房主继续";
  } else if (locked && st.hand_state === "betting" && st.actor === st.you) {
    $("#waitLabel").textContent = "行动已提交…";
  } else if (mine && !dealing && !preSent) {
    $("#waitLabel").textContent = "轮到你行动";
  } else if (preSent) {
    $("#waitLabel").textContent = "已提交预输入…";
  } else if (preAction) {
    const names = { fold: "弃牌", check: "过牌", call: "跟注" };
    $("#waitLabel").textContent = tt("预输入") + ": " + tt(names[preAction]);
  } else if (preFailed) {
    $("#waitLabel").textContent = "预输入不可用,请选择行动";
  } else if (st.hand_state === "betting" && dealing) {
    $("#waitLabel").textContent = "发牌中…";
  } else if (st.hand_state === "betting" && !st.actor && !paused) {
    $("#waitLabel").textContent = "等待发牌…";
  } else if (st.hand_state === "betting" && st.actor && st.actor !== st.you) {
    const who = st.seats.find((s) => s.pid === st.actor);
    $("#waitLabel").textContent = who
      ? `等待 ${who.name} 行动…${inHand ? " · 可预输入" : ""}` : "";
  } else if (st.hand_state === "rit") {
    $("#waitLabel").textContent = "跑马确认中…";
  } else if (st.hand_state === "idle" &&
             st.session === "running" && activeCount < 2) {
    const msg = awayWaiting && bustedWaiting
      ? "等待玩家回座或补码…"
      : (awayWaiting ? "等待玩家回座…" : "等待玩家补码…");
    $("#waitLabel").textContent = msg;
  } else if (st.hand_state === "idle") {
    if (!st.is_host) {
      let msg = st.session === "waiting" ? "等待房主开始游戏" :
        (st.session === "paused" ? "游戏已暂停,等待房主继续" : "等待下一手…");
      if (st.session === "waiting" && activeCount < 2) {
        msg = awayWaiting && bustedWaiting ? "等待玩家回座或补码…"
          : (awayWaiting ? "等待玩家回座…" : "等待玩家补码…");
      }
      $("#waitLabel").textContent = msg;
    } else if (st.session === "running") {
      $("#waitLabel").textContent = "即将开始下一手…";
    } else if (st.session === "waiting") {
      if (activeCount >= 2) $("#waitLabel").textContent = "点击右上角「开始」发牌";
    } else if (st.session === "paused") {
      $("#waitLabel").textContent = "游戏已暂停,点击右上角「继续」恢复";
    }
  }
  if (!meAway && st.hand_state === "idle" && (st.show_remaining || 0) > 0 &&
      (st.show_choices || []).length > 0) {
    $("#waitLabel").textContent = `本手结束 · 可在 ${Math.ceil(st.show_remaining)}s 内 Show 底牌`;
  }
  renderShowGroup(st);
}


export function getRaiseLimits() { return raiseLimits; }
export function applyRaisePreset(kind, pot) {
  if (kind === "min") setRaiseValue(raiseLimits && raiseLimits.min);
  else if (pot) setRaiseValue(potRaiseValue(Number(pot)));
}
export function sendAllIn() {
  if (!raiseLimits || !performAction("raise_to", raiseLimits.max)) return;
  closeRaisePanel();
}
export function sendRaiseInput() {
  if (!raiseLimits) return;
  let n = Math.round(Number($("#raiseInput").value));
  if (!Number.isFinite(n)) n = raiseLimits.min;
  if (n < raiseLimits.min) {
    n = raiseLimits.min;
    toast(`已按最小加注 ${fmtChips(n)}`);
  }
  if (n > raiseLimits.max) {
    n = raiseLimits.max;
    toast(`已按最大加注 ${fmtChips(n)}(全下)`);
  }
  setRaiseValue(n);
  // 通过加注面板直接确认全下上限时不再弹二次确认框
  const toAllIn = n >= raiseLimits.max;
  if (toAllIn) allInBypass = true;
  let ok = false;
  try {
    ok = performAction("raise_to", n);
  } finally {
    if (toAllIn) allInBypass = false;
  }
  if (!ok) return;
  closeRaisePanel();
}
export function cancelAllIn() {
  allInConfirm = null;
  $("#allinMask").hidden = true;
}
export function confirmAllIn() {
  const cb = allInConfirm;
  allInConfirm = null;
  $("#allinMask").hidden = true;
  if (cb) cb();
}
export function resetActionLock() { actionLockUntil = 0; }
export function clearPreAction() { preAction = null; }
export { actionClick, setRaiseValue, closeRaisePanel, renderActions };
