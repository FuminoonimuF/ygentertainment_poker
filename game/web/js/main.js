/* 手牌应用入口:装配组件、注入回调、启动。 */
import { rt } from "./state/rt.js";
import { initWs } from "./net/ws.js";
import { boot, applySession } from "./features/boot.js";
import { render } from "./features/render.js";
import { showLobby, showTable, renderLobby } from "./features/lobby.js";
import { initBoard } from "./features/table/board.js";
import { renderLive } from "./features/table/live.js";
import {
  resetActionLock, renderActions, closeRaisePanel,
} from "./features/table/actions.js";
import { startTicking } from "./features/table/timers.js";
import { initThrow, playThrow } from "./features/table/throw.js";
import {
  initEntertainment, playStreak, playBadBeat, renderEntertainment,
} from "./features/entertainment.js";
import { initRocket, playRocket } from "./features/rocket.js";
import { initWeekly } from "./features/weekly.js";
import { openAdmin } from "./features/table/admin.js";
import { bind } from "./ui/bind.js";
import { initDialogs } from "./ui/dialogs.js";

initWs({
  onLobby() { showLobby(); renderLobby(); },
  onState() { showTable(); render(); startTicking(); },
  onNavigateLobby() { showLobby(); },
  onSessionLost() { applySession(); },
  onActionError() {
    resetActionLock();
    if (rt.STATE) renderActions(rt.STATE);
  },
  onThrow(ev) { playThrow(ev); },
  onStreak(ev) { playStreak(ev); },
  onBadBeat(ev) { playBadBeat(ev); },
  onRocket(ev) { playRocket(ev); },
});
initBoard(() => render(), () => { if (rt.STATE) renderLive(rt.STATE); });
initDialogs(closeRaisePanel);
initThrow();
initEntertainment();
initWeekly();
initRocket();
/* 手机 App(WebView)/独立窗口打开时,启动即弹出设置;浏览器调试不弹 */
function inAppWindow() {
  const ua = navigator.userAgent || "";
  if (/;\s*wv\)/.test(ua) || /YGEPN/i.test(ua)) return true;
  try {
    return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  } catch (e) {
    return false;
  }
}

boot().then(() => {
  if (!inAppWindow() && !/[?&]settings=1/.test(location.search)) return;
  setTimeout(() => {
    try { openAdmin(); } catch (e) { /* 状态未就绪时忽略 */ }
  }, 500);
});
bind();
