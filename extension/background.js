/* 后台 service worker:
 * - 打开服务端托管看板(<service>/ui/)
 * - 网页看板(externally_connectable)与内部消息共用的 pnFetchViaTab 代抓中继
 * - 扩展自更新检查(alarms 每 6 小时 + 启动时):对比 /api/extension/manifest,
 *   有新版本则打角标,弹窗内一键下载 zip
 */
const DEFAULT_SVC = "http://101.34.67.45:8787";

function getSvc(cb) {
  chrome.storage.sync.get({ serviceUrl: DEFAULT_SVC }, (s) => {
    cb((s.serviceUrl || DEFAULT_SVC).replace(/\/+$/, ""));
  });
}

/* ---------------- 代抓中继(pokernow 标签页同源 fetch) ---------------- */
function handleFetchViaTab(url, sendResponse) {
  chrome.tabs.query({ url: "https://www.pokernow.com/*" }, (tabs) => {
    if (!tabs || !tabs.length) { sendResponse({ via: null }); return; }
    chrome.tabs.sendMessage(tabs[0].id, { type: "pnFetch", url }, (resp) => {
      if (chrome.runtime.lastError || !resp) sendResponse({ via: null });
      else sendResponse(Object.assign({ via: "tab" }, resp));
    });
  });
  return true;
}

function handleMessage(msg, sender, sendResponse) {
  if (!msg) return false;
  if (msg.type === "pnFetchViaTab") return handleFetchViaTab(msg.url, sendResponse);
  if (msg.type === "openView") {
    const gid = msg.gid || "";
    getSvc((svc) => {
      const url = svc + "/ui/" +
        (gid ? "?gid=" + encodeURIComponent(gid) +
          (msg.auto ? "&auto=1" : "") : "");
      chrome.tabs.create({ url });
      sendResponse({ ok: true, url });
    });
    return true;
  }
  if (msg.type === "getServiceUrl") {
    getSvc((svc) => sendResponse({ serviceUrl: svc }));
    return true;
  }
  if (msg.type === "checkUpdate") {
    checkUpdate(true, sendResponse);
    return true;
  }
  return false;
}
chrome.runtime.onMessage.addListener(handleMessage);
// 网页看板(同源服务页面)外部消息
chrome.runtime.onMessageExternal.addListener(handleMessage);

/* ---------------- 自更新检查 ---------------- */
function checkUpdate(manual, cb) {
  getSvc((svc) => {
    fetch(svc + "/api/extension/manifest")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .then((m) => {
        const cur = chrome.runtime.getManifest().version;
        const newer = cmpVer(m.version, cur) > 0;
        chrome.storage.sync.set({
          extLatest: newer ? m : null,
          extCheckedAt: Date.now(),
        });
        chrome.action.setBadgeText({ text: newer ? "↑" : "" });
        if (newer) {
          chrome.action.setBadgeBackgroundColor({ color: "#eb6834" });
        }
        if (cb) cb({ current: cur, latest: m.version, newer, zip: m.zip });
      })
      .catch((e) => { if (cb) cb({ error: String(e) }); });
  });
  return true;
}

function cmpVer(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

chrome.alarms.create("ext-update", { periodInMinutes: 360 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "ext-update") checkUpdate(false);
});
chrome.runtime.onStartup.addListener(() => checkUpdate(false));
chrome.runtime.onInstalled.addListener(() => checkUpdate(false));
