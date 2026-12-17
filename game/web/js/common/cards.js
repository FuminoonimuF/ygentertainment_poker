/* 复局器共享牌面工具:复用主界面 core 实现,补齐文本与多牌解析。 */
import {
  SUIT, RANK, cardLabel, parseCard, cardHtml, sortHole,
} from "../core/cards.js";
import { escapeHtml, fmtChips } from "../core/format.js";

export { SUIT, RANK, cardLabel, parseCard, cardHtml, sortHole, escapeHtml };
export const fmt = fmtChips;

export function cardText(str) {
  const c = parseCard(str);
  return c ? cardLabel(c.v) + SUIT[c.s] : String(str || "");
}

export const backCard = (mini) =>
  `<div class="card back${mini ? " mini" : ""}"></div>`;

export const parseCards = (s) =>
  String(s || "").trim().split(/\s+/).filter(Boolean);