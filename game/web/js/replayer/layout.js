/* 座位布局:按舞台尺寸把玩家均匀分布在椭圆上。 */
import { $ } from "../core/dom.js";

export function layoutPositions(frame) {
  const stage = $("#tableStage");
  const w = (stage && stage.clientWidth) || 390;
  const h = (stage && stage.clientHeight) || 560;
  const ordered = frame.players.slice().sort((a, b) => a.seat - b.seat);
  const n = Math.max(1, ordered.length);
  const landscape = w > h;
  const mx = landscape ? Math.max(44, w * 0.055) : Math.max(44, w * 0.115);
  const my = landscape ? Math.max(52, h * 0.15) : Math.max(74, h * 0.16);
  const cx = w / 2, cy = h / 2;
  const a = Math.max(1, cx - mx), b = Math.max(1, cy - my);
  const map = new Map();
  ordered.forEach((p, idx) => {
    const ang = (90 + idx * 360 / n) * Math.PI / 180;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const tx = Math.abs(cos) > 1e-6 ? a / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-6 ? b / Math.abs(sin) : Infinity;
    const t = Math.min(tx, ty);
    map.set(p.pid, {
      left: (cx + t * cos) / w * 100,
      top: (cy + t * sin) / h * 100,
    });
  });
  return map;
}