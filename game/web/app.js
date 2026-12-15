/* YGEPN 自研牌桌 · 前端(Beta)
 * 移动端优先:座位环绕、发牌/翻牌动画、行动计时、跑马确认、自助买卖。
 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
  const RANK = { 14: "A", 13: "K", 12: "Q", 11: "J", 10: "10" };

  let ws = null;
  let STATE = null;
  let ME = null;
  let NAME = "";
  let seatEls = new Map();      // pid -> element
  let lastBoard = -1;
  let lastResultKey = "";
  let timerTick = null;
  let reconnectTried = 0;

  /* ---------------- 基础 ---------------- */
  function toast(msg, ms) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(() => (t.hidden = true), ms || 2400);
  }
  const cardLabel = (v) => RANK[v] || String(v);
  function cardHtml(str, mini, flip) {
    // 服务端格式:"14s" / "10h" / "7d"
    const m = /^(\d+)([shdc])$/.exec(str || "");
    if (!m) return "";
    const v = Number(m[1]);
    const red = m[2] === "h" || m[2] === "d";
    return `<div class="card${mini ? " mini" : ""}${red ? " red" : ""}${flip ? " flip" : ""}">` +
      `<span class="cr">${cardLabel(v)}</span><span class="cs">${SUIT[m[2]]}</span></div>`;
  }
  const backCards = (n, mini) => Array.from({ length: n },
    () => `<div class="card back${mini ? " mini" : ""}"></div>`).join("");

  function fmtChips(n) { return Number(n || 0).toLocaleString("zh-CN"); }

  /* ---------------- 入场 ---------------- */
  const IN_GAME_PATH = location.pathname.startsWith("/game");
  async function boot() {
    try {
      ME = await (await fetch(IN_GAME_PATH ? "/api/me" : "/me")).json();
    } catch (e) { ME = {}; }
    if (ME && ME.logged_in) {
      NAME = ME.username;
      $("#joinUser").innerHTML = `已登录:<b>${NAME}</b>` +
        (ME.avatar_url ? ` <img src="${absFlask(ME.avatar_url)}" style="width:22px;height:22px;border-radius:50%;vertical-align:-6px">` : "");
      $("#joinName").hidden = true;
      $("#joinHint").textContent = "将使用看板账号身份入座;语音请在 App 内使用。";
    } else {
      $("#joinUser").textContent = "未登录:可输入昵称以游客身份进入";
      $("#joinHint").textContent = "提示:在 App 中登录看板账号后进入,可获得头像/身份/数据联动。";
    }
  }
  function absFlask(url) {
    if (!url) return "";
    if (location.port === "8001") {
      return location.protocol + "//" + location.hostname + ":8787" + url;
    }
    return url;   // 8787 同源(经 /game/ 桥接)
  }
  function displayName() {
    if (ME && ME.logged_in) return NAME;
    return ($("#joinName").value || "").trim().slice(0, 14);
  }

  /* ---------------- WS ---------------- */
  function connect(name) {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const base = IN_GAME_PATH ? "/game" : "";
    const url = `${proto}://${location.host}${base}/ws?name=${encodeURIComponent(name || "")}`;
    ws = new WebSocket(url);
    ws.onopen = () => {
      reconnectTried = 0;
      $("#joinView").classList.add("hidden");
      $("#tableView").classList.remove("hidden");
      if (!timerTick) timerTick = setInterval(tickTimer, 500);
    };
    ws.onmessage = (ev) => {
      const d = JSON.parse(ev.data);
      if (d.t === "state") { STATE = d; render(); }
      else if (d.t === "error") toast(d.msg);
    };
    ws.onclose = () => {
      toast("连接已断开");
      if (reconnectTried < 3) {
        reconnectTried++;
        setTimeout(() => connect(name), 1500);
      } else {
        $("#tableView").classList.add("hidden");
        $("#joinView").classList.remove("hidden");
      }
    };
  }
  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
    else toast("连接中,请稍候");
  }

  /* ---------------- 渲染 ---------------- */
  function seatPositions(seats) {
    // 按在场人数均匀环绕(从正下方顺时针),2 人即上下对坐
    const ordered = seats.slice().sort((a, b) => a.seat - b.seat);
    const n = Math.max(1, ordered.length);
    const wide = window.innerWidth > 900;
    const rx = wide ? 44 : 42;
    const ry = wide ? 34 : 31;
    const map = new Map();
    ordered.forEach((s, i) => {
      const a = (90 + i * 360 / n) * Math.PI / 180;
      map.set(s.pid, { left: 50 + rx * Math.cos(a), top: 50 + ry * Math.sin(a) });
    });
    return map;
  }

  function render() {
    const st = STATE;
    if (!st) return;
    $("#roomInfo").textContent =
      `BB ${st.settings.bb}/${st.settings.sb} · 买入上限 ${fmtChips(st.settings.buy_cap)}`;
    $("#adminBtn").hidden = st.role !== "admin";
    $("#botBtn").hidden = st.role !== "admin";
    $("#potLabel").textContent = st.pot > 0 ? `底池 ${fmtChips(st.pot)}` : "";

    renderBoard(st);
    renderSeats(st);
    renderActions(st);
    renderRit(st);
    renderResult(st);
    renderLog(st);
    renderChipPanel(st);
  }

  function renderBoard(st) {
    const box = $("#board");
    const cards = st.board || [];
    const isNewHand = cards.length < lastBoard ||
      (st.hand_state === "betting" && cards.length === 0);
    if (isNewHand) lastBoard = -1;
    let html = "";
    cards.forEach((c, i) => { html += cardHtml(c, false, i >= lastBoard); });
    if (st.board2 && st.board2.length) {
      html += '<span class="board-sep">|</span>';
      st.board2.forEach((c) => { html += cardHtml(c, false, lastResultKey !== st.result?.hand_id); });
    }
    box.innerHTML = html;
    lastBoard = cards.length;
    $("#boardNote").textContent = st.two_runs ? "跑马:已发两次(两轮各分一半底池)" :
      (st.street >= 0 && st.street < 4 ? ["翻牌前", "翻牌", "转牌", "河牌"][st.street] : "");
  }

  function renderSeats(st) {
    const wrap = $("#seats");
    const seen = new Set();
    const posMap = seatPositions(st.seats);
    st.seats.forEach((s) => {
      seen.add(s.pid);
      let el = seatEls.get(s.pid);
      if (!el) {
        el = document.createElement("div");
        el.className = "seat";
        el.dataset.pid = s.pid;
        wrap.appendChild(el);
        seatEls.set(s.pid, el);
      }
      const pos = posMap.get(s.pid) || { left: 50, top: 50 };
      el.style.left = pos.left + "%";
      el.style.top = pos.top + "%";
      el.classList.toggle("actor", st.actor === s.pid);
      el.classList.toggle("folded", !!s.folded);
      el.classList.toggle("allin", !!s.all_in);
      el.classList.toggle("me", !!s.is_me);
      el.classList.toggle("out", !!s.sitting_out);
      const av = s.avatar ? `<img src="${absFlask(s.avatar)}">` :
        (s.name || "?").slice(0, 1).toUpperCase();
      const holeKey = (s.hole || []).join(",");
      if (el.dataset.holeKey !== holeKey || el.dataset.nm !== s.name) {
        el.dataset.holeKey = holeKey;
        el.dataset.nm = s.name;
        const hole = s.hole && s.hole.length
          ? `<div class="hole">${s.hole.map((c) => cardHtml(c, true, false)).join("")}</div>`
          : (s.in_hand && !s.folded && !s.is_me ? `<div class="hole">${backCards(2, true)}</div>` : "");
        el.innerHTML =
          `${s.all_in ? '<span class="badge">ALL IN</span>' : ""}` +
          (st.button === s.seat ? '<span class="dealer">D</span>' : "") +
          `<div class="av">${av}</div>` +
          `<div class="nm">${s.name}${s.is_bot ? " · 机器人" : ""}</div>` +
          `<div class="st">${fmtChips(s.stack)}</div>` +
          (s.bet > 0 ? `<span class="bet">${fmtChips(s.bet)}</span>` : "") +
          hole;
      }
      el.querySelector(".st").textContent = fmtChips(s.stack);
    });
    seatEls.forEach((el, pid) => {
      if (!seen.has(pid)) { el.remove(); seatEls.delete(pid); }
    });
  }

  function renderActions(st) {
    const mine = st.actor === st.you && st.hand_state === "betting" &&
      st.legal && Object.keys(st.legal).length;
    const bFold = $("#actFold"), bCheck = $("#actCheck"),
      bCall = $("#actCall"), bRaise = $("#actRaise");
    [bFold, bCheck, bCall, bRaise].forEach((b) => (b.disabled = true));
    $("#raiseWrap").hidden = true;
    $("#waitLabel").textContent = "";
    const startBtn = $("#startBtn");
    const activeCount = st.seats.filter((s) => s.stack > 0 && !s.sitting_out).length;
    const canStart = st.hand_state !== "betting" && st.hand_state !== "rit" &&
      activeCount >= 2;
    startBtn.style.display = canStart ? "block" : "none";
    if (!canStart && (st.hand_state === "idle" || st.hand_state === "done")) {
      const me = st.seats.find((s) => s.pid === st.you);
      if (me && me.stack <= 0) {
        $("#waitLabel").textContent = "买入筹码后即可入座参战";
      } else if (activeCount < 2) {
        $("#waitLabel").textContent = "等待其他玩家买入";
      }
    }
    if (mine) {
      const legal = st.legal;
      bFold.disabled = false;
      bCheck.disabled = !legal.check;
      bCall.disabled = !legal.call;
      bCall.textContent = legal.call ? `跟注 ${fmtChips(legal.call)}` : "跟注";
      bRaise.disabled = !legal.raise;
      if (legal.raise) {
        bRaise.onclick = () => {
          $("#raiseWrap").hidden = false;
          const sl = $("#raiseSlider");
          sl.min = legal.raise.min_to;
          sl.max = legal.raise.max_to;
          sl.value = legal.raise.min_to;
          $("#raiseVal").textContent = fmtChips(legal.raise.min_to);
        };
      }
    } else if (st.hand_state === "betting" && st.actor) {
      const who = st.seats.find((s) => s.pid === st.actor);
      $("#waitLabel").textContent = who ? `等待 ${who.name} 行动…` : "";
    } else if (st.hand_state === "rit") {
      $("#waitLabel").textContent = "跑马确认中…";
    }
  }

  function renderRit(st) {
    const mask = $("#ritMask");
    if (st.hand_state !== "rit" || !st.rit_pending) {
      mask.hidden = true;
      return;
    }
    const mine = st.rit_pending[st.you];
    if (mine !== null && mine !== undefined) { mask.hidden = true; return; }
    mask.hidden = false;
    $("#ritStatus").innerHTML = Object.entries(st.rit_pending).map(([pid, v]) => {
      const s = st.seats.find((x) => x.pid === Number(pid));
      const label = v === null || v === undefined ? "未选择" : (v ? "同意" : "拒绝");
      return `${s ? s.name : pid}:${label}`;
    }).join(" · ");
  }

  function renderResult(st) {
    const box = $("#resultBanner");
    if (!st.result) { box.hidden = true; return; }
    const key = st.result.hand_id;
    if (key !== lastResultKey) {
      lastResultKey = key;
      const parts = [];
      (st.result.pots || []).forEach((p) => {
        const names = (p.winners || []).map((pid) => {
          const s = st.seats.find((x) => x.pid === pid);
          return s ? s.name : pid;
        }).join("/");
        parts.push(`${p.run > 1 ? "第2轮 " : ""}${names} 赢 ${fmtChips(p.amount)}(${p.name || ""})`);
      });
      box.textContent = "本手结束:" + (parts.join(" · ") || "-");
      box.hidden = false;
    }
  }

  function renderLog(st) {
    const names = {};
    st.seats.forEach((s) => (names[s.pid] = s.name));
    const items = (st.log || []).filter((e) => e.t === "action").slice(-4);
    $("#logBar").textContent = items.map((e) => {
      const nm = names[e.pid] || e.pid;
      const map = { fold: "弃牌", check: "过牌", call: "跟注", raise_to: `加注至 ${e.to}` };
      return `${nm} ${map[e.action] || e.action}`;
    }).join(" · ");
  }

  function tickTimer() {
    if (!STATE || STATE.hand_state !== "betting" || !STATE.actor) return;
    const left = Math.max(0, Math.round(STATE.turn_deadline || 0));
    seatEls.forEach((el) => {
      const old = el.querySelector(".timer");
      if (old) old.remove();
    });
    const el = seatEls.get(STATE.actor);
    if (el) {
      const t = document.createElement("div");
      t.className = "timer";
      t.textContent = left + "s";
      el.appendChild(t);
    }
  }

  /* ---------------- 筹码面板 ---------------- */
  function renderChipPanel(st) {
    if ($("#chipMask").hidden) return;
    const me = st.seats.find((s) => s.pid === st.you);
    if (!me) return;
    $("#chipRows").innerHTML =
      `当前筹码:<b>${fmtChips(me.stack)}</b> · 累计买入:<b>${fmtChips(me.buyin)}</b>` +
      ` / 上限 <b>${fmtChips(st.settings.buy_cap)}</b> · 累计卖出:<b>${fmtChips(me.buyout)}</b>`;
    $("#chipHint").textContent =
      `单次买入 ≥ ${fmtChips(st.settings.min_buy)};补齐/卖出均受房主设置约束;` +
      "对局进行中不可操作筹码。";
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    $("#joinBtn").onclick = () => {
      const n = displayName();
      if (!(ME && ME.logged_in) && !n) { toast("请输入昵称"); return; }
      connect(n);
    };
    $("#actFold").onclick = () => send({ t: "action", action: "fold" });
    $("#actCheck").onclick = () => send({ t: "action", action: "check" });
    $("#actCall").onclick = () => send({ t: "action", action: "call" });
    $("#raiseSlider").oninput = (e) => {
      $("#raiseVal").textContent = fmtChips(e.target.value);
    };
    $("#raiseConfirm").onclick = () => {
      send({ t: "action", action: "raise_to", amount: Number($("#raiseSlider").value) });
      $("#raiseWrap").hidden = true;
    };
    $("#startBtn").onclick = () => send({ t: "start" });
    $("#chipBtn").onclick = () => {
      $("#chipMask").hidden = false;
      if (STATE) renderChipPanel(STATE);
    };
    $("#chipClose").onclick = () => ($("#chipMask").hidden = true);
    $("#chipMask").onclick = (e) => {
      if (e.target === e.currentTarget) $("#chipMask").hidden = true;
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
    $("#adminBtn").onclick = () => {
      $("#adminMask").hidden = false;
      if (STATE) {
        $("#cfgBB").value = String(STATE.settings.bb);
        $("#cfgCap").value = STATE.settings.buy_cap;
      }
    };
    $("#adminClose").onclick = () => ($("#adminMask").hidden = true);
    $("#adminMask").onclick = (e) => {
      if (e.target === e.currentTarget) $("#adminMask").hidden = true;
    };
    $("#adminApply").onclick = () => send({
      t: "config", bb: Number($("#cfgBB").value),
      buy_cap: Number($("#cfgCap").value),
    });
    $("#adminSeating").onclick = () => send({ t: "seating" });
    $("#botBtn").onclick = () => send({ t: "add_bot" });
    $("#ritYes").onclick = () => { $("#ritMask").hidden = true; send({ t: "rit", agree: true }); };
    $("#ritNo").onclick = () => { $("#ritMask").hidden = true; send({ t: "rit", agree: false }); };
    window.addEventListener("resize", () => { if (STATE) renderSeats(STATE); });
  }

  boot();
  bind();
})();