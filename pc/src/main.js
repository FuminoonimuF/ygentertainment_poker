/* YGEPN-PC 主进程:窗口/会话/剪贴板/自动升级(与移动端同一套服务端接口) */
const { app, BrowserWindow, ipcMain, session, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const SERVER = "http://101.34.67.45:8787";
const HOME = "https://www.pokernow.com/start-game";
const SESSION_FILE = path.join(app.getPath("userData"), "session.json");
const PC_VERSION = app.getVersion();

let win = null;
let sessionState = { cookie: null, username: null, role: "" };

/* ---------------- 会话持久化(记住用户) ---------------- */
function loadSession() {
  try {
    sessionState = Object.assign(sessionState, JSON.parse(fs.readFileSync(SESSION_FILE, "utf8")));
  } catch (e) { /* 首次运行 */ }
}
function saveSession() {
  try { fs.writeFileSync(SESSION_FILE, JSON.stringify(sessionState)); } catch (e) { /* noop */ }
}
function clearSession() {
  sessionState = { cookie: null, username: null, role: "" };
  try { fs.unlinkSync(SESSION_FILE); } catch (e) { /* noop */ }
}

async function pushCookieToSession() {
  if (!sessionState.cookie) return;
  try {
    const [name, ...rest] = sessionState.cookie.split("=");
    await session.defaultSession.cookies.set({
      url: SERVER, name: name.trim(), value: rest.join("="),
    });
  } catch (e) { /* noop */ }
}

/* ---------------- HTTP 工具 ---------------- */
async function httpJson(url, opts = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
  if (sessionState.cookie) headers["Cookie"] = sessionState.cookie;
  const res = await fetch(url, Object.assign({}, opts, { headers }));
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) { /* noop */ }
  return { status: res.status, body, headers: res.headers };
}

/* ---------------- 窗口 ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1380, height: 880, minWidth: 980, minHeight: 640,
    backgroundColor: "#17191D", title: "YGEPN",
    /* 打包后 ico 经 extraResource 落在 resources/ 根(asar 内 Windows 读不到) */
    icon: app.isPackaged
      ? path.join(process.resourcesPath, "icon.ico")
      : path.join(__dirname, "..", "assets", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.on("focus", () => win.webContents.send("app-focus"));
  win.webContents.on("render-process-gone", () => { /* 崩溃由渲染层重载兜底 */ });
}

/* 语音互通关键:Chromium 自动播放策略会静默拦截非用户手势内的远端音轨 play(),
   导致 PC 听不到移动端声音。放开策略(本应用为对讲工具,音频均由用户主动入房触发) */
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    loadSession();
    await pushCookieToSession();
    createWindow();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}

/* ---------------- IPC:会话 ---------------- */
ipcMain.handle("session:state", () => ({
  logged: !!sessionState.cookie, username: sessionState.username, role: sessionState.role,
}));

ipcMain.handle("session:login", async (_e, { username, password }) => {
  const r = await httpJson(SERVER + "/api/login", {
    method: "POST", body: JSON.stringify({ username, password }),
  });
  if (r.status !== 200) return { error: (r.body && r.body.error) || ("HTTP " + r.status) };
  const sc = r.headers.get("set-cookie") || "";
  const pair = sc.split(";")[0];
  if (!pair.startsWith("pn_admin=")) return { error: "服务端未返回会话 Cookie" };
  sessionState = { cookie: pair, username: r.body.username, role: r.body.role };
  saveSession();
  await pushCookieToSession();
  return { ok: true };
});

ipcMain.handle("session:check", async () => {
  if (!sessionState.cookie) return { valid: false };
  try {
    const r = await httpJson(SERVER + "/api/me");
    if (r.status === 200 && r.body && r.body.logged_in) {
      sessionState.username = r.body.username;
      sessionState.role = r.body.role;
      saveSession();
      return { valid: true, username: r.body.username };
    }
    return { valid: false };
  } catch (e) {
    return { valid: true, offline: true };   /* 服务器不可达:放过,功能降级 */
  }
});

ipcMain.handle("session:logout", async () => {
  try { await httpJson(SERVER + "/api/logout", { method: "POST", body: "{}" }); } catch (e) { /* noop */ }
  clearSession();
  try { await session.defaultSession.cookies.remove(SERVER, "pn_admin"); } catch (e) { /* noop */ }
  return { ok: true };
});

