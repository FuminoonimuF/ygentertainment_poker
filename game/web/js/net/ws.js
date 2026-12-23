/* 连接层:优先 WebSocket;连续失败后自动切换 HTTP 长轮询(协议消息完全一致)。
   feature 回调由 initWs 注入,不反向依赖。 */
import { $, toast } from "../core/dom.js";
import { tt } from "../core/i18n.js";
import { IN_GAME_PATH, BASE_PATH } from "../core/env.js";
import { rt } from "../state/rt.js";
import { setTiming, tsec } from "../core/timing.js";

let reconnectTried = 0;
let transport = "none";          // none | ws | poll
let transportOpen = false;
let pollGen = 0;
let pollSid = "";
let pollName = "";
let pollFail = 0;
let pollController = null;

const hooks = {
  onLobby() {}, onState() {}, onNavigateLobby() {},
  onSessionLost() {}, onActionError() {},
  onThrow() {}, onRocket() {}, onStreak() {}, onBadBeat() {},
};

export function initWs(h) { Object.assign(hooks, h || {}); }

function endpoint(path) {
  return (IN_GAME_PATH ? "/game" : "") + path;
}

function showBanner(text, isError) {
  const net = $("#netBanner");
  if (!net) return;
  net.textContent = tt(text);
  net.classList.toggle("error", !!isError);
  net.hidden = false;
}

function clearBanner() {
  const net = $("#netBanner");
  if (net) net.hidden = true;
  const rb = $("#refreshBtn");
  if (rb) rb.hidden = false;
}

function markOpen() {
  const first = !transportOpen;
  transportOpen = true;
  reconnectTried = 0;
  clearBanner();
  if (first) {
    if (rt.inTable && rt.currentTable) send({ t: "join", table: rt.currentTable });
    else if (rt.pendingTable) send({ t: "join", table: rt.pendingTable });
  }
}

function dispatch(d) {
  if (d.t === "lobby") {
    rt.LOBBY = d;
    if (!rt.inTable) hooks.onLobby();
  } else if (d.t === "state") {
    if (d.timing) setTiming(d.timing);
    rt.STATE = d;
    rt.inTable = true;
    rt.pendingTable = null;
    rt.currentTable = d.table;
    setTableUrl(d.table);
    hooks.onState();
  } else if (d.t === "throw") {
    // 表情/道具互动:纯动画事件,不改变牌局状态
    hooks.onThrow(d);
  } else if (d.t === "streak") {
    hooks.onStreak(d);
  } else if (d.t === "badbeat") {
    hooks.onBadBeat(d);
  } else if (d.t === "rocket") {
    // 底池火箭:全桌庆祝,不阻塞牌局
    hooks.onRocket(d);
  } else if (d.t === "table_closed") {
    rt.inTable = false;
    rt.STATE = null;
    rt.currentTable = null;
    rt.pendingTable = null;
    setTableUrl(null);
    hooks.onNavigateLobby();
    toast("牌桌已结束,已回到主页");
  } else if (d.t === "notice") {
    toast(tt(d.msg || ""), tsec("feedback", "toast_default_ms", 2400));
  } else if (d.t === "error") {
    hooks.onActionError();
    toast(d.msg);
    if (/请先登录/.test(d.msg)) {
      rt.ME = {};
      hooks.onSessionLost();
      return;
    }
    // 牌桌已不存在(服务端重启/房主结束)/满员:清掉本地牌桌状态并回主页,
    // 否则会停在一张"永远不动"的旧牌桌上
    if (/牌桌不存在|已结束/.test(d.msg) ||
        (!rt.STATE && rt.pendingTable && /牌桌已满/.test(d.msg))) {
      rt.pendingTable = null;
      rt.currentTable = null;
      rt.inTable = false;
      rt.STATE = null;
      setTableUrl(null);
      hooks.onNavigateLobby();
    }
  }
}

