/* 行动气泡与赢家金额浮字:短暂覆盖层,不参与布局。 */
import { $ } from "../../core/dom.js";
import { tt } from "../../core/i18n.js";
import { fmtChips } from "../../core/format.js";
import { seatEls } from "./seats.js";
import { boardsRevealing } from "./board.js";
import { tsec } from "../../core/timing.js";

let initTable = null;      // 首次进入牌桌只记录,不重放历史气泡
let bubbleKey = "";
let bubbleEl = null;
let bubbleTimer = null;
let floatKey = "";
let floatEls = [];

function fxLayer() { return $("#fxLayer"); }

function seatPos(pid, st) {
  const s = (st.seats || []).find((x) => x.pid === pid);
  const el = s && seatEls.get(s.seat);
  return el ? { left: el.style.left, top: el.style.top } : null;
}

function hideBubble() {
  if (bubbleTimer) { clearTimeout(bubbleTimer); bubbleTimer = null; }
  if (bubbleEl) { bubbleEl.remove(); bubbleEl = null; }
}

function actionText(a) {
  if (!a) return "";
  if (a.action === "check") return tt("过牌");
  if (a.action === "call") return tt("跟注");
  if (a.action === "fold") return tt("弃牌");
  if (a.action === "raise_to") {
    if (a.all_in) return "ALL IN";
    const verb = a.open_bet ? tt("下注至") : tt("加注至");
    return verb + " " + fmtChips(a.to);
  }
  return "";
}

function renderBubble(st) {
  const table = st.table || "";
  const key = `${st.hand_id || ""}:${st.action_count || 0}`;
  if (initTable !== table) {
    initTable = table;
    bubbleKey = key;
    floatKey = st.result ? st.result.hand_id : "";
    clearFloats();
    hideBubble();
    return;
  }
  const live = st.hand_state === "betting" && st.session !== "paused";
  if (key === bubbleKey) {
    if (!live) hideBubble();
    return;
  }
  bubbleKey = key;
  hideBubble();
  if (!live) return;
  const a = st.last_action;
  const text = actionText(a);
  const pos = text && seatPos(a.pid, st);
  if (!pos) return;
  const el = document.createElement("div");
  el.className = "act-bubble";
  if (a.all_in) el.classList.add("allin");
  el.textContent = text;
  el.style.left = pos.left;
  el.style.top = pos.top;
  fxLayer().appendChild(el);
  bubbleEl = el;
  bubbleTimer = setTimeout(() => {
    el.classList.add("out");
    bubbleTimer = setTimeout(() => el.remove(),
      tsec("feedback", "action_bubble_fade_ms", 200));
  }, tsec("feedback", "action_bubble_ms", 950));
}

function winningsByPid(res) {
  const out = new Map();
  (res.pots || []).forEach((pot) => {
    const winners = pot.winners || [];
    if (pot.awards) {
      Object.entries(pot.awards).forEach(([pid, amt]) => {
        const n = Number(pid);
        out.set(n, (out.get(n) || 0) + (Number(amt) || 0));
      });
      return;
    }
    const share = Math.floor((Number(pot.amount) || 0) / Math.max(1, winners.length));
    winners.forEach((pid) => out.set(pid, (out.get(pid) || 0) + share));
  });
  return out;
}

function clearFloats() {
  floatEls.forEach((el) => el.remove());
  floatEls = [];
}

/* 赢家金额气泡保留到下一手开始;揭晓动画结束后才出现 */
function renderFloats(st) {
  const res = st.result;
  if (!res) {
    if (floatKey) { floatKey = ""; clearFloats(); }
    return;
  }
  if (boardsRevealing(st) || floatKey === res.hand_id) return;
  clearFloats();
  floatKey = res.hand_id;
  winningsByPid(res).forEach((amt, pid) => {
    if (!(amt > 0)) return;
    const pos = seatPos(pid, st);
    if (!pos) return;
    const el = document.createElement("div");
    el.className = "win-float";
    if (parseFloat(pos.top) < 45) el.classList.add("down");
    el.textContent = "+" + fmtChips(amt);
    el.style.left = pos.left;
    el.style.top = pos.top;
    fxLayer().appendChild(el);
    floatEls.push(el);
  });
}

export function renderFeedback(st) {
  renderBubble(st);
  renderFloats(st);
}