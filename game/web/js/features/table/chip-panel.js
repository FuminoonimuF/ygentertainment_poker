/* 买入/卖出面板与自动补码。 */
import { $ } from "../../core/dom.js";
import { tt, loc } from "../../core/i18n.js";
import { fmtChips } from "../../core/format.js";
import { rt } from "../../state/rt.js";
import { boardsRevealing } from "./board.js";

let autoBuyinHand = "";

/* ---------------- 筹码面板 ---------------- */
function shownStackOf(st, me) {
  // 揭晓结束前先显示派彩前筹码,避免面板提前暴露输赢
  const pre = boardsRevealing(st) && st.result ? (st.result.pre_stacks || null) : null;
  return pre && pre[String(me.pid)] != null
    ? Number(pre[String(me.pid)]) : (Number(me.stack) || 0);
}

function chipAmounts(st, me, stack) {
  const pc = me.chip_pending;
  const pendingIn = (pc && !pc.applied) ? (Number(pc.buyin) || 0) : 0;
  const cap = Number(st.settings.buy_cap) || 0;
  const cur = stack == null ? (Number(me.stack) || 0) : Number(stack);
  // 后手上限:当前后手 + 待生效买入都不能超过上限;累计买入不设上限
  const remaining = Math.max(0, cap - cur - pendingIn);
  const min = Number(st.settings.min_buy) || 1;
  const standard = Math.min(remaining, (Number(st.settings.bb) || 10) * 100);
  return { remaining, min, standard, cap };
}

function openChipPanel(auto) {
  if (!rt.STATE) return;
  const me = rt.STATE.seats.find((s) => s.pid === rt.STATE.you);
  if (!me) return;
  $("#chipMask").hidden = false;
  const amounts = chipAmounts(rt.STATE, me, shownStackOf(rt.STATE, me));
  const input = $("#chipAmount");
  input.max = String(Math.max(0, amounts.cap));
  if ((auto || !input.value) && amounts.standard >= amounts.min) {
    input.value = amounts.standard;
  }
  renderChipPanel(rt.STATE);
}

function renderChipPanel(st) {
  if ($("#chipMask").hidden) return;
  const me = st.seats.find((s) => s.pid === st.you);
  if (!me) return;
  const shownStack = shownStackOf(st, me);
  const amounts = chipAmounts(st, me, shownStack);
  const pend = me.chip_pending;
  $("#chipBig").innerHTML =
    `<span>当前筹码</span><b>${fmtChips(shownStack)}</b>`;
  $("#chipRows").innerHTML =
    `累计买入:<b>${fmtChips(me.buyin)}</b>` +
    ` · 累计卖出:<b>${fmtChips(me.buyout)}</b>` +
    ` · 后手上限:<b>${fmtChips(amounts.cap)}</b>`;
  const notice = $("#chipNotice");
  notice.hidden = shownStack > 0;
  if (shownStack <= 0) {
    notice.textContent = amounts.remaining < amounts.min
      ? "已达后手上限,请联系房主调整或结束本场"
      : "筹码已清空,请补码后继续";
  }
  $("#chipLimit").textContent = `还可买入 ${fmtChips(amounts.remaining)}`;
  const labels = {
    min: `最低 ${fmtChips(amounts.min)}`,
    bb: `100 BB ${fmtChips(amounts.standard)}`,
    cap: `补至上限 ${fmtChips(amounts.remaining)}`,
  };
  $("#chipQuick").querySelectorAll("button").forEach((b) => {
    const kind = b.dataset.chip;
    const value = kind === "min" ? amounts.min
      : (kind === "cap" ? amounts.remaining : amounts.standard);
    b.textContent = labels[kind];
    b.disabled = value < amounts.min || value <= 0;
  });
  $("#chipIn").disabled = amounts.remaining < amounts.min;
  $("#chipOut").disabled = shownStack <= 0;
  let hint = `单次买入 ≥ ${fmtChips(st.settings.min_buy)}; ` +
    "单次买入不超过后手上限,累计买入不设上限; 对局中买入/卖出将在下一手生效。";
  if (pend && (pend.buyin || pend.buyout)) {
    const bits = [];
    if (pend.buyin) bits.push(`Buy in ${fmtChips(pend.buyin)}`);
    if (pend.buyout === -1) bits.push("Buy out all");
    else if (pend.buyout) bits.push(`Buy out ${fmtChips(pend.buyout)}`);
    hint += ` ${bits.join(" · ")} · ${tt("下一手生效")}`;
  }
  $("#chipHint").textContent = hint;
  loc($("#chipMask"));
}

function maybeAutoBuyin(st) {
  const me = st.seats.find((s) => s.pid === st.you);
  if (!me) return;
  if (me.stack > 0) { autoBuyinHand = ""; return; }
  if (me.away || st.hand_state !== "idle") return;
  // 跑马逐张翻牌结束前不要用补码弹窗盖住牌桌
  if (boardsRevealing(st)) return;
  // 待开始界面(结算展示已回收、result 已清空)同样提示补码,每桌只弹一次
  const key = st.result ? (st.result.hand_id || "")
    : (st.session === "waiting" ? `waiting:${st.table}` : "");
  if (!key || autoBuyinHand === key) return;
  autoBuyinHand = key;
  openChipPanel(true);
}

export { chipAmounts, openChipPanel, renderChipPanel, maybeAutoBuyin };
