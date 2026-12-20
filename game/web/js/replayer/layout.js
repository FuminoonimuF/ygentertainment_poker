/* 座位/下注布局:复用实时牌桌的 PokerNow 几何(桌面/竖屏/横屏)。 */
import { betPositions, seatPositionsFor } from "../core/geometry.js";

function orderedPlayers(frame) {
  return (frame.players || []).slice().sort((a, b) => a.seat - b.seat);
}

export function layoutPositions(frame) {
  return seatPositionsFor(orderedPlayers(frame));
}

export function layoutBetPositions(frame) {
  return betPositions(orderedPlayers(frame));
}
