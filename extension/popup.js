const $ = (id) => document.getElementById(id);

/* 存储适配:插件内 chrome.storage,调试时 localStorage */
const store = (typeof chrome !== "undefined" && chrome.storage &&
  chrome.storage.sync)
  ? {
      get: (d, cb) => chrome.storage.sync.get(d, cb),
      set: (o, cb) => chrome.storage.sync.set(o, cb),
    }
  : {
      get: (d, cb) => {
        const out = {};
        for (const k in d) out[k] = localStorage.getItem("pn_" + k) || d[k];
        cb(out);
      },
      set: (o, cb) => {
        for (const k in o) localStorage.setItem("pn_" + k, o[k]);
        if (cb) cb();
      },
    };

store.get({ serviceUrl: "http://101.34.67.45:8787" }, (s) => {
  $("svc").value = s.serviceUrl;
});

$("svc").addEventListener("change", () => {
  const v = $("svc").value.trim().replace(/\/+$/, "");
  store.set({ serviceUrl: v || "http://101.34.67.45:8787" });
  $("msg").textContent = "已保存服务地址";
});

function gidOf(s) {
  const m = (s || "").match(/\/games\/([A-Za-z0-9_\-]+)/);
  if (m) return m[1];
  return /^[A-Za-z0-9_\-]{6,}$/.test((s || "").trim()) ? s.trim() : "";
}

function openView(auto) {
  chrome.runtime.sendMessage(
    { type: "openView", gid: gidOf($("target").value), auto: !!auto },
    () => window.close());
}
$("open").addEventListener("click", () => openView(false));
$("openAuto").addEventListener("click", () => openView(true));

/* ---------------- 更新状态 ---------------- */
function renderUpd(info) {
  const cur = chrome.runtime.getManifest().version;
  const box = $("upd");
  if (!info) { box.textContent = `扩展版本: ${cur}`; return; }
  if (info.error) {
    box.textContent = `扩展版本: ${cur} · 检查更新失败: ${info.error}`;
    return;
  }
  box.textContent = `扩展版本: ${cur} · 最新: ${info.latest}` +
    (info.newer ? "(有更新!)" : "(已是最新)");
  if (info.newer) {
    $("updBtn").hidden = false;
    $("updBtn").textContent = `下载更新 v${info.latest}`;
    $("updBtn").onclick = () => {
      store.get({ serviceUrl: "http://101.34.67.45:8787" }, (s) => {
        const base = (s.serviceUrl || "").replace(/\/+$/, "");
        chrome.downloads.download({
          url: base + info.zip,
          filename: "pokernow-ext.zip",
          saveAs: true,
        });
        $("msg").textContent =
          "下载后解压覆盖 extension 文件夹,并在 chrome://extensions 点「重新加载」";
      });
    };
  }
}
$("upd").addEventListener("click", () =>
  chrome.runtime.sendMessage({ type: "checkUpdate" }, renderUpd));
chrome.runtime.sendMessage({ type: "checkUpdate" }, renderUpd);
