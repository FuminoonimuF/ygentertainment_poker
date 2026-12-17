/* 格式化与转义。 */
import { SUIT, cardLabel, parseCard } from "./cards.js";

export function fmtChips(n) { return Number(n || 0).toLocaleString("zh-CN"); }

export function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function cardsInline(str) {
  if (!str) return '<span class="up-hint">翻牌前结束</span>';
  return str.split(/\s+/).map((c) => {
    const card = parseCard(c);
    if (!card) return escapeHtml(c);
    const red = card.s === "h" || card.s === "d";
    return `<span class="mini-card${red ? " red" : ""}">` +
      `${cardLabel(card.v)}${SUIT[card.s]}</span>`;
  }).join(" ");
}