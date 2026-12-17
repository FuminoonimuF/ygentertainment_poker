/* 牌面解析与 HTML 片段。 */
export const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
export const RANK = { 14: "A", 13: "K", 12: "Q", 11: "J", 10: "10" };

export const cardLabel = (v) => RANK[v] || String(v);

export function parseCard(str) {
  const m = /^(10|[2-9AKQJT]|\d{1,2})([shdc])$/i.exec(String(str || ""));
  if (!m) return null;
  const rs = m[1].toUpperCase();
  const v = { A: 14, K: 13, Q: 12, J: 11, T: 10 }[rs] || Number(rs);
  if (!v || v < 2 || v > 14) return null;
  return { v: v, s: m[2].toLowerCase() };
}

export function cardHtml(str, mini, flip, extraClass) {
  const c = parseCard(str);
  if (!c) return "";
  const red = c.s === "h" || c.s === "d";
  return `<div class="card${mini ? " mini" : ""}${red ? " red" : ""}` +
    ` card-${c.s}${flip ? " flip" : ""}${extraClass ? " " + extraClass : ""}">` +
    `<span class="cr">${cardLabel(c.v)}</span>` +
    `<span class="cs">${SUIT[c.s]}</span></div>`;
}

export const backCards = (n, mini) => Array.from({ length: n },
  () => `<div class="card back${mini ? " mini" : ""}"></div>`).join("");