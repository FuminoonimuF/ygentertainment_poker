/* Mock 服务:静态托管真实 game/web,提供 mock 登录接口,并把 /ws 交给假 WebSocket。
   不依赖真实服务、账号或生产数据。
   - 首次进入自动以 "You" 身份登录,座位上是 4 个假玩家
   - 页面里可调用 window.__mock.emit(obj) 让"服务端"往本页推送消息
   - window.__mock.sent 记录页面发出的所有 WS 消息(用于断言)
*/
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = path.resolve(HERE, "../../web");
const SHARED_DIR = path.resolve(WEB_DIR, "../../shared");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

/* ---------------- 假牌桌状态 ---------------- */
export function makeState(over) {
  const seats = [
    { seat: 1, pid: 11, name: "You", identity: "you", avatar: "", stack: 2400, buyin: 3000, buyout: 0, bet: 0, folded: false, all_in: false, hole: ["As", "Kh"], in_hand: true, is_me: true, online: true, sitting_out: false, away: false, next_hand: false, is_bot: false, streak: 0, chip_pending: null },
    { seat: 2, pid: 12, name: "Mia", identity: "mia", avatar: "", stack: 1850, buyin: 2000, buyout: 0, bet: 20, folded: false, all_in: false, hole: [], in_hand: true, is_me: false, online: true, sitting_out: false, away: false, next_hand: false, is_bot: false, streak: 0, chip_pending: null },
    { seat: 3, pid: 13, name: "Leo", identity: "leo", avatar: "", stack: 3210, buyin: 3000, buyout: 0, bet: 40, folded: false, all_in: false, hole: [], in_hand: true, is_me: false, online: true, sitting_out: false, away: false, next_hand: false, is_bot: false, streak: 0, chip_pending: null },
    { seat: 4, pid: 14, name: "Zoe", identity: "zoe", avatar: "", stack: 980, buyin: 1000, buyout: 0, bet: 0, folded: true, all_in: false, hole: [], in_hand: true, is_me: false, online: true, sitting_out: false, away: false, next_hand: false, is_bot: false, streak: 0, chip_pending: null },
  ];
  return {
    t: "state",
    table: "pglMOCKTABLE0000000001",
    host: "You",
    host_key: "you",
    is_host: true,
    you: 11,
    role: "player",
    session: "running",
    settings: { bb: 20, sb: 10, buy_cap: 100000, min_buy: 100, rit_mode: "ask", turn_seconds: 30, show_seconds: 5, max_seats: 10 },
    seats,
    street: 1,
    board: ["Ah", "7d", "2c"],
    board2: [],
    pot: 860,
    button: 1,
    actor: 12,
    legal: { check: false, call: 60, raise: { min_to: 120, max_to: 2400 }, actions: ["fold", "call", "raise_to"] },
    hand_state: "betting",
    two_runs: false,
    rit_common_len: 0,
    rit_pending: {},
    show_choices: [],
    show_remaining: 0,
    ledger: [],
    turn_deadline: 28,
    result: null,
    hand_id: "mock-hand-1",
    action_count: 3,
    last_action: { t: "action", pid: 13, action: "raise_to", to: 40 },
    throw_items: ["tomato", "egg", "slipper", "water", "poop", "cappuccino"],
    throw_cooldown: 0,
    throw_credits: 3,
    throw_credit_pid: null,
    throws: [],
    text_log: [],
    log: [],
    ...over,
  };
}

/* ---------------- 页面里注入的假 WebSocket ---------------- */
function renderIndex(html) {
  return html.replace("<head>", `<head>\n<script>${CLIENT_SNIPPET}</script>`);
}

const CLIENT_SNIPPET = `
(function () {
  let sock = null;
  /* 先建好 __mock:ws.js 在模块加载时就会 connect(),那时还没有页面脚本执行 */
  window.__mock = { emit: null, sent: [], ws: null, onSend: null, lastState: null };
  const emit = (obj) => {
    if (obj && obj.t === "state") window.__mock.lastState = obj;
    if (sock && sock.readyState === 1) sock.onmessage({ data: JSON.stringify(obj) });
  };
  window.__mock.emit = emit;
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0; this.onopen = null; this.onmessage = null; this.onclose = null;
      sock = this;
      window.__mock.ws = this;
      setTimeout(async () => {
        this.readyState = 1;
        if (this.onopen) this.onopen({});
        /* 像真实服务端一样:连上后先推一次牌桌状态 */
        try {
          const r = await fetch("./__mock/state", { cache: "no-store" });
          const st = await r.json();
          setTimeout(() => emit(st), 20);
        } catch (e) { /* ignore */ }
      }, 30);
    }
    send(raw) {
      let msg = null; try { msg = JSON.parse(raw); } catch (e) {}
      window.__mock.sent.push(msg);
      window.__mock.onSend && window.__mock.onSend(msg);
    }
    close() { this.readyState = 3; if (this.onclose) this.onclose({}); }
  }
  window.WebSocket = FakeWS;
  window.__mockEmit = emit;
})();
`;

