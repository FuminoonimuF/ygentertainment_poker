/* 行动计时与 Show 计时:250ms 轮询维护元素,逐帧绘制环形进度。 */
import { rt } from "../../state/rt.js";
import { seatEls, showClockState } from "./seats.js";
import { renderActions } from "./actions.js";
import { tsec } from "../../core/timing.js";

let turnClock = { key: "", until: 0, total: 30 };
let timerTick = null;
let timerRaf = null;
let timerEl = null;
let timerNum = null;

export function startTicking() {
  if (!timerTick) timerTick = setInterval(tickTimer, tsec("feedback", "timer_tick_ms", 250));
  if (!timerRaf) {
    const loop = () => {
      paintTimer();
      timerRaf = requestAnimationFrame(loop);
    };
    timerRaf = requestAnimationFrame(loop);
  }
}

function clearTimer() {
  if (timerEl) timerEl.remove();
  timerEl = null;
  timerNum = null;
}

/* 逐帧更新锥形渐变进度,让 loading 环连续转动而不是按 250ms 跳格 */
function paintTimer() {
  const st = rt.STATE;
  if (!timerEl || !timerEl.isConnected || !st || st.session === "paused" ||
      st.hand_state !== "betting" || !st.actor) return;
  const left = Math.max(0, (turnClock.until - Date.now()) / 1000);
  timerEl.style.setProperty("--turn",
    String(Math.max(0, Math.min(1, left / (turnClock.total || 30)))));
  const secs = Math.max(0, Math.ceil(left));
  timerEl.classList.toggle("warn", secs <= 10 && secs > 5);
  timerEl.classList.toggle("crit", secs <= 5);
  if (timerNum && timerNum.textContent !== String(secs)) {
    timerNum.textContent = String(secs);
  }
}

function tickTimer() {
  if (rt.STATE && (rt.STATE.show_remaining || 0) > 0 && showClockState().until &&
      Date.now() >= showClockState().until) {
    rt.STATE.show_remaining = 0;
    const sg = document.getElementById("showGroup");
    if (sg) sg.hidden = true;
    renderActions(rt.STATE);
  }
  const st = rt.STATE;
  if (!st || st.session === "paused" || st.hand_state !== "betting" || !st.actor) {
    clearTimer();
    turnClock = { key: "", until: 0, total: turnClock.total };
    return;
  }
  const actor = st.seats.find((s) => s.pid === st.actor);
  const seatEl = actor ? seatEls.get(actor.seat) : null;
  const hostAv = seatEl ? seatEl.querySelector(".av") : null;
  if (!hostAv) { clearTimer(); return; }
  const key = `${st.hand_id || ""}:${st.action_count || 0}:${st.actor}`;
  const total = Number(st.settings && st.settings.turn_seconds) || 30;
  if (turnClock.key !== key) {
    turnClock = {
      key: key,
      until: Date.now() + Math.max(0, Number(st.turn_deadline) || 0) * 1000,
      total: total,
    };
  }
  if (!timerEl || timerEl.parentElement !== hostAv) {
    clearTimer();
    timerEl = document.createElement("div");
    timerEl.className = "turn-timer";
    timerNum = document.createElement("span");
    timerEl.appendChild(timerNum);
    hostAv.appendChild(timerEl);
  }
  paintTimer();
}