export function connect(name) {
  stopPoll();
  transport = "ws";
  transportOpen = false;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const url = `${proto}://${location.host}${endpoint("/ws")}?name=${encodeURIComponent(name || "")}`;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch (e) {
    startPoll(name);
    return;
  }
  rt.ws = ws;
  ws.onopen = () => {
    if (rt.ws !== ws) return;
    markOpen();
  };
  ws.onmessage = (ev) => {
    if (rt.ws !== ws) return;
    let d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    dispatch(d);
  };
  ws.onclose = () => {
    if (rt.ws !== ws) return;
    transport = "none";
    transportOpen = false;
    if (!(rt.ME && rt.ME.logged_in)) return;
    if (reconnectTried < 2) {
      reconnectTried++;
      showBanner("网络已断开,正在重连…", false);
      toast("连接已断开,重连中…", tsec("feedback", "toast_short_ms", 1500));
      setTimeout(() => {
        if (rt.ws !== ws) return;
        connect(rt.NAME || name || "");
      }, tsec("feedback", "ws_reconnect_delay_ms", 1200));
    } else {
      toast("连接已断开,重连中…", tsec("feedback", "toast_short_ms", 1500));
      startPoll(rt.NAME || name || "");
    }
  };
}

function stopPoll() {
  pollGen++;
  if (pollController) {
    try { pollController.abort(); } catch (e) { /* ignore */ }
    pollController = null;
  }
  pollSid = "";
  if (transport === "poll") transport = "none";
}

function pollExpired() {
  if (transport === "poll") {
    transport = "none";
    if (rt.ws && rt.ws.__poll) rt.ws.readyState = 3;
    showBanner("网络异常,点击刷新页面", true);
    toast("连接失败,请刷新页面");
  }
}

function restartPoll() {
  if (transport !== "poll") return;
  startPoll(pollName);
}

function startPoll(name) {
  stopPoll();
  transport = "poll";
  transportOpen = false;
  pollName = name || "";
  pollSid = "";
  pollFail = 0;
  const gen = pollGen;
  const fake = {
    readyState: 1,
    __poll: true,
    close() {
      if (rt.ws === fake) rt.ws = null;
      if (transport === "poll") stopPoll();
    },
  };
  rt.ws = fake;
  showBanner("网络已断开,正在重连…", false);
  pollLoop(gen);
}

async function pollLoop(gen) {
  if (gen !== pollGen || transport !== "poll") return;
  const ctrl = new AbortController();
  pollController = ctrl;
  const guard = setTimeout(() => { try { ctrl.abort(); } catch (e) { /* ignore */ } }, 35000);
  try {
    const qs = new URLSearchParams();
    if (pollSid) qs.set("sid", pollSid);
    else if (pollName) qs.set("name", pollName);
    const q = qs.toString();
    const r = await fetch(endpoint("/poll") + (q ? "?" + q : ""), {
      credentials: "same-origin",
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (gen !== pollGen || transport !== "poll") return;
    if (r.status === 401) {
      rt.ME = {};
      transport = "none";
      hooks.onSessionLost();
      return;
    }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = await r.json();
    if (gen !== pollGen || transport !== "poll") return;
    pollFail = 0;
    if (d.sid) pollSid = d.sid;
    markOpen();
    if (d.msg) dispatch(d.msg);
    if (gen !== pollGen || transport !== "poll") return;
    if (d.closed) throw new Error("closed");
    setTimeout(() => pollLoop(gen), 0);
  } catch (e) {
    if (gen !== pollGen || transport !== "poll") return;
    pollFail++;
    if (pollFail >= 5) {
      pollExpired();
      return;
    }
    showBanner("网络已断开,正在重连…", false);
    setTimeout(() => pollLoop(gen), tsec("feedback", "ws_reconnect_delay_ms", 1200));
  } finally {
    clearTimeout(guard);
    if (pollController === ctrl) pollController = null;
  }
}

function sendPoll(obj, gen) {
  fetch(endpoint("/send"), {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sid: pollSid, msg: obj }),
  }).then((r) => {
    if (gen !== pollGen || transport !== "poll") return;
    if (r.status === 401) {
      rt.ME = {};
      hooks.onSessionLost();
      return;
    }
    if (r.status === 410) restartPoll();
  }).catch(() => {
    if (gen === pollGen && transport === "poll") restartPoll();
  });
}

export function send(obj) {
  if (transport === "poll") {
    if (!pollSid) {
      toast("连接中,请稍候");
      return false;
    }
    sendPoll(obj, pollGen);
    return true;
  }
  if (rt.ws && rt.ws.readyState === 1 && transport === "ws") {
    rt.ws.send(JSON.stringify(obj));
    return true;
  }
  toast("连接中,请稍候");
  return false;
}

export function setTableUrl(id) {
  try {
    const url = id ? BASE_PATH + "?table=" + encodeURIComponent(id) : BASE_PATH;
    history.replaceState(null, "", url);
  } catch (e) { /* ignore */ }
}