export async function startMock({ port = 0, state } = {}) {
  let current = state || makeState();
  const mockPref = { show: true };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (code, body, type) => {
      res.writeHead(code, { "content-type": type || "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end(body);
    };
    const json = (obj) => send(200, JSON.stringify(obj), "application/json; charset=utf-8");
    if (req.method === "OPTIONS") { send(204, ""); return; }
    if (url.pathname === "/api/me" || url.pathname === "/me") {
      json({ logged_in: true, username: "You", identity: "you", role: "player", avatar_url: "" });
      return;
    }
    // 浏览器自动请求 favicon;给一个空图标,避免把它算作 404 噪声
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204, { "cache-control": "max-age=3600" });
      res.end();
      return;
    }
    if (url.pathname === "/api/login") { json({ ok: true }); return; }
    // 称号展示开关:内存态,供可视化断言
    if (url.pathname.endsWith("/api/title_pref")) {
      if (req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try { mockPref.show = !!JSON.parse(body).show; } catch (e) {}
          json({ t: "title_pref", show: mockPref.show });
        });
        return;
      }
      json({ t: "title_pref", show: mockPref.show });
      return;
    }
    // 周榜:返回固定的示例数据,供弹窗渲染断言
    if (url.pathname.endsWith("/api/weekly")) {
      const week = url.searchParams.get("week") || "cur";
      json({
        t: "weekly",
        week: week === "last" ? "2026-W51" : "2026-W52",
        current: week !== "last",
        titles_week: "2026-W51",
        titles: [
          { key: "god", title: "赌神", name: "Mia", value: 5120, won_times: 3, detail: "本周盈利 +5,120" },
          { key: "river", title: "河神", name: "You", value: 4, won_times: 2, detail: "河牌反杀 4 次" },
          { key: "grind", title: "卷王", name: "Zoe", value: 42, detail: "打了 42 手" },
          { key: "allin", title: "梭哈狂魔", name: "Leo", value: 6, detail: "全下 6 次" },
          { key: "victim", title: "大冤种", name: "Kai", value: 3, detail: "被河杀 3 次" },
          { key: "burn", title: "散财童子", name: "Ada", value: -8200, detail: "本周亏损 -8,200" },
          { key: "lucky", title: "锦鲤", name: "Mia", value: 5, won_times: 1, detail: "最长连胜 5" },
        ],
        rows: week === "last"
          ? [{ rank: 1, name: "Zoe", hands: 18, wins: 6, net: 2400, best_pot: 3200,
               titles: ["卷王"] }]
          : [
            { rank: 1, name: "Mia", hands: 24, wins: 9, net: 5120, best_pot: 6800 },
            { rank: 2, name: "You", hands: 21, wins: 7, net: 1840, best_pot: 4200 },
            { rank: 3, name: "Leo", hands: 19, wins: 5, net: -980, best_pot: 2600 },
          ],
      });
      return;
    }
    if (url.pathname.startsWith("/api/player/") || url.pathname.startsWith("/api/rank/")) { json({}); return; }
    if (url.pathname === "/ws") {
      // 假 WS:这里不会真的升级;握手由页面里的 FakeWS 完成
      send(400, "use fake ws");
      return;
    }
    const pathNoGame = url.pathname.replace(/^\/game(?=\/__mock)/, "");
    if (pathNoGame === "/__mock/state") { json(current); return; }
    if (pathNoGame === "/__mock/emit" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => { try { current = { ...current, ...JSON.parse(body) }; } catch (e) {} json(current); });
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.startsWith("/shared/")) {
      const sf = path.normalize(path.join(SHARED_DIR, rel.slice("/shared/".length)));
      if (!sf.startsWith(SHARED_DIR)) { send(403, "forbidden"); return; }
      fs.readFile(sf, (err, buf) => {
        if (err) { send(404, "not found " + rel); return; }
        send(200, buf, MIME[path.extname(sf).toLowerCase()] || "application/octet-stream");
      });
      return;
    }
    // Flask 线上路径:页面与素材都挂在 /game/ 下(index.html 以 /game/ 访问,
    // 前端据此把素材解析为 /game/throw/*.svg),mock 也按同样前缀托管
    if (rel === "/" || rel === "/game" || rel === "/game/") {
      rel = "/index.html";
      send(200, renderIndex(fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8")),
        "text/html; charset=utf-8");
      return;
    }
    if (rel.startsWith("/game/")) rel = rel.slice("/game".length);
    else if (rel === "/index.html") rel = "/index.html";
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (!file.startsWith(WEB_DIR)) { send(403, "forbidden"); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { send(404, "not found " + rel); return; }
      const ext = path.extname(file).toLowerCase();
      if (ext === ".html") {
        send(200, renderIndex(buf.toString("utf8")), "text/html; charset=utf-8");
        return;
      }
      send(200, buf, MIME[ext] || "application/octet-stream");
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const addr = server.address();
  const base = `http://127.0.0.1:${addr.port}`;
  const sockets = new Set();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  return {
    base,
    url: `${base}/game/`,
    get state() { return current; },
    set state(s) { current = s; },
    // keep-alive 连接会让 server.close() 一直等;先主动断开所有 socket
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
      for (const s of sockets) s.destroy();
      setTimeout(resolve, 500).unref?.();
    }),
    hash: () => createHash("md5").update(fs.readFileSync(path.join(WEB_DIR, "index.html"))).digest("hex"),
  };
}

/* 直接运行(node mock_server.js)可手动打开预览 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8123);
  const mock = await startMock({ port });
  console.log(`mock server: ${mock.url}  (web dir: ${WEB_DIR})`);
}
