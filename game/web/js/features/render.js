/* 渲染协调器:按固定顺序调用各组件 renderX(唯一导入全部渲染组件)。 */
import { $ } from "../core/dom.js";
import { loc } from "../core/i18n.js";
import { rt } from "../state/rt.js";
import { renderHeader } from "./header.js";
import { renderBoard } from "./table/board.js";
import { renderSeats } from "./table/seats.js";
import { renderBets } from "./table/bets.js";
import { renderActions } from "./table/actions.js";
import { renderRit } from "./table/rit.js";
import { renderFeedback } from "./table/feedback.js";
import { renderLive } from "./table/live.js";
import { maybeRenderHistoryLog } from "./table/history.js";
import { renderSounds } from "./table/sounds.js";
import { renderChipPanel, maybeAutoBuyin } from "./table/chip-panel.js";
import { renderLedger } from "./table/ledger.js";
import { renderThrow } from "./table/throw.js";
import { renderEntertainment } from "./entertainment.js";

export function render() {
  const st = rt.STATE;
  if (!st) return;
  renderHeader(st);
  renderBoard(st);
  renderSeats(st);
  renderBets(st);
  renderActions(st);
  renderRit(st);
  renderFeedback(st);
  renderLive(st);
  maybeRenderHistoryLog(st);
  renderSounds(st);
  renderChipPanel(st);
  maybeAutoBuyin(st);
  renderThrow(st);
  renderEntertainment(st);
  if (!$("#ledgerMask").hidden) renderLedger(st);
  loc($("#tableView"));
}
