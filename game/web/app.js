/* YGEPN 自研牌桌 · 前端(2.0 Beta)
 * 主页牌桌列表 / 创建加入;固定 1..10 号座位;房主开始·结束·暂停;
 * 移动端优先:座位沿上下两条弧线排布、中央留出发牌区、行动计时、跑马确认、自助买卖。
 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
  const RANK = { 14: "A", 13: "K", 12: "Q", 11: "J", 10: "10" };

  const IN_GAME_PATH = location.pathname.startsWith("/game");
  const BASE_PATH = IN_GAME_PATH ? "/game/" : "/";
  const API_BASE = IN_GAME_PATH ? "/game" : "";

  let ws = null;
  let STATE = null;
  let LOBBY = null;
  let ME = null;
  let NAME = "";
  let currentTable = null;       // 当前牌桌 ID(断线重连用)
  let pendingTable = null;       // open 后自动 join 的牌桌
  let inTable = false;
  let seatEls = new Map();       // seatNo -> element
  let emptyEls = [];             // slotIndex -> 空座占位元素
  let lastResultKey = "";
  let timerTick = null;
  let reconnectTried = 0;
  let raiseLimits = null;
  let cloth = { type: "none", value: "", opacity: 0 };
  let cardFace = "classic";
  let cardBack = "red";
  const CARD_FACES = ["classic", "cream", "midnight", "four"];
  const CARD_BACKS = ["red", "blue", "green", "black"];
  let showChoices = [];
  let preAction = null;
  let preHand = "";
  let turnClock = { key: "", until: 0, total: 30 };
  let showClock = { key: "", until: 0 };
  let actionLockUntil = 0;
  let allInBypass = false;
  let allInConfirm = null;
  let soundsReady = false;
  let soundHand = "";
  let soundAction = "";
  let soundSettle = "";
  let ritCommonLen = 0;
  let autoBuyinHand = "";
  let histTab = "log";
  const boardView = { hand: "", shown: 0, board2Shown: 0, timer: null,
    animIdx: -1, animIdx2: -1, ready: false };

  /* ---------------- 基础 ---------------- */
  function tt(msg) {
    return (window.I18N && I18N.lang !== "zh") ? I18N.translateText(msg) : msg;
  }
  function loc(root) {
    if (window.I18N) I18N.localizeDom(root || document.body);
  }
  function toast(msg, ms) {
    const t = $("#toast");
    t.textContent = tt(msg);
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(() => (t.hidden = true), ms || 2400);
  }
  const cardLabel = (v) => RANK[v] || String(v);
  function parseCard(str) {
    const m = /^(10|[2-9AKQJT]|\d{1,2})([shdc])$/i.exec(String(str || ""));
    if (!m) return null;
    const rs = m[1].toUpperCase();
    const v = { A: 14, K: 13, Q: 12, J: 11, T: 10 }[rs] || Number(rs);
    if (!v || v < 2 || v > 14) return null;
    return { v: v, s: m[2].toLowerCase() };
  }
  function cardHtml(str, mini, flip, extraClass) {
    const c = parseCard(str);
    if (!c) return "";
    const red = c.s === "h" || c.s === "d";
    return `<div class="card${mini ? " mini" : ""}${red ? " red" : ""}` +
      ` card-${c.s}${flip ? " flip" : ""}${extraClass ? " " + extraClass : ""}">` +
      `<span class="cr">${cardLabel(c.v)}</span>` +
      `<span class="cs">${SUIT[c.s]}</span></div>`;
  }
  const backCards = (n, mini) => Array.from({ length: n },
    () => `<div class="card back${mini ? " mini" : ""}"></div>`).join("");
  function fmtChips(n) { return Number(n || 0).toLocaleString("zh-CN"); }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* ---------------- 身份/入口 ---------------- */
  function safeNext() {
    const next = new URLSearchParams(location.search).get("next");
    if (!next) return null;
    try {
      const u = new URL(next, location.origin);
      if (u.origin === location.origin &&
          (u.pathname.startsWith("/game/hand-replayer/") ||
           u.pathname === "/game/replayer")) return u.href;
    } catch (e) { /* ignore */ }
    return null;
  }
  async function boot() {
    try {
      ME = await (await fetch(IN_GAME_PATH ? "/api/me" : "/me")).json();
    } catch (e) { ME = {}; }
    const q = new URLSearchParams(location.search).get("table");
    if (q) pendingTable = q;
    applySession();
  }

  /* ---------------- 本机个性化外观 ---------------- */
  function appearanceKey(kind) {
    return "ygepn_" + kind + "_" + (NAME || "").toLowerCase();
  }
  function loadCardAppearance() {
    cardFace = "classic";
    cardBack = "red";
    if (NAME) {
      try {
        const face = localStorage.getItem(appearanceKey("card_face"));
        const back = localStorage.getItem(appearanceKey("card_back"));
        if (CARD_FACES.includes(face)) cardFace = face;
        if (CARD_BACKS.includes(back)) cardBack = back;
      } catch (e) { /* ignore */ }
    }
    applyCardAppearance();
    renderCardStyleControls();
  }
  function applyCardAppearance() {
    document.body.dataset.cardFace = cardFace;
    document.body.dataset.cardBack = cardBack;
  }
  function renderCardStyleControls() {
    const fs = $("#faceSwatches");
    const bs = $("#backSwatches");
    if (fs) fs.querySelectorAll("[data-face]").forEach((b) => {
      b.classList.toggle("active", b.dataset.face === cardFace);
    });
    if (bs) bs.querySelectorAll("[data-back]").forEach((b) => {
      b.classList.toggle("active", b.dataset.back === cardBack);
    });
  }
  function saveCardAppearance(kind, value, valid) {
    if (!NAME || !valid.includes(value)) return;
    try {
      localStorage.setItem(appearanceKey(kind), value);
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 个人桌布 ---------------- */
  function clothKey() { return "ygepn_cloth_" + (NAME || "").toLowerCase(); }
  function loadCloth() {
    cloth = { type: "none", value: "", opacity: 0 };
    if (NAME) {
      try {
        const raw = localStorage.getItem(clothKey());
        if (raw) {
          const d = JSON.parse(raw);
          if (d && (d.type === "color" || d.type === "image") && d.value) {
            cloth = {
              type: d.type, value: String(d.value),
              opacity: Math.max(0, Math.min(1, Number(d.opacity) || 0)),
            };
          }
        }
      } catch (e) { /* ignore */ }
    }
    applyCloth();
    renderClothControls();
  }
  function saveCloth() {
    if (!NAME) return;
    try {
      localStorage.setItem(clothKey(), JSON.stringify(cloth));
    } catch (e) {
      toast("图片较大,本机保存失败,请换小一点的图片");
    }
  }
  function applyCloth() {
    const el = $("#feltCloth");
    if (!el) return;
    const felt = document.querySelector("#tableView .felt");
    const custom = cloth.type !== "none";
    if (felt) felt.classList.toggle("custom-cloth", custom);
    if (!custom || !cloth.opacity) {
      el.style.backgroundImage = "";
      el.style.backgroundColor = "transparent";
      el.style.opacity = "0";
      return;
    }
    if (cloth.type === "image") {
      el.style.backgroundColor = "transparent";
      el.style.backgroundImage = `url("${cloth.value}")`;
    } else {
      el.style.backgroundImage = "";
      el.style.backgroundColor = cloth.value;
    }
    el.style.opacity = String(cloth.opacity);
  }
  function renderClothControls() {
    const sw = $("#clothSwatches");
    if (!sw) return;
    sw.querySelectorAll(".cloth-sw").forEach((b) => {
      const v = b.dataset.cloth;
      const active = v === "none"
        ? cloth.type === "none"
        : (cloth.type === "color" && cloth.value.toLowerCase() === v.toLowerCase());
      b.classList.toggle("active", active);
    });
    const op = $("#clothOpacity");
    const pct = Math.round((1 - (cloth.opacity || 0)) * 100);
    op.value = String(pct);
    op.disabled = cloth.type === "none";
    $("#clothOpacityVal").textContent = pct + "%";
    $("#clothHint").textContent = cloth.type === "image"
      ? "已使用本地图片桌布(仅自己可见)"
      : (cloth.type === "none"
        ? "仅自己可见;图片会压缩后保存在本机。"
        : "已使用纯色桌布(仅自己可见)");
    loc($("#clothHint"));
  }
  function pickClothImage(file) {
    if (!file) return;
    if (!/^image\//.test(file.type || "")) { toast("请选择图片文件"); return; }
    const reader = new FileReader();
    reader.onerror = () => toast("读取图片失败");
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => toast("图片加载失败");
      img.onload = () => {
        const max = 1400;
        let w = img.width, h = img.height;
        if (Math.max(w, h) > max) {
          const k = max / Math.max(w, h);
          w = Math.max(1, Math.round(w * k));
          h = Math.max(1, Math.round(h * k));
        }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#202024"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let data;
        try { data = canvas.toDataURL("image/jpeg", 0.82); }
        catch (e) { toast("图片处理失败"); return; }
        cloth = { type: "image", value: data,
                  opacity: cloth.type !== "none" && cloth.opacity > 0.01
                    ? cloth.opacity : 0.7 };
        saveCloth(); applyCloth(); renderClothControls();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /** 登录态决定显示大厅还是登录页;牌桌必须使用看板账号。 */
  function applySession() {
    if (ME && ME.logged_in) {
      NAME = ME.username;
      $("#lobbyUser").innerHTML = `已登录:<b>${escapeHtml(NAME)}</b>` +
        (ME.avatar_url ? ` <img src="${absFlask(ME.avatar_url)}">` : "");
      $("#loginBox").hidden = true;
      $("#refreshBtn").hidden = false;
      loadCloth();
      loadCardAppearance();
      if (window.I18N) {
        $("#langSelect").value = I18N.lang;
        loc($("#lobbyView"));
      }
      if (!ws || ws.readyState > 1) connect("");
      return;
    }
    NAME = "";
    inTable = false;
    STATE = null;
    currentTable = null;
    $("#lobbyUser").textContent = "未登录";
    $("#refreshBtn").hidden = true;
    $("#loginBox").hidden = false;
    $("#emptyBox").hidden = true;
    $("#listBox").hidden = true;
    showLobby();
    if (ws) {
      const old = ws;
      ws = null;
      try { old.close(); } catch (e) { /* ignore */ }
    }
  }

  async function doLogin() {
    const u = ($("#loginUser").value || "").trim();
    const p = $("#loginPass").value || "";
    const err = $("#loginErr");
    err.textContent = "";
    if (!u || !p) { err.textContent = "请输入用户名和密码"; return; }
    const btn = $("#loginBtn");
    btn.disabled = true;
    btn.textContent = "登录中…";
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, password: p }),
      });
      let d = {};
      try { d = await r.json(); } catch (e) { /* ignore */ }
      if (!r.ok) {
        err.textContent = tt(d.error || ("登录失败 (HTTP " + r.status + ")"));
        return;
      }
      ME = await (await fetch("/api/me")).json();
      if (!ME || !ME.logged_in) {
        err.textContent = tt("登录状态异常,请重试");
        return;
      }
      $("#loginPass").value = "";
      const next = safeNext();
      if (next) { location.replace(next); return; }
      applySession();
    } catch (e) {
      err.textContent = tt("网络错误,请重试");
    } finally {
      btn.disabled = false;
      btn.textContent = "登录并进入牌桌";
    }
  }
  function absFlask(url) {
    if (!url) return "";
    if (location.port === "8001") {
      return location.protocol + "//" + location.hostname + ":8787" + url;
    }
    return url;
  }

  /* ---------------- WS ---------------- */
  function connect(name) {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const base = IN_GAME_PATH ? "/game" : "";
    const url = `${proto}://${location.host}${base}/ws?name=${encodeURIComponent(name || "")}`;
    ws = new WebSocket(url);
    ws.onopen = () => {
      reconnectTried = 0;
      const net = $("#netBanner");
      if (net) net.hidden = true;
      $("#refreshBtn").hidden = false;
      if (inTable && currentTable) send({ t: "join", table: currentTable });
      else if (pendingTable) send({ t: "join", table: pendingTable });
    };
    ws.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d.t === "lobby") {
        LOBBY = d;
        if (!inTable) { showLobby(); renderLobby(); }
      } else if (d.t === "state") {
        STATE = d;
        inTable = true;
        pendingTable = null;
        currentTable = d.table;
        setTableUrl(d.table);
        showTable();
        render();
        if (!timerTick) timerTick = setInterval(tickTimer, 250);
      } else if (d.t === "table_closed") {
        inTable = false;
        STATE = null;
        currentTable = null;
        pendingTable = null;
        setTableUrl(null);
        showLobby();
        toast("牌桌已结束,已回到主页");
      } else if (d.t === "notice") {
        toast(tt(d.msg || ""), 2400);
      } else if (d.t === "error") {
        actionLockUntil = 0;
        toast(d.msg);
        if (STATE) renderActions(STATE);
        if (/请先登录/.test(d.msg)) {
          ME = {};
          applySession();
          return;
        }
        if (!STATE && pendingTable &&
            /牌桌不存在|已结束|牌桌已满/.test(d.msg)) {
          pendingTable = null;
          currentTable = null;
          inTable = false;
          setTableUrl(null);
          showLobby();
        }
      }
    };
    ws.onclose = () => {
      if (!(ME && ME.logged_in)) return;
      const net = $("#netBanner");
      if (reconnectTried < 5) {
        reconnectTried++;
        if (net) {
          net.textContent = tt("网络已断开,正在重连…");
          net.classList.remove("error");
          net.hidden = false;
        }
        toast("连接已断开,重连中…", 1500);
        setTimeout(() => connect(NAME || ""), 1200);
      } else {
        if (net) {
          net.textContent = tt("网络异常,点击刷新页面");
          net.classList.add("error");
          net.hidden = false;
        }
        toast("连接失败,请刷新页面");
      }
    };
  }
  function send(obj) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    toast("连接中,请稍候");
    return false;
  }

  /* All in 是敏感操作:全下加注或全下跟注前必须二次确认 */
  function allInAmount(st, action, amount) {
    const me = st.seats.find((s) => s.pid === st.you);
    const legal = st.legal;
    if (!me || !legal) return 0;
    const stack = Number(me.stack) || 0;
    if (action === "call") {
      const call = Number(legal.call) || 0;
      return call > 0 && stack > 0 && call >= stack ? stack : 0;
    }
    if (action === "raise_to") {
      const max = legal.raise && Number(legal.raise.max_to);
      return max && stack > 0 && Number(amount) >= max ? stack : 0;
    }
    return 0;
  }

  function askAllIn(amountText, onConfirm) {
    allInConfirm = onConfirm;
    $("#allinAmount").textContent = amountText;
    $("#allinMask").hidden = false;
    loc($("#allinMask"));
  }

  function performAction(action, amount) {
    if (Date.now() < actionLockUntil) return false;
    if (STATE && !allInBypass) {
      const allin = allInAmount(STATE, action, amount);
      if (allin > 0) {
        askAllIn(fmtChips(allin), () => {
          allInBypass = true;
          try { performAction(action, amount); } finally { allInBypass = false; }
        });
        return false;
      }
    }
    const msg = { t: "action", action: action };
    if (amount !== undefined) msg.amount = amount;
    if (!send(msg)) return false;
    // 防止移动端连点在状态回包前重复发送行动
    actionLockUntil = Date.now() + 650;
    const lock = actionLockUntil;
    setTimeout(() => {
      if (actionLockUntil === lock && STATE) renderActions(STATE);
    }, 680);
    return true;
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      toast(message);
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        toast(message);
      } catch (e2) {
        toast(text, 3500);
      }
      ta.remove();
    }
  }

  function setTableUrl(id) {
    try {
      const url = id ? BASE_PATH + "?table=" + encodeURIComponent(id) : BASE_PATH;
      history.replaceState(null, "", url);
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 主页 ---------------- */
  function showLobby() {
    $("#lobbyView").classList.remove("hidden");
    $("#tableView").classList.add("hidden");
  }
  function showTable() {
    $("#lobbyView").classList.add("hidden");
    $("#tableView").classList.remove("hidden");
  }
  function sessionLabel(s) {
    return { waiting: "等待开始", running: "进行中", paused: "已暂停" }[s] || s;
  }
  function renderLobby() {
    if (inTable || !LOBBY || !(ME && ME.logged_in)) return;
    const tables = LOBBY.tables || [];
    $("#emptyBox").hidden = tables.length > 0;
    $("#listBox").hidden = tables.length === 0;
    if (!tables.length) return;
    $("#tableCards").innerHTML = tables.map((t) => `
      <button class="table-card" data-id="${t.id}">
        <div class="tc-top">
          <span class="pill s-${t.session}">${sessionLabel(t.session)}</span>
          <span class="tc-id">${t.id}</span>
        </div>
        <div class="tc-main">${escapeHtml(t.host)} 的牌桌</div>
        <div class="tc-meta">${t.active} 人可行动 / ${t.players} 人在座 ·
          BB ${fmtChips(t.bb)}/${fmtChips(t.sb)} · 买入上限 ${fmtChips(t.buy_cap)}</div>
        <span class="tc-join">点击加入 →</span>
      </button>`).join("");
    loc($("#lobbyView"));
  }

  /* ---------------- 牌桌渲染 ---------------- */
  function viewerOrder(seatList, youPid) {
    const arr = (seatList || []).slice().sort((a, b) => a.seat - b.seat);
    const idx = arr.findIndex((s) => s.pid === youPid);
    return idx > 0 ? arr.slice(idx).concat(arr.slice(0, idx)) : arr;
  }

  /* UI 缩放:铭牌/头像/字体/牌面随桌布面积增大而增大。
     横屏矮舞台纵向空间有限,指数压低高度权重,避免座位压住中央发牌区。 */
  function uiScale(w, h) {
    const s = Math.pow(w / 390, 0.348) * Math.pow(h / 679, 0.142);
    return Math.max(0.9, Math.min(1.8, s));
  }

  /* 牌桌几何:牌面尺寸随 CSS 断点变化,这里实测一次并按舞台尺寸缓存。
     中央发牌区宽度 = 5 张公共牌 + 间隙,高度 = 1 张牌 + 跑马第二排的叠牌偏移。 */
  let tableMetricsCache = { key: "", value: null };
  function tableMetrics() {
    const stage = $("#tableStage");
    const w = (stage && stage.clientWidth) || 390;
    const h = (stage && stage.clientHeight) || 560;
    const key = w + "x" + h;
    if (tableMetricsCache.key === key) return tableMetricsCache.value;

    const s = uiScale(w, h);
    if (stage) stage.style.setProperty("--ui", String(s));

    let cardW = 54, cardH = 66, gap = 5, runShift = 24;
    let seatW = 84, seatH = 36, holeW = 86, holeH = 60;
    if (stage) {
      const boardProbe = document.createElement("div");
      boardProbe.className = "board";
      boardProbe.style.cssText =
        "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
      const cardProbe = document.createElement("div");
      cardProbe.className = "card";
      boardProbe.appendChild(cardProbe);
      stage.appendChild(boardProbe);
      const cardCss = getComputedStyle(cardProbe);
      cardW = (parseFloat(cardCss.width) || cardW) * s;
      cardH = (parseFloat(cardCss.height) || cardH) * s;
      gap = (parseFloat(getComputedStyle(boardProbe).columnGap) || gap) * s;
      boardProbe.remove();

      const runProbe = document.createElement("div");
      runProbe.className = "board two-runs";
      runProbe.style.cssText =
        "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
      stage.appendChild(runProbe);
      const shiftRaw = parseFloat(
        getComputedStyle(runProbe).getPropertyValue("--shift-y"));
      runShift = shiftRaw ? shiftRaw * s : Math.round(cardH * 0.36);
      runProbe.remove();

      const seatProbe = document.createElement("div");
      seatProbe.className = "seat";
      seatProbe.style.cssText =
        "position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
      seatProbe.innerHTML = '<div class="pbox"><div class="av"></div>' +
        '<div class="info"><div class="nm">W</div><div class="st">0</div></div></div>' +
        '<div class="hole-wrap"><div class="hole">' +
        '<div class="card mini"></div><div class="card mini"></div></div></div>';
      stage.appendChild(seatProbe);
      // 座位带 --ui 缩放,取变换后的实际尺寸
      seatW = seatProbe.getBoundingClientRect().width || seatW;
      seatH = (seatProbe.querySelector(".pbox") || seatProbe).getBoundingClientRect().height || seatH;
      const holeRect = (seatProbe.querySelector(".hole-wrap") || seatProbe).getBoundingClientRect();
      holeW = holeRect.width || holeW;
      holeH = holeRect.height || holeH;
      seatProbe.remove();
    }

    const reserveH = cardH + runShift;
    const value = {
      w, h, cardW, cardH, gap, seatW, seatH, holeW, holeH, ui: s,
      cx: w / 2, cy: h / 2,
      reserveTop: h / 2 - reserveH / 2,
      reserveBottom: h / 2 + reserveH / 2,
    };
    tableMetricsCache = { key, value };
    return value;
  }

  /* 固定 10 个座位槽:下半弧 5 个、上半弧 5 个,自己固定在下方正中。
     deg 为椭圆参数角(90°=正下方),side=+1 在下弧、-1 在上弧;
     参数顺序即从自己开始顺时针一圈。中央始终留出 5 张牌宽的公共牌区。 */
  const SEAT_SLOTS = [
    { deg: 90, side: 1 },    // 自己 · 下弧正中
    { deg: 54, side: 1 },
    { deg: 18, side: 1 },
    { deg: 18, side: -1 },
    { deg: 54, side: -1 },
    { deg: 90, side: -1 },   // 上弧正中
    { deg: 126, side: -1 },
    { deg: 162, side: -1 },
    { deg: 162, side: 1 },
    { deg: 126, side: 1 },
  ];
  const SEAT_SLOT_COUNT = SEAT_SLOTS.length;

  let slotCache = { key: "", value: null };
  function seatSlots() {
    const m = tableMetrics();
    const key = m.w + "x" + m.h;
    if (slotCache.key === key) return slotCache.value;

    // 横向半径按“铭牌 + 外侧底牌”留边,避免底牌被舞台裁掉
    const a = Math.max(1, m.cx - Math.max(m.seatW, m.holeW) / 2 - 6);
    const b = Math.max(1, m.cy - m.seatH / 2 - m.holeH - 10);
    const reserveHalfH = (m.reserveBottom - m.reserveTop) / 2;
    // 铭牌必须完全落在中央留白带之外;若舞台太矮,以不裁掉底牌为准
    const fitY = m.h - m.cy - m.seatH / 2 - m.holeH - 4;
    const clearY = Math.max(reserveHalfH,
      Math.min(reserveHalfH + m.seatH / 2 + 4, fitY));
    // 左右两侧上下两槽至少留出半个铭牌的高度,避免重合
    const sepY = Math.min(m.cy, m.seatH / 2 + 8);
    // 公共牌区矩形半宽(5 张牌 + 间隙),铭牌与之横向重叠时不得进入留白带
    const bandHalfW = 2.5 * m.cardW + 2 * m.gap + 8;

    const value = SEAT_SLOTS.map(({ deg, side }) => {
      const th = deg * Math.PI / 180;
      const xOff = a * Math.cos(th);
      let off = Math.max(b * Math.sin(th), sepY);
      if (Math.abs(xOff) < bandHalfW + m.seatW / 2 + 2) {
        off = Math.max(off, clearY);
      }
      off = Math.min(off, fitY);
      return {
        left: (m.cx + xOff) / m.w * 100,
        top: (m.cy + side * off) / m.h * 100,
      };
    });
    slotCache = { key, value };
    return value;
  }

  function seatPositionsFor(ordered) {
    const slots = seatSlots();
    const map = new Map();
    (ordered || []).slice(0, SEAT_SLOT_COUNT).forEach((s, i) => {
      map.set(s.seat, slots[i]);
    });
    return map;
  }

  /* 下注筹码:每个槽位固定在铭牌靠内一侧(方向写死),
     距铭牌的距离按铭牌/筹码实际尺寸计算,舞台变化时仍保持贴边,留出发牌区。 */
  const BET_SLOTS = [
    { ax: 0, ay: -1 },   // 0 自己(下中):向上
    { ax: 0, ay: -1 },   // 1 右下:向上
    { ax: -1, ay: 0 },   // 2 右:向左
    { ax: -1, ay: 0 },   // 3 右上:向左
    { ax: 0, ay: 1 },    // 4 上右:向下
    { ax: 0, ay: 1 },    // 5 上中:向下
    { ax: 0, ay: 1 },    // 6 上左:向下
    { ax: 1, ay: 0 },    // 7 左:向右
    { ax: 1, ay: 0 },    // 8 左下:向右
    { ax: 0, ay: -1 },   // 9 下左:向上
  ];
  function betPositions(seatList) {
    const m = tableMetrics();
    const seats = seatPositionsFor(seatList);
    const ui = Math.max(0.9, Math.min(1.8, m.ui || 1));
    const chipW = 64 * ui;   // 筹码胶囊近似宽度(含图标与位数)
    const chipH = 20 * ui;
    const pad = 5 * ui;
    const map = new Map();
    let idx = 0;
    seats.forEach((p, seat) => {
      const d = BET_SLOTS[idx++ % BET_SLOTS.length];
      let bx = p.left / 100 * m.w;
      let by = p.top / 100 * m.h;
      if (d.ax) bx += d.ax * (m.seatW / 2 + chipW / 2 + pad);
      if (d.ay) by += d.ay * (m.seatH / 2 + chipH / 2 + pad);
      bx = Math.max(chipW / 2, Math.min(m.w - chipW / 2, bx));
      by = Math.max(chipH / 2, Math.min(m.h - chipH / 2, by));
      map.set(seat, { left: bx / m.w * 100, top: by / m.h * 100 });
    });
    return map;
  }

  function render() {
    const st = STATE;
    if (!st) return;
    $("#tableId").textContent = st.table;
    const pill = $("#sessionPill");
    pill.textContent = sessionLabel(st.session);
    pill.className = "pill s-" + st.session;
    $("#adminBtn").hidden = false;
    $("#potLabel").textContent = st.pot > 0 ? fmtChips(st.pot) : "";
    const pauseBanner = $("#pauseBanner");
    if (pauseBanner) pauseBanner.hidden = st.session !== "paused";

    renderBoard(st);
    renderSeats(st);
    renderBets(st);
    renderActions(st);
    renderRit(st);
    renderResult(st);
    if (!$("#historyMask").hidden && histTab === "log") renderHistoryLog(st);
    renderSounds(st);
    renderChipPanel(st);
    maybeAutoBuyin(st);
    if (!$("#ledgerMask").hidden) renderLedger(st);
    loc($("#tableView"));
  }

  function boardsRevealing(st) {
    if (boardView.shown < (st.board || []).length) return true;
    if (!(st.board2 && st.board2.length)) return false;
    return boardView.board2Shown < st.board2.length;
  }

  function renderBoard(st) {
    const handKey = st.hand_id || "";
    const target = (st.board || []).length;
    const target2 = (st.board2 || []).length;
    ritCommonLen = Math.max(0, Math.min(Number(st.rit_common_len) || 0,
      target, target2 || target));
    const common = target2 ? Math.min(ritCommonLen, target2) : 0;
    if (!boardView.ready) {
      boardView.ready = true;
      boardView.hand = handKey;
      boardView.shown = target;
      boardView.board2Shown = target2;
    } else if (handKey !== boardView.hand) {
      if (boardView.timer) { clearTimeout(boardView.timer); boardView.timer = null; }
      boardView.hand = handKey;
      boardView.shown = 0;
      boardView.board2Shown = 0;
      boardView.animIdx = -1;
      boardView.animIdx2 = -1;
      if (st.hand_state === "betting" && soundsReady) {
        playSfx("deal", 0, 0.38);
        playSfx("deal", 430, 0.34);
      }
    }
    if (target < boardView.shown) boardView.shown = target;
    if (target2 < boardView.board2Shown) boardView.board2Shown = target2;
    // 第二轮公共牌在开跑时静态显示,只让新增牌逐张出现
    if (target2 && boardView.board2Shown < common) {
      boardView.board2Shown = common;
    }
    if (target2 > 0) {
      // 跑马:先第一轮、间隔 3 秒后第二轮,各自按翻牌→2s→转牌→2s→河牌发
      if ((target > boardView.shown || target2 > boardView.board2Shown)
          && !boardView.timer) {
        scheduleRunout();
      }
    } else if (target > boardView.shown && !boardView.timer) {
      const step = () => {
        boardView.timer = null;
        const cur = STATE;
        if (!cur || (cur.hand_id || "") !== boardView.hand) return;
        const t = (cur.board || []).length;
        if (boardView.shown < t) {
          boardView.shown += 1;
          boardView.animIdx = boardView.shown - 1;
          playSfx("deal", 0, 0.5);
          drawBoard(cur);
          if (boardView.shown < t) {
            boardView.timer = setTimeout(step, 520);
          }
        }
      };
      boardView.timer = setTimeout(step, boardView.shown ? 520 : 430);
    }
    drawBoard(st);
    $("#boardNote").textContent = "";
  }

  /* 跑马揭晓节奏:先发第一轮(翻牌→2s→转牌→2s→河牌),间隔 3 秒后
     再发第二轮,同样节奏;第二轮河牌 2 秒后宣布结果(底池全程保持显示)。
     已经发出的公共牌原地不动,两轮新增牌在右侧上下叠放,后发的下层压住上层。 */
  function scheduleRunout() {
    if (boardView.timer) return;
    const STEP = 2000;
    const RUN_GAP = 3000;
    const RESULT_WAIT = 2000;
    const queue = [];
    const run1 = [3, 4, 5].filter((n) => n > boardView.shown);
    run1.forEach((n, i) => queue.push({ at: i * STEP, which: 1, n }));
    const base2 = (run1.length ? (run1.length - 1) * STEP : 0) + RUN_GAP;
    const done2 = Math.max(boardView.board2Shown,
      Math.min(ritCommonLen, (STATE.board || []).length,
        (STATE.board2 || []).length));
    [3, 4, 5].filter((n) => n > done2)
      .forEach((n, i) => queue.push({ at: base2 + i * STEP, which: 2, n }));
    if (!queue.length) return;
    const lastAt = queue[queue.length - 1].at;

    const apply = (which, n) => {
      const cur = STATE;
      if (!cur) return;
      if (which === 1) {
        const t = Math.min(n, (cur.board || []).length);
        if (t <= boardView.shown) return;
        boardView.shown = t;
        boardView.animIdx = t - 1;
      } else {
        const t = Math.min(n, (cur.board2 || []).length);
        if (t <= boardView.board2Shown) return;
        boardView.board2Shown = t;
        boardView.animIdx2 = t - 1;
      }
      playSfx("deal", 0, 0.5);
      drawBoard(cur);
    };

    const step = (idx) => {
      boardView.timer = null;
      const cur = STATE;
      if (!cur || (cur.hand_id || "") !== boardView.hand ||
          !(cur.board2 && cur.board2.length)) return;
      if (idx < queue.length) {
        apply(queue[idx].which, queue[idx].n);
        const nextAt = idx + 1 < queue.length
          ? queue[idx + 1].at : lastAt + RESULT_WAIT;
        boardView.timer = setTimeout(() => step(idx + 1),
          nextAt - queue[idx].at);
      } else {
        boardView.shown = (cur.board || []).length;
        boardView.board2Shown = (cur.board2 || []).length;
        boardView.animIdx = -1;
        boardView.animIdx2 = -1;
        drawBoard(cur);
        render();
      }
    };
    boardView.timer = setTimeout(() => step(0), 350);
  }

  function drawBoard(st) {
    const box = $("#board");
    const felt = box.closest(".felt");
    const board = st.board || [];
    const board2 = st.board2 || [];
    let html = "";
    if (board2.length) {
      const common = Math.min(ritCommonLen, board.length, board2.length);
      if (common > 0) {
        // 已发出的公共牌不动,两轮新增牌在右侧上下叠放
        box.classList.remove("two-runs");
        for (let i = 0; i < Math.min(boardView.shown, common); i++) {
          html += cardHtml(board[i], false, i === boardView.animIdx);
        }
        const run1Cards = board.slice(common, boardView.shown)
          .map((c, i, arr) => cardHtml(c, false,
            i === arr.length - 1 && boardView.animIdx === common + i))
          .join("");
        const run2Cards = board2.slice(common, boardView.board2Shown)
          .map((c, i, arr) => cardHtml(c, false,
            i === arr.length - 1 && boardView.animIdx2 === common + i))
          .join("");
        html += `<div class="rit-extra">` +
          `<div class="rit-run run1">${run1Cards}</div>` +
          `<div class="rit-run run2">${run2Cards}</div></div>`;
      } else {
        // 还没发出公共牌:两轮各占一整行,后发的下层压住上层
        box.classList.add("two-runs");
        let row1 = "";
        for (let i = 0; i < 5; i++) {
          row1 += i < boardView.shown
            ? cardHtml(board[i], false, i === boardView.animIdx)
            : '<span class="card-slot"></span>';
        }
        let row2 = "";
        for (let i = 0; i < 5; i++) {
          row2 += i < boardView.board2Shown
            ? cardHtml(board2[i], false, i === boardView.animIdx2)
            : '<span class="card-slot"></span>';
        }
        html = `<div class="run-row run1">${row1}</div>` +
          `<div class="run-row run2">${row2}</div>`;
      }
      if (felt) felt.classList.toggle("rit-mode", common > 0);
    } else {
      box.classList.remove("two-runs");
      if (felt) felt.classList.remove("rit-mode");
      board.slice(0, boardView.shown).forEach((c, i) => {
        html += cardHtml(c, false, i === boardView.animIdx);
      });
    }
    box.innerHTML = html;
    boardView.animIdx = -1;
    boardView.animIdx2 = -1;
  }

  function renderSeats(st) {
    const wrap = $("#seats");
    const list = st.seats || [];
    wrap.classList.toggle("many", list.length >= 9);
    const posMap = seatPositionsFor(viewerOrder(list, st.you));
    const seen = new Set();
    const typesMap = new Map();
    if (!boardsRevealing(st)) {
      ((st.result && st.result.showdown_hands) || []).forEach((h) => {
        if (!typesMap.has(h.pid)) typesMap.set(h.pid, []);
        typesMap.get(h.pid).push(h);
      });
    }
    const winPids = new Set();
    if (!boardsRevealing(st)) {
      (st.result && st.result.pots || []).forEach((pot) => {
        (pot.winners || []).forEach((pid) => winPids.add(pid));
      });
    }
    for (const s of list) {
      const seat = s.seat;
      let el = seatEls.get(seat);
      if (!el) {
        el = document.createElement("div");
        el.className = "seat";
        el.dataset.seat = String(seat);
        wrap.appendChild(el);
        seatEls.set(seat, el);
      }
      seen.add(seat);
      const pend = s.chip_pending;
      const pos = posMap.get(seat) || { left: 50, top: 50 };
      el.style.left = pos.left + "%";
      el.style.top = pos.top + "%";
      el.classList.remove("empty");
      el.classList.toggle("upper", pos.top < 50);
      el.classList.toggle("timer-left", pos.left > 58);
      el.classList.toggle("actor", st.actor === s.pid);
      el.classList.toggle("folded", !!s.folded);
      el.classList.toggle("allin", !!s.all_in);
      el.classList.toggle("me", !!s.is_me);
      el.classList.toggle("out", !!s.sitting_out && !s.in_hand);
      el.classList.toggle("has-cards",
        !!s.in_hand || !!(s.hole && s.hole.length));
      el.classList.toggle("winner", winPids.has(s.pid));
      el.classList.toggle("away", !!s.away);
      el.classList.toggle("offline", !s.online);
      el.classList.toggle("has-pending", !!(pend && (pend.buyin || pend.buyout)));
      el.title = s.online ? "" : "离线";
      el.dataset.identity = s.identity || "";
      el.dataset.name = s.name || "";
      el.dataset.avatar = s.avatar || "";
      const av = s.avatar ? `<img src="${absFlask(s.avatar)}">` :
        escapeHtml((s.name || "?").slice(0, 1).toUpperCase());
      // 弃牌后不清空底牌:自己仍看到自己的牌,其他人保留牌背,统一置灰
      const hole = s.hole && s.hole.length
        ? `<div class="hole">${s.hole.map((c) => cardHtml(c, true, false)).join("")}</div>`
        : (s.in_hand ? `<div class="hole">${backCards(2, true)}</div>` : "");
      const types = typesMap.get(s.pid) || [];
      const multiRun = types.some((h) => h.run === 2);
      const typesHtml = types.length
        ? `<div class="hand-types">${types.map((h) =>
          `<span class="ht">${multiRun ? `#${h.run || 1} ` : ""}${escapeHtml(h.cat)}</span>`
        ).join("")}</div>` : "";
      const holeHtml = (hole || typesHtml)
        ? `<div class="hole-wrap">${hole}${typesHtml}</div>` : "";
      const needsRebuy = s.stack <= 0 && !s.in_hand;
      const statusBadge = needsRebuy
        ? '<span class="status-badge rebuy-badge">待补码</span>'
        : (s.next_hand
          ? '<span class="status-badge next-hand-badge">下一手加入</span>'
          : (s.away ? '<span class="away-badge">AWAY</span>' : ""));
      let pendHtml = "";
      if (pend && (pend.buyin || pend.buyout)) {
        const rows = [];
        if (pend.buyin) rows.push(`Buy in ${fmtChips(pend.buyin)}`);
        if (pend.buyout === -1) rows.push("Buy out all");
        else if (pend.buyout) rows.push(`Buy out ${fmtChips(pend.buyout)}`);
        if (rows.length) {
          pendHtml = `<div class="chip-pending">${rows.map(escapeHtml).join("<br>")}` +
            `<span class="cp-next">${tt("下一手生效")}</span></div>`;
        }
      }
      const key = [seat, s.pid, s.name, s.stack, s.folded, s.all_in,
        s.is_me, s.sitting_out, s.in_hand, s.hole.join(","), s.away,
        s.online, s.next_hand, st.button === seat, typesHtml,
        pendHtml].join("|");
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML =
          `<span class="seat-no">${seat}</span>` +
          `${s.all_in ? '<span class="badge">ALL IN</span>' : ""}` +
          statusBadge +
          (st.button === seat ? '<span class="dealer">D</span>' : "") +
          `<div class="pbox">` +
          `<div class="av">${av}</div>` +
          `<div class="info"><div class="nm" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</div>` +
          `<div class="st">${fmtChips(s.stack)}</div></div>` +
          `</div>` +
          pendHtml +
          holeHtml;
      } else {
        const stEl = el.querySelector(".st");
        if (stEl) stEl.textContent = fmtChips(s.stack);
      }
      const wrapEl = el.querySelector(".hole-wrap");
      if (wrapEl) {
        wrapEl.style.removeProperty("--hx");
        wrapEl.style.removeProperty("--hy");
      }
    }
    seatEls.forEach((el, seat) => {
      if (!seen.has(seat)) { el.remove(); seatEls.delete(seat); }
    });

    // 固定 10 槽:未坐人的槽位保留一个浅色「空座」占位
    const slots = seatSlots();
    for (let i = list.length; i < slots.length; i++) {
      let ph = emptyEls[i];
      if (!ph) {
        ph = document.createElement("div");
        ph.className = "seat empty";
        ph.innerHTML = '<div class="pbox"><div class="av">空座</div></div>';
        wrap.appendChild(ph);
        emptyEls[i] = ph;
      }
      ph.style.left = slots[i].left + "%";
      ph.style.top = slots[i].top + "%";
      ph.classList.toggle("upper", slots[i].top < 50);
    }
    for (let i = 0; i < Math.min(list.length, emptyEls.length); i++) {
      const ph = emptyEls[i];
      if (ph) { ph.remove(); emptyEls[i] = null; }
    }
  }

  function renderShowGroup(st) {
    const group = $("#showGroup");
    if (!group) return;
    const me = st.seats.find((s) => s.pid === st.you);
    const showKey = (st.result && st.result.hand_id) || st.hand_id || "";
    if ((st.show_remaining || 0) > 0) {
      if (showClock.key !== showKey) {
        showClock = { key: showKey,
          until: Date.now() + (st.show_remaining || 0) * 1000 };
      }
    } else {
      showClock = { key: "", until: 0 };
    }
    const remain = (st.show_remaining || 0) > 0 && showClock.until
      ? Math.max(0, (showClock.until - Date.now()) / 1000) : 0;
    const can = !!me && !me.away && st.hand_state === "idle" &&
      remain > 0 &&
      (st.show_choices || []).length > 0 &&
      (me.hole || []).length > 0;
    showChoices = can ? (st.show_choices || []).slice() : [];
    group.hidden = !can;
    if (!can) return;
    const cards = me.hole || [];
    const mk = (btn, card) => {
      btn.dataset.card = card || "";
      const parsed = parseCard(card);
      btn.innerHTML = parsed
        ? `<span class="show-card-label${(parsed.s === "h" || parsed.s === "d") ? " red" : ""}">` +
          `${cardLabel(parsed.v)}${SUIT[parsed.s]}</span>` : "";
      btn.disabled = !card || !showChoices.includes(card);
      btn.title = card ? `Show ${card}` : "";
    };
    mk($("#showLeft"), cards[0]);
    mk($("#showRight"), cards[1]);
    const both = $("#showBoth");
    both.disabled = !showChoices.length;
    both.textContent = showChoices.length > 1 ? "Show 2" : "Show 1";
  }

  function renderBets(st) {
    const posMap = betPositions(viewerOrder(st.seats || [], st.you));
    const html = (st.seats || []).filter((s) => s.bet > 0).map((s) => {
      const p = posMap.get(s.seat);
      if (!p) return "";
      return `<span class="bet-chip" style="left:${p.left.toFixed(2)}%;top:${p.top.toFixed(2)}%">` +
        `${fmtChips(s.bet)}</span>`;
    }).join("");
    $("#bets").innerHTML = html;
  }

  /* ---------------- 音效 ---------------- */
  const SFX_FILES = {
    deal: "card-place.mp3", fold: "fold.mp3", chips: "chips.mp3",
    winner: "winner.mp3", tap: "two-taps.mp3",
  };
  const SFX_VOL = { deal: 0.5, fold: 0.6, chips: 0.45, winner: 0.6, tap: 0.4 };
  let lastSfx = { name: "", t: 0 };
  function playSfx(name, delay, vol) {
    if (!soundsReady) return;
    setTimeout(() => {
      const now = performance.now();
      if (name === lastSfx.name && now - lastSfx.t < 80) return;
      lastSfx = { name, t: now };
      try {
        const a = new Audio("sfx/" + (SFX_FILES[name] || SFX_FILES.deal));
        a.volume = Math.min(1, vol || SFX_VOL[name] || 0.5);
        const p = a.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* ignore */ }
    }, delay || 0);
  }

  function renderSounds(st) {
    const hand = st.hand_id || "";
    const settleKey = st.result ? (st.result.hand_id || "") : "";
    const actionKey = `${hand}:${st.action_count || 0}`;

    if (!soundsReady) {
      soundsReady = true;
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

  function controlIcon(kind) {
    const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
    if (kind === "pause") {
      return svg('<rect x="6" y="5" width="4" height="14" rx="1"/>' +
        '<rect x="14" y="5" width="4" height="14" rx="1"/>');
    }
    if (kind === "stop") {
      return svg('<rect x="6" y="6" width="12" height="12" rx="2"/>');
    }
    return svg('<path d="M7 5l12 7-12 7z"/>');
  }

  function setRaiseValue(value) {
    if (!raiseLimits) return;
    const n = Math.max(raiseLimits.min, Math.min(raiseLimits.max,
      Math.round(Number(value) || raiseLimits.min)));
    $("#raiseSlider").value = n;
    $("#raiseInput").value = n;
    $("#raiseHint").textContent =
      `加注至 ${fmtChips(n)} · 最小 ${fmtChips(raiseLimits.min)} · ` +
      `最大 ${fmtChips(raiseLimits.max)}(全下)`;
    loc($("#raiseWrap"));
    loc($("#raiseHint"));
  }

  function openRaisePanel(st) {
    if (!st.legal || !st.legal.raise) return;
    raiseLimits = { min: st.legal.raise.min_to, max: st.legal.raise.max_to };
    const sl = $("#raiseSlider");
    const inp = $("#raiseInput");
    sl.min = inp.min = raiseLimits.min;
    sl.max = inp.max = raiseLimits.max;
    $("#raiseWrap").hidden = false;
    $("#raiseHint").hidden = false;
    $("#actionBar").classList.add("raising");
    setRaiseValue(raiseLimits.min);
  }

  function closeRaisePanel() {
    $("#raiseWrap").hidden = true;
    $("#raiseHint").hidden = true;
    $("#actionBar").classList.remove("raising");
  }

  function potRaiseValue(fraction) {
    const st = STATE;
    if (!st || !raiseLimits) return raiseLimits ? raiseLimits.min : 0;
    const me = st.seats.find((s) => s.pid === st.you);
    const ownBet = Number(me && me.bet) || 0;
    const call = Number(st.legal && st.legal.call) || 0;
    const potAfterCall = (Number(st.pot) || 0) + call;
    // 先跟注,再按跟注后的底池比例加注;返回值为本街总注额
    return ownBet + call + Math.round(potAfterCall * fraction);
  }

  function actionClick(action) {
    const st = STATE;
    if (!st) return;
    const me = st.seats.find((s) => s.pid === st.you);
    if (!me || me.away || me.folded || me.all_in) return;
    const dealing = boardView.shown < (st.board || []).length;
    const myTurn = st.actor === st.you && st.hand_state === "betting" &&
      st.legal && Object.keys(st.legal).length && !dealing;
    if (myTurn) {
      if (action === "check" && !st.legal.check) return;
      if (action === "call" && !st.legal.call) return;
      if (!performAction(action)) return;
      preAction = null;
      renderActions(st);
      return;
    }
    if (st.hand_state === "betting" && me.in_hand) {
      preAction = preAction === action ? null : action;
      renderActions(st);
    }
  }

  function renderActions(st) {
    const dealing = boardView.shown < (st.board || []).length;
    const me = st.seats.find((s) => s.pid === st.you);
    const meAway = !!(me && me.away);
    const inHand = !!(me && me.in_hand && !me.folded && !me.all_in);
    const activeCount = (st.seats || []).filter((x) => x.stack > 0 && !x.sitting_out).length;
    const awayWaiting = (st.seats || []).some((x) => x.away && x.stack > 0);
    const bustedWaiting = (st.seats || []).some((x) => x.stack <= 0 && !x.is_bot);
    const locked = Date.now() < actionLockUntil;
    const paused = st.session === "paused";
    const mine = !paused && st.actor === st.you && st.hand_state === "betting" &&
      st.legal && Object.keys(st.legal).length && !locked;
    $("#actionBar").classList.toggle("your-turn", !!mine && !dealing);
    $("#actionBar").classList.toggle("pre-mode",
      st.hand_state === "betting" && inHand && !mine && !meAway);
    if (st.hand_id !== preHand) { preHand = st.hand_id || ""; preAction = null; }
    if (!inHand || meAway || st.hand_state !== "betting" || paused) preAction = null;
    const bFold = $("#actFold"), bCheck = $("#actCheck"),
      bCall = $("#actCall"), bRaise = $("#actRaise");
    [bFold, bCheck, bCall, bRaise].forEach((b) => (b.disabled = true));
    closeRaisePanel();
    $("#waitLabel").textContent = "";
    let preSent = false, preFailed = false;
    if (mine && !dealing) {
      const legal = st.legal;
      if (preAction) {
        let act = preAction, ok = false;
        if (act === "fold") ok = true;
        else if (act === "check" && legal.check) ok = true;
        else if (act === "call" && legal.call) ok = true;
        else if (act === "call" && legal.check) { act = "check"; ok = true; }
        if (ok) {
          preSent = performAction(act);
        } else {
          preFailed = true;
        }
        preAction = null;
      }
      if (!preSent) {
        bFold.disabled = false;
        bCheck.disabled = !legal.check;
        bCall.disabled = !legal.call;
        bCall.textContent = legal.call ? `跟注 ${fmtChips(legal.call)}` : "跟注";
        bRaise.disabled = !legal.raise;
        if (legal.raise) {
          bRaise.onclick = () => openRaisePanel(st);
        }
      }
    } else if (st.hand_state === "betting" && inHand && !meAway && !dealing &&
               !locked && !paused) {
      // 预输入:未轮到时可提前选择 弃牌/过牌/跟注(互斥)
      bFold.disabled = false;
      bCheck.disabled = false;
      bCall.disabled = false;
      bRaise.disabled = true;
      bCheck.textContent = tt("过牌");
      bCall.textContent = tt("跟注");
    }
    if (meAway) {
      [bFold, bCheck, bCall, bRaise].forEach((b) => (b.disabled = true));
      preAction = null;
    }
    bFold.classList.toggle("pre", !mine && preAction === "fold");
    bCheck.classList.toggle("pre", !mine && preAction === "check");
    bCall.classList.toggle("pre", !mine && preAction === "call");
    bFold.setAttribute("aria-pressed", String(preAction === "fold"));
    bCheck.setAttribute("aria-pressed", String(preAction === "check"));
    bCall.setAttribute("aria-pressed", String(preAction === "call"));
    const awayBtn = $("#awayBtn");
    if (awayBtn) {
      awayBtn.textContent = meAway ? tt("回座") : tt("暂离");
      awayBtn.classList.toggle("active", meAway);
    }

    // 房主:右上角「开始/暂停/继续」+「结束」
    const sessionBtn = $("#sessionBtn");
    const endBtn = $("#endGameBtn");
    sessionBtn.hidden = !st.is_host;
    endBtn.hidden = !st.is_host;
    if (st.is_host) {
      const active = st.seats.filter((s) => s.stack > 0 && !s.sitting_out).length;
      const sessLabel = st.session === "running" ? "暂停" :
        (st.session === "paused" ? "继续" : "开始");
      sessionBtn.innerHTML = controlIcon(st.session === "running" ? "pause" : "play");
      sessionBtn.title = tt(sessLabel);
      sessionBtn.setAttribute("aria-label", tt(sessLabel));
      endBtn.innerHTML = controlIcon("stop");
      endBtn.title = tt("结束");
      endBtn.setAttribute("aria-label", tt("结束"));
      const handBusy = st.hand_state === "betting" || st.hand_state === "rit";
      // 对局中暂停时房主仍可点「继续」恢复本手,只有等待开始才需满足人数
      sessionBtn.disabled = st.session === "waiting" && (handBusy || active < 2);
      endBtn.disabled = handBusy;
      if (st.session === "waiting" && active < 2) {
        $("#waitLabel").textContent = "至少 2 名玩家买入后可开始";
      }
    }

    if (meAway) {
      $("#waitLabel").textContent = "已暂离,点击「回座」返回牌桌";
    } else if (paused) {
      $("#waitLabel").textContent = st.is_host
        ? "游戏已暂停,点击右上角「继续」恢复"
        : "游戏已暂停,等待房主继续";
    } else if (locked && st.hand_state === "betting" && st.actor === st.you) {
      $("#waitLabel").textContent = "行动已提交…";
    } else if (mine && !dealing && !preSent) {
      $("#waitLabel").textContent = "轮到你行动";
    } else if (preSent) {
      $("#waitLabel").textContent = "已提交预输入…";
    } else if (preAction) {
      const names = { fold: "弃牌", check: "过牌", call: "跟注" };
      $("#waitLabel").textContent = tt("预输入") + ": " + tt(names[preAction]);
    } else if (preFailed) {
      $("#waitLabel").textContent = "预输入不可用,请选择行动";
    } else if (st.hand_state === "betting" && dealing) {
      $("#waitLabel").textContent = "发牌中…";
    } else if (st.hand_state === "betting" && st.actor && st.actor !== st.you) {
      const who = st.seats.find((s) => s.pid === st.actor);
      $("#waitLabel").textContent = who
        ? `等待 ${who.name} 行动…${inHand ? " · 可预输入" : ""}` : "";
    } else if (st.hand_state === "rit") {
      $("#waitLabel").textContent = "跑马确认中…";
    } else if (st.hand_state === "idle" &&
               st.session === "running" && activeCount < 2) {
      const msg = awayWaiting && bustedWaiting
        ? "等待玩家回座或补码…"
        : (awayWaiting ? "等待玩家回座…" : "等待玩家补码…");
      $("#waitLabel").textContent = msg;
    } else if (st.hand_state === "idle") {
      if (!st.is_host) {
        const msg = st.session === "waiting" ? "等待房主开始游戏" :
          (st.session === "paused" ? "游戏已暂停,等待房主继续" : "等待下一手…");
        $("#waitLabel").textContent = msg;
      } else if (st.session === "running") {
        $("#waitLabel").textContent = "即将开始下一手…";
      } else if (st.session === "waiting") {
        if (activeCount >= 2) $("#waitLabel").textContent = "点击右上角「开始」发牌";
      } else if (st.session === "paused") {
        $("#waitLabel").textContent = "游戏已暂停,点击右上角「继续」恢复";
      }
    }
    if (!meAway && st.hand_state === "idle" && (st.show_remaining || 0) > 0 &&
        (st.show_choices || []).length > 0) {
      $("#waitLabel").textContent = `本手结束 · 可在 ${Math.ceil(st.show_remaining)}s 内 Show 底牌`;
    }
    renderShowGroup(st);
  }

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

  function renderResult(st) {
    const box = $("#resultBanner");
    if (!st.result || boardsRevealing(st)) { box.hidden = true; return; }
    const key = st.result.hand_id;
    if (key !== lastResultKey) {
      lastResultKey = key;
      const parts = [];
      (st.result.pots || []).forEach((p) => {
        const names = (p.winners || []).map((pid) => {
          const s = st.seats.find((x) => x.pid === pid);
          return s ? s.name : pid;
        }).join("/");
        parts.push(`${p.run > 1 ? "第2轮 " : ""}${names} 赢 ${fmtChips(p.amount)}` +
          (p.name ? `(${p.name})` : ""));
      });
      box.innerHTML = escapeHtml("本手结束:" + (parts.join(" · ") || "-")) +
        ` <span class="replay-link" data-hand="${escapeHtml(key)}">回放 ›</span>`;
      box.hidden = false;
    }
  }

  function renderHistoryLog(st) {
    const box = $("#historyLog");
    if (!box) return;
    const lines = (st && st.text_log) || [];
    box.innerHTML = lines.length
      ? lines.map((l) =>
        `<div class="lg lg-${escapeHtml(l.t)}">${escapeHtml(l.text)}</div>`).join("")
      : '<p class="up-hint">暂无文字日志。</p>';
    box.scrollTop = box.scrollHeight;
    loc(box);
  }

  function setHistoryTab(tab) {
    histTab = tab === "replay" ? "replay" : "log";
    $("#histLogTab").classList.toggle("active", histTab === "log");
    $("#histReplayTab").classList.toggle("active", histTab === "replay");
    $("#historyLogPane").hidden = histTab !== "log";
    $("#historyReplayPane").hidden = histTab !== "replay";
    if (histTab === "log") renderHistoryLog(STATE);
    loc($("#historyMask"));
  }

  function tickTimer() {
    if (STATE && (STATE.show_remaining || 0) > 0 && showClock.until &&
        Date.now() >= showClock.until) {
      STATE.show_remaining = 0;
      renderActions(STATE);
    }
    seatEls.forEach((el) => {
      el.querySelectorAll(".turn-timer").forEach((x) => x.remove());
      el.style.removeProperty("--turn");
    });
    if (!STATE || STATE.session === "paused" ||
        STATE.hand_state !== "betting" || !STATE.actor) return;
    const key = `${STATE.hand_id || ""}:${STATE.action_count || 0}:${STATE.actor}`;
    const total = Number(STATE.settings && STATE.settings.turn_seconds) || 30;
    if (turnClock.key !== key) {
      turnClock = {
        key: key,
        until: Date.now() + Math.max(0, Number(STATE.turn_deadline) || 0) * 1000,
        total: total,
      };
    }
    const left = Math.max(0, (turnClock.until - Date.now()) / 1000);
    const actor = STATE.seats.find((s) => s.pid === STATE.actor);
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

  /* ---------------- 筹码面板 ---------------- */
  function chipAmounts(st, me) {
    const pc = me.chip_pending;
    const pendingIn = (pc && !pc.applied) ? (Number(pc.buyin) || 0) : 0;
    const remaining = Math.max(0, (Number(st.settings.buy_cap) || 0) -
      (Number(me.buyin) || 0) - pendingIn);
    const min = Number(st.settings.min_buy) || 1;
    const standard = Math.min(remaining, (Number(st.settings.bb) || 10) * 100);
    return { remaining, min, standard };
  }

  function openChipPanel(auto) {
    if (!STATE) return;
    const me = STATE.seats.find((s) => s.pid === STATE.you);
    if (!me) return;
    $("#chipMask").hidden = false;
    const amounts = chipAmounts(STATE, me);
    const input = $("#chipAmount");
    if ((auto || !input.value) && amounts.standard >= amounts.min) {
      input.value = amounts.standard;
    }
    renderChipPanel(STATE);
  }

  function renderChipPanel(st) {
    if ($("#chipMask").hidden) return;
    const me = st.seats.find((s) => s.pid === st.you);
    if (!me) return;
    const amounts = chipAmounts(st, me);
    const pend = me.chip_pending;
    $("#chipBig").innerHTML =
      `<span>当前筹码</span><b>${fmtChips(me.stack)}</b>`;
    $("#chipRows").innerHTML =
      `累计买入:<b>${fmtChips(me.buyin)}</b> / 上限 <b>${fmtChips(st.settings.buy_cap)}</b>` +
      ` · 累计卖出:<b>${fmtChips(me.buyout)}</b>`;
    const notice = $("#chipNotice");
    notice.hidden = me.stack > 0;
    if (me.stack <= 0) {
      notice.textContent = amounts.remaining < amounts.min
        ? "已达累计买入上限,请联系房主调整或结束本场"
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
    $("#chipOut").disabled = me.stack <= 0;
    let hint = `单次买入 ≥ ${fmtChips(st.settings.min_buy)}; ` +
      "补齐/卖出均受房主设置约束; 对局中买入/卖出将在下一手生效。";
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
    if (me.away || st.hand_state !== "idle" || !st.result) return;
    // 跑马逐张翻牌结束前不要用补码弹窗盖住牌桌
    if (boardsRevealing(st)) return;
    const key = st.result.hand_id || "";
    if (!key || autoBuyinHand === key) return;
    autoBuyinHand = key;
    openChipPanel(true);
  }

  /* ---------------- 玩家资料 / 雷达 ---------------- */
  function radarSvg(axes, color) {
    if (!axes || !axes.length) return "";
    const n = axes.length, cx = 110, cy = 106, R = 64;
    const pt = (i, r) => {
      const a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    };
    let g = "";
    [0.25, 0.5, 0.75, 1].forEach((f) => {
      g += `<polygon points="${axes.map((_, i) => pt(i, R * f).join(",")).join(" ")}" ` +
        `fill="none" stroke="rgba(255,255,255,.14)" stroke-width="1"/>`;
    });
    axes.forEach((_, i) => {
      const [x, y] = pt(i, R);
      g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" ` +
        `stroke="rgba(255,255,255,.12)" stroke-width="1"/>`;
    });
    const dataPts = axes.map((a, i) =>
      pt(i, R * Math.max(0.04, Math.min(100, Number(a.value) || 0) / 100)));
    g += `<polygon points="${dataPts.map((p) => p.join(",")).join(" ")}" ` +
      `fill="${color}" fill-opacity="0.20" stroke="${color}" stroke-width="2" ` +
      `stroke-linejoin="round"/>`;
    dataPts.forEach((p) => {
      g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="${color}"/>`;
    });
    axes.forEach((a, i) => {
      const [x, y] = pt(i, R + 18);
      const anchor = Math.abs(x - cx) < 12 ? "middle" : (x > cx ? "start" : "end");
      g += `<text x="${x.toFixed(1)}" y="${(y - 1).toFixed(1)}" ` +
        `text-anchor="${anchor}" font-size="9.5" font-weight="700" fill="#fff">` +
        `${escapeHtml(a.name)}</text>`;
      g += `<text x="${x.toFixed(1)}" y="${(y + 10).toFixed(1)}" ` +
        `text-anchor="${anchor}" font-size="9" fill="#a9b3bd">` +
        `${Math.round(Number(a.value) || 0)}</text>`;
    });
    return `<svg class="rd-svg" viewBox="0 0 220 220">${g}</svg>`;
  }

  let playerReq = 0;
  function openPlayer(identity, name, avatar) {
    const req = ++playerReq;
    $("#playerMask").hidden = false;
    $("#playerName").textContent = name || "";
    $("#playerSig").textContent = "";
    $("#playerHint").textContent = tt("加载中…");
    $("#dataRadar").innerHTML = "";
    $("#pnppRadar").innerHTML = "";
    const av = $("#playerAvatar");
    if (avatar) av.innerHTML = `<img src="${escapeHtml(absFlask(avatar))}">`;
    else av.textContent = (name || "?").slice(0, 1).toUpperCase();
    loc($("#playerMask"));
    if (!identity) { $("#playerHint").textContent = tt("暂无数据"); return; }
    const base = location.port === "8001"
      ? `${location.protocol}//${location.hostname}:8787` : "";
    const get = (u) => fetch(base + u, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([
      get(`/api/player/${encodeURIComponent(identity)}`),
      get(`/api/rank/${encodeURIComponent(identity)}`),
    ]).then(([prof, rank]) => {
      if (req !== playerReq || $("#playerMask").hidden) return;
      if (prof) {
        if (prof.avatar_url) av.innerHTML = `<img src="${escapeHtml(absFlask(prof.avatar_url))}">`;
        $("#playerSig").textContent = prof.signature || tt("暂无签名");
        const career = prof.career || {};
        const defs = [
          ["vpip_pct", 80, "VPIP"], ["pfr_pct", 60, "PFR"],
          ["threebet_pct", 20, "3Bet"], ["af", 5, "AF"],
          ["cbet_pct", 90, "CBet"], ["wtsd_pct", 50, "WTSD"],
          ["wsd_pct", 100, "W$SD"],
        ];
        const dataAxes = defs.map(([k, cap, label]) => {
          const raw = career[k];
          const v = raw == null ? 0 : Math.max(0, Math.min(100, raw / cap * 100));
          return { name: label, value: v };
        });
        $("#dataRadar").innerHTML = radarSvg(dataAxes, "#2fae66");
        if (rank && rank.axes && rank.axes.length) {
          const pnppAxes = rank.axes.map((a) => ({
            name: a.name, value: Number(a.value) || 0,
          }));
          $("#pnppRadar").innerHTML = radarSvg(pnppAxes, "#f0c24e");
        } else {
          $("#pnppRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无 PNPP 数据"))}</p>`;
        }
        $("#playerHint").textContent = "";
      } else {
        $("#playerHint").textContent = tt("暂无数据");
        $("#dataRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无数据"))}</p>`;
        $("#pnppRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无数据"))}</p>`;
      }
      loc($("#playerMask"));
    });
  }

  /* ---------------- 本桌账本 ---------------- */
  function renderLedger(st) {
    const box = $("#ledgerList");
    const rows = st.ledger || [];
    box.innerHTML = rows.map((r) => {
      const cls = r.net > 0 ? "pos" : (r.net < 0 ? "neg" : "zero");
      const sign = r.net > 0 ? "+" : "";
      return `<tr class="ledger-row${r.online ? "" : " offline"}">` +
        `<td class="lg-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</td>` +
        `<td class="num">${fmtChips(r.buyin)}</td>` +
        `<td class="num">${fmtChips(r.buyout)}</td>` +
        `<td class="num">${fmtChips(r.stack)}</td>` +
        `<td class="num net ${cls}">${sign}${fmtChips(r.net)}</td>` +
        `</tr>`;
    }).join("");
    loc($("#ledgerMask"));
  }

  /* ---------------- 手牌历史 / 回放 ---------------- */
  function replayUrl(handId, tab) {
    const tid = (STATE && STATE.table) || currentTable || "";
    return API_BASE + "/hand-replayer/game/" + encodeURIComponent(tid) +
      "/hand/" + encodeURIComponent(handId) +
      "?tab=" + (tab === "replay" ? "replay" : "log");
  }
  function openReplay(handId, tab) {
    if (!handId) return;
    location.href = replayUrl(handId, tab);
  }
  async function loadHistoryList() {
    if (!STATE) return;
    $("#historyList").innerHTML = '<p class="up-hint">加载中…</p>';
    try {
      const r = await fetch(API_BASE + "/api/hands?table=" +
        encodeURIComponent(STATE.table) + "&limit=100", { credentials: "same-origin" });
      if (r.status === 401) {
        $("#historyList").innerHTML = '<p class="up-hint">登录已失效,请刷新页面重新登录。</p>';
        return;
      }
      const d = await r.json();
      const rows = d.hands || [];
      if (!rows.length) {
        $("#historyList").innerHTML = '<p class="up-hint">本桌暂无已结束的手牌。</p>';
        return;
      }
      $("#historyList").innerHTML = rows.map((h) => `
        <button class="history-row" data-hand="${escapeHtml(h.hand_id)}">
          <span class="hr-top"><b>${escapeHtml((h.winners || []).join("/") || "-")}</b>
            <span class="hr-pot">底池 ${fmtChips(h.pot)}</span></span>
          <span class="hr-mid">${cardsInline(h.board)}${h.two_runs ? ' <i>跑马两次</i>' : ""}</span>
          <span class="hr-sub">${escapeHtml(h.at || "")} · ${h.players} 人 · 查看 ›</span>
        </button>`).join("");
    } catch (e) {
      $("#historyList").innerHTML = '<p class="up-hint">加载失败,请重试。</p>';
    }
  }

  async function openHistory() {
    if (!STATE) return;
    $("#historyMask").hidden = false;
    setHistoryTab(histTab);
    renderHistoryLog(STATE);
    await loadHistoryList();
    loc($("#historyMask"));
  }

  function cardsInline(str) {
    if (!str) return '<span class="up-hint">翻牌前结束</span>';
    return str.split(/\s+/).map((c) => {
      const card = parseCard(c);
      if (!card) return escapeHtml(c);
      const red = card.s === "h" || card.s === "d";
      return `<span class="mini-card${red ? " red" : ""}">` +
        `${cardLabel(card.v)}${SUIT[card.s]}</span>`;
    }).join(" ");
  }

  /* ---------------- 房主设置 ---------------- */
  function openAdmin() {
    if (!STATE) return;
    $("#adminMask").hidden = false;
    if (window.I18N) $("#langSelect").value = I18N.lang;
    renderClothControls();
    renderCardStyleControls();
    const host = !!STATE.is_host;
    $("#hostSettings").hidden = !host;
    if (host) {
      $("#cfgBB").value = String(STATE.settings.bb);
      $("#cfgCap").value = STATE.settings.buy_cap;
      $("#cfgRit").value = STATE.settings.rit_mode || "ask";
      $("#cfgTurn").value = STATE.settings.turn_seconds || 30;
      $("#cfgShow").value = STATE.settings.show_seconds || 5;
      const pauseBtn = $("#adminPause");
      pauseBtn.textContent = STATE.session === "paused" ? "继续游戏" : "暂停游戏";
      pauseBtn.disabled = STATE.session === "waiting";
      $("#adminSeating").disabled =
        STATE.session !== "waiting" || STATE.hand_state !== "idle";
    }
    loc($("#adminMask"));
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    $("#loginBtn").onclick = doLogin;
    $("#loginPass").addEventListener("keydown", (e) => {
      if (e.key === "Enter") doLogin();
    });
    $("#refreshBtn").onclick = () => send({ t: "list" });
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
      pendingTable = id;
      send({ t: "join", table: id });
    };
    $("#seats").onclick = (e) => {
      const hit = e.target.closest(".seat .av, .seat .pbox");
      if (!hit) return;
      const seat = hit.closest(".seat");
      if (!seat || seat.classList.contains("empty")) return;
      openPlayer(seat.dataset.identity, seat.dataset.name, seat.dataset.avatar);
    };
    $("#playerClose").onclick = () => ($("#playerMask").hidden = true);
    $("#playerMask").onclick = (e) => {
      if (e.target === e.currentTarget) $("#playerMask").hidden = true;
    };
    $("#awayBtn").onclick = () => {
      const st = STATE;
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
      inTable = false;
      STATE = null;
      currentTable = null;
      pendingTable = null;
      preAction = null;
      setTableUrl(null);
      showLobby();
      renderLobby();
      setTimeout(() => send({ t: "list" }), 200);
    };
    $("#actFold").onclick = () => actionClick("fold");
    $("#actCheck").onclick = () => actionClick("check");
    $("#actCall").onclick = () => actionClick("call");
    $("#raiseSlider").oninput = (e) => setRaiseValue(e.target.value);
    $("#raiseInput").oninput = (e) => {
      const n = Number(e.target.value);
      if (!raiseLimits || !Number.isFinite(n)) return;
      $("#raiseSlider").value = Math.max(raiseLimits.min,
        Math.min(raiseLimits.max, n));
      $("#raiseHint").textContent = `加注至 ${fmtChips(n)}`;
      loc($("#raiseHint"));
    };
    $("#raiseInput").onchange = (e) => setRaiseValue(e.target.value);
    $("#raisePresets").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.raise === "min") setRaiseValue(raiseLimits && raiseLimits.min);
      else if (b.dataset.pot) setRaiseValue(potRaiseValue(Number(b.dataset.pot)));
    };
    $("#raiseCancel").onclick = closeRaisePanel;
    $("#raiseAllIn").onclick = () => {
      if (!raiseLimits || !performAction("raise_to", raiseLimits.max)) return;
      closeRaisePanel();
    };
    $("#raiseConfirm").onclick = () => {
      if (!raiseLimits) return;
      let n = Math.round(Number($("#raiseInput").value));
      if (!Number.isFinite(n)) n = raiseLimits.min;
      if (n < raiseLimits.min) {
        n = raiseLimits.min;
        toast(`已按最小加注 ${fmtChips(n)}`);
      }
      if (n > raiseLimits.max) {
        n = raiseLimits.max;
        toast(`已按最大加注 ${fmtChips(n)}(全下)`);
      }
      setRaiseValue(n);
      if (!performAction("raise_to", n)) return;
      closeRaisePanel();
    };
    $("#sessionBtn").onclick = () => {
      const s = STATE && STATE.session;
      if (s === "running") send({ t: "pause_game" });
      else if (s === "paused") send({ t: "resume_game" });
      else send({ t: "start_game" });
    };
    $("#endGameBtn").onclick = () => {
      if (STATE && (STATE.hand_state === "betting" || STATE.hand_state === "rit")) {
        toast("请等待本手结束再结束游戏");
        return;
      }
      $("#endMask").hidden = false;
    };
    $("#endCancel").onclick = () => ($("#endMask").hidden = true);
    $("#endConfirm").onclick = () => {
      $("#endMask").hidden = true;
      send({ t: "end_game" });
    };
    $("#showBoth").onclick = () => {
      showChoices.slice().forEach((c) => send({ t: "show_card", card: c }));
    };
    $("#showLeft").onclick = () => {
      const c = $("#showLeft").dataset.card;
      if (c && showChoices.includes(c)) send({ t: "show_card", card: c });
    };
    $("#showRight").onclick = () => {
      const c = $("#showRight").dataset.card;
      if (c && showChoices.includes(c)) send({ t: "show_card", card: c });
    };
    $("#ledgerBtn").onclick = () => {
      $("#ledgerMask").hidden = false;
      if (STATE) renderLedger(STATE);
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
      if (histTab === "replay") loadHistoryList().then(() => loc($("#historyMask")));
    };
    $("#historyList").onclick = (e) => {
      const row = e.target.closest(".history-row");
      if (!row) return;
      openReplay(row.dataset.hand, "replay");
    };
    $("#resultBanner").onclick = (e) => {
      const link = e.target.closest(".replay-link");
      if (link) openReplay(link.dataset.hand, "replay");
    };
    $("#chipBtn").onclick = () => openChipPanel(false);
    $("#chipClose").onclick = () => ($("#chipMask").hidden = true);
    $("#chipMask").onclick = (e) => {
      if (e.target === e.currentTarget) $("#chipMask").hidden = true;
    };
    $("#chipQuick").onclick = (e) => {
      const b = e.target.closest("button[data-chip]");
      if (!b || !STATE || b.disabled) return;
      const me = STATE.seats.find((s) => s.pid === STATE.you);
      if (!me) return;
      const amounts = chipAmounts(STATE, me);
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
      if (!b) return;
      cardFace = b.dataset.face;
      saveCardAppearance("card_face", cardFace, CARD_FACES);
      applyCardAppearance();
      renderCardStyleControls();
    };
    $("#backSwatches").onclick = (e) => {
      const b = e.target.closest("[data-back]");
      if (!b) return;
      cardBack = b.dataset.back;
      saveCardAppearance("card_back", cardBack, CARD_BACKS);
      applyCardAppearance();
      renderCardStyleControls();
    };
    $("#clothSwatches").onclick = (e) => {
      const b = e.target.closest(".cloth-sw");
      if (!b) return;
      const v = b.dataset.cloth;
      if (v === "none") {
        cloth = { type: "none", value: "", opacity: 0 };
      } else {
        const keep = cloth.type !== "none" && cloth.opacity > 0.01
          ? cloth.opacity : 0.6;
        cloth = { type: "color", value: v, opacity: keep };
      }
      saveCloth(); applyCloth(); renderClothControls();
    };
    $("#clothOpacity").oninput = (e) => {
      if (cloth.type === "none") return;
      cloth.opacity = 1 - Number(e.target.value) / 100;
      $("#clothOpacityVal").textContent = e.target.value + "%";
      applyCloth();
    };
    $("#clothOpacity").onchange = saveCloth;
    $("#clothFile").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      pickClothImage(f);
      e.target.value = "";
    };
    $("#clothReset").onclick = () => {
      cloth = { type: "none", value: "", opacity: 0 };
      if (NAME) {
        try { localStorage.removeItem(clothKey()); } catch (e) { /* ignore */ }
      }
      applyCloth(); renderClothControls();
    };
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
      const t = STATE && STATE.session === "paused" ? "resume_game" : "pause_game";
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
    $("#allinCancel").onclick = () => {
      allInConfirm = null;
      $("#allinMask").hidden = true;
    };
    $("#allinConfirm").onclick = () => {
      const cb = allInConfirm;
      allInConfirm = null;
      $("#allinMask").hidden = true;
      if (cb) cb();
    };
    $("#allinMask").onclick = (e) => {
      if (e.target !== e.currentTarget) return;
      allInConfirm = null;
      $("#allinMask").hidden = true;
    };
    const copyTable = () => {
      const tid = (STATE && STATE.table) || currentTable;
      if (!tid) return;
      const url = `${location.origin}${BASE_PATH}?table=${encodeURIComponent(tid)}`;
      copyText(url, "牌桌链接已复制");
    };
    $("#tableId").onclick = copyTable;
    $("#tableId").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        copyTable();
      }
    });
    // 所有弹窗统一提供右上角关闭,并支持 Escape
    document.querySelectorAll(".dlg-mask .dlg").forEach((dlg) => {
      if (dlg.querySelector(".dlg-x")) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dlg-x";
      b.textContent = "×";
      b.title = tt("关闭");
      b.setAttribute("aria-label", tt("关闭"));
      b.onclick = () => { dlg.closest(".dlg-mask").hidden = true; };
      dlg.appendChild(b);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const open = [...document.querySelectorAll(".dlg-mask")].filter((m) => !m.hidden);
      if (open.length) {
        open[open.length - 1].hidden = true;
        return;
      }
      if (!$("#raiseWrap").hidden) {
        closeRaisePanel();
      }
    });
    window.addEventListener("resize", () => {
      if (!STATE) return;
      renderSeats(STATE);
      renderBets(STATE);
    });
  }

  boot();
  bind();
})();