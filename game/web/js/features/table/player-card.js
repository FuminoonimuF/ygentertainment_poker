/* 玩家资料弹窗与能力雷达图。 */
import { $ } from "../../core/dom.js";
import { escapeHtml } from "../../core/format.js";
import { tt, loc } from "../../core/i18n.js";
import { absFlask } from "../../core/env.js";

/* ---------------- 玩家资料 / 雷达 ---------------- */
function radarSvg(axes, color) {
  if (!axes || !axes.length) return "";
  const n = axes.length, cx = 110, cy = 106, R = 64;
  const pt = (i, r) => {
    const a = -Math.PI / 2 + i * 2 * Math.PI / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  let g = "";
  [0.25, 0.5, 0.75, 1].forEach((f) => {
    g += `<polygon points="${axes.map((_, i) => pt(i, R * f).join(",")).join(" ")}" ` +
      `fill="none" stroke="rgba(255,255,255,.14)" stroke-width="1"/>`;
  });
  axes.forEach((_, i) => {
    const [x, y] = pt(i, R);
    g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" ` +
      `stroke="rgba(255,255,255,.12)" stroke-width="1"/>`;
  });
  const dataPts = axes.map((a, i) =>
    pt(i, R * Math.max(0.04, Math.min(100, Number(a.value) || 0) / 100)));
  g += `<polygon points="${dataPts.map((p) => p.join(",")).join(" ")}" ` +
    `fill="${color}" fill-opacity="0.20" stroke="${color}" stroke-width="2" ` +
    `stroke-linejoin="round"/>`;
  dataPts.forEach((p) => {
    g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="${color}"/>`;
  });
  axes.forEach((a, i) => {
    const [x, y] = pt(i, R + 18);
    const anchor = Math.abs(x - cx) < 12 ? "middle" : (x > cx ? "start" : "end");
    g += `<text x="${x.toFixed(1)}" y="${(y - 1).toFixed(1)}" ` +
      `text-anchor="${anchor}" font-size="9.5" font-weight="700" fill="#fff">` +
      `${escapeHtml(a.name)}</text>`;
    g += `<text x="${x.toFixed(1)}" y="${(y + 10).toFixed(1)}" ` +
      `text-anchor="${anchor}" font-size="9" fill="#a9b3bd">` +
      `${Math.round(Number(a.value) || 0)}</text>`;
  });
  return `<svg class="rd-svg" viewBox="0 0 220 220">${g}</svg>`;
}

let playerReq = 0;
function openPlayer(identity, name, avatar) {
  const req = ++playerReq;
  $("#playerMask").hidden = false;
  $("#playerName").textContent = name || "";
  $("#playerSig").textContent = "";
  $("#playerHint").textContent = tt("加载中…");
  $("#dataRadar").innerHTML = "";
  $("#pnppRadar").innerHTML = "";
  const av = $("#playerAvatar");
  if (avatar) av.innerHTML = `<img src="${escapeHtml(absFlask(avatar))}">`;
  else av.textContent = (name || "?").slice(0, 1).toUpperCase();
  loc($("#playerMask"));
  if (!identity) { $("#playerHint").textContent = tt("暂无数据"); return; }
  const base = location.port === "8001"
    ? `${location.protocol}//${location.hostname}:8787` : "";
  const get = (u) => fetch(base + u, { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  Promise.all([
    get(`/api/player/${encodeURIComponent(identity)}`),
    get(`/api/rank/${encodeURIComponent(identity)}`),
  ]).then(([prof, rank]) => {
    if (req !== playerReq || $("#playerMask").hidden) return;
    if (prof) {
      if (prof.avatar_url) av.innerHTML = `<img src="${escapeHtml(absFlask(prof.avatar_url))}">`;
      $("#playerSig").textContent = prof.signature || tt("暂无签名");
      const career = prof.career || {};
      const defs = [
        ["vpip_pct", 80, "VPIP"], ["pfr_pct", 60, "PFR"],
        ["threebet_pct", 20, "3Bet"], ["af", 5, "AF"],
        ["cbet_pct", 90, "CBet"], ["wtsd_pct", 50, "WTSD"],
        ["wsd_pct", 100, "W$SD"],
      ];
      const dataAxes = defs.map(([k, cap, label]) => {
        const raw = career[k];
        const v = raw == null ? 0 : Math.max(0, Math.min(100, raw / cap * 100));
        return { name: label, value: v };
      });
      $("#dataRadar").innerHTML = radarSvg(dataAxes, "#2fae66");
      if (rank && rank.axes && rank.axes.length) {
        const pnppAxes = rank.axes.map((a) => ({
          name: a.name, value: Number(a.value) || 0,
        }));
        $("#pnppRadar").innerHTML = radarSvg(pnppAxes, "#f0c24e");
      } else {
        $("#pnppRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无 PNPP 数据"))}</p>`;
      }
      $("#playerHint").textContent = "";
    } else {
      $("#playerHint").textContent = tt("暂无数据");
      $("#dataRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无数据"))}</p>`;
      $("#pnppRadar").innerHTML = `<p class="up-hint">${escapeHtml(tt("暂无数据"))}</p>`;
    }
    loc($("#playerMask"));
  });
}

export { openPlayer };
