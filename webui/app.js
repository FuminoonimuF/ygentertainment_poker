/* PokerNow 数据复盘看板(服务端托管版,Material Design 3 风格)
 * - 鉴权:与 /game/ 共用独立登录页 /login 及会话 Cookie(7 天);
 *   页面入口由服务端守卫,会话失效时前端自动跳转统一登录页
 * - 主题:浅色/深色手动切换,偏好存 localStorage,未设置时跟随系统
 * - 布局:上下(页签吸顶)/ 左右(可收起侧边栏)切换,偏好存 localStorage
 * - 客户端抓取经扩展桥接(pokernow 标签页同源代抓),无扩展时回退服务端抓取
 * - 图表导出 PNG(SVG→canvas)
 */
(function () {
  const $ = (s) => document.querySelector(s);
  const C = window.PNCharts;
  const EXT_ID = "cdlamjmomcjflfilhdglgcndppfagije";

  const SERVICE = location.origin;
  let GID = new URLSearchParams(location.search).get("gid") || "";
  let PLAYERS = null;
  let CURRENT_PLAYER = null;
  let JOB_TIMER = null;
  let AI_TIMER = null;
  let IS_ADMIN = false;
  let SESSION = null;      /* 登录用户 {username, role, identity, signature, avatar_url} */
  let LAST_AI_STATUS = "none";
  let PLAYER_BODY_THEME = null;   /* 玩家档案正文最近一次渲染时的主题 */

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const pickDoc = (doc) => {
    if (!doc) return "";
    if (typeof doc === "string") return doc;
    const lang = (window.I18N && I18N.lang) || "zh";
    return doc[lang] || doc.zh || "";
  };
  const num = (v, d = 1) => (v == null || v === "" ? "-" :
    Number(v).toLocaleString("zh-CN", { maximumFractionDigits: d }));
  const signed = (v) => (v == null || v === "" ? "-" :
    (v > 0 ? "+" : "") + num(v, 0));
  const pct = (v) => (v == null || v === "" ? "-" : v + "%");

  /* ---------------------------------------------------------------- */
  /* 全局加载指示:顶部 Material 线性进度条。                              */
  /* 丝滑策略:130ms 内完成的快请求不显现(防闪烁);显现后至少停留 260ms,   */
  /* 淡入淡出过渡;并发请求计数,全部完成才隐藏。                          */
  /* ---------------------------------------------------------------- */
  let LOAD_N = 0, LOAD_SHOW_T = null, LOAD_HIDE_T = null;
  function loadStart() {
    LOAD_N++;
    clearTimeout(LOAD_HIDE_T);
    if (!LOAD_SHOW_T && $("#loadBar").classList.contains("on") === false) {
      LOAD_SHOW_T = setTimeout(() => {
        LOAD_SHOW_T = null;
        if (LOAD_N > 0) $("#loadBar").classList.add("on");
      }, 130);
    }
  }
  function loadEnd() {
    LOAD_N = Math.max(0, LOAD_N - 1);
    if (LOAD_N > 0) return;
    clearTimeout(LOAD_SHOW_T);
    LOAD_SHOW_T = null;
    clearTimeout(LOAD_HIDE_T);
    LOAD_HIDE_T = setTimeout(() => $("#loadBar").classList.remove("on"), 260);
  }

  /* ---------------------------------------------------------------- */
  /* 统一认证:看板与 /game/ 共用独立登录页 /login 及同一会话 Cookie       */
  /* ---------------------------------------------------------------- */
  function goLogin() {
    const here = location.pathname + location.search + location.hash;
    const next = here.startsWith("/ui/") ? here : "/ui/";
    location.replace("/login?next=" + encodeURIComponent(next));
  }

  /* API 封装:同源 Cookie 会话;401 时跳转统一登录页;自动加载指示 */
  async function api(path, opts) {
    opts = opts || {};
    opts.credentials = "same-origin";
    loadStart();
    let r;
    try {
      r = await fetch(SERVICE + path, opts);
    } catch (e) {
      loadEnd();
      throw e;
    }
    if (r.status === 401) {
      let d = {};
      try { d = await r.clone().json(); } catch (e) { /* noop */ }
      if (d.need_admin || d.need_login) {
        loadEnd();
        let me = null;
        try {
          me = await fetch(SERVICE + "/api/me",
            { credentials: "same-origin" }).then((x) => x.json());
        } catch (e) { /* noop */ }
        if (me && me.logged_in) {
          throw new Error(d.need_admin && me.role !== "admin"
            ? "需要管理员权限" : (d.error || "没有权限执行此操作"));
        }
        goLogin();
        throw new Error("请重新登录");
      }
    }
    loadEnd();
    if (!r.ok) {
      let msg = "HTTP " + r.status;
      try { msg = (await r.json()).error || msg; } catch (e) { /* noop */ }
      throw new Error(msg);
    }
    return r.json();
  }

  /* 会话应用:登录后显示头像(点击出下拉菜单) */
  function applySession(me) {
    SESSION = (me && me.logged_in) ? me : null;
    IS_ADMIN = !!(SESSION && SESSION.role === "admin");
    document.body.classList.toggle("is-user", !!SESSION);
    document.body.classList.toggle("is-admin", IS_ADMIN);
    $("#userMenu").hidden = !SESSION;
    if (SESSION) {
      paintAvatar($("#avatarImg"), $("#avatarInitial"),
        SESSION.avatar_url, SESSION.username, SESSION.avatar_crop);
      $("#udName").textContent = SESSION.username;
      paintRole($("#udRole"), SESSION.role);
    }
    closeUserDropdown();
    if (!SESSION) { closeUserPanel(); closeSettings(); }
    syncAdminUi();
  }

  async function refreshSession() {
    loadStart();
    try {
      const r = await fetch(SERVICE + "/api/me",
        { credentials: "same-origin" });
      const me = await r.json();
      if (!me || !me.logged_in) {
        applySession(null);
        loadEnd();
        goLogin();
        return false;
      }
      applySession(me);
      loadEnd();
      return true;
    } catch (e) { applySession(null); }
    loadEnd();
    return false;
  }

  /* 依赖登录态的按钮可见性 */
  function syncAdminUi() {
    $("#aiRerunWrap").hidden = !(IS_ADMIN && LAST_AI_STATUS === "done");
  }

  /* 会话已失效时跳转统一登录页 */
  async function ensureLogin() {
    if (SESSION) return true;
    goLogin();
    return false;
  }

  async function checkAuth() {
    return await refreshSession();
  }

  async function doLogout() {
    try {
      await fetch(SERVICE + "/api/logout", {
        method: "POST", credentials: "same-origin" });
    } catch (e) { /* noop */ }
    location.replace("/login?logout=1");
  }

  /* ---------------------------------------------------------------- */
  /* 用户下拉菜单 + 抽屉面板(个人信息 / 设置)                            */
  /* ---------------------------------------------------------------- */
  function closeUserDropdown() {
    const dd = $("#userDropdown");
    if (dd && !dd.hidden) {
      dd.hidden = true;
      $("#avatarBtn").setAttribute("aria-expanded", "false");
    }
  }

  function toggleUserDropdown() {
    const dd = $("#userDropdown");
    dd.hidden = !dd.hidden;
    $("#avatarBtn").setAttribute("aria-expanded", String(!dd.hidden));
  }

  function openSettings() { $("#settingsMask").hidden = false; }
  function closeSettings() { $("#settingsMask").hidden = true; }

  /* 个人信息为独立整页:打开时隐藏页签与看板主体 */
  function closeUserPanel() {
    $("#profilePage").hidden = true;
    document.body.classList.remove("profile-open");
    syncCondense();
  }

  /* 角色徽章:admin=紫 / player=蓝,文案直接用角色名 */
  function paintRole(el, role) {
    const r = role === "admin" ? "admin" : "player";
    el.textContent = r;
    el.className = "role-badge " + r;
  }

  /* ---------------------------------------------------------------- */
  /* 全局提示(Material Snackbar)与确认对话框(M3,替代原生 confirm)     */
  /* ---------------------------------------------------------------- */
  let SNACK_T = null;
  function toast(msg, kind) {
    if (!msg) return;
    const el = $("#snackbar");
    $("#snackText").textContent = msg;
    el.className = "snackbar" + (kind === "err" ? " err" : "");
    el.hidden = false;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => el.classList.add("show")));
    clearTimeout(SNACK_T);
    SNACK_T = setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => { el.hidden = true; }, 260);
    }, 3200);
  }

  let CONFIRM_RESOLVE = null;
  function confirmDlg(title, text, okLabel, danger) {
    $("#confirmTitle").textContent = title || "确认操作";
    $("#confirmText").textContent = text || "";
    const ok = $("#confirmOk");
    ok.textContent = okLabel || "确认";
    ok.className = "btn " + (danger ? "filled danger" : "primary");
    $("#confirmMask").hidden = false;
    return new Promise((res) => { CONFIRM_RESOLVE = res; });
  }

  function closeConfirm(val) {
    $("#confirmMask").hidden = true;
    const r = CONFIRM_RESOLVE;
    CONFIRM_RESOLVE = null;
    if (r) r(val);
  }

  /* ---------------------------------------------------------------- */
  /* 头像渲染:CSS 变换裁剪(zoom/dx/dy),GIF 原图不重编码、动画保留      */
  /* ---------------------------------------------------------------- */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function parseCrop(s) {
    try {
      const c = typeof s === "string" ? JSON.parse(s || "{}") : (s || {});
      return {
        zoom: clamp(Number(c.zoom) || 1, 0.5, 8),
        dx: clamp(Number(c.dx) || 0, -300, 300),
        dy: clamp(Number(c.dy) || 0, -300, 300),
      };
    } catch (e) { return { zoom: 1, dx: 0, dy: 0 }; }
  }

  /* 圆形头像 HTML(带裁剪);无头像时显示首字母圆徽 */
  function avatarHtml(p, px) {
    const c = parseCrop(p && p.avatar_crop);
    const st = `width:${px}px;height:${px}px`;
    if (p && p.avatar_url) {
      return `<span class="av-crop" style="${st}">` +
        `<img class="av-img" alt="" src="${esc(p.avatar_url)}" ` +
        `style="--dx:${c.dx}%;--dy:${c.dy}%;--zoom:${c.zoom}"></span>`;
    }
    const ch = ((p && (p.nick || p.username)) || "?").trim()
      .slice(0, 1).toUpperCase();
    return `<span class="av-crop" style="${st};` +
      `font-size:${Math.max(9, Math.round(px * 0.48))}px">${esc(ch)}</span>`;
  }

  /* 现有 <img>+首字母 结构的头像绘制(顶栏/个人页英雄区) */
  function paintAvatar(img, initial, url, name, crop) {
    if (url) {
      img.src = url + (url.includes("?") ? "&" : "?") + "t=" + Date.now();
      img.hidden = false;
      img.classList.add("av-img");
      const c = parseCrop(crop);
      img.style.setProperty("--dx", c.dx + "%");
      img.style.setProperty("--dy", c.dy + "%");
      img.style.setProperty("--zoom", c.zoom);
      initial.textContent = "";
    } else {
      img.hidden = true;
      img.removeAttribute("src");
      initial.textContent = (name || "?").trim().slice(0, 1).toUpperCase();
    }
  }

  /* 面板内消息统一走全局 Snackbar */
  function panelMsg(msg, kind) {
    const el = $("#upMsg");
    if (el) { el.textContent = ""; el.hidden = true; }
    toast(msg, kind);
  }

  function cardHtml(cs) {
    return `<div class="cards5">` + cs.map((c) => {
      const suit = c.slice(-1), rank = c.slice(0, -1);
      const red = (suit === "♥" || suit === "♦");
      return `<div class="pcard ${red ? "red" : "black"}">` +
        `<span class="r">${esc(rank)}</span>` +
        `<span class="big">${suit}</span>` +
        `<span class="s">${suit}</span></div>`;
    }).join("") + `</div>`;
  }

  function renderCareer(c) {
    $("#upCareer").innerHTML = !c
      ? `<p class="up-empty">暂无生涯数据(账号未关联玩家或尚无入库对局)</p>`
      : [["场次", c.games], ["有日志手数", c.hands],
         ["净盈亏", signed(c.net_ledger)], ["总买入", num(c.buyin, 0)],
         ["买入次数", c.rebuys]]
        .map(([k, v]) =>
          `<div class="tile"><div class="k">${esc(k)}</div>` +
          `<div class="v">${v}</div></div>`).join("");
  }

  /* 日期串(YYYY-MM-DD)距今天数;未来为负,无效返回 null */
  function daysAgo(dateStr) {
    if (!dateStr) return null;
    const d = new Date(String(dateStr).slice(0, 10) + "T00:00:00");
    if (isNaN(d.getTime())) return null;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return Math.round((now - d) / 86400000);
  }

  function renderHighlight(box, h, kind) {
    if (!h || !h.gid) {
      box.innerHTML = `<p class="up-empty">${kind === "pot"
        ? "暂无高光 Pot 记录(需该局有手牌日志)"
        : "暂无摊牌记录(需该局有手牌日志)"}</p>`;
      return;
    }
    /* 回放入口:跳看板内置 Replayer 页签(不外弹页面);
       超过 5 天的旧记录不提供回放 */
    const age = daysAgo(h.date);
    const replay = (age !== null && age <= 5)
      ? ` · <a href="#" data-rp-gid="${esc(h.gid)}" ` +
        `data-rp-hand="${h.hand_number}" data-rp-hid="${esc(h.hand_id || "")}" ` +
        `title="在看板 Replayer 页签中回放这手">回放这手 ▶</a>`
      : "";
    const cards = (h.cards5 && h.cards5.length) ? cardHtml(h.cards5) : "";
    box.innerHTML =
      `<p class="meta">${esc(h.date || "")} · 对局 ` +
      `<code>${esc(String(h.gid).slice(0, 14))}…</code> · 第 ${h.hand_number} 手` +
      (kind === "pot"
        ? ` · 底池 <b>${num(h.pot, 0)}</b>,赢下 <b>${signed(h.won)}</b>` +
          (h.cat ? ` · 成牌 <b>${esc(h.cat)}</b>` : "")
        : ` · 牌型 <b>${esc(h.cat || "-")}</b>` +
          (h.result ? `(${esc(h.result)})` : "") + ` · 底池 ${num(h.pot, 0)}`) +
      `</p>` + cards +
      `<p class="meta">公共牌 [${esc(h.board || "-")}] · 手牌 [${esc(h.hole || "-")}]` +
      replay + `</p>`;
  }

  async function openUserPanel() {
    if (!SESSION && !(await ensureLogin())) return;
    if (!SESSION) return;
    closeSettings();
    $("#profilePage").hidden = false;
    document.body.classList.add("profile-open");
    syncCondense();         /* 整页模式:退出收窄吸顶形态 */
    window.scrollTo(0, 0);
    syncCondense();
    $("#upAdminSec").hidden = !IS_ADMIN;
    $("#upName").textContent = SESSION.username;
    paintRole($("#upRole"), SESSION.role);
    paintPanelAvatar();
    $("#upCareer").innerHTML = `<div class="spinner"></div>`;  /* 加载动画 */
    try {
      const h = await api("/api/my_highlights");
      SESSION.signature = h.signature || "";
      SESSION.avatar_url = h.avatar_url || "";
      SESSION.avatar_crop = h.avatar_crop || "";
      paintPanelAvatar();
      paintAvatar($("#avatarImg"), $("#avatarInitial"),
        SESSION.avatar_url, SESSION.username, SESSION.avatar_crop);
      $("#upSig").value = h.signature || "";
      renderCareer(h.career);
      renderHighlight($("#upHlPot"), h.highlight_pot, "pot");
      renderHighlight($("#upBestHand"), h.best_hand, "hand");
    } catch (e) {
      panelMsg("加载生涯高光失败: " + e.message, "err");
    }
    if (IS_ADMIN) loadUsersTable();
  }

  function paintPanelAvatar() {
    paintAvatar($("#upAvatarImg"), $("#upAvatarInitial"),
      SESSION.avatar_url, SESSION.username, SESSION.avatar_crop);
    $("#upAvatarAdj").hidden = !SESSION.avatar_url;   /* 已有头像才可裁剪 */
  }

  /* ---------------- 玩家个人信息 modal(档案页「查看个人信息」)-------- */
  async function openPlayerInfo(ident) {
    if (!ident) return;
    const mask = $("#playerInfoMask");
    mask.hidden = false;
    $("#piName").textContent = "加载中…";
    const sig = $("#piSig");
    sig.textContent = "";
    sig.className = "sig-quote empty";
    $("#piAvatar").innerHTML = "";
    $("#piBody").innerHTML = `<div class="spinner"></div>`;
    let d;
    try {
      d = await api("/api/highlights/" + encodeURIComponent(ident));
    } catch (e) {
      mask.hidden = true;
      toast("加载个人信息失败: " + e.message, "err");
      return;
    }
    $("#piAvatar").innerHTML = avatarHtml(
      { avatar_url: d.avatar_url, avatar_crop: d.avatar_crop,
        nick: d.nick || ident }, 64);
    $("#piName").textContent = d.nick || ident;
    sig.textContent = d.signature || "这位玩家还没有填写签名";
    sig.className = "sig-quote" + (d.signature ? "" : " empty");
    $("#piBody").innerHTML = `
      <div class="pi-sec fade-in"><h3>💰 生涯最大底池</h3>
        <div class="up-hl" id="piPot"></div></div>
      <div class="pi-sec fade-in"><h3>🏆 生涯最大牌面</h3>
        <div class="up-hl" id="piBest"></div></div>`;
    renderHighlight($("#piPot"), d.highlight_pot, "pot");
    renderHighlight($("#piBest"), d.best_hand, "hand");
  }

  function closePlayerInfo() { $("#playerInfoMask").hidden = true; }

  /* ---------------- 密码:自助修改 / 管理员重置与修改玩家密码 ---------- */
  async function submitChangePassword() {
    const oldp = $("#upOldPass").value;
    const np = $("#upNewPass").value;
    const np2 = $("#upNewPass2").value;
    if (!oldp) { toast("请输入当前密码", "err"); return; }
    if (np.length < 6) { toast("新密码至少 6 位", "err"); return; }
    if (np !== np2) { toast("两次输入的新密码不一致", "err"); return; }
    const btn = $("#upPassSave");
    btn.disabled = true;
    try {
      await api("/api/change_password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ old_password: oldp, new_password: np }),
      });
      $("#upOldPass").value = "";
      $("#upNewPass").value = "";
      $("#upNewPass2").value = "";
      toast("密码已修改,下次登录请使用新密码");
    } catch (e) { toast(e.message, "err"); }
    btn.disabled = false;
  }

  let SETPASS_USER = "";
  function openSetPass(username) {
    SETPASS_USER = username;
    $("#spName").textContent = username;
    $("#spNewPass").value = "";
    $("#spErr").hidden = true;
    $("#spOk").disabled = false;
    $("#setPassMask").hidden = false;
    setTimeout(() => $("#spNewPass").focus(), 60);
  }

  async function submitSetPass() {
    const np = $("#spNewPass").value;
    if (np.length < 6) {
      $("#spErr").textContent = "新密码至少 6 位";
      $("#spErr").hidden = false;
      return;
    }
    const btn = $("#spOk");
    btn.disabled = true;
    try {
      await api("/api/users/set_password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: SETPASS_USER, new_password: np }),
      });
      $("#setPassMask").hidden = true;
      toast(`已修改用户「${SETPASS_USER}」的密码`);
    } catch (e) {
      $("#spErr").textContent = e.message;
      $("#spErr").hidden = false;
    }
    btn.disabled = false;
  }

  async function resetPassFlow(username) {
    if (!await confirmDlg("重置密码",
      `将用户「${username}」的密码重置为预置密码?`, "重置", true)) return;
    try {
      await api("/api/users/set_password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username, reset: true }),
      });
      toast(`已将「${username}」的密码重置为预置密码`);
    } catch (e) { toast(e.message, "err"); }
  }

  async function loadUsersTable() {
    try {
      const users = await api("/api/users");
      $("#upUserTable").innerHTML = table(
        [["用户", "l"], ["角色", "l"], ["关联玩家", "l"],
         ["最近登录", "l"], ["操作", "l"]],
        users.map((u) => {
          const self = u.username === SESSION.username;
          const del = `<button class="btn text sm danger" ` +
            `data-deluser="${esc(u.username)}">删除</button>`;
          /* 玩家行:改密/重置密码/删除;其他管理员行:仅删除;自己:不可操作 */
          const ops = self ? `<span class="up-hint">当前账号</span>`
            : (u.role === "player"
              ? `<button class="btn text sm" ` +
                `data-setpass="${esc(u.username)}">改密</button>` +
                `<button class="btn text sm" ` +
                `data-resetpass="${esc(u.username)}">重置密码</button>` + del
              : del);
          return [
            esc(u.username) + (u.signature ? `<br><span class="up-hint">` +
              esc(u.signature) + `</span>` : ""),
            `<span class="role-badge ${u.role === "admin" ? "admin" : "player"}">` +
              (u.role === "admin" ? "admin" : "player") + `</span>`,
            esc(u.identity || "-"),
            esc((u.last_login || "-").slice(5, 16) || "-"),
            ops];
        }));
    } catch (e) {
      panelMsg("加载用户列表失败: " + e.message);
    }
  }

  async function saveProfile(fd, okMsg, btn) {
    if (btn) btn.disabled = true;
    try {
      const u = await api("/api/profile", { method: "POST", body: fd });
      SESSION.signature = u.signature || "";
      SESSION.avatar_url = u.avatar_url || "";
      SESSION.avatar_crop = u.avatar_crop || "";
      paintAvatar($("#avatarImg"), $("#avatarInitial"),
        SESSION.avatar_url, SESSION.username, SESSION.avatar_crop);
      paintPanelAvatar();
      PLAYERS = null;            /* 玩家档案页的头像/签名下次进入时刷新 */
      toast(okMsg || "已保存");
    } catch (e) {
      toast("保存失败: " + e.message, "err");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ---------------- 头像裁剪编辑器:缩放+拖动;GIF 不重编码保动画 ------- */
  let AV_EDIT = { file: null, objUrl: null, zoom: 1, dx: 0, dy: 0,
                  dragging: false, sx: 0, sy: 0 };

  function openAvatarEditor(file) {
    let src;
    if (file) {
      src = URL.createObjectURL(file);
    } else if (SESSION && SESSION.avatar_url) {
      src = SESSION.avatar_url + "?t=" + Date.now();
    } else {
      toast("请先选择头像图片", "err");
      return;
    }
    if (AV_EDIT.objUrl) URL.revokeObjectURL(AV_EDIT.objUrl);
    AV_EDIT.objUrl = file ? src : null;
    AV_EDIT.file = file || null;
    const c = (!file && SESSION.avatar_crop)
      ? parseCrop(SESSION.avatar_crop) : { zoom: 1, dx: 0, dy: 0 };
    AV_EDIT.zoom = c.zoom; AV_EDIT.dx = c.dx; AV_EDIT.dy = c.dy;
    $("#avEditImg").src = src;
    $("#avZoom").value = Math.round(AV_EDIT.zoom * 100);
    paintAvEdit();
    $("#avatarEditMask").hidden = false;
  }

  function paintAvEdit() {
    const img = $("#avEditImg");
    img.style.setProperty("--zoom", AV_EDIT.zoom);
    img.style.setProperty("--dx", AV_EDIT.dx + "%");
    img.style.setProperty("--dy", AV_EDIT.dy + "%");
  }

  function closeAvatarEditor() {
    $("#avatarEditMask").hidden = true;
    if (AV_EDIT.objUrl) {
      URL.revokeObjectURL(AV_EDIT.objUrl);
      AV_EDIT.objUrl = null;
    }
    AV_EDIT.file = null;
  }

  /* ---------------------------------------------------------------- */
  /* 手动上传(管理员):ledger CSV 存服务端后离线入库;                    */
  /* Full Log(JSON)写入 logs_cache 后离线解析入库(抓不到日志时兜底)     */
  /* ---------------------------------------------------------------- */
  let UPLOAD_MODE = "ledger";

  function uploadErr(msg) {
    const box = $("#uploadErr");
    box.textContent = msg;
    box.hidden = false;
  }

  function openUpload(mode) {
    UPLOAD_MODE = mode === "logs" ? "logs" : "ledger";
    const logs = UPLOAD_MODE === "logs";
    $("#uploadTitle").textContent =
      logs ? "上传 Full Log" : "上传 ledger CSV";
    $("#uploadSub").innerHTML = logs
      ? "选择 PokerNow 导出的 Full Log;服务端抓不到详细日志时兜底。<br>" +
        "支持 CSV(表头 entry,at,order,页面直接导出的格式)与 JSON<br>" +
        "(平铺数组按 handNumber 或「-- starting hand #N」自动分手,<br>" +
        "或 {手号:[条目]} 结构);与已有缓存按手合并后离线解析入库。<br>" +
        "该局需已有 ledger(没有请先「上传 ledger」)。"
      : "选择 PokerNow 导出的账本 CSV(表头含 player_id),<br>" +
        "保存到服务端 ledger/ 目录并自动离线入库分析。<br>" +
        "文件命名为 ledger_&lt;gid&gt;.csv 时可自动识别对局,也可手动填 gid。";
    $("#uploadFileLabel").textContent = logs ? "日志文件(CSV/JSON)" : "CSV 文件";
    $("#uploadFile").accept = logs
      ? ".csv,.json,.jsonl,.txt,text/csv,application/json"
      : ".csv,text/csv";
    $("#uploadGid").value = logs ? (GID || "") : "";
    $("#uploadMask").hidden = false;
    $("#uploadErr").hidden = true;
  }

  function closeUpload() {
    $("#uploadMask").hidden = true;
    $("#uploadErr").hidden = true;
    $("#uploadFile").value = "";
    $("#uploadGid").value = "";
    $("#uploadOk").disabled = false;
  }

  async function submitUpload() {
    const logs = UPLOAD_MODE === "logs";
    const file = $("#uploadFile").files[0];
    if (!file) {
      uploadErr(logs ? "请选择日志 JSON 文件" : "请选择 CSV 文件");
      return;
    }
    $("#uploadOk").disabled = true;
    $("#uploadErr").hidden = true;
    const fd = new FormData();
    fd.append("file", file);
    const gid = $("#uploadGid").value.trim();
    if (gid) fd.append("gid", gid);
    loadStart();
    try {
      const r = await fetch(
        SERVICE + (logs ? "/api/upload_logs" : "/api/upload_ledger"),
        { method: "POST", credentials: "same-origin", body: fd });
      const d = await r.json().catch(() => ({}));
      loadEnd();
      if (r.status === 401 && (d.need_admin || d.need_login)) {
        let me = null;
        try {
          me = await fetch(SERVICE + "/api/me",
            { credentials: "same-origin" }).then((x) => x.json());
        } catch (e) { /* noop */ }
        if (me && me.logged_in) {
          uploadErr(d.error || "没有权限执行此操作");
          return;
        }
        goLogin();
        return;
      }
      if (!r.ok) {
        uploadErr(d.error || ("上传失败 (HTTP " + r.status + ")"));
        return;
      }
      closeUpload();
      GID = d.gid;                            /* 切到该局并跟踪入库任务 */
      paintGidChip();
      REPLAYER_HAND = 0; REPLAYER_HAND_ID = "";
      syncReplayer();
      const pill = $("#jobPill");
      pill.hidden = false;
      pill.className = "pill run";
      pill.textContent = logs
        ? `Full Log 已上传(${d.hands} 手 / ${d.entries} 条` +
          (d.old_hands ? `,已合并旧缓存 ${d.old_hands} 手` : "") +
          "),离线解析入库中…"
        : `ledger 已上传(${d.rows} 行` +
          (d.overwrote ? ",覆盖旧文件" : "") + "),离线入库中…";
      clearInterval(JOB_TIMER);
      JOB_TIMER = setInterval(pollJob, 2000);
      pollJob();
      return;
    } catch (e) {
      loadEnd();
      uploadErr("网络错误: " + e.message);
    }
    $("#uploadOk").disabled = false;
  }

  /* ---------------------------------------------------------------- */
  /* 主题(浅色/深色,偏好持久化;未设置时跟随系统)                     */
  /* ---------------------------------------------------------------- */
  function curTheme() {
    return document.documentElement.dataset.theme === "dark"
      ? "dark" : "light";
  }

  /* 空心线性图标:主题按钮(月亮/太阳) */
  const ICO_SUN = '<svg class="ico" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/>' +
    '<line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/>' +
    '<line x1="4.9" y1="4.9" x2="6.3" y2="6.3"/><line x1="17.7" y1="17.7" x2="19.1" y2="19.1"/>' +
    '<line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/>' +
    '<line x1="4.9" y1="19.1" x2="6.3" y2="17.7"/><line x1="17.7" y1="6.3" x2="19.1" y2="4.9"/></svg>';
  const ICO_MOON = '<svg class="ico" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';

  function paintTheme() {
    const t = curTheme();
    const label = t === "dark" ? "切换到浅色主题" : "切换到深色主题";
    $("#themeBtn").innerHTML = (t === "dark" ? ICO_SUN : ICO_MOON) + label;
    $("#themeBtn").title = label;
    const mc = document.querySelector('meta[name="theme-color"]');
    if (mc) mc.setAttribute("content", t === "dark" ? "#1c1e23" : "#ffffff");
  }

  function setTheme(t, redraw) {
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem("ygepn_theme", t);
      localStorage.setItem("pn_theme", t);
      localStorage.setItem("ygepn_ui_theme", t === "light" ? "kanban-light" : "kanban-dark");
    } catch (e) { /* noop */ }
    paintTheme();
    if (redraw) redrawActiveTab();
  }

  function toggleTheme() {
    setTheme(curTheme() === "dark" ? "light" : "dark", true);
  }

  function storedSharedTheme() {
    try {
      const t = localStorage.getItem("ygepn_theme");
      if (t === "light" || t === "dark") return t;
      const pn = localStorage.getItem("pn_theme");
      if (pn === "light" || pn === "dark") return pn;
      const old = localStorage.getItem("ygepn_ui_theme");
      if (old) return old === "kanban-light" ? "light" : "dark";
    } catch (e) { /* noop */ }
    return "";
  }

  /* 另一页签(看板/牌桌)切换主题时实时同步 */
  window.addEventListener("storage", (e) => {
    if (e.key !== "ygepn_theme" && e.key !== "pn_theme" && e.key !== "ygepn_ui_theme") return;
    const t = storedSharedTheme();
    if (!t || t === curTheme()) return;
    document.documentElement.dataset.theme = t;
    paintTheme();
    redrawActiveTab();
  });

  /* 系统主题变化时,若用户没手动选过,则跟随 */
  try {
    matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", (e) => {
        if (storedSharedTheme()) return;
        document.documentElement.dataset.theme = e.matches ? "dark" : "light";
        paintTheme();
        redrawActiveTab();
      });
  } catch (e) { /* 老浏览器不支持 addEventListener on MediaQueryList */ }

  /* ---------------------------------------------------------------- */
  /* 布局:上下(top,页签吸顶)/ 左右(side,侧边栏),偏好存 localStorage。 */
  /* 侧边栏可收起:收起只显示图标,展开显示完整页签。                    */
  /* 品牌/页签/对局选择/任务状态/用户入口是同一批 DOM 节点,随布局在      */
  /* 顶栏与侧边栏之间搬移 —— 事件监听与组件状态全部保留。                */
  /* ---------------------------------------------------------------- */
  const MOBILE_Q = "(max-width: 768px)";
  const isMobile = () => {
    try { return matchMedia(MOBILE_Q).matches; } catch (e) { return false; }
  };

  function layoutPref() {
    try {
      return localStorage.getItem("pn_layout") === "side" ? "side" : "top";
    } catch (e) { return "top"; }
  }

  /* 收起偏好:未手动设置过时,窄屏默认收起、宽屏默认展开 */
  function collapsePref() {
    try {
      const v = localStorage.getItem("pn_side_collapsed");
      if (v === "1") return true;
      if (v === "0") return false;
    } catch (e) { /* noop */ }
    return isMobile();
  }

  /* 顶栏节点 ⇄ 侧边栏搬移(幂等:两种状态下重复调用结果一致) */
  function moveChromeNodes(side) {
    const brand = document.querySelector(".brand");
    const gid = $("#gidChip");
    const status = document.querySelector(".top-status");
    const tools = document.querySelector(".top-tools");
    const actions = document.querySelector(".top-actions");
    const tabs = document.querySelector("nav.tabs");
    if (side) {
      $("#sideBrand").appendChild(brand);
      $("#sideNav").appendChild(tabs);
      const foot = $("#sideFoot");
      foot.appendChild(actions);
      foot.appendChild(gid);
      foot.appendChild(status);
      foot.appendChild(tools);
    } else {
      const row = document.querySelector(".top-row");
      /* append 会移动已有节点:按 品牌→gid→弹簧→状态→工具 顺序复位 */
      row.append(brand, gid, row.querySelector(".spacer"), status, tools);
      document.querySelector("header.top").appendChild(actions);
      $("#appbar").appendChild(tabs);
    }
  }

  function paintSideToggle() {
    const collapsed = document.documentElement.dataset.side === "collapsed";
    const b = $("#sideToggle");
    b.textContent = collapsed ? "»" : "«";
    b.title = collapsed ? "展开侧边栏" : "收起侧边栏";
    b.setAttribute("aria-label", b.title);
    b.setAttribute("aria-expanded", String(!collapsed));
  }

  function paintLayoutSwitch() {
    const side = document.documentElement.dataset.layout === "side";
    $("#layoutSwitch").setAttribute("aria-checked", String(side));
    $("#layoutHint").textContent = side
      ? "当前:左右布局(菜单在左侧,可收起为图标)"
      : "当前:上下布局(菜单在顶部,滚动吸顶)";
  }

  let LAYOUT_T = null;
  function applyLayout(layout, collapsed, redraw) {
    const root = document.documentElement;
    const side = layout === "side";
    if (side) {
      root.dataset.layout = "side";
      root.dataset.side = collapsed ? "collapsed" : "expanded";
    } else {
      root.dataset.layout = "top";
      delete root.dataset.side;
    }
    moveChromeNodes(side);
    paintSideToggle();
    paintLayoutSwitch();
    measureTopH();                    /* 节点搬移后标题行高度变化,重新补偿 */
    setTimeout(measureTopH, 320);     /* 布局过渡结束后再测一次 */
    try { localStorage.setItem("pn_layout", side ? "side" : "top"); }
    catch (e) { /* noop */ }
    if (side) {
      try {
        localStorage.setItem("pn_side_collapsed", collapsed ? "1" : "0");
      } catch (e) { /* noop */ }
    }
    /* 侧边栏宽度过渡(~220ms)结束后按新宽度重绘图表 */
    clearTimeout(LAYOUT_T);
    if (redraw !== false) LAYOUT_T = setTimeout(redrawActiveTab, 300);
  }

  function toggleLayout() {
    const side = document.documentElement.dataset.layout !== "side";
    applyLayout(side ? "side" : "top", side ? collapsePref() : false);
    toast(side ? "已切换到左右布局(侧边栏)" : "已切换到上下布局");
  }

  function toggleSideCollapse() {
    applyLayout("side", document.documentElement.dataset.side !== "collapsed");
  }

  /* ---------------------------------------------------------------- */
  /* 吸顶收窄:滚动超过阈值后收起顶栏标题行、只留页签;回顶部恢复。        */
  /* 折叠动画本身由 CSS(.top-wrap grid-rows 过渡)完成,这里只切状态类。   */
  /* ---------------------------------------------------------------- */
  let CONDENSED = false;
  function syncCondense() {
    const root = document.documentElement;
    const y = window.scrollY || root.scrollTop || 0;
    /* 以 DOM 类为事实来源,防止外部改动类名后缓存失同步。
       所有页签(含 Replayer)统一行为:顶部保留标题行,下滚收窄;
       高度补偿(--condense-comp)保证收展时文档高度恒定,不会抖动 */
    CONDENSED = root.classList.contains("appbar-condensed");
    const want = !document.body.classList.contains("profile-open") &&
      (CONDENSED ? y > 24 : y > 48);   /* 滞回阈值防临界抖动 */
    if (want === CONDENSED) return;
    CONDENSED = want;
    root.classList.toggle("appbar-condensed", want);
  }

  /* 收窄高度补偿:精确测量 appbar「展开态 − 收窄态」的总高度差写入
     --condense-comp(含标题行收起 + 页签条压薄的全部变化)。收起时
     main 加等量 margin-top,文档总高度恒定 → 滚动条几何与内容坐标
     完全静止,从物理上消除「收起→页面变矮→滚动回弹→再展开」抖动。
     测量期间临时禁用过渡,同一帧内完成,不会产生闪烁 */
  function measureTopH() {
    const root = document.documentElement;
    const bar = document.getElementById("appbar");
    if (!bar) return;
    const wasCond = root.classList.contains("appbar-condensed");
    root.classList.add("no-anim");
    root.classList.remove("appbar-condensed");
    const hExp = bar.offsetHeight;
    root.classList.add("appbar-condensed");
    const hCond = bar.offsetHeight;
    root.classList.toggle("appbar-condensed", wasCond);
    void bar.offsetHeight;               /* 强制回流提交,再恢复动画 */
    root.classList.remove("no-anim");
    if (hExp > 0) {
      /* +1px 缓冲:覆盖过渡帧间的亚像素取整差,保证收窄态文档高度
         永不低于展开态 → 底部滚动位置绝无被钳制回弹的可能 */
      root.style.setProperty("--condense-comp",
        (Math.max(0, hExp - hCond) + 1) + "px");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Material 涟漪效果(事件委托)                                      */
  /* ---------------------------------------------------------------- */
  function initRipple() {
    document.addEventListener("pointerdown", (e) => {
      const t = e.target.closest &&
        e.target.closest(".btn, .chip, .tab, .icon-btn");
      if (!t || t.disabled || t.tagName === "SELECT") return;
      const r = t.getBoundingClientRect();
      const size = Math.max(r.width, r.height);
      const s = document.createElement("span");
      s.className = "ripple";
      s.style.width = s.style.height = size + "px";
      s.style.left = (e.clientX - r.left - size / 2) + "px";
      s.style.top = (e.clientY - r.top - size / 2) + "px";
      t.appendChild(s);
      setTimeout(() => s.remove(), 600);
    });
  }

  /* ---------------------------------------------------------------- */
  /* 顶栏                                                              */
  /* ---------------------------------------------------------------- */
  async function refreshHealth() {
    const pill = $("#svcPill");
    try {
      const h = await api("/api/health");
      pill.textContent = `服务正常 · ${h.games} 局 / ${h.players} 人`;
      pill.className = "pill ok";
    } catch (e) {
      pill.textContent = "服务异常: " + e.message;
      pill.className = "pill err";
      return false;
    }
    return true;
  }

  async function refreshGameSelect() {
    const sel = $("#gameSelect");
    try {
      const games = await api("/api/games");
      sel.innerHTML = games.map((g) =>
        `<option value="${esc(g.gid)}"${g.gid === GID ? " selected" : ""}>` +
        `${esc(g.game_date)} · ${g.total_hands}手 · ${esc(g.gid.slice(0, 14))}…` +
        `</option>`).join("");
      if (!GID && games.length) GID = games[0].gid;
    } catch (e) { sel.innerHTML = ""; }
    paintGidChip();
  }

  /* ---------------------------------------------------------------- */
  /* 顶栏 gid 胶囊:点击在新窗口打开 PokerNow 原始对局页                 */
  /* ---------------------------------------------------------------- */
  function paintGidChip() {
    const el = $("#gidChip");
    el.textContent = GID || "未选择对局";
    el.classList.toggle("link", !!GID);
    el.title = GID ? "点击在新窗口打开 PokerNow 原始对局页" : "";
  }

  function openPokerGame() {
    if (GID) {
      window.open(PN_BASE + "/games/" + encodeURIComponent(GID),
        "_blank", "noopener");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Replayer:iframe 内嵌 pokernow 手牌回放页                           */
  /* (懒加载:仅在页签激活时设置 src;切换对局后自动刷新)                 */
  /* ---------------------------------------------------------------- */
  let REPLAYER_HAND = 0;       // 展示用的手号;0=整局
  let REPLAYER_HAND_ID = "";   // 官方深链用的 hand id(/hand/<id>)

  function replayerTabActive() {
    return document.querySelector('.tab[data-tab="replayer"]')
      .classList.contains("active");
  }

  function replayerUrl() {
    if (!GID) return "";
    const u = PN_BASE + "/hand-replayer/game/" + encodeURIComponent(GID);
    // 每手有独立 id(日志 "-- starting hand #N (id: xxx)" 解析入库),
    // 用官方 /hand/<id> 路径精准定位;无 id 时退回整局
    return REPLAYER_HAND_ID
      ? u + "/hand/" + encodeURIComponent(REPLAYER_HAND_ID) : u;
  }

  function syncReplayer(force) {
    const url = replayerUrl();
    const open = $("#replayerOpen");
    open.hidden = !url;
    if (url) open.href = url;
    const frame = $("#replayerFrame");
    if (url && replayerTabActive()
        && (force || frame.getAttribute("src") !== url)) {
      frame.setAttribute("src", url);
    }
  }

  /* 最大底池/All-in 表的「▶ 回放」:跳到 Replayer 页签并定位到该手 */
  function gotoHand(n, handId) {
    if (!GID || !n) return;
    REPLAYER_HAND = n;
    REPLAYER_HAND_ID = handId || "";
    document.querySelectorAll(".tab").forEach((x) =>
      x.classList.toggle("active", x.dataset.tab === "replayer"));
    document.querySelectorAll(".pane").forEach((x) =>
      x.classList.toggle("active", x.id === "tab-replayer"));
    syncCondense();         /* 进入 Replayer:锁定收窄吸顶,防底部抖动 */
    syncReplayer(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* 个人信息页/玩家名片的「回放这手 ▶」:关闭浮层与整页,
     跨对局时自动切换当前对局,再跳内置 Replayer(不外弹页面) */
  function gotoHandInGame(gid, n, handId) {
    if (!gid) return;
    closePlayerInfo();
    closeUserPanel();
    if (GID !== gid) {
      GID = gid;
      paintGidChip();
      const sel = $("#gameSelect");
      if (sel) sel.value = gid;
      loadGame().catch(() => {});        /* 后台刷新本局页签数据 */
      refreshAiState().catch(() => {});
    }
    gotoHand(n, handId);
  }

  /* 跳转到指定对局:切到「本局」页签并刷新数据(玩家档案页的对局链接) */
  async function gotoGame(gid) {
    if (!gid) return;
    GID = gid;
    paintGidChip();
    const sel = $("#gameSelect");
    if (sel) sel.value = gid;
    REPLAYER_HAND = 0;
    REPLAYER_HAND_ID = "";
    syncReplayer();
    document.querySelectorAll(".tab").forEach((x) =>
      x.classList.toggle("active", x.dataset.tab === "game"));
    document.querySelectorAll(".pane").forEach((x) =>
      x.classList.toggle("active", x.id === "tab-game"));
    syncCondense();
    window.scrollTo(0, 0);
    await loadGame();
    await refreshAiState();
    if (aiTabActive()) await loadAiReview();
    bindExportButtons();
  }

  /* ---------------------------------------------------------------- */
  /* 客户端抓取(经扩展桥接,pokernow 标签页同源代抓)                    */
  /* ---------------------------------------------------------------- */
  function bridgeFetch(url) {
    return new Promise((resolve, reject) => {
      if (!(typeof chrome !== "undefined" && chrome.runtime &&
            chrome.runtime.sendMessage)) {
        reject(new Error("扩展桥接不可用"));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("扩展桥接超时")); }
      }, 60000);
      try {
        chrome.runtime.sendMessage(EXT_ID, { type: "pnFetchViaTab", url },
          (resp) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            if (chrome.runtime.lastError || !resp || resp.via !== "tab") {
              reject(new Error("无可用 pokernow 标签页(请打开任意对局页)"));
              return;
            }
            resolve(resp);
          });
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  function httpError(status, url) {
    return Object.assign(new Error("HTTP " + status + " " +
      url.replace("https://www.pokernow.com", "")), { status });
  }

  async function pnFetch(url) {
    const resp = await bridgeFetch(url);
    if (resp.ok) {
      return {
        text: () => Promise.resolve(resp.text),
        json: () => Promise.resolve(JSON.parse(resp.text)),
      };
    }
    throw httpError(resp.status || 0, url);
  }

  async function pnFetchRetry(url, onWait) {
    let attempt = 0;
    for (;;) {
      try {
        return await pnFetch(url);
      } catch (e) {
        const st = e.status || 0;
        const retryable = (st === 429 || st === 503 || st === 502 || st === 0);
        if (!retryable || attempt >= 4) throw e;
        const wait = [3, 6, 12, 20][attempt];
        if (onWait) onWait(wait, st);
        await new Promise((r) => setTimeout(r, wait * 1000));
        attempt++;
      }
    }
  }

  const PARTIAL = {};
  const PN_BASE = "https://www.pokernow.com";

  async function clientFetch(gid, opts, onProgress) {
    const out = { gid, ledger_csv: "", logs: null };
    if (opts.withLedger) {
      onProgress("抓取 ledger…");
      out.ledger_csv = await (await pnFetchRetry(
        `${PN_BASE}/games/${gid}/ledger_${gid}.csv`,
        (w, st) => onProgress(`ledger 被限流(HTTP ${st}),${w}s 后重试…`),
      )).text();
    }
    if (opts.withLogs) {
      onProgress("获取手牌列表…");
      let nums = [];
      const d = await (await pnFetchRetry(
        `${PN_BASE}/api/hand-replayer/game/${gid}`)).json();
      nums = [...new Set((d.hands || [])
        .map((h) => parseInt(h.number, 10))
        .filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
      if (nums.length) {
        const logs = PARTIAL[gid] || {};
        PARTIAL[gid] = logs;
        const todo = nums.filter((n) => !logs[String(n)]);
        if (nums.length - todo.length) {
          onProgress(`续抓:已有 ${nums.length - todo.length}/${nums.length} 手`);
        }
        for (let i = 0; i < todo.length; i++) {
          const n = todo[i];
          try {
            const entries = await (await pnFetchRetry(
              `${PN_BASE}/api/games/${gid}/log_v3?hand_number=${n}`,
              (w, st) => onProgress(`第${n}手被限流(HTTP ${st}),${w}s 后重试…`),
            )).json();
            if (Array.isArray(entries)) {
              entries.sort((a, b) =>
                Number(a.createdAt || 0) - Number(b.createdAt || 0));
              logs[String(n)] = entries;
            }
          } catch (e) {
            throw Object.assign(new Error(
              `第${n}手(${i + 1}/${todo.length}): ${e.message}`),
              { status: e.status });
          }
          onProgress(`抓取手牌日志 ${nums.length - todo.length + i + 1}` +
            `/${nums.length}`);
          await new Promise((r) => setTimeout(r, 600 + Math.random() * 400));
        }
        delete PARTIAL[gid];
        out.logs = logs;
      }
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* 任务                                                              */
  /* ---------------------------------------------------------------- */
  function runJob(endpoint, label, btn) {
    if (!GID) return Promise.resolve();
    btn.disabled = true;
    const pill = $("#jobPill");
    pill.hidden = false;
    pill.className = "pill run";
    pill.textContent = label + "提交中…";
    return api(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: GID }),
    }).then(() => {
      clearInterval(JOB_TIMER);
      JOB_TIMER = setInterval(pollJob, 2000);
      pollJob();
    }).catch((e) => {
      pill.className = "pill err";
      pill.textContent = "提交失败: " + e.message;
      btn.disabled = false;
    });
  }

  async function runClientJob(o) {
    if (!GID) return;
    if (!await ensureLogin()) return;   /* 先登录再抓,避免白抓几分钟 */
    o.btn.disabled = true;
    const pill = $("#jobPill");
    pill.hidden = false;
    pill.className = "pill run";
    try {
      const data = await clientFetch(GID, o,
        (t) => { pill.textContent = o.label + ": " + t; });
      if (!data.ledger_csv && !data.logs) throw new Error("未获取到任何数据");
      pill.textContent = o.label + ": 上传服务端分析…";
      const body = { gid: GID };
      if (data.ledger_csv) body.ledger_csv = data.ledger_csv;
      if (data.logs) body.logs = data.logs;
      await api("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      clearInterval(JOB_TIMER);
      JOB_TIMER = setInterval(pollJob, 2000);
      pollJob();
    } catch (e) {
      pill.textContent = "浏览器抓取失败(" + e.message + "),改由服务端尝试…";
      await runJob(o.fallback, o.label, o.btn);
    }
  }

  async function gameComplete() {
    try {
      const g = await api("/api/game/" + encodeURIComponent(GID));
      return !!(g.game && g.game.has_hand_logs);
    } catch (e) { return false; }
  }

  async function runAnalyze() {
    if (!GID) return;
    if (!await ensureLogin()) return;
    if (await gameComplete()) {
      const pill = $("#jobPill");
      pill.hidden = false;
      pill.className = "pill run";
      pill.textContent = "数据已完备,直接分析(不重复抓取)…";
      return runJob("/api/analyze", "分析", $("#analyzeBtn"));
    }
    return runClientJob({
      withLedger: true, withLogs: true,
      label: "运行分析", btn: $("#analyzeBtn"), fallback: "/api/analyze",
    });
  }

  async function runFetchLogs() {
    if (!GID) return;
    if (!await ensureLogin()) return;
    if (await gameComplete()) {
      const pill = $("#jobPill");
      pill.hidden = false;
      pill.className = "pill ok";
      pill.textContent = "该局详细日志已入库,无需重抓(直接分析)";
      return runJob("/api/analyze", "分析", $("#fetchLogsBtn"));
    }
    return runClientJob({
      withLedger: false, withLogs: true,
      label: "抓取详细日志", btn: $("#fetchLogsBtn"),
      fallback: "/api/fetch_logs",
    });
  }

  async function pollJob() {
    const pill = $("#jobPill");
    try {
      const j = await api("/api/jobs/" + encodeURIComponent(GID));
      if (j.state === "running") {
        pill.className = "pill run";
        pill.textContent = "进行中: " + (j.stage || "");
      } else if (j.state === "done") {
        clearInterval(JOB_TIMER);
        pill.className = j.note ? "pill run" : "pill ok";
        pill.textContent = (j.note || ("完成 " + (j.finished || "")));
        $("#analyzeBtn").disabled = false;
        $("#fetchLogsBtn").disabled = false;
        await loadAll();
      } else if (j.state === "failed") {
        clearInterval(JOB_TIMER);
        pill.className = "pill err";
        pill.textContent = "失败: " + (j.error || "");
        $("#analyzeBtn").disabled = false;
        $("#fetchLogsBtn").disabled = false;
      }
    } catch (e) { /* 下轮再试 */ }
  }

  /* ---------------------------------------------------------------- */
  /* 本局                                                              */
  /* ---------------------------------------------------------------- */
  function table(head, rows) {
    return `<thead><tr>${head.map(([t, c]) =>
      `<th class="${c || ""}">${esc(t)}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${r.map((cell, i) => {
        const c = head[i] && head[i][1] ? head[i][1] : "";
        const isSigned = typeof cell === "string" && /^[+-][\d,]/.test(cell);
        const cls2 = isSigned
          ? (cell.startsWith("+") ? "num-good" : "num-bad") : c;
        return `<td class="${cls2}">${cell}</td>`;
      }).join("")}</tr>`).join("")}</tbody>`;
  }

  async function loadGame() {
    if (!GID) return;
    let d;
    try {
      d = await api("/api/game/" + encodeURIComponent(GID));
    } catch (e) {
      $("#gameTiles").innerHTML =
        `<div class="pn-empty">该局尚未入库:请管理员点「运行分析」` +
        `(浏览器抓取)或运行 run_pipeline.py。(${esc(e.message)})</div>`;
      return;
    }
    const g = d.game;
    $("#gameTiles").innerHTML = [
      ["日期", g.game_date], ["手数", g.total_hands],
      ["玩家", d.stats.length], ["总买入", num(g.total_buyin, 0)],
      ["手牌日志", g.has_hand_logs ? "已抓取" : "未抓取"],
    ].map(([k, v]) => `<div class="tile"><div class="k">${esc(k)}</div>` +
      `<div class="v">${esc(v)}</div></div>`).join("");

    $("#boardTable").innerHTML = table(
      [["#", "l"], ["玩家", "l"], ["净盈亏"], ["PNPP(涨幅)"], ["bb/100"],
       ["买入"], ["重买"],
       ["手数"], ["VPIP%"], ["PFR%"], ["3Bet%"], ["CBet%"], ["WTSD%"],
       ["W$SD%"], ["形象", "l"]],
      d.stats.map((s, i) => [
        i + 1, esc(s.nick), signed(s.net_ledger), pnppCell(s), num(s.bb100),
        num(s.buyin, 0), s.rebuys, s.hands, pct(s.vpip_pct), pct(s.pfr_pct),
        pct(s.threebet_pct), pct(s.cbet_pct), pct(s.wtsd_pct),
        pct(s.wsd_pct),
        `<span class="img-badge">${esc(s.image || "-")}</span>`]));

    try {
      const ser = await api("/api/game/" + encodeURIComponent(GID) + "/series");
      C.line($("#cumChart"), {
        xLabel: "手牌 #", yLabel: "累计净盈亏",
        series: ser.series.map((s) => ({
          id: s.identity || s.player_id, name: s.nick, points: s.points })),
      });
    } catch (e) { $("#cumChart").innerHTML = ""; }

    C.scatter($("#styleChart"), {
      xLabel: "VPIP %", yLabel: "PFR %",
      points: d.stats.filter((s) => s.vpip_pct != null).map((s) => ({
        id: s.player_id || s.identity, x: s.vpip_pct, y: s.pfr_pct,
        r: 6 + Math.min(16, (s.hands || 0) / 4), label: s.nick,
        sub: `${s.hands}手 · ${signed(s.net_ledger)} · ${s.image || ""}`,
      })),
    });

    const replayBtn = (n, hid) =>
      `<button class="btn text sm" data-hand="${n}" ` +
      `data-hid="${esc(hid || "")}" ` +
      `title="跳到 Replayer 回放第 ${n} 手">▶ 回放</button>`;

    $("#potsTable").innerHTML = d.top_pots.length ? table(
      [["手#", "l"], ["时间", "l"], ["底池"], ["牌面", "l"], ["赢家", "l"],
       ["赢得"], ["成牌", "l"], ["摊牌", "l"], ["回放", "l"]],
      d.top_pots.map((h) => {
        const w = h.winners[0] || {};
        const sd = Object.values(h.showdown || {}).map((s) =>
          `${esc(s.nick)}[${esc(s.cards)}→${esc(s.cat)}` +
          `${{ "胜": "✓", "平": "=", "负": "✗" }[s.result] || ""}]`)
          .join(" | ");
        return [h.hand_number, String(h.started_at || "").slice(11, 16),
          num(h.pot, 0), esc(h.board || "-"), esc(w.nick || "?"),
          num(w.amt, 0), esc(w.label || ""), esc(sd || "-"),
          replayBtn(h.hand_number, h.hand_id)];
      })) : `<tr><td class="l pn-empty">无手牌日志</td></tr>`;

    $("#allinTable").innerHTML = d.allins.length ? table(
      [["手#", "l"], ["玩家", "l"], ["净盈亏"], ["亮牌", "l"], ["底池"],
       ["牌面", "l"], ["回放", "l"]],
      d.allins.map((a) => [a.hand_number, esc(a.nick), signed(a.net),
        esc(a.cards || "-"), num(a.pot, 0), esc(a.board || "-"),
        replayBtn(a.hand_number, a.hand_id)]))
      : `<tr><td class="l pn-empty">无 All-in 记录</td></tr>`;

    /* 狗运局:关键全下时刻赢率 <12% 却获胜(不看底池大小);两类:
       赢家自己全下(via=allin)/ 赢家跟注别人的全下(via=call);
       卡片讲故事,赢家=欧洲狗,亮牌输给赢家的人=倒霉蛋 */
    const lucky = d.lucky_hands || [];
    $("#luckyHead").hidden = !lucky.length;
    $("#luckyWrap").hidden = !lucky.length;
    if (lucky.length) {
      $("#luckyWrap").innerHTML = lucky.map((k) => {
        const atCards = (k.board_at || "").split(" ").filter(Boolean);
        const newCards = (k.board_final || "").split(" ")
          .filter((c) => c && !atCards.includes(c)).join(" ");
        const victims = (k.victims || []).map((v) =>
          `<span class="img-badge bad">倒霉蛋</span> ${esc(v.nick)}` +
          ` [${esc(v.cards)}]`).join("、") || "对手";
        const dog = `<span class="img-badge">欧洲狗</span> ${esc(k.nick)}` +
          ` [${esc(k.cards)}]`;
        const lead = (100 - (k.eq_pct || 0)).toFixed(1);
        const viaCall = k.via === "call";
        const story = (viaCall
          ? `第 ${k.hand_number} 手 ${dog} 跟注了对面的全下,当时 ${victims} ` +
            `以 ${lead}% 赢率占尽优势;`
          : `第 ${k.hand_number} 手全下时,${victims} 以 ${lead}% ` +
            `赢率碾压 ${dog};`) +
          `随后发出 <b>${esc(newCards || "-")}</b>,` +
          `${esc(k.nick)} 以仅 ${pct(k.eq_pct)} 的概率完成绝杀逆转,` +
          `赢走 ${num(k.pot, 0)} 的底池。`;
        return `<div class="lucky-item">` +
          `<div class="lc-head"><h3>第 ${k.hand_number} 手 · 狗运局</h3>` +
          `<span class="pill run">${viaCall ? "跟注" : ""}全下时赢率 ` +
          `${pct(k.eq_pct)}</span>` +
          `<span class="pill ok">底池 ${num(k.pot, 0)}</span></div>` +
          `<p class="lc-story">${story}</p>` +
          `<div class="lc-board">当时牌面 [${esc(k.board_at || "-")}]` +
          ` → 河底牌面 [${esc(k.board_final || "-")}]</div></div>`;
      }).join("");
    }
  }

  /* ---------------------------------------------------------------- */
  /* 玩家档案                                                          */
  /* ---------------------------------------------------------------- */
  async function loadPlayersTab() {
    PLAYERS = PLAYERS || await api("/api/players");
    $("#playerChips").innerHTML = PLAYERS.map((p) =>
      `<button class="chip${p.identity === CURRENT_PLAYER ? " active" : ""}"` +
      ` data-id="${esc(p.identity)}"` +
      ` title="${esc(p.signature || p.nick)}">` +
      avatarHtml(p, 20) + `${esc(p.nick)} ` +
      `<small style="opacity:.7">${signed(p.net_ledger)}</small></button>`)
      .join("");
    $("#playerChips").querySelectorAll(".chip").forEach((b) =>
      b.addEventListener("click", () => selectPlayer(b.dataset.id)));
    if (!CURRENT_PLAYER && PLAYERS.length) selectPlayer(PLAYERS[0].identity);
    else if (CURRENT_PLAYER && PLAYER_BODY_THEME !== curTheme()) {
      /* 图表配色渲染时烤死:主题变过就重渲正文,否则旧主题背景/配色残留 */
      await selectPlayer(CURRENT_PLAYER);
    }
  }

  async function selectPlayer(id) {
    CURRENT_PLAYER = id;
    $("#playerChips").querySelectorAll(".chip").forEach((b) =>
      b.classList.toggle("active", b.dataset.id === id));
    $("#playerBody").innerHTML = `<div class="spinner"></div>`;  /* 加载动画 */
    const d = await api("/api/player/" + encodeURIComponent(id));
    const c = d.career;
    const tiles = [
      ["场次", c.games], ["手数(有日志)", c.hands],
      ["净盈亏", signed(c.net_ledger)], ["bb/100", num(c.bb100)],
      ["VPIP", pct(c.vpip_pct)], ["PFR", pct(c.pfr_pct)],
      ["3Bet", pct(c.threebet_pct)], ["AF", num(c.af, 2)],
      ["CBet", pct(c.cbet_pct)], ["WTSD", pct(c.wtsd_pct)],
      ["W$SD", pct(c.wsd_pct)], ["总买入", num(c.buyin, 0)],
    ];
    const hud = d.per_game.filter((g) => g.vpip_pct != null);
    /* 档案头部:头像 + 签名(引用样式)+ 查看个人信息(弹出 modal) */
    const hero = `
      <div class="player-hero fade-in">
        ${avatarHtml({ avatar_url: d.avatar_url,
          avatar_crop: d.avatar_crop, nick: c.nick }, 56)}
        <div class="ph-main">
          <h2>${esc(c.nick)}</h2>
          <p class="sig-quote${d.signature ? "" : " empty"}">` +
            `${esc(d.signature) || "这位玩家还没有填写签名"}</p>
        </div>
        <button class="btn outlined sm" id="piOpenBtn"` +
          ` title="查看该玩家的名片:头像/签名/生涯最大底池/最大牌面">` +
          `👤 查看个人信息</button>
      </div>`;
    $("#playerBody").innerHTML = `${hero}
      <div class="tiles">${tiles.map(([k, v]) =>
        `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`
      ).join("")}</div>
      <h2>当前形象</h2>
      <p><span class="img-badge">${esc(d.image)}</span>
        ${d.traits.map((t) => `<span class="trait">${esc(t)}</span>`).join("")}</p>
      <p style="color:var(--ink-2)">${esc(d.summary)}</p>
      <h3>优化建议</h3>
      <ul class="advice">${(d.advice.length ? d.advice :
        ["(暂无手牌日志,管理员运行分析后自动生成)"])
        .map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
      <h2>形象演进</h2>
      <p style="color:var(--ink-2)">${esc(d.evolution.summary)}</p>
      <ul class="advice">${d.evolution.points.map((p) =>
        `<li>${esc(p)}</li>`).join("")}</ul>
      <div class="evo-grid">
        <div class="chart-card"><div class="card-head"><h3>逐场 VPIP / PFR / 3Bet</h3>
          <button class="btn outlined sm" data-export="evoHud" data-name="${esc(c.nick)}-逐场HUD">导出 PNG</button></div>
          <div class="chart" id="evoHud"></div></div>
        <div class="chart-card"><div class="card-head"><h3>逐场净盈亏</h3>
          <button class="btn outlined sm" data-export="evoNet" data-name="${esc(c.nick)}-逐场盈亏">导出 PNG</button></div>
          <div class="chart" id="evoNet"></div></div>
      </div>
      <h2>Best Performance(TOP 50 PNPP 对局)</h2>
      <div class="tbl-wrap"><table>${(d.top_games || []).length ? table(
        [["#", "l"], ["日期", "l"], ["对局", "l"], ["单场 PNPP"], ["权重"],
         ["加权贡献"]],
        d.top_games.map((g) => [
          g.rank, esc(g.date || "-"),
          `<a href="#" class="gid-jump" data-goto-gid="${esc(g.gid)}"` +
          ` title="查看该对局:${esc(g.gid)}">` +
          `<code>${esc(String(g.gid).slice(0, 12))}…</code></a>`,
          num(g.gain, 1), `×${num(g.weight, 3)}`,
          `<b>${num(g.contrib, 1)}</b>`]))
        : `<tr><td class="l pn-empty">暂无 PNPP 场次(需有手牌日志的对局)</td></tr>`
      }</table></div>
      <h2>当日 HUD(按日聚合)</h2>
      <div class="tbl-wrap"><table>${(d.daily || []).length ? table(
        [["日期", "l"], ["局数"], ["手数"], ["净盈亏"], ["bb/100"], ["VPIP%"],
         ["PFR%"], ["3Bet%"], ["AF"], ["CBet%"], ["WTSD%"], ["W$SD%"],
         ["当日形象", "l"]],
        d.daily.map((g) => [g.game_date, g.games, g.hands,
          signed(g.net_ledger), num(g.bb100), pct(g.vpip_pct),
          pct(g.pfr_pct), pct(g.threebet_pct), num(g.af, 2),
          pct(g.cbet_pct), pct(g.wtsd_pct), pct(g.wsd_pct),
          esc(g.image || "-")]))
        : `<tr><td class="l pn-empty">暂无当日 HUD(需抓取每手详细日志)</td></tr>`
      }</table></div>
      <h2>每场记录</h2>
      <div class="tbl-wrap"><table>${table(
        [["日期", "l"], ["对局", "l"], ["手数"], ["净盈亏"], ["bb/100"],
         ["VPIP%"], ["PFR%"], ["3Bet%"], ["WTSD%"], ["形象", "l"]],
        d.per_game.map((g) => [g.game_date,
          `<a href="#" class="gid-jump" data-goto-gid="${esc(g.gid)}"` +
          ` title="查看该对局:${esc(g.gid)}">` +
          `<code>${esc(String(g.gid).slice(0, 12))}…</code></a>`,
          g.hands, signed(g.net_ledger), num(g.bb100),
          pct(g.vpip_pct), pct(g.pfr_pct), pct(g.threebet_pct),
          pct(g.wtsd_pct), esc(g.image || "-")]))}</table></div>`;

    bindExportButtons();
    C.line($("#evoHud"), {
      /* category 序数轴:按对局先后等距排列,跳过无对局的空窗期 */
      xType: "category", xLabel: "对局日期", yLabel: "%",
      series: [
        { id: "vpip", name: "VPIP", points: hud.map((g) => [g.game_date, g.vpip_pct]) },
        { id: "pfr", name: "PFR", points: hud.map((g) => [g.game_date, g.pfr_pct]) },
        { id: "tbt", name: "3Bet", points: hud.filter((g) => g.threebet_pct != null).map((g) => [g.game_date, g.threebet_pct]) },
      ],
    });
    C.bars($("#evoNet"), {
      yLabel: "净盈亏",
      items: d.per_game.filter((g) => g.net_ledger != null)
        .map((g) => ({ label: g.game_date, value: g.net_ledger, id: g.game_date })),
    });
    PLAYER_BODY_THEME = curTheme();
  }

  /* ---------------------------------------------------------------- */
  /* 趋势 + 导出                                                       */
  /* ---------------------------------------------------------------- */
  async function loadDayChart() {
    const date = $("#dayInput").value || new Date(Date.now() -
      new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const d = await api("/api/trend/day?date=" + date);
    C.line($("#dayChart"), {
      xType: "time", xLabel: "时间", yLabel: "当日累计净盈亏",
      series: d.map((s) => ({ id: s.identity, name: s.nick, points: s.points })),
    });
  }

  /* ---------------------------------------------------------------- */
  /* Rank 页签:PN-Rank 水平分排行 + 算法简介                            */
  /* ---------------------------------------------------------------- */
  const RANK_DOC_I18N = {
    zh: "**PNPP = 历史最佳 50 场的加权总和(osu! 式 PP)**:每场先按下方规则算出**单场 PNPP**(= 经验 PP + 技术 PP),再把历史所有场次**从高到低排序**,取**前 50 场**,第 k 高场次乘权重 **0.95^(k-1)** 求和——**前 10 场权重最高,之后依次递减**(第 1 场 100%、第 2 场 95%、第 10 场约 63%、第 50 场约 8%)。**50 场以外的场次不参与计数**:堆局数不再线性涨分,只有打出更高分的对局才能提升总分。只统计**有手牌日志**的局;每局入库后从日志全量重算,结果确定、可回溯。\n\n> PNPP = Σ(k=1..min(50, 场数)) 单场 PNPP_k × 0.95^(k-1)\n\n> 单场 PNPP = 经验 PP(按局阶梯) + 技术 PP(GQ × 折扣/加成)\n\n### 最佳场次加权(osu! PP 式)\n\n- 每场得分 = 该局的经验 PP + 技术 PP;按得分降序排列;**前 10 场是权重最高的一档**(权重 100%→63%),第 11~50 场继续依次下降(60%→8%);\n- 超过 50 场的老对局不再计入;新对局只有打进前 50 才会提升总分(可能把旧的低分局挤出去);\n- 「查看详情」列出入选场次的日期、单场分、权重与加权贡献。\n\n### 经验 PP(出勤,按局计)\n\n- 第 1~10 局每局 +15、第 11~25 局每局 +10、第 26 局起每局 +6——边际递减,出勤不主导分数;\n- v1.0 按手数计(每满 10 手 +2),深筹长局的差距被手数放大;v1.1 起改为按局。\n\n### 每局技术 PP(指标驱动,与手量/盈亏解耦)\n\n每局由六个组件合成 0~100 的局技术分 GQ(括号内为权重),再乘折扣/加成因子,满标尺度 60:\n\n- **入池纪律 VPIP(20%)**:25~45% 带内满分,带外线性衰减——**入池率越高,这项分越低**;\n- **摊牌胜率 W$SD(20%)**:30%→0 分、60%→满分,**摊牌胜率越高分越高**;\n- **EV 决策(20%)**:每个全下时刻用牌面+亮牌重建各方权益(能精确枚举就精确算,组合过多用 300 次定种子模拟),取该局**全下时刻平均权益**入分——看钱打进去得对不对,不看结算结果;\n- **翻前攻击 PFR(15%)**:12~26% 带内满分;\n- **翻后攻击系数 AF(15%)**:1.5~3.5 带内满分;\n- **C-Bet 率(10%)**:35~65% 带内满分;无机会记中性 0.5,不惩罚。\n\n折扣/加成因子(乘在该局技术分上,以此类推):\n\n- **入池过高折扣**:VPIP > 50% 起每 +1% ×(1−0.012),最低 ×0.70;\n- **摊牌胜率加成**:W$SD > 50% 起每 +1% ×(1+0.015),最高 ×1.25;\n- **跟注站折扣**:WTSD > 35%(什么牌都跟到摊牌)起每 +1% ×(1−0.012),最低 ×0.80;\n- **翻前攻击加成**:PFR > 18% 起每 +1% ×(1+0.012),最高 ×1.15。\n\n其他约定:局技术分按手数**向中性 50 收缩**(先验 12 手),防 5 手短局刷极端分;净盈亏(bb)**不进**技术分,只保留「运气调整 bb/100」展示列供对照运气成分。\n\n### 表格字段\n\n- **暂定**:计分局数 < 5 时分数带 ? 号,样本太少仅供参考;\n- 点「查看详情」:加权分数两项分解(可加和)、**最佳场次加权明细**(日期/单场分/权重/贡献)、入选场次的六组件/四因子均值、能力六维多边形图;\n- 管理员调筹码、无日志的账本局,均不计入分数。\n\n### 版本 Changelog\n\n- **v1.2(2026-12-22)**:改为 **osu! 式最佳场次加权**——不再把所有局线性累加,只取历史最高分的 50 场,按 0.95^(k-1) 从高到低加权求和;50 场以外不计数;\n- **v1.1(2026-11-26)**:局本位重构。经验 PP 由「按手数」(每满 10 手 +2)改为**按局阶梯**;废除逐手表现分、K 权重带与狗运折扣,改为**每局六项技术指标 + EV 全下权益**合成;新增 VPIP/WTSD 折扣与 W$SD/PFR 加成因子;净盈亏降为展示列;暂定标记改为 <5 局;\n- **v1.0(旧,代码内编号 pnpp-2.0)**:逐手累加制——表现分 = K×max(0, EV 调整净 bb ÷ A)、每满 10 手 +2、狗运手 ×0.8。问题:分数差距被手数放大,且「赢得越多分越高」,技术指标不进分。",
    en: "**PNPP = weighted sum of your best 50 games (osu!-style PP)**: Each game first gets a **single-game PNPP** (= Experience PP + Skill PP). All games are **sorted from highest to lowest**, the **top 50** are taken, and the k-th highest is weighted by **0.95^(k-1)** and summed — **the top 10 carry the highest weight, decreasing thereafter** (1st 100%, 2nd 95%, 10th ≈63%, 50th ≈8%). **Games outside the top 50 do not count**: grinding more games no longer raises the score linearly; only a higher-scoring game can improve your total. Only games **with hand logs** count; each game is fully recalculated from logs after import, so results are deterministic and reproducible.\n\n> PNPP = Σ(k=1..min(50, games)) single-game PNPP_k × 0.95^(k-1)\n\n> single-game PNPP = Experience PP (per-game tiers) + Skill PP (GQ × discounts/bonuses)\n\n### Best-game weighting (osu! PP style)\n\n- Each game's score = its Experience PP + Skill PP; sorted descending; **the top 10 are the highest-weighted tier** (weights 100%→63%), games 11–50 continue declining (60%→8%);\n- Games beyond 50 are dropped; a new game only raises the total if it enters the top 50 (and may push out an older low score);\n- “View details” lists the date, score, weight and weighted contribution of selected games.\n\n### Experience PP (participation, per game)\n\n- Games 1–10: +15 each; 11–25: +10 each; 26+: +6 each — diminishing returns; attendance does not dominate the score;\n- v1.0 counted hands (+2 per 10 hands), which amplified differences in deep-stack long games; v1.1 switched to per-game tiers.\n\n### Per-game Skill PP (metric-driven, decoupled from volume/P&L)\n\nEach game combines six components into a 0–100 Skill score GQ (weights in parentheses), then applies discount/bonus factors; full scale is 60:\n\n- **VPIP discipline (20%)**: full marks in the 25–45% band, linear decay outside — **higher VPIP lowers this component**;\n- **Showdown win rate W$SD (20%)**: 30%→0, 60%→full marks; **higher showdown win rate scores higher**;\n- **EV decisions (20%)**: at each all-in moment, rebuild each side's equity from board + revealed cards (exact enumeration when possible, otherwise 300 seeded simulations); score the game's **average all-in equity** — rewards getting money in well, not results;\n- **Preflop aggression PFR (15%)**: full marks in the 12–26% band;\n- **Postflop aggression factor AF (15%)**: full marks in the 1.5–3.5 band;\n- **C-Bet rate (10%)**: full marks in the 35–65% band; no opportunity = neutral 0.5, no penalty.\n\nDiscount/bonus factors (multiplied onto the game's skill score):\n\n- **High VPIP discount**: above 50% VPIP, each +1% ×(1−0.012), min ×0.70;\n- **Showdown win bonus**: above 50% W$SD, each +1% ×(1+0.015), max ×1.25;\n- **Calling-station discount**: above 35% WTSD (calling everything to showdown), each +1% ×(1−0.012), min ×0.80;\n- **Preflop aggression bonus**: above 18% PFR, each +1% ×(1+0.012), max ×1.15.\n\nOther rules: skill score shrinks toward neutral 50 by hands (**prior 12 hands**) to prevent extreme scores from 5-hand samples; Net P/L (bb) does **not** enter skill score and is shown only as “Luck-adjusted bb/100” for reference.\n\n### Table fields\n\n- **Provisional**: fewer than 5 counted games shows a ? after the score; small samples are for reference only;\n- “View details” shows the two-term weighted breakdown (summable), **top-game weighting details** (date/score/weight/contribution), selected-game six-component/four-factor averages, and the six-axis ability radar;\n- Admin chip adjustments and ledger-only games without logs do not count.\n\n### Version Changelog\n\n- **v1.2 (2026-12-22)**: switched to **osu!-style best-game weighting** — no longer sums all games linearly; takes only the 50 highest-scoring games and weights by 0.95^(k-1); games outside the top 50 do not count;\n- **v1.1 (2026-11-26)**: per-game redesign. Experience PP changed from hand-based (+2 per 10 hands) to **per-game tiers**; removed per-hand performance score, K weighting band and luck discount; combined **six per-game skill metrics + EV all-in equity**; added VPIP/WTSD discounts and W$SD/PFR bonuses; Net P/L became display-only; provisional threshold changed to <5 games;\n- **v1.0 (legacy, internal id pnpp-2.0)**: hand-accumulation model — performance = K×max(0, EV-adjusted net bb ÷ A), +2 per 10 hands, lucky hands ×0.8. Issues: hand volume amplified score gaps and “winning more = higher score”; skill metrics were not included.",
    ja: "**PNPP = 過去最高の50対局の加重合計(osu! 式 PP)**:各対局はまず**1対局 PNPP**(= 経験 PP + 技術 PP)を算出します。全対局を**高得点順に並べ**、**上位50対局**を取り、k番目の対局に重み **0.95^(k-1)** を掛けて合計します——**上位10対局の重みが最も高く、以降は漸減**(1位 100%、2位 95%、10位 約63%、50位 約8%)。**50位外の対局は集計されません**:対局数を増やしても線形に加点されず、より高得点の対局だけが総合点を上げます。集計対象は**ハンドログのある**対局のみ;各対局は登録後にログから全量再計算され、結果は決定的で再現可能です。\n\n> PNPP = Σ(k=1..min(50, 対局数)) 1対局 PNPP_k × 0.95^(k-1)\n\n> 1対局 PNPP = 経験 PP(対局段階制) + 技術 PP(GQ × 割引/ボーナス)\n\n### 上位対局の加重(osu! PP 式)\n\n- 各対局の得点 = その対局の経験 PP + 技術 PP。得点降順に並べ、**上位10対局が最も重みの高い帯**(重み 100%→63%)、11〜50位はさらに減少(60%→8%);\n- 50対局を超える古い対局は対象外。新しい対局が上位50位に入った場合だけ総合点が上がります(古い低得点を追い出すこともあります);\n- 「詳細を見る」で採用対局の日付、得点、重み、加重寄与を確認できます。\n\n### 経験 PP(出場、対局単位)\n\n- 1〜10対局は各 +15、11〜25対局は各 +10、26対局目以降は各 +6——限界効用は逓減し、出場頻度が得点を支配しません;\n- v1.0 はハンド数制(10ハンドごとに +2)で、深スタックの長期対局の差がハンド数で拡大されていました。v1.1 から対局段階制に変更。\n\n### 1対局の技術 PP(指標駆動、ハンド数/損益と分離)\n\n1対局は6つの要素から0〜100の技術点 GQ(括弧内は重み)を合成し、割引/ボーナス係数を乗じます。満点尺度は60:\n\n- **入池規律 VPIP(20%)**:25〜45%の帯で満点、帯外は線形減点——**入池率が高いほどこの項目は低くなります**;\n- **ショーダウン勝率 W$SD(20%)**:30%→0点、60%→満点、**勝率が高いほど高得点**;\n- **EV 判断(20%)**:各オールイン時点でボード+公開カードから双方の権益を再構築(可能なら厳密列挙、組合せ過多なら300回のシード付きシミュレーション)。その対局の**オールイン時点平均権益**を加点——結果ではなく、お金を正しく入れられたかを見ます;\n- **プリフロップ攻撃 PFR(15%)**:12〜26%の帯で満点;\n- **ポストフロップ攻撃係数 AF(15%)**:1.5〜3.5の帯で満点;\n- **C-Bet 率(10%)**:35〜65%の帯で満点。機会なしは中立0.5で減点なし。\n\n割引/ボーナス係数(その対局の技術点に乗算):\n\n- **入池過多割引**:VPIP > 50% から +1%ごとに ×(1−0.012)、最低 ×0.70;\n- **ショーダウン勝率ボーナス**:W$SD > 50% から +1%ごとに ×(1+0.015)、最高 ×1.25;\n- **コールステーション割引**:WTSD > 35%(何でもショーダウンまでコール)から +1%ごとに ×(1−0.012)、最低 ×0.80;\n- **プリフロップ攻撃ボーナス**:PFR > 18% から +1%ごとに ×(1+0.012)、最高 ×1.15。\n\nその他:技術点はハンド数に応じて**中立50へ収縮**(事前12ハンド)し、5ハンドの短期間で極端な点になるのを防ぎます。純損益(bb)は技術点に**算入せず**、「運調整 bb/100」表示列のみ参考として残します。\n\n### 表の項目\n\n- **暫定**:集計対局数 < 5 のとき得点に ? を付けます。小標本は参考のみ;\n- 「詳細を見る」:加重得点の2項内訳(合算可能)、**上位対局の加重明細**(日付/対局得点/重み/寄与)、採用対局の6要素/4係数平均、能力6軸レーダー;\n- 管理者によるチップ調整や、ログのない台帳のみの対局は集計されません。\n\n### バージョン履歴\n\n- **v1.2(2026-12-22)**:**osu! 式の上位対局加重**に変更——全対局の線形累積をやめ、過去最高得点の50対局のみを 0.95^(k-1) で加重合計。50位外は集計外;\n- **v1.1(2026-11-26)**:対局単位に再設計。経験 PP を「ハンド数」(10ハンドごと +2)から**対局段階制**へ変更。ハンド別パフォーマンス、K 重み帯、運割引を廃止し、**毎対局6指標 + EV オールイン権益**で合成。VPIP/WTSD 割引と W$SD/PFR ボーナス、純損益は表示列のみ、暫定条件を <5対局に;\n- **v1.0(旧、コード内番号 pnpp-2.0)**:ハンド累積制——パフォーマンス = K×max(0, EV調整純bb ÷ A)、10ハンドごと +2、ラッキーハンド ×0.8。問題:ハンド数で得点差が拡大し、「勝つほど高得点」で技術指標が反映されない。",
  };

  async function loadRank() {
    let d;
    try {
      d = await api("/api/rank");
    } catch (e) {
      $("#rankTable").innerHTML =
        `<tr><td class="l pn-empty">加载失败: ${esc(e.message)}</td></tr>`;
      return;
    }
    const cfg = d.config || {};
    $("#rankMeta").textContent =
      `${cfg.name || "PNPP"} ${cfg.version || ""} · 最佳 ` +
      `${cfg.top_n || 50} 场加权(×${cfg.decay || 0.95}^k) · ` +
      `只统计有手牌日志的局 · 共 ${d.players.length} 人`;
    const medal = ["🥇", "🥈", "🥉"];
    $("#rankTable").innerHTML = d.players.length ? table(
      [["#", "l"], ["玩家", "l"], ["PNPP"], ["上分情况"],
       ["计分局数"], ["运气调整 bb/100"], ["状态", "l"], ["详情", "l"]],
      d.players.map((p, i) => {
        const prov = !!p.provisional;
        return [
          medal[i] || (i + 1),
          avatarHtml(p, 22) + esc(p.nick),
          `<b class="rk-score${prov ? " prov" : ""}">` +
            `${Math.round(p.score)}${prov ? "?" : ""}</b>`,
          gainCell(lastDayGain(p.history)),
          `${p.games_ranked ?? 0} 局`,
          num(p.adj_bb100, 1),
          prov
            ? `<span class="up-hint">暂定(&lt;${cfg.provisional_games || 5}局)</span>`
            : `<span class="up-hint">已确立</span>`,
          `<button class="btn text sm" data-rankdetail="${esc(p.identity)}"` +
            ` title="查看分数构成与能力多边形">查看详情</button>`,
        ];
      })) : `<tr><td class="l pn-empty">暂无 Rank 数据(需先抓取手牌日志)</td></tr>`;
    $("#rankDoc").innerHTML = md(pickDoc(RANK_DOC_I18N));
  }

  /* ---------------- Rank 详情:能力多边形(SVG)+ 分数分解 ---------------- */
  function radarSvg(axes) {
    const n = axes.length;
    if (!n) return "";
    const cx = 150, cy = 128, R = 84;
    const pt = (i, r) => {
      const a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    };
    const poly = (pts) => pts.map((p) =>
      p.map((v) => v.toFixed(1)).join(",")).join(" ");
    let g = "";
    [0.25, 0.5, 0.75, 1].forEach((f) => {
      g += `<polygon points="${poly(axes.map((_, i) => pt(i, R * f)))}" ` +
        `fill="none" stroke="var(--line)" stroke-width="1"/>`;
    });
    axes.forEach((_, i) => {
      const [x, y] = pt(i, R);
      g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" ` +
        `y2="${y.toFixed(1)}" stroke="var(--line)" stroke-width="1"/>`;
    });
    const dataPts = axes.map((a, i) =>
      pt(i, R * Math.max(0.045, (a.value || 0) / 100)));
    g += `<polygon points="${poly(dataPts)}" fill="var(--primary)" ` +
      `fill-opacity="0.22" stroke="var(--primary)" stroke-width="2" ` +
      `stroke-linejoin="round"/>`;
    dataPts.forEach((p) => {
      g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" ` +
        `r="3" fill="var(--primary)"/>`;
    });
    axes.forEach((a, i) => {
      const [x, y] = pt(i, R + 20);
      const anchor = Math.abs(x - cx) < 14 ? "middle" : (x > cx ? "start" : "end");
      g += `<text x="${x.toFixed(1)}" y="${(y - 1).toFixed(1)}" ` +
        `text-anchor="${anchor}" font-size="12" font-weight="700" ` +
        `fill="var(--ink)">${esc(a.name)}</text>`;
      g += `<text x="${x.toFixed(1)}" y="${(y + 12).toFixed(1)}" ` +
        `text-anchor="${anchor}" font-size="10.5" ` +
        `fill="var(--ink-2)">${Math.round(a.value || 0)}</text>`;
    });
    return `<svg class="rd-radar" viewBox="0 0 300 262" role="img" ` +
      `aria-label="能力多边形图">${g}</svg>`;
  }

  const _sgn = (v) => v == null ? "-"
    : `<span class="${v > 0 ? "trend-up" : v < 0 ? "trend-down" : ""}">` +
      `${v > 0 ? "+" : ""}${num(v, 1)}</span>`;

  /* 最近一日的上分:rank_history 中最新有数据日的分数增量;无则 null */
  function lastDayGain(hist) {
    if (!hist || !hist.length) return null;
    const byDate = {};
    hist.forEach(([dte, sc]) => { byDate[dte] = sc; });  /* 同日取末局 */
    const dates = Object.keys(byDate).sort();
    const last = dates[dates.length - 1];
    const prev = dates.length > 1 ? byDate[dates[dates.length - 2]] : 0;
    return { date: last, gain: (byDate[last] || 0) - prev };
  }

  /* 上分单元格:绿色上三角+分值;无上分显示灰色 - */
  function gainCell(g) {
    if (!g || !(g.gain > 0.05)) return `<span class="trend-flat">-</span>`;
    return `<span class="tri-up"></span>` +
      `<span class="trend-up" title="${esc(g.date)} 上分">` +
      `${num(g.gain, 0)}</span>`;
  }

  /* 本局榜单 PNPP 单元格:总分 (绿三角+本局涨幅) */
  function pnppCell(s) {
    if (s.pnpp == null) return `<span class="trend-flat">-</span>`;
    const gain = (s.pnpp_gain || 0) > 0.05
      ? `<span class="tri-up"></span><span class="trend-up">+` +
        `${num(s.pnpp_gain, 0)}</span>`
      : `<span class="trend-flat">-</span>`;
    return `${Math.round(s.pnpp)} (${gain})`;
  }

  async function openRankDetail(ident) {
    if (!ident) return;
    $("#rankDetailMask").hidden = false;
    $("#rdName").textContent = "加载中…";
    $("#rdAvatar").innerHTML = "";
    $("#rdScoreLine").innerHTML = "";
    $("#rdBody").innerHTML = `<div class="spinner"></div>`;
    let d;
    try {
      d = await api("/api/rank/" + encodeURIComponent(ident));
    } catch (e) {
      $("#rankDetailMask").hidden = true;
      toast("加载 Rank 详情失败: " + e.message, "err");
      return;
    }
    $("#rdAvatar").innerHTML = avatarHtml(d, 56);
    $("#rdName").textContent = d.nick || ident;
    const t = d.trend || 0;
    const trendHtml = t > 0.5 ? `<span class="trend-up">↑ ${num(t, 1)}</span>`
      : t < -0.5 ? `<span class="trend-down">↓ ${num(Math.abs(t), 1)}</span>`
        : `<span class="trend-flat">—</span>`;
    $("#rdScoreLine").innerHTML =
      `<b class="rk-score big">${Math.round(d.score)}</b> PNPP` +
      (d.provisional ? `<span class="up-hint">(暂定分)</span>` : "") +
      ` · 近5局得分 ${trendHtml}`;
    const b = d.breakdown || {};
    const c = d.comp || {};
    const cfg = d.config || {};
    const W = cfg.weights || {};
    const pct = (v) => v == null ? "-" : `${Math.round(v * 100)}/100`;
    const tiers = (cfg.exp_tiers || []).map(([at, p], i, arr) => {
      const hi = arr[i + 1] ? arr[i + 1][0] : null;
      return `第 ${at + 1}~${hi || "∞"} 局 +${p}/局`;
    }).join("、");
    /* 最佳场次加权明细:展示前 10 场,其余场次给加权合计 */
    const tg = d.top_games || [];
    const TOP_SHOW = 10;
    const topRows = tg.slice(0, TOP_SHOW).map((g) =>
      `<tr><td class="l">${g.rank}</td>` +
      `<td class="l">${esc(g.date || "")}</td>` +
      `<td>${num(g.gain, 1)}</td><td>×${num(g.weight, 3)}</td>` +
      `<td><b>${num(g.contrib, 1)}</b></td></tr>`).join("");
    const rest = tg.slice(TOP_SHOW);
    const restSum = rest.reduce((s, g) => s + (g.contrib || 0), 0);
    const restNote = rest.length
      ? `<p class="up-hint">第 ${TOP_SHOW + 1}~${tg.length} 场加权合计 ` +
        `${num(restSum, 1)}(已计入总分)</p>`
      : "";
    const compRows = [
      ["入池纪律 VPIP", "vpip"], ["摊牌胜率 W$SD", "wsd"],
      ["EV 决策(全下时刻权益)", "ev"], ["翻前攻击 PFR", "pfr"],
      ["翻后攻击系数 AF", "af"], ["C-Bet 率", "cbet"],
    ].map(([label, k]) =>
      `<tr><td class="l">${label} · 权重
        ${Math.round((W[k] || 0) * 100)}%</td><td>${pct(c[k])}</td></tr>`)
      .join("");
    $("#rdBody").innerHTML = `
      <div class="rd-grid fade-in">
        <div class="rd-radar-wrap">${radarSvg(d.axes || [])}</div>
        <div>
          <div class="pi-sec rd-sec-first">
            <h3>分数构成(最佳 ${b.top_n || 50} 场加权,两项可加和)</h3>
            <table class="rd-tbl">
              <tr><td class="l">加权经验 PP(单场:${tiers})</td>
                <td>${_sgn(b.exp_pp)}</td></tr>
              <tr><td class="l">加权技术 PP(单场 GQ×折扣/加成,按权重求和)</td>
                <td>${_sgn(b.tech_pp)}</td></tr>
              <tr class="rd-total"><td class="l">当前 PNPP
                (入选 ${b.counted ?? 0}/${b.games ?? 0} 场)</td>
                <td><b>${Math.round(b.score || d.score)}</b></td></tr>
            </table>
          </div>
          <div class="pi-sec">
            <h3>入选场次均值 · 六组件(0~100)</h3>
            <table class="rd-tbl">${compRows}
              <tr class="rd-total"><td class="l">入选场次均值技术分 GQ</td>
                <td>${num(c.gq, 1)}/100</td></tr>
            </table>
          </div>
          <div class="pi-sec">
            <h3>入选场次均值 · 折扣/加成因子</h3>
            <table class="rd-tbl">
              <tr><td class="l">入池过高折扣(VPIP&gt;50%)</td>
                <td>×${num(c.loose, 3)}</td></tr>
              <tr><td class="l">跟注站折扣(WTSD&gt;35%)</td>
                <td>×${num(c.station, 3)}</td></tr>
              <tr><td class="l">摊牌胜率加成(W$SD&gt;50%)</td>
                <td>×${num(c.sdwin, 3)}</td></tr>
              <tr><td class="l">翻前攻击加成(PFR&gt;18%)</td>
                <td>×${num(c.aggr, 3)}</td></tr>
              <tr><td class="l">全下时刻平均权益(EV 决策原始数据)</td>
                <td>${c.ai_eq == null ? "-"
                  : `${num(c.ai_eq, 1)}%(${c.ai_n || 0} 次)`}</td></tr>
              <tr><td class="l">单局满标尺度 / 小样本收缩先验</td>
                <td>${num(cfg.game_pts, 0)} 分 / ${num(cfg.shrink_h, 0)} 手</td></tr>
            </table>
          </div>
        </div>
      </div>
      <div class="pi-sec fade-in">
        <h3>最佳场次加权明细(第 k 场 × ${num(b.decay || 0.95, 2)}^(k-1))</h3>
        ${tg.length ? `<div class="tbl-wrap"><table class="rd-tbl rd-top">
          <thead><tr><th class="l">#</th><th class="l">日期</th>
            <th>单场 PNPP</th><th>权重</th><th>加权贡献</th></tr></thead>
          <tbody>${topRows}</tbody></table></div>${restNote}`
          : `<p class="up-empty">暂无可计入的对局</p>`}
      </div>
      <div class="pi-sec fade-in">
        <h3>能力六维(0~100,全部由库内数据客观计算)</h3>
        <ul class="rd-axes">${(d.axes || []).map((a) =>
          `<li><b>${esc(a.name)}</b> ${Math.round(a.value || 0)}` +
          (a.detail ? ` <span class="up-hint">${esc(a.detail)}</span>` : "") +
          `</li>`).join("")}</ul>
      </div>`;
  }

  function closeRankDetail() { $("#rankDetailMask").hidden = true; }

  /* ---------------------------------------------------------------- */
  /* 今日位次:按最近统计日净盈亏大小分配座次 1~N;点击玩家名屏蔽/恢复,   */
  /* 其余玩家保持原大小顺序从 1 重新编号;屏蔽名单按统计日存 localStorage */
  /* ---------------------------------------------------------------- */
  let SEATS = null;

  const seatsKey = (date) => "pn_seats_hidden_" + date;
  function seatsHidden(date) {
    try {
      return new Set(JSON.parse(localStorage.getItem(seatsKey(date)) || "[]"));
    } catch (e) { return new Set(); }
  }
  function setSeatsHidden(date, set) {
    try {
      localStorage.setItem(seatsKey(date), JSON.stringify([...set]));
    } catch (e) { /* noop */ }
  }

  async function openSeats() {
    $("#seatsMask").hidden = false;
    $("#seatsSub").textContent = "加载中…";
    $("#seatsList").innerHTML = `<div class="spinner"></div>`;
    try {
      SEATS = await api("/api/seats");
    } catch (e) {
      $("#seatsMask").hidden = true;
      toast("加载今日位次失败: " + e.message, "err");
      return;
    }
    $("#seatsSub").textContent = SEATS.date
      ? `按 ${SEATS.date} 净盈亏大小分配座次(1~${SEATS.players.length});` +
        `点击玩家名屏蔽/取消屏蔽,其余按原顺序从 1 重新编号`
      : "暂无统计日数据";
    renderSeats();
  }

  function renderSeats() {
    if (!SEATS || !SEATS.date) {
      if (SEATS) $("#seatsList").innerHTML =
        `<div class="up-hint">暂无统计日数据</div>`;
      return;
    }
    const date = SEATS.date;
    const hidden = seatsHidden(date);
    let n = 0;
    $("#seatsList").innerHTML = SEATS.players.map((p) => {
      const off = hidden.has(p.identity);
      const num = off ? "-" : (++n);
      const net = p.net == null
        ? `<span class="up-hint">当日无记录</span>`
        : signed(p.net);
      return `<div class="seat-row${off ? " off" : ""}">` +
        `<span class="seat-num">${num}</span>` +
        `<button class="seat-name" data-seat="${esc(p.identity)}" ` +
        `title="${off ? "取消屏蔽" : "屏蔽该玩家并重新编号"}">` +
        `${avatarHtml(p, 22)}${esc(p.nick)}</button>` +
        `<span class="seat-net">${net}</span></div>`;
    }).join("");
    $("#seatsList").querySelectorAll("[data-seat]").forEach((b) =>
      b.addEventListener("click", () => {
        const s = seatsHidden(date);
        const id = b.dataset.seat;
        if (s.has(id)) s.delete(id); else s.add(id);
        setSeatsHidden(date, s);
        renderSeats();
      }));
  }

  function closeSeats() { $("#seatsMask").hidden = true; }

  async function loadTrend() {
    const rows = await api("/api/trend/all");
    C.line($("#trendChart"), {
      /* category 序数轴:无对局的空窗期直接跳过,刻度仍显示真实日期;
       * 窄屏时图例自动排到图下方,不遮挡曲线 */
      xType: "category", xLabel: "对局日期", yLabel: "累计净盈亏",
      height: window.innerWidth < 768 ? 320 : 460,
      dash: false, points: false,
      series: rows.map((r) => ({
        id: r.identity, name: r.nick, points: r.points })),
    });
    await loadDayChart();
    PLAYERS = PLAYERS || await api("/api/players");
    $("#careerTable").innerHTML = table(
      [["#", "l"], ["玩家", "l"], ["场次"], ["手数"], ["总买入"], ["净盈亏"],
       ["bb/100"], ["VPIP%"], ["PFR%"], ["当前形象", "l"], ["建议(首条)", "l"]],
      PLAYERS.map((p, i) => [i + 1,
        avatarHtml(p, 22) + esc(p.nick),
        p.games, p.hands,
        num(p.buyin, 0), signed(p.net_ledger), num(p.bb100),
        pct(p.vpip_pct), pct(p.pfr_pct),
        `<span class="img-badge">${esc(p.last_image || p.image || "-")}</span>`,
        esc(p.advice[0] || "-")]));
  }

  function bindExportButtons() {
    document.querySelectorAll("[data-export]").forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = "1";
      b.addEventListener("click", () => {
        const host = document.getElementById(b.dataset.export);
        const name = (b.dataset.name || "chart") + "_" +
          new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
        if (!C.exportPNG(host, name + ".png")) {
          toast("该图表暂无数据可导出", "err");
        }
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* GTO 页签(lib/gto.js 挂载,首次进入时构建;纯前端,无需请求)       */
  /* ---------------------------------------------------------------- */
  function mountGto() {
    const box = $("#tab-gto");
    if (!box || box.dataset.done || !window.PNGto) return;
    box.dataset.done = "1";
    window.PNGto.mount(box, { md: md });
  }

  /* ---------------------------------------------------------------- */
  /* Changelog 页签(静态文档,lib/changelog.js,首次进入时渲染)        */
  /* ---------------------------------------------------------------- */
  function renderChangelog() {
    const box = $("#changelogBody");
    if (!box || box.dataset.done) return;
    box.dataset.done = "1";
    box.innerHTML = md(pickDoc(window.PN_CHANGELOG_MD));
  }

  function inline(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  }

  function md(src) {
    const lines = src.split("\n");
    const out = [];
    let inTable = false, inList = false, inQuote = false;
    const closeAll = () => {
      if (inTable) { out.push("</table>"); inTable = false; }
      if (inList) { out.push("</ul>"); inList = false; }
      if (inQuote) { out.push("</blockquote>"); inQuote = false; }
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-")) continue;
      if (line.startsWith("|")) {
        if (!inTable) { closeAll(); out.push("<table>"); inTable = true; }
        const cells = line.replace(/^\||\|$/g, "").split("|")
          .map((c) => c.replace(/\\\|/g, "|"));
        const tag = out[out.length - 1] === "<table>" ? "th" : "td";
        out.push("<tr>" + cells.map((c) =>
          `<${tag} class="l">${inline(c.trim())}</${tag}>`).join("") + "</tr>");
        continue;
      }
      closeAll();
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
      if (/^[-*]\s+/.test(line)) {
        if (!inList) { out.push("<ul>"); inList = true; }
        out.push("<li>" + inline(line.replace(/^[-*]\s+/, "")) + "</li>");
        continue;
      }
      if (line.startsWith(">")) {
        if (!inQuote) { out.push("<blockquote>"); inQuote = true; }
        out.push("<p>" + inline(line.replace(/^>\s?/, "")) + "</p>");
        continue;
      }
      if (!line.trim()) continue;
      if (/^!\[/.test(line)) continue;
      out.push("<p>" + inline(line) + "</p>");
    }
    closeAll();
    return out.join("\n");
  }

  /* ---------------------------------------------------------------- */
  /* 帮助中心(静态文档,lib/helpdoc.js,首次进入页签时渲染)          */
  /* ---------------------------------------------------------------- */
  function renderHelp() {
    const box = $("#helpBody");
    if (box.dataset.done) return;
    box.innerHTML = md(pickDoc(window.PN_HELP_MD));
    box.dataset.done = "1";
  }

  /* ---------------------------------------------------------------- */
  /* AI 复盘(Claude,每局仅一次;仅管理员可发起)                      */
  /* ---------------------------------------------------------------- */
  function aiTabActive() {
    return document.querySelector('.tab[data-tab="aireview"]')
      .classList.contains("active");
  }

  function applyAiState(status) {
    LAST_AI_STATUS = status;
    syncAdminUi();
    const btn = $("#aiReviewBtn");
    if (status === "done") {
      btn.disabled = true;
      btn.textContent = "✓ 已 AI 分析";
      btn.title = "该局已进行过 AI 分析(每局仅限一次)";
    } else if (status === "running") {
      btn.disabled = true;
      btn.textContent = "AI 分析中…";
      btn.title = "Claude 正在逐手复盘本局";
    } else if (status === "failed") {
      btn.disabled = false;
      btn.textContent = "AI 分析失败,重试";
      btn.title = "上次 AI 分析未产出结果,可重试";
    } else {
      btn.disabled = false;
      btn.textContent = "✨ AI 分析";
      btn.title = "调用 Claude AI 逐手复盘本局(仅管理员;" +
        "每局仅可分析一次,发起后即锁定)";
    }
  }

  function startAiPoll() {
    if (AI_TIMER) return;
    AI_TIMER = setInterval(async () => {
      let st;
      try {
        st = await api("/api/ai_review/" + encodeURIComponent(GID));
      } catch (e) { return; }
      if (st.status === "running") return;
      clearInterval(AI_TIMER);
      AI_TIMER = null;
      applyAiState(st.status);
      if (aiTabActive()) await loadAiReview();
    }, 3000);
  }

  async function refreshAiState() {
    if (!GID) { applyAiState("none"); $("#aiReviewBtn").disabled = true; return; }
    let st = { status: "none" };
    try {
      st = await api("/api/ai_review/" + encodeURIComponent(GID));
    } catch (e) { /* 服务异常时保持可点,点击时会再报错 */ }
    applyAiState(st.status);
    if (st.status === "running") startAiPoll();
  }

  /* 管理员重新生成:覆盖旧复盘(用于修复截断/结构不全的历史结果) */
  async function rerunAiReview() {
    if (!GID) return;
    if (!await ensureLogin()) return;
    if (!IS_ADMIN) { toast("重新生成 AI 复盘仅限管理员", "err"); return; }
    if (!await confirmDlg("重新生成 AI 复盘",
      "将覆盖该局现有 AI 复盘内容,确定继续?", "重新生成", true)) return;
    $("#aiRerunBtn").disabled = true;
    try {
      await api("/api/ai_review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: GID, force: true }),
      });
    } catch (e) {
      const pill = $("#jobPill");
      pill.hidden = false;
      pill.className = "pill err";
      pill.textContent = "AI 重新生成: " + e.message;
    }
    applyAiState("running");
    startAiPoll();
    await loadAiReview();
  }

  async function runAiReview() {
    if (!GID) return;
    if (!await ensureLogin()) return;
    const btn = $("#aiReviewBtn");
    btn.disabled = true;                 // 本地立即锁定
    btn.textContent = "AI 分析中…";
    try {
      await api("/api/ai_review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: GID }),
      });
    } catch (e) {
      const pill = $("#jobPill");
      pill.hidden = false;
      pill.className = "pill err";
      pill.textContent = "AI 分析: " + e.message;
    }
    await refreshAiState();              // 服务端全局状态为准(409=已点过)
    startAiPoll();
    if (aiTabActive()) await loadAiReview();
  }

  async function loadAiReview() {
    const meta = $("#aiReviewMeta"), adv = $("#aiAdvice"),
      box = $("#aiReviewBody");
    if (!GID) {
      meta.innerHTML = ""; adv.innerHTML = "";
      applyAiState("none");
      box.innerHTML = `<div class="pn-empty">未选择对局</div>`;
      return;
    }
    let st;
    try {
      st = await api("/api/ai_review/" + encodeURIComponent(GID));
    } catch (e) {
      meta.innerHTML = ""; adv.innerHTML = "";
      box.innerHTML =
        `<div class="pn-empty">AI 复盘状态获取失败: ${esc(e.message)}</div>`;
      return;
    }
    /* 仅管理员在已有成稿时显示「重新生成」 */
    applyAiState(st.status);
    $("#aiRerunBtn").disabled = false;
    if (st.status === "none") {
      meta.innerHTML = ""; adv.innerHTML = "";
      box.innerHTML = `<div class="pn-empty">本局尚未进行 AI 分析。` +
        `管理员可点顶栏「✨ AI 分析」发起(每局仅限一次,发起后即锁定)</div>`;
    } else if (st.status === "running") {
      meta.innerHTML = `<span class="pill run">AI 分析进行中…</span>` +
        `<span class="pill">发起于 ${esc(st.requested_at || "")}</span>`;
      adv.innerHTML = "";
      box.innerHTML = `<div class="pn-empty">Claude 正在逐手复盘本局,` +
        `通常需要 1~3 分钟,完成后自动显示</div>`;
      startAiPoll();
    } else if (st.status === "failed") {
      meta.innerHTML =
        `<span class="pill err">AI 分析失败</span>` +
        `<span class="pill">${esc(st.error || "未知错误")}</span>`;
      adv.innerHTML = "";
      box.innerHTML = `<div class="pn-empty">管理员可点击顶栏` +
        `「AI 分析失败,重试」再次尝试</div>`;
    } else {
      meta.innerHTML =
        `<span class="pill ok">✓ AI 复盘完成</span>` +
        `<span class="pill">模型 ${esc(st.model || "?")}</span>` +
        `<span class="pill">生成于 ${esc(st.finished_at || "")}</span>`;
      const advice = st.advice || {};
      const nicks = Object.keys(advice);
      adv.innerHTML = nicks.length
        ? `<h2>每人针对性建议</h2><div class="ai-grid">` +
          nicks.map((nick) =>
            `<div class="ai-card"><h3>${esc(nick)}</h3>` +
            `<ul class="advice">${advice[nick]
              .map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`)
            .join("") + `</div>`
        : "";
      box.innerHTML = md(st.markdown || "");
    }
  }

  /* ---------------------------------------------------------------- */
  async function loadAll() {
    await refreshGameSelect();
    await loadGame();
    PLAYERS = null;
    await loadPlayersTab();
    await loadTrend();
    bindExportButtons();
    await refreshAiState();
    if (aiTabActive()) await loadAiReview();
    if (document.querySelector('.tab[data-tab="rank"]').classList
      .contains("active")) await loadRank();
    REPLAYER_HAND = 0; REPLAYER_HAND_ID = "";
    syncReplayer();
  }

  /* 重绘当前页签的图表(视口变化 / 主题切换后调用) */
  async function redrawActiveTab() {
    const active = document.querySelector(".tab.active");
    if (!active) return;
    const tab = active.dataset.tab;
    try {
      if (tab === "game") await loadGame();
      else if (tab === "trend") await loadTrend();
      else if (tab === "players" && CURRENT_PLAYER) {
        await selectPlayer(CURRENT_PLAYER);
      }
    } catch (e) { /* 重绘失败不打扰用户 */ }
  }

  /* 视口变化(旋转/分屏/桌面缩放)后按新宽度重绘 */
  let RESIZE_T = null;
  function onResize() {
    measureTopH();          /* 换行/换布局后标题行高度会变,随时重新补偿 */
    clearTimeout(RESIZE_T);
    RESIZE_T = setTimeout(redrawActiveTab, 220);
  }

  function init() {
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    measureTopH();
    window.addEventListener("load", measureTopH);   /* logo/字体加载后再测一次 */
    initRipple();
    paintTheme();

    /* 布局:恢复已保存的上下/左右偏好;绑定设置开关与侧栏收起按钮 */
    applyLayout(layoutPref(), collapsePref(), false);
    $("#layoutSwitch").addEventListener("click", toggleLayout);
    $("#sideToggle").addEventListener("click", toggleSideCollapse);

    /* 吸顶收窄:滚动时收起顶栏标题行(浏览器恢复滚动位置的首屏也同步) */
    window.addEventListener("scroll", syncCondense, { passive: true });
    syncCondense();

    document.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", async () => {
        closeUserPanel();   /* 个人信息页打开时(左右布局),点页签先返回看板 */
        /* 窄屏左右布局:侧边栏浮在内容上方,选完页签自动收起露出正文 */
        if (document.documentElement.dataset.layout === "side"
            && document.documentElement.dataset.side !== "collapsed"
            && isMobile()) {
          applyLayout("side", true);
        }
        document.querySelectorAll(".tab").forEach((x) =>
          x.classList.remove("active"));
        document.querySelectorAll(".pane").forEach((x) =>
          x.classList.remove("active"));
        t.classList.add("active");
        $("#tab-" + t.dataset.tab).classList.add("active");
        /* GTO 热力图需要更宽画布:放宽主容器(其余页签保持 1280) */
        document.body.classList.toggle("gto-wide", t.dataset.tab === "gto");
        syncCondense();     /* Replayer 页签锁定收窄态,其余按滚动位置 */
        if (t.dataset.tab === "aireview") await loadAiReview();
        if (t.dataset.tab === "trend") await loadTrend();
        if (t.dataset.tab === "players") await loadPlayersTab();
        if (t.dataset.tab === "rank") await loadRank();
        if (t.dataset.tab === "replayer") syncReplayer();
        if (t.dataset.tab === "gto") mountGto();
        if (t.dataset.tab === "changelog") renderChangelog();
        if (t.dataset.tab === "help") renderHelp();
        bindExportButtons();
      }));

    /* 主题切换 + 全站共享语言切换 */
    $("#themeBtn").addEventListener("click", toggleTheme);
    const langSels = [$("#langSelect"), $("#langSelect2")].filter(Boolean);
    langSels.forEach((sel) => {
      if (window.I18N) sel.value = I18N.lang;
      sel.addEventListener("change", () => {
        if (window.I18N) I18N.set(sel.value);
      });
    });

    /* 今日位次模态框 */
    $("#seatsBtn").addEventListener("click", openSeats);
    $("#seatsClose").addEventListener("click", closeSeats);
    $("#seatsReset").addEventListener("click", () => {
      if (SEATS && SEATS.date) setSeatsHidden(SEATS.date, new Set());
      renderSeats();
    });

    /* 用户菜单(头像下拉:个人信息/设置/登出)+ 抽屉面板 */
    $("#avatarBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleUserDropdown();
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#userMenu")) closeUserDropdown();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      /* 弹层按层级依次关闭:头像编辑器 > 确认框 > 改密框 > 玩家名片 > 下拉/页面 */
      if (!$("#avatarEditMask").hidden) { closeAvatarEditor(); return; }
      if (!$("#confirmMask").hidden) { closeConfirm(false); return; }
      if (!$("#setPassMask").hidden) { $("#setPassMask").hidden = true; return; }
      if (!$("#rankDetailMask").hidden) { closeRankDetail(); return; }
      if (!$("#playerInfoMask").hidden) { closePlayerInfo(); return; }
      closeUserDropdown(); closeUserPanel(); closeSettings();
    });
    $("#udProfile").addEventListener("click", () => {
      closeUserDropdown(); openUserPanel();
    });
    $("#udSettings").addEventListener("click", () => {
      closeUserDropdown(); openSettings();
    });
    $("#udLogout").addEventListener("click", () => {
      closeUserDropdown(); doLogout();
    });
    $("#upBack").addEventListener("click", closeUserPanel);
    $("#setClose").addEventListener("click", closeSettings);
    $("#settingsMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeSettings();
    });
    /* 设置面板里触发操作后收起抽屉,让顶栏任务进度胶囊可见 */
    ["analyzeBtn", "fetchLogsBtn", "uploadLedgerBtn", "uploadLogsBtn"]
      .forEach((id) => $("#" + id).addEventListener("click", closeSettings));

    /* 个人信息页:头像(选文件→裁剪编辑器)/ 调整裁剪 / 签名 */
    $("#upAvatarBtn").addEventListener("click", () =>
      $("#upAvatarFile").click());
    $("#upAvatarFile").addEventListener("change", () => {
      const f = $("#upAvatarFile").files[0];
      $("#upAvatarFile").value = "";
      if (f) openAvatarEditor(f);
    });
    $("#upAvatarAdj").addEventListener("click", () => openAvatarEditor(null));
    $("#upSigSave").addEventListener("click", async () => {
      const fd = new FormData();
      fd.append("signature", $("#upSig").value);
      await saveProfile(fd, "签名已保存", $("#upSigSave"));
    });

    /* 头像裁剪编辑器:滑杆/滚轮缩放,按住拖动 */
    const avVp = $("#avViewport");
    avVp.addEventListener("pointerdown", (e) => {
      AV_EDIT.dragging = true;
      AV_EDIT.sx = e.clientX; AV_EDIT.sy = e.clientY;
      avVp.classList.add("dragging");
      avVp.setPointerCapture(e.pointerId);
    });
    avVp.addEventListener("pointermove", (e) => {
      if (!AV_EDIT.dragging) return;
      const w = avVp.clientWidth || 260;
      const m = 50 * AV_EDIT.zoom;      /* 放大越多,可平移范围越大 */
      AV_EDIT.dx = clamp(AV_EDIT.dx + (e.clientX - AV_EDIT.sx) / w * 100,
        -m, m);
      AV_EDIT.dy = clamp(AV_EDIT.dy + (e.clientY - AV_EDIT.sy) / w * 100,
        -m, m);
      AV_EDIT.sx = e.clientX; AV_EDIT.sy = e.clientY;
      paintAvEdit();
    });
    const avEndDrag = () => {
      AV_EDIT.dragging = false;
      avVp.classList.remove("dragging");
    };
    avVp.addEventListener("pointerup", avEndDrag);
    avVp.addEventListener("pointercancel", avEndDrag);
    avVp.addEventListener("wheel", (e) => {
      e.preventDefault();
      AV_EDIT.zoom = clamp(AV_EDIT.zoom * (e.deltaY < 0 ? 1.08 : 0.926), 1, 6);
      $("#avZoom").value = Math.round(AV_EDIT.zoom * 100);
      paintAvEdit();
    }, { passive: false });
    $("#avZoom").addEventListener("input", () => {
      AV_EDIT.zoom = clamp(Number($("#avZoom").value) / 100, 1, 6);
      paintAvEdit();
    });
    $("#avReset").addEventListener("click", () => {
      AV_EDIT.zoom = 1; AV_EDIT.dx = 0; AV_EDIT.dy = 0;
      $("#avZoom").value = 100;
      paintAvEdit();
    });
    $("#avEditCancel").addEventListener("click", closeAvatarEditor);
    $("#avatarEditMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeAvatarEditor();
    });
    $("#avEditSave").addEventListener("click", async () => {
      const fd = new FormData();
      if (AV_EDIT.file) fd.append("file", AV_EDIT.file);
      fd.append("avatar_crop", JSON.stringify({
        zoom: +AV_EDIT.zoom.toFixed(3),
        dx: +AV_EDIT.dx.toFixed(1), dy: +AV_EDIT.dy.toFixed(1) }));
      await saveProfile(fd, "头像已更新", $("#avEditSave"));
      closeAvatarEditor();
    });

    /* 通用确认对话框 */
    $("#confirmOk").addEventListener("click", () => closeConfirm(true));
    $("#confirmCancel").addEventListener("click", () => closeConfirm(false));
    $("#confirmMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeConfirm(false);
    });

    /* 玩家档案页 →「查看个人信息」modal */
    document.addEventListener("click", (e) => {
      if (e.target.closest("#piOpenBtn")) openPlayerInfo(CURRENT_PLAYER);
    });
    $("#piClose").addEventListener("click", closePlayerInfo);
    $("#playerInfoMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closePlayerInfo();
    });

    /* 密码:自助修改 + 管理员改密/重置(用户表行内按钮,事件委托) */
    $("#upPassSave").addEventListener("click", submitChangePassword);
    document.addEventListener("click", (e) => {
      const sp = e.target.closest("button[data-setpass]");
      if (sp) { openSetPass(sp.dataset.setpass); return; }
      const rp = e.target.closest("button[data-resetpass]");
      if (rp) resetPassFlow(rp.dataset.resetpass);
    });
    $("#spOk").addEventListener("click", submitSetPass);
    $("#spCancel").addEventListener("click", () => {
      $("#setPassMask").hidden = true;
    });
    $("#setPassMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) $("#setPassMask").hidden = true;
    });
    $("#spNewPass").addEventListener("keydown", (e) => {
      if (e.key === "Enter") submitSetPass();
    });

    /* 密码框「眼睛」:显示/隐藏明文,便于核对输入(登录/改密/改玩家密码通用) */
    document.addEventListener("click", (e) => {
      const b = e.target.closest(".pass-eye");
      if (!b) return;
      const inp = document.getElementById(b.dataset.eye);
      if (!inp) return;
      const show = inp.type === "password";
      const label = show ? "隐藏密码" : "显示密码";
      inp.type = show ? "text" : "password";
      b.textContent = show ? "🙈" : "👁";
      b.title = label;
      b.setAttribute("aria-label", label);
      inp.focus();          /* 保持焦点,核对后可继续输入 */
    });

    /* 管理员:用户管理 + 清空当日数据 */
    $("#upAddUser").addEventListener("click", async () => {
      const username = $("#upNewUser").value.trim();
      if (!username) { toast("请输入用户名", "err"); return; }
      const body = { username: username, role: $("#upNewRole").value };
      const p = $("#upNewUserPass").value;
      if (p) body.password = p;
      const btn = $("#upAddUser");
      btn.disabled = true;
      try {
        await api("/api/users", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        $("#upNewUser").value = "";
        $("#upNewUserPass").value = "";
        toast(`已添加用户「${username}」` + (p ? "" : ",初始密码为预置密码"));
        loadUsersTable();
      } catch (e) { toast(e.message, "err"); }
      btn.disabled = false;
    });
    document.addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-deluser]");
      if (!b) return;
      const name = b.dataset.deluser;
      if (!await confirmDlg("删除用户",
        `删除用户「${name}」?删除后该账号将无法登录。`, "删除", true)) return;
      try {
        await api("/api/users/delete", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: name }),
        });
        toast(`已删除用户「${name}」`);
        loadUsersTable();
      } catch (err) { toast(err.message, "err"); }
    });
    $("#upClearBtn").addEventListener("click", async () => {
      const date = $("#upClearDate").value;
      const conf = $("#upClearConfirm").value.trim();
      if (!date) { toast("请选择要清空的日期", "err"); return; }
      if (conf !== date) {
        toast("请在确认框原样输入日期:" + date, "err"); return;
      }
      if (!await confirmDlg("清空当日数据",
        `将删除 ${date} 的全部对局(含缓存、ledger、复盘文件),` +
        `并重算生涯与当日统计。此操作不可恢复!`, "清空", true)) return;
      const btn = $("#upClearBtn");
      btn.disabled = true;
      try {
        const d = await api("/api/clear_day", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: date, confirm: conf }),
        });
        toast(`已清空 ${d.date} 的 ${d.deleted_games} 局数据`);
        $("#upClearConfirm").value = "";
        await loadAll();       /* 刷新对局列表与各页签数据 */
      } catch (e) { toast(e.message, "err"); }
      btn.disabled = false;
    });
    /* 手动上传 ledger CSV / Full Log(双模式复用同一对话框) */
    $("#uploadLedgerBtn").addEventListener("click", () => openUpload("ledger"));
    $("#uploadLogsBtn").addEventListener("click", () => openUpload("logs"));
    $("#uploadOk").addEventListener("click", submitUpload);
    $("#uploadCancel").addEventListener("click", closeUpload);
    $("#uploadMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeUpload();
    });
    /* 文件名含 ledger_<gid>.csv 或 pgl… 时自动填 gid */
    $("#uploadFile").addEventListener("change", () => {
      const name = ($("#uploadFile").value || "").replace(/\\/g, "/")
        .split("/").pop() || "";
      const m = /^ledger_(.+)\.csv$/i.exec(name)
        || /(pgl[A-Za-z0-9_\-]{6,})/.exec(name);
      if (m && !$("#uploadGid").value) $("#uploadGid").value = m[1];
    });
    $("#aiRerunBtn").addEventListener("click", rerunAiReview);

    $("#analyzeBtn").addEventListener("click", runAnalyze);
    $("#fetchLogsBtn").addEventListener("click", runFetchLogs);
    $("#aiReviewBtn").addEventListener("click", runAiReview);
    $("#gidChip").addEventListener("click", openPokerGame);
    $("#gidChip").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPokerGame();
      }
    });

    /* 表格内「▶ 回放」按钮(动态渲染,用事件委托):跳到对应手 */
    document.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-hand]");
      if (b) gotoHand(Number(b.dataset.hand), b.dataset.hid || "");
    });

    /* 生涯高光「回放这手 ▶」:切到对应对局并跳内置 Replayer */
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a[data-rp-gid]");
      if (!a) return;
      e.preventDefault();
      gotoHandInGame(a.dataset.rpGid, Number(a.dataset.rpHand || 0),
        a.dataset.rpHid || "");
    });

    /* Rank 表「查看详情」→ 分数分解 + 能力多边形 modal */
    document.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-rankdetail]");
      if (b) openRankDetail(b.dataset.rankdetail);
    });

    /* 玩家档案页的对局链接→ 切到「本局」页签查看该局 */
    document.addEventListener("click", (e) => {
      const a = e.target.closest("[data-goto-gid]");
      if (!a) return;
      e.preventDefault();
      gotoGame(a.dataset.gotoGid);
    });
    $("#rdClose").addEventListener("click", closeRankDetail);
    $("#rankDetailMask").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeRankDetail();
    });
    $("#gameSelect").addEventListener("change", async (e) => {
      GID = e.target.value;
      paintGidChip();
      REPLAYER_HAND = 0; REPLAYER_HAND_ID = "";
      syncReplayer();
      await loadGame();
      await refreshAiState();
      if (aiTabActive()) await loadAiReview();
    });
    $("#dayInput").value = new Date(Date.now() -
    new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    $("#dayInput").addEventListener("change", loadDayChart);
    bindExportButtons();

    (async () => {
      if (!await checkAuth()) return;  /* 恢复会话;未登录跳转统一登录页 */
      const ok = await refreshHealth();
      if (ok) {
        await loadAll();
        if (new URLSearchParams(location.search).get("auto") === "1") {
          runAnalyze();                /* 未登录会跳转统一登录页 */
        }
      }
    })();
  }

  init();
})();
