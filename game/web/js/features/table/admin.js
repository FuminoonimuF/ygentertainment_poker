/* 房主设置弹窗。 */
import { $ } from "../../core/dom.js";
import { loc } from "../../core/i18n.js";
import { rt } from "../../state/rt.js";
import { renderClothControls, renderCardStyleControls } from "../appearance.js";
import { dealFxOn, potFxOn, streakFxOn } from "../../core/fx.js";

/* ---------------- 房主设置 ---------------- */
function openAdmin() {
  if (!rt.STATE) return;
  $("#adminMask").hidden = false;
  if (window.I18N) $("#langSelect").value = I18N.lang;
  renderClothControls();
  renderCardStyleControls();
  $("#fxDeal").checked = dealFxOn();
  $("#fxPot").checked = potFxOn();
  $("#fxStreak").checked = streakFxOn();
  const host = !!rt.STATE.is_host;
  $("#hostSettings").hidden = !host;
  if (host) {
    $("#cfgBB").value = String(rt.STATE.settings.bb);
    $("#cfgCap").value = rt.STATE.settings.buy_cap;
    $("#cfgRit").value = rt.STATE.settings.rit_mode || "ask";
    $("#cfgTurn").value = rt.STATE.settings.turn_seconds || 30;
    $("#cfgShow").value = rt.STATE.settings.show_seconds || 5;
    const pauseBtn = $("#adminPause");
    pauseBtn.textContent = rt.STATE.session === "paused" ? "继续游戏" : "暂停游戏";
    pauseBtn.disabled = rt.STATE.session === "waiting";
    $("#adminSeating").disabled =
      rt.STATE.session !== "waiting" || rt.STATE.hand_state !== "idle";
  }
  loc($("#adminMask"));
}

export { openAdmin };
