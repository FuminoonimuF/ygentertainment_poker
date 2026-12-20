/* WebSocket:连接、消息分发与断线重连。feature 回调由 initWs 注入,不反向依赖。 */
import { $, toast } from "../core/dom.js";
import { tt } from "../core/i18n.js";
import { IN_GAME_PATH, BASE_PATH } from "../core/env.js";
import { rt } from "../state/rt.js";
import { setTiming, tsec } from "../core/timing.js";

let reconnectTried = 0;
const hooks = {
  onLobby() {}, onState() {}, onNavigateLobby() {},
  onSessionLost() {}, onActionError() {},
  onThrow() {}, onRocket() {}, onStreak() {}, onBadBeat() {},
};

export function initWs(h) { Object.assign(hooks, h || {}); }

export function connect(name) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const base = IN_GAME_PATH ? "/game" : "";
  const url = `${proto}://${location.host}${base}/ws?name=${encodeURIComponent(name || "")}`;
  rt.ws = new WebSocket(url);
  rt.ws.onopen = () => {
    reconnectTried = 0;
    const net = $("#netBanner");
    if (net) net.hidden = true;
    $("#refreshBtn").hidden = false;
    if (rt.inTable && rt.currentTable) send({ t: "join", table: rt.currentTable });
    else if (rt.pendingTable) send({ t: "join", table: rt.pendingTable });
  };
  rt.ws.onmessage = (ev) => {
    let d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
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
  };
  rt.ws.onclose = () => {
    if (!(rt.ME && rt.ME.logged_in)) return;
    const net = $("#netBanner");
    if (reconnectTried < 5) {
      reconnectTried++;
      if (net) {
        net.textContent = tt("网络已断开,正在重连…");
        net.classList.remove("error");
        net.hidden = false;
      }
      toast("连接已断开,重连中…", tsec("feedback", "toast_short_ms", 1500));
      setTimeout(() => connect(rt.NAME || ""), tsec("feedback", "ws_reconnect_delay_ms", 1200));
    } else {
      if (net) {
        net.textContent = tt("网络异常,点击刷新页面");
        net.classList.add("error");
        net.hidden = false;
      }
      toast("连接失败,请刷新页面");
    }
  };
}

export function send(obj) {
  if (rt.ws && rt.ws.readyState === 1) {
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
