/* 音效触发:随行动/结算状态变化播放。 */
import { playSfx, setSfxReady, isSfxReady } from "../../core/sfx.js";
import { boardsRevealing } from "./board.js";

let soundHand = "";
let soundAction = "";
let soundSettle = "";

function renderSounds(st) {
  const hand = st.hand_id || "";
  const settleKey = st.result ? (st.result.hand_id || "") : "";
  const actionKey = `${hand}:${st.action_count || 0}`;

  if (!isSfxReady()) {
    setSfxReady(true);
    soundHand = hand;
    soundAction = actionKey;
    soundSettle = settleKey;
    return;
  }
  soundHand = hand;

  if (actionKey !== soundAction) {
    soundAction = actionKey;
    const last = st.last_action;
    if (last) {
      if (last.action === "fold") playSfx("fold", 0, 0.65);
      else if (last.action === "call" || last.action === "raise_to") {
        playSfx("chips", 0, last.action === "raise_to" ? 0.5 : 0.45);
      } else if (last.action === "check") {
        playSfx("tap", 0, 0.4);
      }
    }
  }
  if (settleKey && settleKey !== soundSettle && !boardsRevealing(st)) {
    soundSettle = settleKey;
    // 弃牌收池没有 Show/摊牌:只保留弃牌音效,不播胜者/亮牌音
    if (st.result && st.result.showdown) playSfx("winner", 220, 0.6);
  }
}

export { renderSounds };
