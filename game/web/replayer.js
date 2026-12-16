/* YGEPN 手牌回放:按 PokerNow 风格逐步还原一手牌 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
  const RANK = { 14: "A", 13: "K", 12: "Q", 11: "J", 10: "10" };
  const BASE = new URL(
    (document.querySelector("base") || {}).getAttribute
      ? document.querySelector("base").getAttribute("href") : "/", location.href).href;

  const params = new URLSearchParams(location.search);
  const mm = location.pathname.match(/\/hand-replayer\/game\/([^/]+)\/hand\/([^/]+)/);
  const table = mm ? decodeURIComponent(mm[1]) : (params.get("table") || "");
  const handId = mm ? decodeURIComponent(mm[2]) : (params.get("hand") || "");

  let REC = null, H = null;
  let frames = [];
  let idx = 0;
  let timer = null;
  let playing = false;
  let playSpeed = Number(localStorage.getItem("ygepn_replay_speed")) || 1;
  let hands = [];
  let handIdx = -1;
  let currentTab = params.get("tab") === "replay" ? "replay" : "log";
  let seatEls = new Map();
  let lastSoundIdx = -1;

  const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");
  const cardLabel = (v) => RANK[v] || String(v);
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function parseCard(str) {
    const m = /^(10|[2-9AKQJT]|\d{1,2})([shdc])$/i.exec(String(str || ""));
    if (!m) return null;
    const rs = m[1].toUpperCase();
    const v = { A: 14, K: 13, Q: 12, J: 11, T: 10 }[rs] || Number(rs);
    if (!v || v < 2 || v > 14) return null;
    return { v: v, s: m[2].toLowerCase() };
  }
  function cardText(str) {
    const c = parseCard(str);
    return c ? cardLabel(c.v) + SUIT[c.s] : String(str || "");
  }
  function cardHtml(str, mini) {
    const c = parseCard(str);
    if (!c) return "";
    const red = c.s === "h" || c.s === "d";
    return `<div class="card${mini ? " mini" : ""}${red ? " red" : ""}">` +
      `<span class="cr">${cardLabel(c.v)}</span>` +
      `<span class="cs">${SUIT[c.s]}</span></div>`;
  }
  const backCard = (mini) => `<div class="card back${mini ? " mini" : ""}"></div>`;
  const parseCards = (s) => String(s || "").trim().split(/\s+/).filter(Boolean);
  const streetName = (s) => ({ preflop: "翻牌前", flop: "翻牌", turn: "转牌", river: "河牌" }[s] || s || "");

  function tt(msg) {
    return (window.I18N && I18N.lang !== "zh") ? I18N.translateText(msg) : msg;
  }
  function loc(root) {
    if (window.I18N) I18N.localizeDom(root || document.body);
  }
  function toast(msg) {
    const t = $("#toast");
    t.textContent = tt(msg);
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(() => (t.hidden = true), 2200);
  }

  const SFX_FILES = {
    deal: "card-place.mp3", fold: "fold.mp3", chips: "chips.mp3",
    winner: "winner.mp3", tap: "two-taps.mp3",
  };
  const SFX_VOL = { deal: 0.5, fold: 0.6, chips: 0.45, winner: 0.6, tap: 0.4 };
  let lastSfx = { name: "", t: 0 };
  function playSfx(name) {
    if (!name) return;
    const now = performance.now();
    if (name === lastSfx.name && now - lastSfx.t < 80) return;
    lastSfx = { name, t: now };
    try {
      const a = new Audio("sfx/" + (SFX_FILES[name] || SFX_FILES.deal));
      a.volume = SFX_VOL[name] || 0.5;
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 构建回放帧 ---------------- */
  function build(record) {
    REC = record;
    H = record.hand;
    const names = {};
    (record.players || []).forEach((p) => { names[p.pid] = p.name; });

    let players = (H.players || []).map((p) => ({
      pid: p.pid, seat: p.seat,
      name: names[p.pid] || ("玩家" + p.pid),
      hole: parseCards(p.hole),
      stack: p.stack_before, stackN: p.stack_after,
      folded: false, allin: false, bet: 0, committed: 0, winner: false,
    }));

    const start = (H.actions || []).find((a) => a.t === "start") || {};
    const blindSeats = start.blind_seats || [];
    const blind = H.blinds || { sb: 5, bb: 10 };
    let button = H.button;
    if (!players.some((p) => p.seat === button)) {
      button = players.length === 2 ? blindSeats[0] : null;
    }

    let board = [];
    let board2 = null;
    let street = "preflop";
    frames = [];

    function potNow() {
      return players.reduce((a, p) => a + p.committed, 0);
    }
    function snapshot(label, opts) {
      opts = opts || {};
      frames.push({
        label: label,
        street: opts.street || street,
        board: (opts.board || board).slice(),
        board2: opts.board2 || board2,
        pot: opts.pot !== undefined ? opts.pot : potNow(),
        button: button,
        reveal: !!opts.reveal,
        acting: opts.acting !== undefined ? opts.acting : null,
        winners: (opts.winners || []).slice(),
        resultText: opts.resultText || "",
        sound: opts.sound || null,
        players: players.map((p) => Object.assign({}, p, { hole: p.hole.slice() })),
      });
    }
    function pay(p, amount) {
      const amt = Math.max(0, Math.min(Number(amount) || 0, p.stack));
      p.stack -= amt;
      p.committed += amt;
      return amt;
    }
    function winnerText(pots) {
      return (pots || []).map((pot) => {
        const wn = (pot.winners || []).map((pid) => {
          const p = players.find((x) => x.pid === pid);
          return p ? p.name : String(pid);
        }).join("/");
        return `${pot.run > 1 ? "第2轮 " : ""}${wn} 赢 ${fmt(pot.amount)}` +
          (pot.name ? `(${pot.name})` : "");
      }).join(" · ");
    }

    snapshot("手牌开始", { sound: "deal" });

    // 盲注
    if (blindSeats.length >= 2) {
      const sbP = players.find((p) => p.seat === blindSeats[0]);
      const bbP = players.find((p) => p.seat === blindSeats[1]);
      if (sbP) { sbP.bet = pay(sbP, blind.sb); if (sbP.stack === 0) sbP.allin = true; }
      if (bbP) { bbP.bet = pay(bbP, blind.bb); if (bbP.stack === 0) bbP.allin = true; }
      snapshot(`盲注 ${fmt(blind.sb)} / ${fmt(blind.bb)}`, { sound: "chips" });
    }

    const actions = H.actions || [];
    for (const a of actions) {
      if (a.t === "board") {
        const prevLen = board.length;
        board = parseCards(a.cards);
        players.forEach((p) => (p.bet = 0));
        street = a.street || street;
        /* 一张一张翻开,每张一个落牌音效 */
        for (let i = prevLen; i < board.length; i++) {
          snapshot(cardText(board[i]), {
            sound: "deal", board: board.slice(0, i + 1),
          });
        }
        continue;
      }
      if (a.t === "rit_run") {
        const prev2 = (board2 || []).length;
        board2 = parseCards(a.board2);
        for (let i = prev2; i < board2.length; i++) {
          snapshot(`跑马第二轮 ${cardText(board2[i])}`, {
            sound: "deal", board2: board2.slice(0, i + 1),
          });
        }
        continue;
      }
      if (a.t === "rit_ask" || a.t === "rit_choice") {
        continue;
      }
      if (a.t === "action") {
        const p = players.find((x) => x.pid === a.pid);
        if (!p) continue;
        const to = Number(a.to || 0);
        if (a.action === "fold") {
          p.folded = true;
          p.bet = to;
        } else if (a.action === "check") {
          p.bet = to;
        } else if (a.action === "call" || a.action === "raise_to") {
          const delta = Math.max(0, to - p.bet);
          pay(p, delta);
          p.bet = to;
          if (a.all_in) p.allin = true;
        }
        const text = {
          fold: "弃牌", check: "过牌",
          call: `跟注 ${fmt(to)}`,
          raise_to: `加注至 ${fmt(to)}`,
        }[a.action] || a.action;
        snapshot(`${p.name} ${text}${a.all_in ? " · 全下" : ""}`, {
          sound: a.action === "fold" ? "fold" :
            (a.action === "call" || a.action === "raise_to") ? "chips" : null,
          acting: p.seat,
        });
        continue;
      }
      if (a.t === "showdown") {
        const pots = a.pots || H.pots || [];
        const winPids = [];
        pots.forEach((pot) => (pot.winners || []).forEach((pid) => {
          if (!winPids.includes(pid)) winPids.push(pid);
        }));
        if (H.board2) board2 = parseCards(H.board2);
        snapshot("摊牌", { reveal: true, sound: "deal", board2: board2 });
        players.forEach((p) => {
          p.stack = p.stackN;
          p.winner = winPids.includes(p.pid);
          p.bet = 0;
        });
        snapshot(winnerText(pots), {
          reveal: true, sound: "winner", winners: winPids,
          resultText: winnerText(pots), pot: 0, board2: board2,
        });
        continue;
      }
      if (a.t === "win") {
        const p = players.find((x) => x.pid === a.pid);
        const label = `${p ? p.name : a.pid} 赢得底池 ${fmt(a.amount)}`;
        players.forEach((q) => {
          q.stack = q.stackN;
          q.winner = q.pid === a.pid;
          q.bet = 0;
        });
        snapshot(label, {
          reveal: true, sound: "winner", winners: [a.pid],
          resultText: label, pot: 0,
        });
        continue;
      }
    }

    // 兜底:保证最后显示最终筹码与赢家
    if (frames.length <= 1) {
      snapshot("手牌结束", { reveal: true, sound: "winner", pot: 0 });
    } else {
      const last = frames[frames.length - 1];
      if (!last.resultText && (H.pots || []).length) {
        const winPids = [];
        H.pots.forEach((pot) => (pot.winners || []).forEach((pid) => {
          if (!winPids.includes(pid)) winPids.push(pid);
        }));
        last.resultText = winnerText(H.pots);
        last.winners = winPids;
        last.reveal = true;
        last.players.forEach((p) => { p.stack = p.stackN; p.winner = winPids.includes(p.pid); });
      }
    }

    $("#rpHandId").textContent = handId || "手牌回放";
    $("#rpMeta").textContent = `${table} · ${record.at || ""}`;
    document.title = `${tt("手牌回放")} ${handId} · YGEPN`;
    idx = 0;
    renderTextLog(record.text_log || []);
    render(true);
    applyTab(currentTab);
    loadHands();
  }

  /* ---------------- 文字日志 ---------------- */
  function renderTextLog(lines) {
    const box = $("#rpTextLog");
    if (!lines || !lines.length) {
      box.innerHTML = '<p class="up-hint">暂无文字日志。</p>';
      return;
    }
    box.innerHTML = lines.map((l) =>
      `<div class="lg lg-${escapeHtml(l.t)}">${escapeHtml(l.text)}</div>`).join("");
    box.scrollTop = 0;
    loc(box);
  }

  function applyTab(tab) {
    currentTab = tab === "replay" ? "replay" : "log";
    if (currentTab !== "replay") stopPlay();
    $("#replayPane").hidden = currentTab !== "replay";
    $("#logPane").hidden = currentTab !== "log";
    $("#tabLog").classList.toggle("active", currentTab === "log");
    $("#tabReplay").classList.toggle("active", currentTab === "replay");
    try {
      const u = new URL(location.href);
      u.searchParams.set("tab", currentTab);
      history.replaceState(null, "", u);
    } catch (e) { /* ignore */ }
    if (currentTab === "replay") {
      render(true);
    } else {
      $("#rpTextLog").scrollTop = 0;
    }
    loc($("#rpApp"));
  }

  /* ---------------- 布局 ---------------- */
  function layoutPositions(frame) {
    const stage = $("#tableStage");
    const w = (stage && stage.clientWidth) || 390;
    const h = (stage && stage.clientHeight) || 560;
    const ordered = frame.players.slice().sort((a, b) => a.seat - b.seat);
    const n = Math.max(1, ordered.length);
    const landscape = w > h;
    const mx = landscape ? Math.max(44, w * 0.055) : Math.max(44, w * 0.115);
    const my = landscape ? Math.max(52, h * 0.15) : Math.max(74, h * 0.16);
    const cx = w / 2, cy = h / 2;
    const a = Math.max(1, cx - mx), b = Math.max(1, cy - my);
    const map = new Map();
    ordered.forEach((p, idx) => {
      const ang = (90 + idx * 360 / n) * Math.PI / 180;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const tx = Math.abs(cos) > 1e-6 ? a / Math.abs(cos) : Infinity;
      const ty = Math.abs(sin) > 1e-6 ? b / Math.abs(sin) : Infinity;
      const t = Math.min(tx, ty);
      map.set(p.pid, {
        left: (cx + t * cos) / w * 100,
        top: (cy + t * sin) / h * 100,
      });
    });
    return map;
  }

  /* ---------------- 渲染 ---------------- */
  function render(silent) {
    if (!frames.length) return;
    idx = Math.max(0, Math.min(idx, frames.length - 1));
    const f = frames[idx];
    const posMap = layoutPositions(f);
    const wrap = $("#rpSeats");
    const seen = new Set();

    f.players.forEach((p) => {
      seen.add(p.pid);
      let el = seatEls.get(p.pid);
      if (!el) {
        el = document.createElement("div");
        el.className = "seat";
        wrap.appendChild(el);
        seatEls.set(p.pid, el);
      }
      const pos = posMap.get(p.pid) || { left: 50, top: 50 };
      el.style.left = pos.left + "%";
      el.style.top = pos.top + "%";
      el.classList.toggle("folded", p.folded);
      el.classList.toggle("allin", p.allin);
      el.classList.toggle("winner", p.winner);
      el.classList.toggle("actor", f.acting === p.seat);

      /* 只显示日志中已 Show 的牌;不再翻看未 Show 底牌 */
      const reveal = f.reveal || !!f.resultText;
      let hole = "";
      if (p.hole.length && reveal) {
        hole = `<div class="hole">` + p.hole.map((c) => cardHtml(c, true)).join("") + `</div>`;
      }
      const myTypes = reveal
        ? ((REC && REC.showdown_hands) || []).filter((h) => h.pid === p.pid) : [];
      const multiRun = myTypes.some((h) => h.run === 2);
      const typesHtml = myTypes.length
        ? `<div class="hand-types">${myTypes.map((h) =>
          `<span class="ht">${multiRun ? `#${h.run || 1} ` : ""}${escapeHtml(h.cat)}</span>`
        ).join("")}</div>` : "";
      const holeHtml = (hole || typesHtml)
        ? `<div class="hole-wrap">${hole}${typesHtml}</div>` : "";
      el.classList.toggle("has-cards", p.hole.length > 0);
      const av = escapeHtml((p.name || "?").slice(0, 1).toUpperCase());
      el.innerHTML =
        `<span class="seat-no">${p.seat}</span>` +
        `${p.allin ? '<span class="badge">ALL IN</span>' : ""}` +
        `${f.button === p.seat ? '<span class="dealer">D</span>' : ""}` +
        `<div class="pbox">` +
        `<div class="av">${av}</div>` +
        `<div class="info"><div class="nm" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>` +
        `<div class="st">${fmt(p.stack)}</div></div>` +
        `</div>` +
        holeHtml;
    });
    if (f.players.length >= 9) {
      const stage = $("#tableStage");
      const w = (stage && stage.clientWidth) || 390;
      const h = (stage && stage.clientHeight) || 560;
      f.players.forEach((p) => {
        if (!p.hole.length || !(f.reveal || f.resultText)) return;
        const cp = posMap.get(p.pid) || { left: 50, top: 50 };
        const sx = cp.left / 100 * w, sy = cp.top / 100 * h;
        const dx = sx - w / 2, dy = sy - h / 2;
        const len = Math.hypot(dx, dy) || 1;
        const wrapEl = seatEls.get(p.pid)?.querySelector(".hole-wrap");
        if (wrapEl) {
          wrapEl.style.setProperty("--hx", `${(-dx / len * 70).toFixed(1)}px`);
          wrapEl.style.setProperty("--hy", `${(-dy / len * 70 - 19.5).toFixed(1)}px`);
        }
      });
    }
    seatEls.forEach((el, pid) => {
      if (!seen.has(pid)) { el.remove(); seatEls.delete(pid); }
    });

    // 下注(桌内)
    const stageEl = $("#tableStage");
    const sw = (stageEl && stageEl.clientWidth) || 390;
    const sh = (stageEl && stageEl.clientHeight) || 560;
    const nPlayers = f.players.length;
    $("#rpBets").innerHTML = f.players.filter((p) => p.bet > 0).map((p) => {
      const pos = posMap.get(p.pid);
      if (!pos) return "";
      let left, top;
      if (nPlayers >= 9) {
        const sx = pos.left / 100 * sw, sy = pos.top / 100 * sh;
        const dx = sx - sw / 2, dy = sy - sh / 2;
        const len = Math.hypot(dx, dy) || 1;
        left = (sx - dx / len * 125) / sw * 100;
        top = (sy - dy / len * 125) / sh * 100;
      } else {
        left = 50 + (pos.left - 50) * 0.62;
        top = 50 + (pos.top - 50) * 0.62;
      }
      return `<span class="bet-chip" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%">` +
        `${fmt(p.bet)}</span>`;
    }).join("");

    // 公共牌:跑马时公共部分保持不动,两轮新增牌分列右侧上/下
    const boardEl = $("#rpBoard");
    const extraEl = $("#rpExtra");
    const rpFelt = boardEl.closest(".felt");
    if (rpFelt) rpFelt.classList.toggle("rit-mode", !!(f.board2 && f.board2.length));
    const common = Math.max(0, Math.min(Number(H.rit_common_len) || 0,
      f.board.length, (f.board2 || []).length));
    let boardHtml = "";
    if (f.board2 && f.board2.length) {
      if (common > 0) {
        boardEl.classList.remove("two-runs");
        boardHtml = f.board.slice(0, common).map((c) => cardHtml(c, false)).join("");
        $("#rpRun1").innerHTML = f.board.slice(common)
          .map((c) => cardHtml(c, false)).join("");
        $("#rpRun2").innerHTML = f.board2.slice(common)
          .map((c) => cardHtml(c, false)).join("");
        extraEl.hidden = false;
      } else {
        boardEl.classList.add("two-runs");
        boardHtml = '<div class="run-row">' +
          f.board.map((c) => cardHtml(c, false)).join("") +
          '</div><div class="run-row">' +
          f.board2.map((c) => cardHtml(c, false)).join("") + "</div>";
        extraEl.hidden = true;
      }
    } else {
      boardEl.classList.remove("two-runs");
      boardHtml = f.board.map((c) => cardHtml(c, false)).join("");
      extraEl.hidden = true;
      $("#rpRun1").innerHTML = "";
      $("#rpRun2").innerHTML = "";
    }
    boardEl.innerHTML = boardHtml;
    $("#rpNote").textContent = f.street ? streetName(f.street) : "";
    $("#rpPot").textContent = f.pot > 0 ? fmt(f.pot) : "";

    const result = $("#rpResult");
    if (f.resultText) {
      result.textContent = f.resultText;
      result.hidden = false;
    } else {
      result.hidden = true;
    }
    $("#rpLog").innerHTML = `<span class="street">${escapeHtml(streetName(f.street))}</span>` +
      " " + escapeHtml(f.label || "");
    $("#rpSlider").max = String(Math.max(0, frames.length - 1));
    $("#rpSlider").value = String(idx);
    $("#rpStep").textContent = `${idx + 1} / ${frames.length}`;
    $("#prevStep").disabled = idx <= 0;
    $("#nextStep").disabled = idx >= frames.length - 1;
    $("#playBtn").textContent = playing ? tt("暂停") : tt("播放");

    if (!silent && !playing && idx !== lastSoundIdx) {
      lastSoundIdx = idx;
      if (f.sound) playSfx(f.sound);
    } else if (playing) {
      lastSoundIdx = idx;
      if (f.sound) playSfx(f.sound);
    }
    loc($("#rpApp"));
  }

  /* ---------------- 播放控制 ---------------- */
  function stopPlay() {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
    $("#playBtn").textContent = tt("播放");
  }
  function startPlay() {
    if (frames.length < 2) return;
    if (idx >= frames.length - 1) idx = 0;
    playing = true;
    render(true);
    if (frames[idx] && frames[idx].sound) playSfx(frames[idx].sound);
    $("#playBtn").textContent = tt("暂停");
    timer = setInterval(() => {
      if (idx >= frames.length - 1) { stopPlay(); render(true); return; }
      idx += 1;
      render(false);
    }, 850 / playSpeed);
  }
  function go(delta) {
    stopPlay();
    idx = Math.max(0, Math.min(frames.length - 1, idx + delta));
    render(false);
  }

  /* ---------------- 手牌切换 ---------------- */
  function handUrl(id) {
    return BASE + "hand-replayer/game/" + encodeURIComponent(table) +
      "/hand/" + encodeURIComponent(id) + "?tab=" + currentTab;
  }
  async function loadHands() {
    try {
      const r = await fetch("api/hands?table=" + encodeURIComponent(table) +
        "&limit=100", { credentials: "same-origin" });
      if (!r.ok) return;
      const d = await r.json();
      hands = d.hands || [];
      handIdx = hands.findIndex((h) => h.hand_id === handId);
      const hasPrev = handIdx >= 0 && handIdx + 1 < hands.length;
      const hasNext = handIdx > 0;
      $("#prevHand").disabled = !hasPrev;
      $("#nextHand").disabled = !hasNext;
      $("#prevHandLog").disabled = !hasPrev;
      $("#nextHandLog").disabled = !hasNext;
      $("#rpHandPos").textContent = handIdx >= 0
        ? (I18N.lang === "en"
          ? `${handIdx + 1} / ${hands.length}`
          : (I18N.lang === "ja"
            ? `${handIdx + 1} / ${hands.length} 手目`
            : `第 ${handIdx + 1} / ${hands.length} 手`))
        : "";
      loc($("#logPane"));
    } catch (e) { /* ignore */ }
  }
  function goHand(delta) {
    const h = hands[handIdx + delta];
    if (!h) return;
    location.href = handUrl(h.hand_id);
  }

  /* ---------------- 分享/登录 ---------------- */
  async function share() {
    const url = location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: "YGEPN " + tt("手牌回放"), url: url });
        return;
      }
    } catch (e) { /* fall through */ }
    try {
      await navigator.clipboard.writeText(url);
      toast("回放链接已复制");
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); toast("回放链接已复制"); }
      catch (e2) { toast(url); }
      ta.remove();
    }
  }
  function showLogin() {
    $("#loginMask").hidden = false;
  }
  function showError(msg) {
    $("#errorText").textContent = tt(msg);
    $("#errorMask").hidden = false;
    loc($("#errorMask"));
  }

  async function loadCloth() {
    let me = null;
    for (const url of ["/api/me", "/me"]) {
      try {
        const r = await fetch(url);
        if (r.ok) { me = await r.json(); break; }
      } catch (e) { /* try next */ }
    }
    if (!me || !me.logged_in || !me.username) return;
    try {
      const raw = localStorage.getItem("ygepn_cloth_" + me.username.toLowerCase());
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || !d.value || (d.type !== "color" && d.type !== "image")) return;
      const el = $("#feltCloth");
      if (!el) return;
      const felt = document.querySelector("#replayPane .felt");
      if (felt) felt.classList.add("custom-cloth");
      if (d.type === "image") el.style.backgroundImage = `url("${d.value}")`;
      else el.style.backgroundColor = d.value;
      el.style.opacity = String(Math.max(0, Math.min(1, Number(d.opacity) || 0)));
    } catch (e) { /* ignore */ }
  }

  async function boot() {
    if (!table || !handId) {
      showError("链接缺少牌桌或手牌 ID。");
      return;
    }
    try {
      const r = await fetch("api/hand/" + encodeURIComponent(table) +
        "/" + encodeURIComponent(handId), { credentials: "same-origin" });
      if (r.status === 401) { showLogin(); return; }
      if (!r.ok) { showError("这手牌不存在,可能已随 Beta 测试数据清理。"); return; }
      const d = await r.json();
      build(d.record);
      loadCloth();
    } catch (e) {
      showError("加载失败:" + e.message);
    }
  }

  /* ---------------- 事件 ---------------- */
  $("#backBtn").onclick = () => {
    location.href = BASE + (table ? "?table=" + encodeURIComponent(table) : "");
  };
  $("#errorBack").onclick = () => $("#backBtn").click();
  $("#loginBtn").onclick = () => {
    location.href = BASE + "?next=" + encodeURIComponent(location.href);
  };
  $("#prevStep").onclick = () => go(-1);
  $("#nextStep").onclick = () => go(1);
  $("#playBtn").onclick = () => (playing ? stopPlay() : startPlay());
  $("#prevHand").onclick = () => goHand(1);
  $("#nextHand").onclick = () => goHand(-1);
  $("#prevHandLog").onclick = () => goHand(1);
  $("#nextHandLog").onclick = () => goHand(-1);
  $("#tabLog").onclick = () => applyTab("log");
  $("#tabReplay").onclick = () => applyTab("replay");
  $("#rpSlider").oninput = (e) => {
    stopPlay();
    idx = Number(e.target.value);
    render(false);
  };
  $("#shareBtn").onclick = share;
  $("#rpLang").value = (window.I18N && I18N.lang) || "zh";
  $("#rpLang").onchange = (e) => { if (window.I18N) I18N.set(e.target.value); };
  $("#rpSpeed").value = String(playSpeed);
  $("#rpSpeed").onchange = (e) => {
    playSpeed = Number(e.target.value) || 1;
    localStorage.setItem("ygepn_replay_speed", String(playSpeed));
    if (playing) { stopPlay(); startPlay(); }
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === " ") { e.preventDefault(); playing ? stopPlay() : startPlay(); }
  });
  window.addEventListener("resize", () => { if (frames.length) render(true); });

  boot();
})();