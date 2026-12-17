/* 行动计时与 Show 计时(250ms 轮询)。 */
import { $ } from "../../core/dom.js";
import { rt } from "../../state/rt.js";
import { seatEls, showClockState } from "./seats.js";
import { renderActions } from "./actions.js";

let turnClock = { key: "", until: 0, total: 30 };
let timerTick = null;

export function startTicking() {
  if (!timerTick) timerTick = setInterval(tickTimer, 250);
}

function tickTimer() {
  if (rt.STATE && (rt.STATE.show_remaining || 0) > 0 && showClockState().until &&
      Date.now() >= showClockState().until) {
    rt.STATE.show_remaining = 0;
    renderActions(rt.STATE);
  }
  seatEls.forEach((el) => {
    el.querySelectorAll(".turn-timer").forEach((x) => x.remove());
    el.style.removeProperty("--turn");
  });
  if (!rt.STATE || rt.STATE.session === "paused" ||
      rt.STATE.hand_state !== "betting" || !rt.STATE.actor) return;
  const key = `${rt.STATE.hand_id || ""}:${rt.STATE.action_count || 0}:${rt.STATE.actor}`;
  const total = Number(rt.STATE.settings && rt.STATE.settings.turn_seconds) || 30;
  if (turnClock.key !== key) {
    turnClock = {
      key: key,
      until: Date.now() + Math.max(0, Number(rt.STATE.turn_deadline) || 0) * 1000,
      total: total,
    };
  }
  const left = Math.max(0, (turnClock.until - Date.now()) / 1000);
  const actor = rt.STATE.seats.find((s) => s.pid === rt.STATE.actor);
  const el = actor ? seatEls.get(actor.seat) : null;
  if (!el) return;
  const secs = Math.max(0, Math.ceil(left));
  const timer = document.createElement("div");
  timer.className = "turn-timer";
  if (secs <= 10) timer.classList.add(secs <= 5 ? "crit" : "warn");
  timer.style.setProperty("--turn",
    String(Math.max(0, Math.min(1, left / (turnClock.total || 30)))));
  const num = document.createElement("span");
  num.textContent = String(secs);
  timer.appendChild(num);
  el.classList.toggle("timer-left", parseFloat(el.style.left) > 58);
  el.appendChild(timer);
}

