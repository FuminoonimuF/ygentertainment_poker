/* 跑马确认条(带 10s 倒计时,时长来自 timing.json)。 */
import { $ } from "../../core/dom.js";
import { rt } from "../../state/rt.js";
import { playSfx } from "../../core/sfx.js";

let ritUntil = 0;
let ritTick = null;
let ritShownSec = -1;
let ritSoundKey = "";

function paintRitTimer() {
  const el = $("#ritTimer");
  if (!el) return;
  const secs = Math.max(0, Math.ceil((ritUntil - Date.now()) / 1000));
  if (secs !== ritShownSec) {
    ritShownSec = secs;
    el.textContent = secs + "s";
  }
}

function stopRitTimer() {
  if (ritTick) { clearInterval(ritTick); ritTick = null; }
  ritUntil = 0;
  ritShownSec = -1;
  ritSoundKey = "";
  const el = $("#ritTimer");
  if (el) el.textContent = "";
}

function renderRit(st) {
  const bar = $("#ritBar");
  if (st.hand_state !== "rit" || !st.rit_pending) {
    bar.hidden = true;
    stopRitTimer();
    return;
  }
  const mine = st.rit_pending[st.you];
  const pending = mine === null || mine === undefined;
  bar.hidden = false;
  $("#ritText").textContent = pending
    ? "跑马:是否发两次?" : "已选择,等待其他玩家确认…";
  $("#ritStatus").textContent = Object.entries(st.rit_pending).map(([pid, v]) => {
    const s = st.seats.find((x) => x.pid === Number(pid));
    const label = v === null || v === undefined ? "未选择" : (v ? "同意" : "拒绝");
    return `${s ? s.name : pid}:${label}`;
  }).join(" · ");
  const paused = st.session === "paused";
  // 确认条出现(10s 倒计时开始)时播放一次“滴滴滴”提示音
  const soundKey = String(st.hand_id || st.started_at || "rit");
  if (!paused && ritSoundKey !== soundKey) {
    ritSoundKey = soundKey;
    playSfx("rit", 0, 0.7);
  }
  $("#ritNo").hidden = !pending;
  $("#ritYes").hidden = !pending;
  $("#ritNo").disabled = paused;
  $("#ritYes").disabled = paused;
  if (paused) $("#ritStatus").textContent = "游戏已暂停,等待房主继续";
  const remain = Number(st.rit_remaining) || 0;
  ritUntil = Date.now() + remain * 1000;
  ritShownSec = -1;
  paintRitTimer();
  if (!ritTick) ritTick = setInterval(paintRitTimer, 200);
}

export { renderRit };