/* 记录 → 回放帧序列。 */
import { $ } from "../core/dom.js";
import { cardText, fmt, parseCards } from "../common/cards.js";
import { tt } from "../common/i18n.js";
import { timing } from "../core/timing.js";
import { render } from "./render.js";
import { applyTab, renderTextLog } from "./textlog.js";
import { rp } from "./state.js";

/* 与实时牌桌 board.js 完全一致的普通发牌节奏(读取 timing.json) */
function normalDealDelay(shown, target) {
  const d = timing().deal || {};
  if (shown === 0 && target >= 3) return Number(d.flop_first_delay_ms) || 1000;
  if (shown > 0 && shown < 3 && target >= 3) return Number(d.flop_card_interval_ms) || 300;
  if (shown === 3 && target >= 4) return Number(d.turn_reveal_delay_ms) || 1000;
  if (shown === 4 && target >= 5) return Number(d.river_reveal_delay_ms) || 1000;
  return Number(d.street_wait_ms) || 1000;
}

export function build(record) {
  rp.REC = record;
  const H = rp.H = record.hand;
  const names = {};
  (record.players || []).forEach((p) => { names[p.pid] = p.name; });

  /* 只回放已 Show(含摊牌自动亮牌)的底牌:全弃牌的手牌不亮任何人的牌 */
  const shownMap = H.shown || record.shown || {};
  const shownHole = (pid) => {
    const cards = shownMap[String(pid)] || shownMap[pid];
    return cards ? parseCards(cards.join ? cards.join(" ") : cards) : [];
  };

  let players = (H.players || []).map((p) => ({
    pid: p.pid, seat: p.seat,
    name: names[p.pid] || ("玩家" + p.pid),
    hole: shownHole(p.pid),
    stack: p.stack_before, stackN: p.stack_after,
    folded: false, allin: false, bet: 0, committed: 0, winner: false,
  }));

  const start = (H.actions || []).find((a) => a.t === "start") || {};
  const blindSeats = start.blind_seats || [];
  const blind = H.blinds || { sb: 5, bb: 10 };
  let button = H.button;
  if (!players.some((p) => p.seat === button)) {
    button = players.length === 2 ? blindSeats[0] : null;
  }

  let board = [];
  let board2 = null;
  let street = "preflop";
  const frames = rp.frames;
  frames.length = 0;

  function potNow() {
    return players.reduce((a, p) => a + p.committed, 0);
  }
  function snapshot(label, opts) {
    opts = opts || {};
    frames.push({
      label: label,
      street: opts.street || street,
      board: (opts.board || board).slice(),
      board2: opts.board2 || board2,
      pot: opts.pot !== undefined ? opts.pot : potNow(),
      button: button,
      reveal: !!opts.reveal,
      acting: opts.acting !== undefined ? opts.acting : null,
      winners: (opts.winners || []).slice(),
      resultText: opts.resultText || "",
      sound: opts.sound || null,
      delay: opts.delay,
      flip: opts.flip !== undefined ? opts.flip : -1,
      flip2: opts.flip2 !== undefined ? opts.flip2 : -1,
      players: players.map((p) => Object.assign({}, p, { hole: p.hole.slice() })),
    });
  }
  function pay(p, amount) {
    const amt = Math.max(0, Math.min(Number(amount) || 0, p.stack));
    p.stack -= amt;
    p.committed += amt;
    return amt;
  }
  function winnerText(pots) {
    return (pots || []).map((pot) => {
      const wn = (pot.winners || []).map((pid) => {
        const p = players.find((x) => x.pid === pid);
        return p ? p.name : String(pid);
      }).join("/");
      return `${pot.run > 1 ? "第2轮 " : ""}${wn} 赢 ${fmt(pot.amount)}` +
        (pot.name ? `(${pot.name})` : "");
    }).join(" · ");
  }

  snapshot("手牌开始", { sound: "deal" });

  // 盲注
  if (blindSeats.length >= 2) {
    const sbP = players.find((p) => p.seat === blindSeats[0]);
    const bbP = players.find((p) => p.seat === blindSeats[1]);
    if (sbP) { sbP.bet = pay(sbP, blind.sb); if (sbP.stack === 0) sbP.allin = true; }
    if (bbP) { bbP.bet = pay(bbP, blind.bb); if (bbP.stack === 0) bbP.allin = true; }
    snapshot(`盲注 ${fmt(blind.sb)} / ${fmt(blind.bb)}`, { sound: "chips" });
  }

  const actions = H.actions || [];
  for (const a of actions) {
    if (a.t === "board") {
      const prevLen = board.length;
      board = parseCards(a.cards);
      players.forEach((p) => (p.bet = 0));
      street = a.street || street;
      /* 一张一张翻开,每张一个落牌音效 */
      for (let i = prevLen; i < board.length; i++) {
        const cardStreet = i < 3 ? "flop" : (i === 3 ? "turn" : "river");
        snapshot(cardText(board[i]), {
          sound: "deal", board: board.slice(0, i + 1),
          delay: normalDealDelay(i, board.length), flip: i, street: cardStreet,
        });
      }
      continue;
    }
    if (a.t === "rit_run") {
      const prev2 = (board2 || []).length;
      board2 = parseCards(a.board2);
      for (let i = prev2; i < board2.length; i++) {
        snapshot(`跑马第二轮 ${cardText(board2[i])}`, {
          sound: "deal", board2: board2.slice(0, i + 1), flip2: i,
        });
      }
      continue;
    }
    if (a.t === "rit_ask" || a.t === "rit_choice") {
      continue;
    }
    if (a.t === "action") {
      const p = players.find((x) => x.pid === a.pid);
      if (!p) continue;
      const to = Number(a.to || 0);
      if (a.action === "fold") {
        p.folded = true;
        p.bet = to;
      } else if (a.action === "check") {
        p.bet = to;
      } else if (a.action === "call" || a.action === "raise_to") {
        const delta = Math.max(0, to - p.bet);
        pay(p, delta);
        p.bet = to;
        if (a.all_in) p.allin = true;
      }
      const text = {
        fold: "弃牌", check: "过牌",
        call: `跟注 ${fmt(to)}`,
        raise_to: `加注至 ${fmt(to)}`,
      }[a.action] || a.action;
      snapshot(`${p.name} ${text}${a.all_in ? " · 全下" : ""}`, {
        sound: a.action === "fold" ? "fold" :
          (a.action === "call" || a.action === "raise_to") ? "chips" : null,
        acting: p.seat,
      });
      continue;
    }
    if (a.t === "showdown") {
      const pots = a.pots || H.pots || [];
      const winPids = [];
      pots.forEach((pot) => (pot.winners || []).forEach((pid) => {
        if (!winPids.includes(pid)) winPids.push(pid);
      }));
      if (H.board2) board2 = parseCards(H.board2);
      snapshot("摊牌", { reveal: true, sound: "deal", board2: board2 });
      players.forEach((p) => {
        p.stack = p.stackN;
        p.winner = winPids.includes(p.pid);
        p.bet = 0;
      });
      snapshot(winnerText(pots), {
        reveal: true, sound: "winner", winners: winPids,
        resultText: winnerText(pots), pot: 0, board2: board2,
      });
      continue;
    }
    if (a.t === "win") {
      const p = players.find((x) => x.pid === a.pid);
      const label = `${p ? p.name : a.pid} 赢得底池 ${fmt(a.amount)}`;
      players.forEach((q) => {
        q.stack = q.stackN;
        q.winner = q.pid === a.pid;
        q.bet = 0;
      });
      snapshot(label, {
        reveal: true, sound: "winner", winners: [a.pid],
        resultText: label, pot: 0,
      });
      continue;
    }
  }

  // 兜底:保证最后显示最终筹码与赢家
  if (frames.length <= 1) {
    snapshot("手牌结束", { reveal: true, sound: "winner", pot: 0 });
  } else {
    const last = frames[frames.length - 1];
    if (!last.resultText && (H.pots || []).length) {
      const winPids = [];
      H.pots.forEach((pot) => (pot.winners || []).forEach((pid) => {
        if (!winPids.includes(pid)) winPids.push(pid);
      }));
      last.resultText = winnerText(H.pots);
      last.winners = winPids;
      last.reveal = true;
      last.players.forEach((p) => { p.stack = p.stackN; p.winner = winPids.includes(p.pid); });
    }
  }

  $("#rpHandId").textContent = rp.handId || "手牌回放";
  $("#rpMeta").textContent = `${rp.table} · ${record.at || ""}`;
  document.title = `${tt("手牌回放")} ${rp.handId} · YGEPN`;
  rp.idx = 0;
  renderTextLog(record.text_log || []);
  render(true);
  applyTab(rp.currentTab);
}