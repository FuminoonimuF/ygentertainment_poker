/* 跑马确认条。 */
import { $ } from "../../core/dom.js";
import { rt } from "../../state/rt.js";

function renderRit(st) {
  const bar = $("#ritBar");
  if (st.hand_state !== "rit" || !st.rit_pending) {
    bar.hidden = true;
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
  $("#ritNo").hidden = !pending;
  $("#ritYes").hidden = !pending;
  $("#ritNo").disabled = paused;
  $("#ritYes").disabled = paused;
  if (paused) $("#ritStatus").textContent = "游戏已暂停,等待房主继续";
}

export { renderRit };
