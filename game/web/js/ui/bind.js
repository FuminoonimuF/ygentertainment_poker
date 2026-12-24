/* 全局事件绑定:所有 DOM 事件在此接线,业务逻辑调用各 feature 模块。 */
import { $, toast } from "../core/dom.js";
import { tt, loc } from "../core/i18n.js";
import { tsec } from "../core/timing.js";
import { fmtChips } from "../core/format.js";
import { rt } from "../state/rt.js";
import { send, setTableUrl } from "../net/ws.js";
import { doLogout } from "../features/boot.js";
import { showLobby, renderLobby } from "../features/lobby.js";
import { copyTableLink } from "../features/header.js";
import {
  actionClick, setRaiseValue, getRaiseLimits, applyRaisePreset, sendAllIn,
  sendRaiseInput, closeRaisePanel, cancelAllIn, confirmAllIn, clearPreAction,
} from "../features/table/actions.js";
import { getShowChoices, renderSeats } from "../features/table/seats.js";
import { renderBets } from "../features/table/bets.js";
import { renderLive } from "../features/table/live.js";
import { openPlayer } from "../features/table/player-card.js";
import { handleSeatPick, openThrow, isThrowActive } from "../features/table/throw.js";
import { openChipPanel, chipAmounts } from "../features/table/chip-panel.js";
import { renderLedger } from "../features/table/ledger.js";
import {
  openHistory, setHistoryTab, loadHistoryList, openReplay,
} from "../features/table/history.js";
import { openAdmin } from "../features/table/admin.js";
import {
  setCardFace, setCardBack, pickClothColor, setClothOpacity, saveCloth,
  pickClothImage, resetCloth,
} from "../features/appearance.js";
import { setFxPref, potFxStyle } from "../core/fx.js";
import { playBigPotSound } from "../core/sfx.js";

/* ---------------- 事件绑定 ---------------- */
const SHARED_THEME_KEY = "ygepn_theme";
const THEMES = ["dark", "discord", "telegram", "x", "pornhub"];
function normTheme(v) {
  if (THEMES.includes(v)) return v;
  if (v === "kanban-dark" || v === "kanban-light" || v === "kanban" || v === "light") return "dark";
  return "";
}
function gameTheme(theme) { return theme === "dark" ? "kanban-dark" : theme; }
function storedUiTheme() {
  try {
    const shared = localStorage.getItem(SHARED_THEME_KEY);
    if (THEMES.includes(shared)) return shared;
    const legacy = localStorage.getItem("ygepn_ui_theme");
    if (legacy) return normTheme(legacy) || "dark";
    const pn = localStorage.getItem("pn_theme");
    if (pn) return normTheme(pn) || "dark";
    return "dark";
  } catch (e) {
    return "dark";
  }
}
export function applyUiTheme(value, persist = true) {
  const theme = normTheme(value) || "dark";
  document.documentElement.dataset.uiTheme = gameTheme(theme);
  if (persist) {
    try {
      localStorage.setItem(SHARED_THEME_KEY, theme);
      localStorage.setItem("pn_theme", theme);
      localStorage.setItem("ygepn_ui_theme", gameTheme(theme));
    } catch (e) { /* ignore */ }
  }
  const lb = $("#lobbyTheme");
  if (lb) lb.value = theme;
  const st = $("#uiThemeSelect");
  if (st) st.value = theme;
}