ipcMain.handle("session:changePassword", async (_e, { oldPassword, newPassword }) => {
  const r = await httpJson(SERVER + "/api/change_password", {
    method: "POST", body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
  });
  if (r.status === 200) return { ok: true };
  return { error: (r.body && r.body.error) || ("HTTP " + r.status) };
});

/* ---------------- IPC:杂项 ---------------- */
ipcMain.handle("app:constants", () => ({ SERVER, HOME, version: PC_VERSION }));
ipcMain.handle("shell:openExternal", (_e, url) => shell.openExternal(url));

/* 渲染层的服务端请求一律经主进程代理:file:// 源直连 http 有 CORS 类静默失败,
   花名册/心跳/token 走这里保证可靠 */
ipcMain.handle("api:get", async (_e, url) => {
  try {
    const r = await httpJson(url);
    return { status: r.status, body: r.body };
  } catch (e) { return { status: 0, error: String(e && e.message || e) }; }
});
ipcMain.handle("api:post", async (_e, url, body) => {
  try {
    const r = await httpJson(url, { method: "POST", body: JSON.stringify(body || {}) });
    return { status: r.status, body: r.body };
  } catch (e) { return { status: 0, error: String(e && e.message || e) }; }
});

/* ---------------- IPC:PC 自动升级 ---------------- */
ipcMain.handle("update:check", async () => {
  try {
    const r = await httpJson(SERVER + "/api/pc/manifest");
    if (r.status !== 200 || !r.body) return { error: "HTTP " + r.status };
    const m = r.body;
    if ((m.version_code || 0) <= 0) return { error: "bad manifest" };
    return { manifest: m, current: PC_VERSION };
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
});

function installRoot() {
  /* 打包布局:<解压目录>/YGEPN-PC-win32-x64/YGEPN-PC.exe
     更新包与 update.bat 放在「解压目录」(即 exe 所在文件夹的上一级),
     bat 以 %~dp0 为根解压,正好覆盖 YGEPN-PC-win32-x64 目录 */
  return path.resolve(path.dirname(app.getPath("exe")), "..");
}

ipcMain.handle("update:download", async (_e, { url, sha256 }) => {
  if (!app.isPackaged) return { error: "开发模式不支持自更新,请重新打包" };
  const root = installRoot();
  const zipPath = path.join(root, "YGEPN-PC-update.zip");
  const sendProg = (got, total) => {
    if (win && !win.isDestroyed()) win.webContents.send("update-progress", { got, total });
  };
  try {
    const res = await fetch(url);
    if (!res.ok) return { error: "HTTP " + res.status };
    const total = Number(res.headers.get("content-length") || 0);
    /* 流式落盘 + 进度推送,渲染层显示实时百分比 */
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(zipPath);
      const reader = res.body.getReader();
      let got = 0;
      let lastPush = 0;
      const pump = () => reader.read().then(({ done, value }) => {
        if (done) { out.close(() => resolve()); return; }
        got += value.length;
        out.write(value);
        const now = Date.now();
        if (now - lastPush > 150) { lastPush = now; sendProg(got, total); }
        pump();
      }).catch(reject);
      pump();
      out.on("error", reject);
    });
    sendProg(total || 0, total || 0);
    if (sha256) {
      const crypto = require("crypto");
      const got = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex");
      if (got.toLowerCase() !== sha256.toLowerCase()) {
        fs.unlinkSync(zipPath);
        return { error: "sha256 校验失败" };
      }
    }
    /* 生成自替换脚本:等进程退出 → 解压覆盖 → 重启应用 */
    const bat = path.join(root, "update.bat");
    const appDir = path.basename(path.dirname(app.getPath("exe")));
    const exe = path.basename(app.getPath("exe"));
    fs.writeFileSync(bat, [
      "@echo off", "chcp 65001 >nul", "timeout /t 3 /nobreak >nul",
      `tar -xf "%~dp0YGEPN-PC-update.zip" -C "%~dp0"`,
      `del "%~dp0YGEPN-PC-update.zip"`,
      `start "" "%~dp0${appDir}\\${exe}"`,
      `del "%~f0"`,
    ].join("\r\n"));
    return { ok: true, zip: zipPath, bat };
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
});

ipcMain.handle("update:apply", async (_e, { bat }) => {
  spawn("cmd.exe", ["/c", bat], { detached: true, stdio: "ignore" }).unref();
  app.quit();
  return { ok: true };
});
