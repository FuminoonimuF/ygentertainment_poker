// 在 PokerNow 对局页注入「数据复盘」按钮
(function () {
  if (document.getElementById("pn-analytics-btn")) return;

  function gidFromUrl() {
    const m = location.pathname.match(/\/games\/([A-Za-z0-9_\-]+)/);
    return m ? m[1] : "";
  }

  function mount() {
    if (document.getElementById("pn-analytics-btn")) return;
    const btn = document.createElement("button");
    btn.id = "pn-analytics-btn";
    btn.title = "打开 PokerNow 数据复盘看板";
    btn.innerHTML = "📊 数据复盘";
    btn.addEventListener("click", () => {
      const gid = gidFromUrl();
      if (!gid) {
        alert("未在对局页解析到游戏 ID");
        return;
      }
      chrome.runtime.sendMessage({ type: "openView", gid });
    });
    document.body.appendChild(btn);
  }

  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  // 看板页委托本脚本在 pokernow 同源环境代抓(无跨域 Origin 头,
  // 与站点自身流量一致,规避限流/风控)
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "pnFetch") {
      fetch(msg.url, {
        credentials: "same-origin",
        headers: { Accept: "application/json, text/plain, */*" },
      })
        .then(async (r) => sendResponse({
          ok: r.ok, status: r.status, text: await r.text(),
        }))
        .catch((e) => sendResponse({ ok: false, status: 0, error: String(e) }));
      return true;
    }
    return false;
  });
})();
