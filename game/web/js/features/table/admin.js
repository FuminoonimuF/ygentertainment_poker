/* 房主设置弹窗。 */
import { $ } from "../../core/dom.js";
import { loc } from "../../core/i18n.js";
import { rt } from "../../state/rt.js";
import { renderClothControls, renderCardStyleControls } from "../appearance.js";
import { dealFxOn, potFxOn, streakFxOn, potFxStyle, sfxVolume } from "../../core/fx.js";

/* ---------------- 房主设置 ---------------- */
function openAdmin() {
  $("#adminMask").hidden = false;
  if (window.I18N) $("#langSelect").value = I18N.lang;
  renderClothControls();
  renderCardStyleControls();
  $("#fxDeal").checked = dealFxOn();
  $("#fxPot").checked = potFxOn();
  $("#fxStreak").checked = streakFxOn();
  const potStyleSel = $("#fxPotStyle");
  if (potStyleSel) potStyleSel.value = potFxStyle();
  const vol = sfxVolume();
  const volRange = $("#fxVolume");
  if (volRange) volRange.value = String(vol);
  const volLbl = $("#fxVolVal");
  if (volLbl) volLbl.textContent = vol + "%";
  const st = rt.STATE;
  const host = !!(st && st.is_host);
  $("#hostSettings").hidden = !host;
  if (host) {
    $("#cfgBB").value = String(st.settings.bb);
    $("#cfgCap").value = st.settings.buy_cap;
    $("#cfgRit").value = st.settings.rit_mode || "ask";
    $("#cfgTurn").value = st.settings.turn_seconds || 30;
    $("#cfgShow").value = st.settings.show_seconds || 5;
    const pauseBtn = $("#adminPause");
    pauseBtn.textContent = st.session === "paused" ? "继续游戏" : "暂停游戏";
    pauseBtn.disabled = st.session === "waiting";
    $("#adminSeating").disabled =
      st.session !== "waiting" || st.hand_state !== "idle";
  }
  loc($("#adminMask"));
}

export { openAdmin };
