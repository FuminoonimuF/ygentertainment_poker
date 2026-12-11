/* 预加载:向渲染层暴露受控 API(会话/剪贴板/升级/常量) */
const { contextBridge, ipcRenderer, clipboard } = require("electron");

contextBridge.exposeInMainWorld("YG", {
  constants: () => ipcRenderer.invoke("app:constants"),
  sessionState: () => ipcRenderer.invoke("session:state"),
  login: (username, password) => ipcRenderer.invoke("session:login", { username, password }),
  checkSession: () => ipcRenderer.invoke("session:check"),
  logout: () => ipcRenderer.invoke("session:logout"),
  changePassword: (o, n) => ipcRenderer.invoke("session:changePassword",
    { oldPassword: o, newPassword: n }),
  readClipboard: () => {
    try { return clipboard.readText() || ""; } catch (e) { return ""; }
  },
  apiGet: (url) => ipcRenderer.invoke("api:get", url),
  apiPost: (url, body) => ipcRenderer.invoke("api:post", url, body),
  onUpdateProgress: (cb) => ipcRenderer.on("update-progress", (_e, p) => cb(p)),
  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  updateCheck: () => ipcRenderer.invoke("update:check"),
  updateDownload: (m) => ipcRenderer.invoke("update:download", m),
  updateApply: (bat) => ipcRenderer.invoke("update:apply", { bat }),
  onFocus: (cb) => ipcRenderer.on("app-focus", () => cb()),
});