export function bind() {
  applyUiTheme(storedUiTheme(), false);
  window.addEventListener("storage", (e) => {
    if (e.key === SHARED_THEME_KEY || e.key === "pn_theme" || e.key === "ygepn_ui_theme") {
      applyUiTheme(storedUiTheme(), false);
    }
  });
  const lobbyTheme = $("#lobbyTheme");
  if (lobbyTheme) lobbyTheme.onchange = (e) => applyUiTheme(e.target.value);
  const uiThemeSelect = $("#uiThemeSelect");
  if (uiThemeSelect) uiThemeSelect.onchange = (e) => applyUiTheme(e.target.value);
  const fxDeal = $("#fxDeal");
  if (fxDeal) fxDeal.onchange = (e) => setFxPref("deal", e.target.checked);
  const fxPot = $("#fxPot");
  if (fxPot) fxPot.onchange = (e) => setFxPref("pot", e.target.checked);
  const fxStreak = $("#fxStreak");
  if (fxStreak) fxStreak.onchange = (e) => setFxPref("streak", e.target.checked);
  const fxPotStyle = $("#fxPotStyle");
  if (fxPotStyle) {
    fxPotStyle.onchange = (e) => {
      setFxPref("potStyle", e.target.value);
      const potBox = $("#fxPot");
      if (!potBox || potBox.checked) playBigPotSound(e.target.value);
    };
  }
  const fxVolume = $("#fxVolume");
  if (fxVolume) {
    const paintVol = () => {
      const lbl = $("#fxVolVal");
      if (lbl) lbl.textContent = fxVolume.value + "%";
    };
    fxVolume.addEventListener("input", () => {
      setFxPref("volume", fxVolume.value);
      paintVol();
    });
    fxVolume.addEventListener("change", () => {
      setFxPref("volume", fxVolume.value);
      paintVol();
      playBigPotSound(potFxStyle());
    });
  }
  $("#refreshBtn").onclick = () => send({ t: "list" });
  const chatForm = $("#pnChatForm");
  if (chatForm) {
    chatForm.onsubmit = (e) => {
      e.preventDefault();
      const input = $("#pnChatInput");
      const text = (input.value || "").trim();
      if (!text) return;
      if (send({ t: "chat", text })) input.value = "";
    };
  }
  const chatPanel = $("#pnChat");
  if (chatPanel) {
    chatPanel.addEventListener("click", (e) => {
      if (e.target.closest("#pnChatSend, #pnChatInput")) return;
      const input = $("#pnChatInput");
      if (input) input.focus();
    });
  }
  const chatToggle = $("#chatToggleBtn");
  const closeChat = () => {
    const tv = $("#tableView");
    if (!tv || !tv.classList.contains("chat-open")) return;
    tv.classList.remove("chat-open");
    if (chatToggle) chatToggle.classList.remove("active");
  };
  if (chatToggle) {
    chatToggle.onclick = () => {
      const tv = $("#tableView");
      if (!tv) return;
      const open = tv.classList.toggle("chat-open");
      chatToggle.classList.toggle("active", open);
      if (open) {
        const box = $("#pnChatMessages");
        if (box) box.scrollTop = box.scrollHeight;
        const input = $("#pnChatInput");
        if (input) input.focus();
      }
    };
  }
  // 点击聊天窗之外的空白区域关闭聊天窗(桌面常驻布局不受影响)
  document.addEventListener("click", (e) => {
    const tv = $("#tableView");
    if (!tv || !tv.classList.contains("chat-open")) return;
    if (e.target.closest("#pnChat") || e.target.closest("#chatToggleBtn")) return;
    closeChat();
  });
  $("#netBanner").onclick = () => location.reload();
  const lobbyLang = $("#lobbyLang");
  if (lobbyLang) {
    lobbyLang.value = (window.I18N && I18N.lang) || "zh";
    lobbyLang.onchange = (e) => { if (window.I18N) I18N.set(e.target.value); };
  }
  $("#createBtn").onclick = () => send({ t: "create" });
  $("#tableCards").onclick = (e) => {
    const card = e.target.closest(".table-card");
    if (!card) return;
    const id = card.dataset.id;
    rt.pendingTable = id;
    send({ t: "join", table: id });
  };
  $("#seats").onclick = (e) => {
    const hit = e.target.closest(".seat .av, .seat .pbox");
    if (!hit) return;
    const seat = hit.closest(".seat");
    if (!seat || seat.classList.contains("empty")) return;
    // 表情/道具栏展开时:点任何座位即刻向该玩家投出
    if (isThrowActive()) {
      handleSeatPick(seat, () => {});
      return;
    }
    const avHit = !!e.target.closest(".seat .av");
    const st = rt.STATE;
    const pid = Number(seat.dataset.pid);
    // 点击玩家铭牌:锁定该玩家并打开表情/道具互动栏
    if (!avHit && st && pid !== Number(st.you)) {
      openThrow({ targetPid: pid });
      return;
    }
    openPlayer(seat.dataset.identity, seat.dataset.name, seat.dataset.avatar);
  };
  // 资料卡底部「互动」:关掉资料卡,并把该玩家锁定为目标后展开道具栏
  const playerThrow = $("#playerThrow");
  if (playerThrow) {
    playerThrow.onclick = () => {
      const name = $("#playerName")?.textContent || "";
      const seat = Array.from(document.querySelectorAll(".seat:not(.empty)"))
        .find((el) => el.dataset.name === name);
      const pid = seat ? Number(seat.dataset.pid) : null;
      $("#playerMask").hidden = true;
      openThrow(pid ? { targetPid: pid } : undefined);
    };
  }
  $("#playerClose").onclick = () => ($("#playerMask").hidden = true);
  $("#playerMask").onclick = (e) => {
    if (e.target === e.currentTarget) $("#playerMask").hidden = true;
  };
  $("#awayBtn").onclick = () => {
    const st = rt.STATE;
    if (!st) return;
    const me = st.seats.find((s) => s.pid === st.you);
    if (!me) return;
    send({ t: "away", on: !me.away });
  };
  $("#leaveGameBtn").onclick = () => {
    $("#leaveMask").hidden = false;
    loc($("#leaveMask"));
  };
  $("#leaveCancel").onclick = () => ($("#leaveMask").hidden = true);
  $("#leaveConfirm").onclick = () => {
    $("#leaveMask").hidden = true;
    send({ t: "leave_room" });
    rt.inTable = false;
    rt.STATE = null;
    rt.currentTable = null;
    rt.pendingTable = null;
    clearPreAction();
    setTableUrl(null);
    showLobby();
    renderLobby();
    setTimeout(() => send({ t: "list" }), tsec("feedback", "lobby_list_delay_ms", 200));
  };
  $("#actFold").onclick = () => actionClick("fold");
  $("#actCheck").onclick = () => actionClick("check");
  $("#actCall").onclick = () => actionClick("call");
  $("#raiseSlider").oninput = (e) => setRaiseValue(e.target.value);
  $("#raiseInput").oninput = (e) => {
    const limits = getRaiseLimits();
    const n = Number(e.target.value);
    if (!limits || !Number.isFinite(n)) return;
    $("#raiseSlider").value = Math.max(limits.min, Math.min(limits.max, n));
    const bb = Number(rt.STATE && rt.STATE.settings && rt.STATE.settings.bb) || 1;
    const bbVal = n / bb;
    const bbEl = $("#raiseBB");
    if (bbEl) bbEl.textContent = (Number.isInteger(bbVal) ? bbVal : Number(bbVal.toFixed(2))) + "BB";
    $("#raiseHint").textContent = `${n}`;
    loc($("#raiseHint"));
  };
  const stepRaise = (dir) => {
    const limits = getRaiseLimits();
    if (!limits) return;
    const bb = Number(rt.STATE && rt.STATE.settings && rt.STATE.settings.bb) || 1;
    const cur = Number($("#raiseInput").value) || limits.min;
    setRaiseValue(cur + dir * bb);
  };
  $("#raiseMinus").onclick = () => stepRaise(-1);
  $("#raisePlus").onclick = () => stepRaise(1);
  $("#raiseInput").onchange = (e) => setRaiseValue(e.target.value);
  $("#raisePresets").onclick = (e) => {
    const b = e.target.closest("button");
    if (b) applyRaisePreset(b.dataset.raise, b.dataset.pot);
  };
  $("#raiseCancel").onclick = closeRaisePanel;
  // ALL IN 预设只把滑杆/输入框拉满到筹码上限,不直接发送;再点「加注/下注」才全下
  $("#raiseAllIn").onclick = () => {
    const limits = getRaiseLimits();
    if (!limits) return;
    setRaiseValue(limits.max);
  };
  $("#raiseConfirm").onclick = sendRaiseInput;
  $("#sessionBtn").onclick = () => {
    const s = rt.STATE && rt.STATE.session;
    if (s === "running") send({ t: "pause_game" });
    else if (s === "paused") send({ t: "resume_game" });
    else send({ t: "start_game" });
  };
  $("#endGameBtn").onclick = () => {
    $("#endMask").hidden = false;
  };
  $("#endCancel").onclick = () => ($("#endMask").hidden = true);
  $("#endConfirm").onclick = () => {
    $("#endMask").hidden = true;
    send({ t: "end_game" });
  };
  $("#showBoth").onclick = () => {
    getShowChoices().slice().forEach((c) => send({ t: "show_card", card: c }));
  };
  $("#showLeft").onclick = () => {
    const c = $("#showLeft").dataset.card;
    if (c && getShowChoices().includes(c)) send({ t: "show_card", card: c });
  };
  $("#showRight").onclick = () => {
    const c = $("#showRight").dataset.card;
    if (c && getShowChoices().includes(c)) send({ t: "show_card", card: c });
  };
  $("#ledgerBtn").onclick = () => {
    $("#ledgerMask").hidden = false;
    if (rt.STATE) renderLedger(rt.STATE);
    loc($("#ledgerMask"));
  };
  $("#ledgerClose").onclick = () => ($("#ledgerMask").hidden = true);
  $("#ledgerMask").onclick = (e) => {
    if (e.target === e.currentTarget) $("#ledgerMask").hidden = true;
  };
  $("#historyBtn").onclick = openHistory;
  $("#historyClose").onclick = () => ($("#historyMask").hidden = true);
  $("#historyMask").onclick = (e) => {
    if (e.target === e.currentTarget) $("#historyMask").hidden = true;
  };
  $("#historyTabs").onclick = (e) => {
    const tab = e.target.closest(".history-tab");
    if (!tab) return;
    setHistoryTab(tab.dataset.hist);
    if (tab.dataset.hist === "replay") loadHistoryList().then(() => loc($("#historyMask")));
  };
  $("#historyList").onclick = (e) => {
    const row = e.target.closest(".history-row");
    if (!row) return;
    openReplay(row.dataset.hand, "replay");
  };
  $("#chipBtn").onclick = () => openChipPanel(false);
  $("#chipClose").onclick = () => ($("#chipMask").hidden = true);
  $("#chipMask").onclick = (e) => {
    if (e.target === e.currentTarget) $("#chipMask").hidden = true;
  };
  $("#chipQuick").onclick = (e) => {
    const b = e.target.closest("button[data-chip]");
    if (!b || !rt.STATE || b.disabled) return;
    const me = rt.STATE.seats.find((s) => s.pid === rt.STATE.you);
    if (!me) return;
    const amounts = chipAmounts(rt.STATE, me);
    const value = b.dataset.chip === "min" ? amounts.min
      : (b.dataset.chip === "cap" ? amounts.remaining : amounts.standard);
    $("#chipAmount").value = value;
  };
  $("#chipIn").onclick = () => {
    const amt = Number($("#chipAmount").value || 0);
    if (!amt) return toast("请输入金额");
    send({ t: "buyin", amount: amt });
  };
  $("#chipOut").onclick = () => {
    const raw = $("#chipAmount").value;
    send({ t: "buyout", amount: raw === "" ? null : Number(raw) });
  };
  $("#adminBtn").onclick = openAdmin;
  $("#langSelect").onchange = (e) => {
    if (window.I18N) I18N.set(e.target.value);
  };
  $("#faceSwatches").onclick = (e) => {
    const b = e.target.closest("[data-face]");
    if (b) setCardFace(b.dataset.face);
  };
  $("#backSwatches").onclick = (e) => {
    const b = e.target.closest("[data-back]");
    if (b) setCardBack(b.dataset.back);
  };
  $("#clothSwatches").onclick = (e) => {
    const b = e.target.closest(".cloth-sw");
    if (b) pickClothColor(b.dataset.cloth);
  };
  $("#clothOpacity").oninput = (e) => setClothOpacity(e.target.value);
  $("#clothOpacity").onchange = saveCloth;
  $("#clothFile").onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    pickClothImage(f);
    e.target.value = "";
  };
  $("#clothReset").onclick = resetCloth;
  $("#adminClose").onclick = () => ($("#adminMask").hidden = true);
  $("#adminMask").onclick = (e) => {
    if (e.target === e.currentTarget) $("#adminMask").hidden = true;
  };
  $("#adminApply").onclick = () => {
    send({
      t: "config", bb: Number($("#cfgBB").value),
      buy_cap: Number($("#cfgCap").value),
      rit_mode: $("#cfgRit").value,
      turn_seconds: Number($("#cfgTurn").value),
      show_seconds: Number($("#cfgShow").value),
    });
    $("#adminMask").hidden = true;
    toast("设置已保存,下一手生效");
  };
  $("#adminPause").onclick = () => {
    const t = rt.STATE && rt.STATE.session === "paused" ? "resume_game" : "pause_game";
    send({ t });
    $("#adminMask").hidden = true;
  };
  $("#adminSeating").onclick = () => {
    send({ t: "seating" });
    $("#adminMask").hidden = true;
    toast("已按昨日盈亏重新排座");
  };
  $("#adminBot").onclick = () => {
    send({ t: "add_bot" });
    $("#adminMask").hidden = true;
  };
  $("#ritYes").onclick = () => send({ t: "rit", agree: true });
  $("#ritNo").onclick = () => send({ t: "rit", agree: false });
  $("#allinCancel").onclick = cancelAllIn;
  $("#allinConfirm").onclick = confirmAllIn;
  $("#allinMask").onclick = (e) => {
    if (e.target === e.currentTarget) cancelAllIn();
  };
  $("#tableId").onclick = copyTableLink;
  $("#tableId").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      copyTableLink();
    }
  });
  /* 顶栏头像:点击展开登出菜单(大厅/牌桌共用) */
  const closeUserMenus = () => {
    document.querySelectorAll(".g-user-dropdown").forEach((dd) => { dd.hidden = true; });
    document.querySelectorAll(".g-avatar-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
  };
  document.querySelectorAll(".g-avatar-img").forEach((img) => {
    img.addEventListener("error", () => {
      img.hidden = true;
      const ini = img.parentElement && img.parentElement.querySelector(".g-avatar-initial");
      if (ini) ini.hidden = false;
    });
  });
  document.querySelectorAll(".g-avatar-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const dd = btn.parentElement && btn.parentElement.querySelector(".g-user-dropdown");
      if (!dd) return;
      const open = dd.hidden;
      closeUserMenus();
      dd.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    });
  });
  document.querySelectorAll(".g-logout-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeUserMenus();
      doLogout();
    });
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".g-user-menu")) closeUserMenus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeUserMenus();
  });

  window.addEventListener("resize", () => {
    if (!rt.STATE) return;
    renderSeats(rt.STATE);
    renderBets(rt.STATE);
    renderLive(rt.STATE);
  });
}
