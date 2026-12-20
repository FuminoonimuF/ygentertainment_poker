/* YGEPN-PC 渲染层:工具栏/语音/会话/设置/升级/保活/代填,行为对齐移动端 */
(function () {
  "use strict";
  const C = window.PCCONFIG;
  const $ = (s) => document.querySelector(s);
  const wv = $("#game");

  const GAME_RE = /pokernow\.com\/games\/([A-Za-z0-9_-]+)/;
  const CLIP_RE = /https?:\/\/[^\s"'<>]*?pokernow\.com\/games\/[A-Za-z0-9_-]+/;
  const CHANGELOG = [
    "2.0 Beta1.0:与移动端同页,直接加载 /game/,停用旧 PokerNow 工具栏",
    "v1.2.2:修复版本号显示(打包注入);更新日志随版本维护",
    "v1.2.1:修复更新完成弹窗「重启并更新」按钮不可点击",
    "v1.2.0:体积优化 107MB→75MB(裁剪语言包+tar.xz);支持外部下载源",
    "v1.1.0:下载地址支持绝对 URL(可指向 Gitee/R2 等外部托管)",
    "v1.0.9:成员行尾绿点(说话时呼吸发光)+ 麦按钮外发光",
    "v1.0.8:修复更新包下载路径(此前多退一级到盘符根)",
    "v1.0.7:修复说话标记不显示/偶发「函数不存在」(setVolume);音量双源合并",
    "v1.0.6:修复听不到移动端声音(自动播放策略)+ 接收诊断行",
    "v1.0.5:语音房麦克风权限标注;麦按钮图标居中",
    "v1.0.4:音量改为 200ms 轮询,说话标记与移动端同响应",
    "v1.0.3:修复 Web SDK 音量 API 名与量程(可正常入房)",
    "v1.0.2:语音花名册改走主进程 IPC;升级下载实时进度",
    "v1.0.1:修复首屏/任务栏图标;语音 UID 冲突",
    "v1.0.0:PC 首版(对局壳/语音/账号/设置/自动升级)",
  ].join("\n");

  let lastGameUrl = null, currentGid = null, allowStartGame = true;
  let lastTracked = null, loadedOnce = false, initialLoadDone = false;
  let clipAsked = new Set();
  let session = { logged: false, username: null, role: "" };
  let lastRemote = {}, lastLocal = 0, waveLevel = 0, waveLocal = 0, waveT = 0;
  /* 双源音量:事件(volume-indicator,~2s)与轮询(getVolumeLevel,200ms),
     按 uid 取较大值,事件值 2.5s 过期 → 轮询不会把事件值"清零覆盖" */
  let lastRemoteEvent = {}, lastRemoteEventTs = 0, lastRemotePoll = {};
  function levelOf(uid) {
    const poll = lastRemotePoll[uid] || 0;
    const fresh = (performance.now() - lastRemoteEventTs) < 2500;
    const ev = fresh ? (lastRemoteEvent[uid] || 0) : 0;
    return Math.max(poll, ev);
  }
  function maxRemoteLevel() {
    const uids = new Set([...Object.keys(lastRemotePoll), ...Object.keys(lastRemoteEvent)]);
    let m = 0;
    uids.forEach((u) => { m = Math.max(m, levelOf(u)); });
    return m;
  }
  let roomNote = "";
  let micPerm = "";

  /* ================= 工具 ================= */
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function javaHash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
    return h;
  }
  const uidFor = (name) => (Math.abs(javaHash(name || "guest")) % 2147483646) + 1;
  const semverGt = (a, b) => {
    const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return true; if ((pa[i] || 0) < (pb[i] || 0)) return false; }
    return false;
  };

  /* 通用模态 */
  let modalOkCb = null;
  function showModal(opts) {
    $("#mTitle").textContent = opts.title || "";
    $("#mBody").innerHTML = opts.bodyHtml || "";
    $("#mOk").textContent = opts.okText || "确定";
    $("#mOk").disabled = !!opts.disableOk;   /* 每次开窗都重置,避免复用残留禁用态 */
    $("#mCancel").classList.toggle("hidden", !!opts.hideCancel);
    modalOkCb = opts.onOk || null;
    $("#modal").classList.remove("hidden");
  }
  function closeModal() { $("#modal").classList.add("hidden"); modalOkCb = null; }
  $("#mCancel").addEventListener("click", closeModal);
  $("#mOk").addEventListener("click", () => {
    const cb = modalOkCb; closeModal();
    if (cb) cb($("#mBody"));
  });

  /* ================= 会话 / 首屏 / 登录 ================= */
  async function boot() {
    /* PC 2.0:与移动端完全同页，登录/大厅/牌桌由 /game/ 页面自身处理 */
    session = await window.YG.sessionState();
    setTimeout(() => {
      $("#splash").classList.add("done");
      setTimeout(() => $("#splash").remove(), 500);
      ensureLoad();
    }, 900);
    refreshAccountBox();
  }

  function ensureLoad() {
    if (!loadedOnce) { loadedOnce = true; wv.loadURL(C.HOME); }
  }

  async function doLogin() {
    const u = $("#lgUser").value.trim(), p = $("#lgPass").value;
    if (!u || !p) { $("#lgErr").textContent = "请输入用户名和密码"; $("#lgErr").classList.remove("hidden"); return; }
    $("#lgErr").classList.add("hidden");
    $("#lgProg").classList.remove("hidden");
    $("#lgBtn").disabled = true;
    const r = await window.YG.login(u, p);
    $("#lgProg").classList.add("hidden");
    $("#lgBtn").disabled = false;
    if (r.error) { $("#lgErr").textContent = r.error; $("#lgErr").classList.remove("hidden"); return; }
    session = await window.YG.sessionState();
    refreshAccountBox();
    $("#login").classList.add("hidden");
    toast("欢迎," + session.username);
    ensureLoad();
  }
  $("#lgBtn").addEventListener("click", doLogin);
  $("#lgPass").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

  function refreshAccountBox() {
    $("#accName").textContent = session.username || "-";
    $("#accRole").textContent = session.logged
      ? ("角色:" + (session.role === "admin" ? "管理员" : "玩家") + " · 已登录(已记住)")
      : "未登录";
  }

  /* ================= 网页容器:导航/保活/代填/进度 ================= */
  function trackUrl(url) {
    if (!url || url === lastTracked) return;
    lastTracked = url;
    $("#urlChip").textContent = url.replace(/^https?:\/\//, "");
    if (url.startsWith(C.SERVER)) {
      $("#btnBack").classList.toggle("hidden", !lastGameUrl);
    } else {
      $("#btnBack").classList.add("hidden");
      if (url.startsWith(C.HOME.replace("/start-game", "")) && url.includes("pokernow.com")) lastGameUrl = url;
    }
    const m = GAME_RE.exec(url);
    currentGid = m ? m[1] : null;
    if (currentGid) {
      allowStartGame = false;
      lastGameUrl = url;
      try { localStorage.setItem("last_game_url", url); } catch (e) { /* noop */ }
    }
    syncMicVisibility();
  }

  function syncMicVisibility() {
    $("#btnMic").classList.toggle("hidden", !(currentGid || window.YGVoice.joined()));
  }

  wv.addEventListener("did-navigate", (e) => trackUrl(e.url));
  wv.addEventListener("did-navigate-in-page", (e) => trackUrl(e.url));   /* SPA pushState */
  /* 加载条只用于首屏第一次加载:桌内 SPA 导航/刷新不再显示,避免占位变化导致抖动 */
  wv.addEventListener("did-start-loading", () => {
    if (!initialLoadDone) $("#progress").classList.remove("hidden");
  });
  wv.addEventListener("did-stop-loading", () => {
    if (!initialLoadDone) {
      setTimeout(() => {
        $("#progress").classList.add("hidden");
        initialLoadDone = true;
      }, 250);
    } else {
      $("#progress").classList.add("hidden");
    }
  });
  wv.addEventListener("will-navigate", (e) => {
    /* 保活:非主动「新游戏」时,站点跳回 start-game 一律拦回游戏页 */
    if (!allowStartGame && lastGameUrl && e.url && e.url.startsWith(C.HOME)) {
      e.preventDefault();
      wv.loadURL(lastGameUrl);
    }
  });
  wv.addEventListener("did-finish-load", () => injectNickname());
  wv.addEventListener("console-message", (e) => { if (/YGEPN/i.test(e.message)) console.log("[wv]", e.message); });

  const NICK_JS = () => {
    const name = session.username;
    if (!name) return;
    const js = "(function(){var n=" + JSON.stringify(name) + ";" +
      "var set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;" +
      "var els=document.querySelectorAll('input[placeholder=\"Your Nickname\"]');" +
      "for(var i=0;i<els.length;i++){var el=els[i];if(!el.value){set.call(el,n);" +
      "el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}}})();";
    wv.executeJavaScript(js).catch(() => { /* noop */ });
  };
  function injectNickname() {
    const url = wv.getURL() || "";
    if (!url.includes("start-game")) return;
    NICK_JS();
    setTimeout(NICK_JS, 700);
    setTimeout(NICK_JS, 1800);
  }
  /* URL 轮询兜底 */
  setInterval(() => { const u = wv.getURL(); if (u && u !== lastTracked) trackUrl(u); }, 1000);
  /* 回前台自愈 */
  window.addEventListener("focus", () => {
    const u = wv.getURL();
    if (u && u.startsWith(C.HOME) && lastGameUrl && !allowStartGame) wv.loadURL(lastGameUrl);
    checkClipboard();
  });

  /* ================= 剪贴板检测 ================= */
  function checkClipboard() {
    const text = window.YG.readClipboard() || "";
    const m = CLIP_RE.exec(text);
    if (!m) return;
    const url = m[0];
    if (clipAsked.has(url)) return;
    clipAsked.add(url);
    showModal({
      title: "检测到游戏链接",
      bodyHtml: "剪贴板检测到以下游戏链接,是否直接打开本局?<br><code>" + url + "</code>",
      okText: "打开本局",
      onOk: () => { allowStartGame = false; wv.loadURL(url); },
    });
  }

  /* ================= 工具栏 ================= */
  $("#btnNew").addEventListener("click", () => { allowStartGame = true; wv.loadURL(C.HOME); });
  $("#btnRefresh").addEventListener("click", () => wv.reload());
  $("#btnDash").addEventListener("click", () => wv.loadURL(C.SERVER + "/ui/"));
  $("#btnBack").addEventListener("click", () => { if (lastGameUrl) wv.loadURL(lastGameUrl); });
  $("#btnJoin").addEventListener("click", () => {
    showModal({
      title: "加入游戏",
      bodyHtml: '<input class="field" id="joinInput" placeholder="粘贴游戏链接或 gid,如 pgl7hKkTIyRIK52XdTOo5UENp">',
      okText: "加入",
      onOk: (body) => {
        const t = (body.querySelector("#joinInput").value || "").trim();
        let url = null;
        const m = CLIP_RE.exec(t);
        if (m) url = m[0];
        else if (/^games\/[A-Za-z0-9_-]{6,}$/i.test(t)) url = "https://www.pokernow.com/" + t;
        else if (/^[A-Za-z0-9_-]{6,}$/.test(t)) url = "https://www.pokernow.com/games/" + t;
        if (!url) { toast("链接格式不正确"); return; }
        allowStartGame = false;
        wv.loadURL(url);
      },
    });
    const inp = $("#joinInput");
    if (inp) { const cm = CLIP_RE.exec(window.YG.readClipboard() || ""); if (cm) inp.value = cm[0]; }
  });
  $("#btnVoicePanel").addEventListener("click", () => {
    toggleDrawer("#voicePanel");
    if (!$("#voicePanel").classList.contains("hidden")) refreshMicPerm();
  });
  $("#btnSettings").addEventListener("click", () => { refreshAccountBox(); toggleDrawer("#settingsPanel"); });
  function toggleDrawer(sel) {
    const el = $(sel);
    const other = sel === "#voicePanel" ? "#settingsPanel" : "#voicePanel";
    $(other).classList.add("hidden");
    el.classList.toggle("hidden");
  }

  /* ================= 语音 ================= */
  const V = window.YGVoice;
  let heartTimer = null, roomTimer = null, waveRaf = null;

  V.on("joined", () => {
    toast("已加入语音房");
    startHeartbeat();
    startWave();
    startLevelPoll();
    refreshVoiceUi();
    refreshMicPerm();
  });
  V.on("left", () => {
    toast("已离开语音房");
    stopHeartbeat();
    stopWave();
    stopLevelPoll();
    refreshVoiceUi();
    syncMicVisibility();
    refreshMicPerm();
  });
  V.on("users", (n) => { vStatusText("房内人数:" + (n + 1)); });
  V.on("conn", (s) => { vStatusText("连接:" + s); });
  V.on("error", (m) => toast("语音错误:" + m));
  V.on("volume", (v) => {
    lastRemoteEvent = v.remote || {};
    lastRemoteEventTs = performance.now();
    lastLocal = Math.max(lastLocal, v.local || 0);
    waveLevel = maxRemoteLevel() / 100;   /* Web SDK 量程 0~100 */
    waveLocal = Math.max(waveLocal, lastLocal / 100);
    waveT = performance.now();
    updateSpeakingMarks();
  });

  function vStatusText(extra) {
    const el = $("#vStatus");
    let base;
    if (V.joined()) {
      const st = V.stats ? V.stats() : { remotes: 0, playing: 0, pending: 0 };
      base = "房号:pn-" + (currentGid || "?") + "\n麦克风:" + (V.muted() ? "已静音" : "开启") +
        "\n播放:" + (V.playbackOn() ? "开" : "静音") +
        "\n接收:远端 " + st.remotes + " 路 · 播放中 " + st.playing +
        (st.pending ? " · 待重试 " + st.pending : "") +
        "\n音量:本地 " + Math.round(lastLocal) + " · 远端最高 " + Math.round(maxRemoteLevel());
    } else {
      base = "未加入语音房";
    }
    el.textContent = base + (micPerm ? "\n" + micPerm : "") +
      (roomNote ? "\n" + roomNote : "") + (extra ? "\n" + extra : "");
  }

  /* 麦克风权限标注:建轨结果 + Permissions API + 设备枚举 三源汇总 */
  async function refreshMicPerm() {
    const st = V.micState ? V.micState() : "unknown";
    if (st === "denied") {
      micPerm = "麦克风权限:未获取(被拒绝或设备占用,检查 Windows 隐私设置后重试)";
      vStatusText();
      return;
    }
    if (st === "ok") {
      micPerm = "麦克风权限:已获取(通话中)";
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const mics = (devs || []).filter((d) => d.kind === "audioinput" && d.label);
        if (mics.length) micPerm += " · 设备:" + mics[0].label;
      } catch (e) { /* noop */ }
      vStatusText();
      return;
    }
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const q = await navigator.permissions.query({ name: "microphone" });
        micPerm = q.state === "granted" ? "麦克风权限:已获取(系统级 granted)"
          : q.state === "denied" ? "麦克风权限:被系统拒绝(设置→隐私→麦克风 中开启)"
            : "麦克风权限:待授权(首次加入语音房时获取)";
      } else {
        micPerm = "麦克风权限:待授权(首次加入语音房时获取)";
      }
    } catch (e) {
      micPerm = "麦克风权限:待授权(首次加入语音房时获取)";
    }
    vStatusText();
  }

  let joining = false, uidBump = 0;
  /* PC 端 uid 带设备后缀:与移动端(hash(用户名))错开,同账号手机+PC 可同房;
     双 PC 同账号冲突时自动换号重试 */
  const myUid = () => V.myUid() || pcUid();
  function pcUid() {
    return (uidFor((session.username || "guest") + ":pc") + uidBump * 7919) % 2147483646 + 1;
  }

  async function joinVoice() {
    if (joining || V.joined()) return;
    if (!currentGid) { toast("请先进入对局页"); return; }
    if (!session.logged) { toast("请先登录(设置页)"); return; }
    joining = true;
    const ch = "pn-" + currentGid;
    toast("正在加入语音房…");
    try {
      const r = await window.YG.apiGet(C.SERVER + "/api/voice/token?channel=" + encodeURIComponent(ch));
      const j = r.body || {};
      if (r.status !== 200 || !j.token) { toast("语音服务未就绪:" + (j.error || r.status)); return; }
      let uid = pcUid();
      try {
        await V.join(C.AGORA_APP_ID, ch, j.token, uid);
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (/UID_CONFLICT/i.test(msg)) {
          uidBump++;
          uid = pcUid();
          toast("UID 冲突,已换号重试");
          await V.join(C.AGORA_APP_ID, ch, j.token, uid);
        } else {
          throw e;
        }
      }
      syncMicVisibility();
      refreshVoiceUi();
    } catch (e) { toast("加入失败:" + e.message); refreshMicPerm(); }
    finally { joining = false; }
  }
  async function leaveVoice() { await V.leave(); refreshVoiceUi(); }

  $("#vJoin").addEventListener("click", joinVoice);
  $("#vLeave").addEventListener("click", leaveVoice);
  $("#vMute").addEventListener("click", async () => {
    await V.setMuted(!V.muted());
    toast(V.muted() ? "麦克风已静音" : "麦克风已开启");
    refreshVoiceUi();
  });
  $("#vSpk").addEventListener("click", async () => {
    await V.setPlayback(!V.playbackOn());
    toast(V.playbackOn() ? "播放已开启" : "播放已静音");
    refreshVoiceUi();
  });
  $("#btnMic").addEventListener("click", () => {
    if (!V.joined()) joinVoice();
    else $("#vMute").click();
  });

  function refreshVoiceUi() {
    const j = V.joined();
    $("#vJoin").disabled = j;
    $("#vLeave").disabled = !j;
    $("#vMute").disabled = !j;
    $("#vSpk").disabled = !j;
    $("#vMute").textContent = V.muted() ? "取消静音" : "静音麦";
    $("#vSpk").textContent = V.playbackOn() ? "静音播放" : "开启播放";
    $("#btnMic").classList.toggle("joined", j);
    /* 加入且未静音=白麦;未加入/静音=划掉麦(底色由声波 canvas 区分) */
    const showOn = j && !V.muted();
    $("#btnMic .micico:not(.off)").classList.toggle("hidden", !showOn);
    $("#btnMic .micico.off").classList.toggle("hidden", showOn);
    vStatusText();
    syncMicVisibility();
    if (j) startRoomPoll(); else stopRoomPoll();
  }

  /* 心跳 + 花名册 */
  function startHeartbeat() {
    stopHeartbeat();
    const tick = async () => {
      if (!V.joined()) return;
      try {
        await window.YG.apiPost(C.SERVER + "/api/voice/heartbeat",
          { channel: "pn-" + currentGid, uid: myUid(), username: session.username });
      } catch (e) { /* noop */ }
    };
    tick();
    heartTimer = setInterval(tick, 10000);
  }
  function stopHeartbeat() { if (heartTimer) clearInterval(heartTimer); heartTimer = null; }

  let rosterUids = "";
  function startRoomPoll() {
    stopRoomPoll();
    const tick = async () => {
      if (!V.joined()) return;
      try {
        const r = await window.YG.apiGet(C.SERVER + "/api/voice/room?channel=" + encodeURIComponent("pn-" + currentGid));
        if (r.status === 200 && r.body) { roomNote = ""; renderRoster(r.body.users || []); }
        else { roomNote = "花名册拉取失败 HTTP " + r.status; }
      } catch (e) { roomNote = "花名册拉取异常"; }
    };
    tick();
    roomTimer = setInterval(tick, 2500);
  }
  function stopRoomPoll() { if (roomTimer) clearInterval(roomTimer); roomTimer = null; }

  function renderRoster(serverUsers) {
    const map = new Map();
    (V.remoteUids() || []).forEach((uid) =>
      map.set(uid, { uid, username: "玩家" + String(uid).slice(-4), avatar_url: "" }));
    (serverUsers || []).forEach((u) => map.set(u.uid, u));   /* 服务端登记优先(带用户名/头像) */
    const users = Array.from(map.values());
    const key = users.map((u) => u.uid).join(",");
    if (key === rosterUids) { updateSpeakingMarks(); return; }
    rosterUids = key;
    const box = $("#roster");
    box.innerHTML = "";
    if (!users.length) { box.innerHTML = '<div class="empty">入房后约 10s 显示成员</div>'; return; }
    users.forEach((u) => {
      const row = document.createElement("div");
      row.className = "rrow";
      row.dataset.uid = u.uid;
      const av = document.createElement(u.avatar_url ? "img" : "div");
      if (u.avatar_url) {
        av.src = C.SERVER + u.avatar_url;
        av.onerror = () => { const d = defAv(u.username); row.replaceChild(d, av); };
      } else Object.assign(av, defAvProps(u.username));
      if (!u.avatar_url) av.className = "defav";
      const nm = document.createElement("div");
      nm.className = "nm";
      nm.textContent = u.username + (u.uid === myUid() ? "(我)" : "");
      const spk = document.createElement("div");
      spk.className = "spk";                 /* 成员行尾绿点:说话时亮起 */
      spk.title = "说话中";
      row.append(av, nm, spk);
      box.appendChild(row);
    });
    updateSpeakingMarks();
  }
  function defAvProps(name) { return { textContent: (name || "?").slice(0, 1).toUpperCase() }; }
  function defAv(name) {
    const d = document.createElement("div");
    d.className = "defav";
    d.textContent = (name || "?").slice(0, 1).toUpperCase();
    return d;
  }
  function updateSpeakingMarks() {
    let anySpeaking = false;
    document.querySelectorAll("#roster .rrow").forEach((row) => {
      const uid = Number(row.dataset.uid);
      const me = uid === myUid();
      const lv = me ? lastLocal : levelOf(uid);
      const on = lv > 8;                        /* Web 量程 0~100 */
      row.classList.toggle("talking", on);
      if (on) anySpeaking = true;
    });
    /* 麦按钮外发光:房内有人(含自己)正在发言 */
    const glow = V.joined() && (anySpeaking || lastLocal > 8 || maxRemoteLevel() > 8);
    $("#btnMic").classList.toggle("speaking", glow);
  }

  /* 200ms 轮询音量驱动声波/说话标记(比 Web 事件 2s 更跟手,与移动端体感一致) */
  let levelTimer = null;
  function startLevelPoll() {
    stopLevelPoll();
    levelTimer = setInterval(() => {
      if (!V.joined()) return;
      const lv = V.levels();
      lastRemotePoll = lv.remote || {};
      lastLocal = lv.local || 0;
      waveLevel = maxRemoteLevel() / 100;
      waveLocal = lastLocal / 100;
      waveT = performance.now();
      updateSpeakingMarks();
      if (!$("#voicePanel").classList.contains("hidden")) vStatusText();
    }, 200);
  }
  function stopLevelPoll() {
    if (levelTimer) clearInterval(levelTimer);
    levelTimer = null;
    $("#btnMic").classList.remove("speaking");
  }

  /* 麦按钮声波 */
  function startWave() {
    if (waveRaf) return;
    const cv = $("#wave"), ctx = cv.getContext("2d");
    const loop = () => {
      waveRaf = requestAnimationFrame(loop);
      const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, r = w / 2 - 1;
      ctx.clearRect(0, 0, w, h);
      const joined = V.joined();
      ctx.beginPath();
      ctx.fillStyle = joined ? (V.muted() ? "#cc8f1a" : "#2e9e63") : "#404552";
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      const decay = Math.exp(-(performance.now() - waveT) / 260);
      const lv = joined ? waveLevel * decay : 0;
      if (lv > 0.03) {
        ctx.fillStyle = "rgba(255,255,255,.75)";
        const wts = [0.45, 0.75, 1, 0.75, 0.45], bw = 3, gap = 2;
        let x = cx - (wts.length * bw + (wts.length - 1) * gap) / 2;
        wts.forEach((wt, i) => {
          const hh = Math.max(2, r * 1.2 * lv * wt * (0.72 + 0.28 * Math.sin(performance.now() / 85 + i * 1.7)));
          ctx.fillRect(x, cy + r * 0.62 - hh, bw, hh);
          x += bw + gap;
        });
      }
      if (joined && waveLocal * decay > 0.04) {
        ctx.beginPath();
        ctx.strokeStyle = "rgba(255,255,255,.7)";
        ctx.lineWidth = 1.5;
        ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    loop();
  }
  function stopWave() {
    if (waveRaf) cancelAnimationFrame(waveRaf);
    waveRaf = null;
    waveLevel = waveLocal = 0;
  }

  /* ================= 设置:改密/登出/升级/日志 ================= */
  $("#sPwd").addEventListener("click", () => $("#pwdForm").classList.toggle("hidden"));
  $("#pwSave").addEventListener("click", async () => {
    const o = $("#pwOld").value, n = $("#pwNew").value, n2 = $("#pwNew2").value;
    if (n.length < 6) { toast("新密码至少 6 位"); return; }
    if (n !== n2) { toast("两次输入的新密码不一致"); return; }
    const r = await window.YG.changePassword(o, n);
    toast(r.error || "密码已修改");
    if (!r.error) $("#pwdForm").classList.add("hidden");
  });
  $("#sLogout").addEventListener("click", () => {
    showModal({
      title: "登出", bodyHtml: "登出后需重新登录,确认?", okText: "登出",
      onOk: async () => {
        await window.YG.logout();
        session = { logged: false, username: null, role: "" };
        refreshAccountBox();
        $("#login").classList.remove("hidden");
      },
    });
  });
  $("#sLog").addEventListener("click", () =>
    showModal({ title: "更新日志", bodyHtml: CHANGELOG, okText: "关闭", hideCancel: true }));

  $("#sUpdate").addEventListener("click", async () => {
    toast("正在检查更新…");
    const r = await window.YG.updateCheck();
    if (r.error) { toast("检查更新失败:" + r.error); return; }
    const m = r.manifest;
    if (!semverGt(m.version_name, r.current)) { toast("已是最新版本 v" + r.current); return; }
    showModal({
      title: "发现新版本 v" + m.version_name,
      bodyHtml: "当前 v" + r.current + " → v" + m.version_name + "\n" + (m.notes || ""),
      okText: "立即更新",
      onOk: () => {
        showModal({
          title: "正在下载更新 v" + m.version_name,
          bodyHtml: '<div id="dlTxt" style="margin:4px 0 8px;color:var(--ink-2)">准备下载…</div>' +
            '<div id="dlBar" class="mini-bar"><i></i></div>',
          okText: "下载中…", hideCancel: true, disableOk: true,
        });
        window.YG.updateDownload({
          url: /^https?:\/\//i.test(m.url) ? m.url : C.SERVER + m.url,
          sha256: m.sha256,
        }).then((d) => {
          if (d.error) { closeModal(); toast("下载失败:" + d.error); return; }
          showModal({
            title: "更新包已下载完成",
            bodyHtml: "sha256 校验通过。点击「重启并更新」后应用将退出,脚本自动替换文件并重新启动。",
            okText: "重启并更新", hideCancel: true,
            onOk: () => window.YG.updateApply(d.bat),
          });
        });
      },
    });
  });

  /* 升级下载进度 → 模态内实时刷新 */
  window.YG.onUpdateProgress((p) => {
    const t = $("#dlTxt");
    if (!t) return;
    const mb = (n) => (n / 1048576).toFixed(1);
    const pct = p.total ? Math.round(p.got * 100 / p.total) : 0;
    t.textContent = "已下载 " + mb(p.got) + " MB" +
      (p.total ? " / " + mb(p.total) + " MB(" + pct + "%)" : "");
    const bar = $("#dlBar");
    if (bar && p.total) {
      bar.classList.add("det");
      bar.firstElementChild.style.width = Math.max(4, pct) + "%";
    }
  });

  /* 任意点击都作为用户手势重试被拦截的远端播放(自动播放策略兜底) */
  document.addEventListener("click", () => {
    if (V.joined && V.joined() && V.retryPlayAll) V.retryPlayAll();
  }, true);

  /* ================= 启动 ================= */
  (async () => {
    const k = await window.YG.constants();
    $("#verTxt").textContent = "YGEPN-PC v" + k.version;
    try { lastGameUrl = localStorage.getItem("last_game_url"); } catch (e) { /* noop */ }
    boot();
  })();
})();
