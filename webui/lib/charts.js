/* 轻量 SVG 图表库(无外部依赖),遵循 dataviz 规范:
 * - 8 槽位校验配色,固定顺序、颜色跟随实体;>8 系列用线型辅助编码(dash:false 关闭)
 * - 2px 折线、细网格、文字用墨色(直接写 presentation 属性,便于导出 PNG)
 * - >=2 系列必有图例 + 线尾直接标注;折线带十字线+tooltip,散点/柱带逐点 tooltip
 * - 单 y 轴;不同量纲请调用方拆成多张图
 * - xType: "num" | "date"(YYYY-MM-DD) | "time"(HH:MM)
 *          | "category"(序数轴:仅有数据的 x 值等距排列,跳过空窗期,
 *            刻度显示真实值;窄屏时图例自动移至图下方)
 */
(function (global) {
  const PALETTE_LIGHT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100",
    "#e87ba4", "#008300", "#6250d6", "#e34948"];
  const PALETTE_DARK = ["#3987e5", "#d95926", "#199e70", "#c98500",
    "#d55181", "#008300", "#9085e9", "#e66767"];
  const LS = ["", "6 4", "2 3"];

  /* 主题:优先 html[data-theme](看板手动切换的浅/深色),
   * 未设置时跟随系统;墨色/网格/底色直接读 CSS 变量,与页面 Material
   * 主题保持一致(取到的是解析后的具体色值,导出 PNG 不受影响) */
  function theme() {
    const root = document.documentElement;
    const attr = root.getAttribute("data-theme");
    const dark = attr ? attr === "dark"
      : !!(global.matchMedia &&
           global.matchMedia("(prefers-color-scheme: dark)").matches);
    let cs = null;
    try { cs = global.getComputedStyle(root); } catch (e) { /* noop */ }
    const v = (name, fb) => {
      const s = cs ? (cs.getPropertyValue(name) || "").trim() : "";
      return s || fb;
    };
    return {
      dark,
      palette: dark ? PALETTE_DARK : PALETTE_LIGHT,
      ink: v("--ink", dark ? "#e4e6eb" : "#1c1b1f"),
      ink2: v("--ink-2", dark ? "#b6bcc8" : "#5b6470"),
      grid: v("--line", dark ? "#363a43" : "#dfe4ec"),
      surface: v("--surface", dark ? "#1c1e23" : "#ffffff"),
    };
  }

  function styles(keys) {
    const t = theme();
    const out = {};
    keys.slice().sort().forEach((k, i) => {
      out[k] = {
        color: t.palette[i % t.palette.length],
        dash: LS[Math.min(Math.floor(i / t.palette.length), LS.length - 1)],
      };
    });
    return out;
  }

  const NS = "http://www.w3.org/2000/svg";
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function txt(node, s, t, size) {
    node.textContent = s;
    node.setAttribute("fill", t.ink2);
    node.setAttribute("font-size", size || 11);
    node.setAttribute("font-family",
      "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif");
    return node;
  }

  function fmtNum(v) {
    if (v == null || v === "") return "-";
    const n = Number(v);
    return (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("zh-CN",
      { maximumFractionDigits: 1 });
  }

  function niceTicks(min, max, count) {
    if (min === max) { min -= 1; max += 1; }
    const span = max - min;
    const step0 = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    let step = 10 * mag;
    for (const n of [1, 2, 2.5, 5, 10]) {
      if (n * mag >= step0) { step = n * mag; break; }
    }
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) {
      ticks.push(Math.round(v * 1000) / 1000);
    }
    return ticks;
  }

  const toMin = (hm) => {
    const [h, m] = String(hm).split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const minToHM = (v) =>
    String(Math.floor(v / 60) % 24).padStart(2, "0") + ":" +
    String(Math.round(v % 60)).padStart(2, "0");
  /* 日期刻度标签:兼容 "YYYY-MM-DD" 字符串与时间戳两种输入 */
  const fmtDateTick = (v) => {
    if (typeof v !== "number") return String(v).slice(5);
    const d = new Date(v);
    return String(d.getUTCMonth() + 1).padStart(2, "0") + "-" +
      String(d.getUTCDate()).padStart(2, "0");
  };

  /* 移动端适配:未显式给 width 时,按容器实际像素宽渲染(viewBox 1:1,
   * 文字不会因缩放变小);容器不可见(clientWidth=0)时回退默认宽 */
  function autoW(host, dflt) {
    const cw = host && host.clientWidth ? Math.round(host.clientWidth) : 0;
    if (!cw) return dflt;
    return Math.max(300, Math.min(dflt, cw));
  }
  const isNarrow = (w) => w < 620;

  /* 触摸 tooltip:touchstart/touchmove 显示,抬手 2s 后自动隐藏
   * (preventDefault 阻止图表区域内滚动,与主流图表库行为一致) */
  function touchify(node, move, leave) {
    let hideT = null;
    const pt = (ev) => (ev.touches && ev.touches.length)
      ? { clientX: ev.touches[0].clientX, clientY: ev.touches[0].clientY }
      : null;
    const on = (ev) => {
      const p = pt(ev);
      if (!p) return;
      ev.preventDefault();
      clearTimeout(hideT);
      move(p);
    };
    node.addEventListener("touchstart", on, { passive: false });
    node.addEventListener("touchmove", on, { passive: false });
    node.addEventListener("touchend", () => {
      clearTimeout(hideT);
      hideT = setTimeout(() => leave && leave(), 2000);
    });
    node.addEventListener("touchcancel", () => {
      clearTimeout(hideT);
      if (leave) leave();
    });
  }

  function tooltip(host) {
    let tip = host.querySelector(".pn-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "pn-tip";
      host.appendChild(tip);
    }
    return tip;
  }
  function showTip(host, x, y, html) {
    const tip = tooltip(host);
    tip.innerHTML = html;
    tip.style.display = "block";
    const r = host.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let px = x + 14, py = y - th - 10;
    if (px + tw > r.width - 4) px = x - tw - 14;
    if (py < 4) py = y + 14;
    tip.style.left = px + "px";
    tip.style.top = py + "px";
  }
  function hideTip(host) {
    const tip = host.querySelector(".pn-tip");
    if (tip) tip.style.display = "none";
  }
  function emptyNote(t) {
    return `<div class="pn-empty" style="color:${t.ink2}">暂无数据</div>`;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  /* ------------------------------------------------------------------ */
  /* 折线图。opts 除 series/xType/xLabel/yLabel/width/height 外支持:      */
  /*   dash:false     全部实线(>8 系列时也不再用虚线编码)               */
  /*   points:false   不在数据点上画圆点                                 */
  /*   xType:"category" 序数轴:只取排序后的唯一 x 值(如对局日期)作     */
  /*                  刻度,跳过无数据的空窗期,刻度仍显示真实日期;       */
  /*                  窄屏时图例自动移到图下方,不遮挡绘图区               */
  /* ------------------------------------------------------------------ */
  function line(host, opts) {
    host.innerHTML = "";
    const t = theme();
    const series = (opts.series || []).filter((s) => s.points.length);
    if (!series.length) { host.innerHTML = emptyNote(t); return null; }
    const W = opts.width || autoW(host, 960);
    const narrow = isNarrow(W);
    const M = narrow ? { l: 46, r: 72, t: 14, b: 34 }
                     : { l: 64, r: 96, t: 18, b: 40 };
    const xType = opts.xType || "num";

    /* category 轴:唯一 x 值排序(ISO 日期按字符串序即时间序)→ 序号 */
    let cats = null, catIdx = null;
    if (xType === "category") {
      const set = new Set();
      series.forEach((s) => s.points.forEach(([x]) => set.add(x)));
      cats = [...set].sort((a, b) =>
        (typeof a === "number" && typeof b === "number")
          ? a - b : String(a).localeCompare(String(b)));
      catIdx = new Map(cats.map((c, i) => [c, i]));
    }
    const toX = (v) => xType === "category" ? catIdx.get(v)
      : xType === "date" ? +new Date(v)
      : xType === "time" ? toMin(v) : Number(v);
    const fmtX = (v) => xType === "category" ? fmtCatTick(cats[v])
      : xType === "date" ? fmtDateTick(v)
      : xType === "time" ? minToHM(v) : fmtNum(v);

    const xs = [], ys = [];
    series.forEach((s) => s.points.forEach(([x, y]) => {
      xs.push(toX(x)); ys.push(y);
    }));
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys, 0), y1 = Math.max(...ys, 0);
    const pad = (y1 - y0) * 0.08 || 1;
    y0 -= pad; y1 += pad;

    /* 窄屏且多系列:图例移到图表下方多列排布,不遮挡主体;
     * 画布总高 H = 绘图区高 PH + 图例带高度 */
    const legendBelow = narrow && series.length >= 2;
    const lgCols = legendBelow ? Math.max(1, Math.min(series.length,
      Math.floor((W - M.l - M.r + 30) / 118))) : 1;
    const lgRows = legendBelow ? Math.ceil(series.length / lgCols) : 0;
    const PH = opts.height || (narrow ? 300 : 420);
    const H = PH + (legendBelow ? lgRows * 15 + 16 : 0);

    const sx = (v) => M.l + (v - x0) / ((x1 - x0) || 1) * (W - M.l - M.r);
    const sy = (v) => PH - M.b - (v - y0) / (y1 - y0) * (PH - M.t - M.b);

    const svg = el("svg", {
      viewBox: `0 0 ${W} ${H}`, width: W, height: H,
      xmlns: NS, class: "pn-svg",
    }, host);
    el("rect", { x: 0, y: 0, width: W, height: H, fill: t.surface }, svg);
    niceTicks(y0, y1, narrow ? 5 : 6).forEach((v) => {
      el("line", { x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v), stroke: t.grid, "stroke-width": 1 }, svg);
      txt(el("text", { x: M.l - 8, y: sy(v) + 4, "text-anchor": "end" }, svg), fmtNum(v), t);
    });
    const parts = narrow ? 4 : 8;
    const xt = xType === "category" ? catTicks(x0, x1, parts)
      : xType === "date" ? dateTicks(x0, x1, parts)
      : xType === "time" ? timeTicks(x0, x1, parts)
      : niceTicks(x0, x1, narrow ? 4 : 7);
    xt.forEach((v) => {
      const X = sx(v);
      el("line", { x1: X, x2: X, y1: M.t, y2: PH - M.b, stroke: t.grid, "stroke-width": 0.6 }, svg);
      txt(el("text", { x: X, y: PH - M.b + 18, "text-anchor": "middle" }, svg), fmtX(v), t);
    });
    if (y0 < 0 && y1 > 0) {
      el("line", { x1: M.l, x2: W - M.r, y1: sy(0), y2: sy(0), stroke: t.ink2, "stroke-width": 1, "stroke-dasharray": "4 4" }, svg);
    }
    txt(el("text", { x: M.l, y: PH - 6 }, svg), opts.xLabel || "", t);
    txt(el("text", { x: 14, y: M.t + 4 }, svg), opts.yLabel || "", t);

    const st = styles(series.map((s) => s.id));
    const useDash = opts.dash !== false;
    const showDots = opts.points !== false;
    const flat = [];
    series.forEach((s) => {
      const c = st[s.id];
      const pts = s.points.map(([x, y]) => [sx(toX(x)), sy(y), x, y]);
      const d = pts.map((p, i) => (i ? "L" : "M") +
        p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
      el("path", { d, fill: "none", stroke: c.color, "stroke-width": 2,
        "stroke-dasharray": useDash ? (c.dash || null) : null }, svg);
      if (showDots && s.points.length <= 60) {
        pts.forEach((p) => el("circle", { cx: p[0], cy: p[1], r: 3, fill: c.color, stroke: t.surface, "stroke-width": 1.5 }, svg));
      }
      const last = pts[pts.length - 1];
      const tail = (narrow && String(s.name).length > 7)
        ? String(s.name).slice(0, 6) + "…" : s.name;
      txt(el("text", { x: last[0] + 5, y: last[1] + 4 }, svg), tail, t,
        narrow ? 10.5 : 11);
      pts.forEach((p) => flat.push({ X: p[0], Y: p[1], x: p[2], y: p[3], s, c }));
    });

    if (series.length >= 2) {
      const lg = el("g", {}, svg);
      const lgLabel = (s, maxLen) => {
        const label = `${s.name} ${fmtNum(s.points[s.points.length - 1][1])}`;
        return label.length > maxLen ? label.slice(0, maxLen - 1) + "…" : label;
      };
      if (legendBelow) {
        /* 底部图例带:按列优先均衡排布 */
        const colW = (W - M.l - M.r + 24) / lgCols;
        series.forEach((s, i) => {
          const c = st[s.id];
          const col = Math.floor(i / lgRows), row = i % lgRows;
          const x = M.l - 8 + col * colW;
          const y = PH + 14 + row * 15;
          el("line", { x1: x, x2: x + 16, y1: y, y2: y, stroke: c.color, "stroke-width": 2, "stroke-dasharray": useDash ? (c.dash || null) : null }, lg);
          txt(el("text", { x: x + 21, y: y + 4 }, lg),
            lgLabel(s, Math.max(8, Math.floor(colW / 11))), t, 10.5);
        });
      } else {
        const rowH = narrow ? 15 : 17;
        const lgW = Math.min(narrow ? 170 : 210,
          Math.max(120, W - M.l - M.r - 8));
        el("rect", { x: M.l + 2, y: M.t, width: lgW, height: series.length * rowH + 8, fill: t.surface, "fill-opacity": 0.85, rx: 6 }, lg);
        series.forEach((s, i) => {
          const c = st[s.id];
          const y = M.t + 12 + i * rowH;
          el("line", { x1: M.l + 8, x2: M.l + 26, y1: y, y2: y, stroke: c.color, "stroke-width": 2, "stroke-dasharray": useDash ? (c.dash || null) : null }, lg);
          txt(el("text", { x: M.l + 31, y: y + 4 }, lg),
            lgLabel(s, narrow ? 14 : 60), t, narrow ? 10.5 : 11.5);
        });
      }
    }

    const vx = el("line", { y1: M.t, y2: PH - M.b, stroke: t.ink2, "stroke-width": 1, "stroke-dasharray": "3 3", visibility: "hidden" }, svg);
    const ov = el("rect", { x: M.l, y: M.t, width: W - M.l - M.r, height: PH - M.t - M.b, fill: "transparent" }, svg);
    const move = (pt) => {
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const scale = W / r.width;
      const mx = (pt.clientX - r.left) * scale;
      let best = null;
      flat.forEach((p) => {
        const d = Math.abs(p.X - mx);
        if (!best || d < best.d) best = { d, p };
      });
      if (!best) return;
      vx.setAttribute("x1", best.p.X); vx.setAttribute("x2", best.p.X);
      vx.setAttribute("visibility", "visible");
      const bx = best.p.X;
      const near = flat.filter((p) => Math.abs(p.X - bx) < 2);
      const html = near.map((p) =>
        `<div><span class="dot" style="background:${p.c.color}"></span>` +
        `${esc(p.s.name)}:<b>${fmtNum(p.y)}</b> <i>${fmtXLabel(p.x, xType)}</i></div>`)
        .join("");
      showTip(host, bx / scale, best.p.Y * (r.height / H), html);
    };
    const leave = () => {
      vx.setAttribute("visibility", "hidden"); hideTip(host);
    };
    ov.addEventListener("mousemove", move);
    ov.addEventListener("mouseleave", leave);
    touchify(ov, move, leave);
    return svg;
  }

  const fmtXLabel = (x, xType) => xType === "num" ? "#" + x : x;

  /* category 轴刻度:在 [x0,x1] 序号区间均匀取 parts 段,首尾必含 */
  function catTicks(x0, x1, parts) {
    const n = x1 - x0;
    if (n <= 0) return [x0];
    const cnt = Math.max(1, Math.min(parts || 8, n));
    const out = [];
    for (let i = 0; i <= cnt; i++) out.push(Math.round(x0 + n * i / cnt));
    return [...new Set(out)];
  }
  /* category 刻度标签:ISO 日期显示 MM-DD,其余原样 */
  const fmtCatTick = (v) => {
    const s = String(v);
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(5, 10) : s;
  };

  function dateTicks(x0, x1, parts) {
    parts = parts || 8;
    const days = (x1 - x0) / 86400000;
    const step = Math.max(1, Math.round(days / parts));
    const out = [];
    for (let d = new Date(x0); +d <= x1; d = new Date(+d + step * 86400000)) {
      out.push(+d);
    }
    return out;
  }
  function timeTicks(x0, x1, parts) {
    parts = parts || 8;
    const span = x1 - x0;
    const step = Math.max(15, Math.round(span / parts / 15) * 15);
    const out = [];
    for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) out.push(v);
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 散点 / 柱状                                                         */
  /* ------------------------------------------------------------------ */
  function scatter(host, opts) {
    host.innerHTML = "";
    const t = theme();
    const pts = opts.points || [];
    if (!pts.length) { host.innerHTML = emptyNote(t); return null; }
    const W = opts.width || autoW(host, 720);
    const narrow = isNarrow(W);
    const H = opts.height || (narrow ? Math.round(W * 0.85) : 480);
    const M = narrow ? { l: 42, r: 16, t: 14, b: 36 }
                     : { l: 60, r: 24, t: 18, b: 44 };
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs) * 0.9, x1 = Math.max(...xs) * 1.1;
    const y0 = Math.min(...ys) * 0.9, y1 = Math.max(...ys) * 1.1;
    const sx = (v) => M.l + (v - x0) / ((x1 - x0) || 1) * (W - M.l - M.r);
    const sy = (v) => H - M.b - (v - y0) / ((y1 - y0) || 1) * (H - M.t - M.b);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, xmlns: NS, class: "pn-svg" }, host);
    el("rect", { x: 0, y: 0, width: W, height: H, fill: t.surface }, svg);
    niceTicks(y0, y1, narrow ? 5 : 6).forEach((v) => {
      el("line", { x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v), stroke: t.grid }, svg);
      txt(el("text", { x: M.l - 8, y: sy(v) + 4, "text-anchor": "end" }, svg), fmtNum(v), t);
    });
    niceTicks(x0, x1, narrow ? 4 : 6).forEach((v) => {
      el("line", { x1: sx(v), x2: sx(v), y1: M.t, y2: H - M.b, stroke: t.grid, "stroke-width": 0.6 }, svg);
      txt(el("text", { x: sx(v), y: H - M.b + 18, "text-anchor": "middle" }, svg), fmtNum(v), t);
    });
    txt(el("text", { x: M.l, y: H - 6 }, svg), opts.xLabel || "", t);
    txt(el("text", { x: 14, y: M.t + 4 }, svg), opts.yLabel || "", t);
    const st = styles(pts.map((p) => p.id));
    pts.forEach((p) => {
      const c = st[p.id];
      const node = el("circle", {
        cx: sx(p.x), cy: sy(p.y), r: Math.max(6, Math.min(22, p.r || 8)),
        fill: c.color, "fill-opacity": 0.8, stroke: t.surface, "stroke-width": 2,
      }, svg);
      txt(el("text", { x: sx(p.x) + 10, y: sy(p.y) - 8 }, svg), p.label, t,
        narrow ? 10.5 : 11);
      const move = (pt) => {
        const r = host.getBoundingClientRect();
        showTip(host, pt.clientX - r.left, pt.clientY - r.top,
          `<div><b>${esc(p.label)}</b></div><div>${esc(p.sub || "")}</div>` +
          `<div>${opts.xLabel}: ${fmtNum(p.x)} · ${opts.yLabel}: ${fmtNum(p.y)}</div>`);
      };
      const leave = () => hideTip(host);
      node.addEventListener("mousemove", move);
      node.addEventListener("mouseleave", leave);
      touchify(node, move, leave);
    });
    return svg;
  }

  function bars(host, opts) {
    host.innerHTML = "";
    const t = theme();
    const items = opts.items || [];
    if (!items.length) { host.innerHTML = emptyNote(t); return null; }
    const W = opts.width || autoW(host, 720);
    const narrow = isNarrow(W);
    const H = opts.height || (narrow ? 220 : 260);
    const M = narrow ? { l: 46, r: 12, t: 12, b: 40 }
                     : { l: 64, r: 16, t: 14, b: 46 };
    const vals = items.map((i) => i.value);
    let y0 = Math.min(...vals, 0), y1 = Math.max(...vals, 0);
    const pad = (y1 - y0) * 0.1 || 1; y0 -= pad; y1 += pad;
    const sy = (v) => H - M.b - (v - y0) / (y1 - y0) * (H - M.t - M.b);
    const bw = (W - M.l - M.r) / items.length;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, xmlns: NS, class: "pn-svg" }, host);
    el("rect", { x: 0, y: 0, width: W, height: H, fill: t.surface }, svg);
    niceTicks(y0, y1, 5).forEach((v) => {
      el("line", { x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v), stroke: t.grid }, svg);
      txt(el("text", { x: M.l - 8, y: sy(v) + 4, "text-anchor": "end" }, svg), fmtNum(v), t);
    });
    el("line", { x1: M.l, x2: W - M.r, y1: sy(0), y2: sy(0), stroke: t.ink2, "stroke-width": 1 }, svg);
    const st = styles(items.map((i) => i.id || i.label));
    /* 抽稀 x 轴标签:每个标签约需 34px,按可用宽度决定间隔,避免窄屏重叠 */
    const plotW = W - M.l - M.r;
    const labelStep = Math.max(1, Math.ceil(items.length / (plotW / 34)));
    items.forEach((it, i) => {
      const x = M.l + i * bw + bw * 0.18;
      const y = Math.min(sy(it.value), sy(0));
      const h = Math.abs(sy(it.value) - sy(0));
      const c = st[it.id || it.label];
      const node = el("rect", {
        x, y, width: bw * 0.64, height: Math.max(1.5, h), rx: 3, fill: c.color,
      }, svg);
      if (i % labelStep === 0 || i === items.length - 1) {
        txt(el("text", {
          x: x + bw * 0.32, y: H - M.b + 16, "text-anchor": "middle",
        }, svg), String(it.label).slice(5), t, narrow ? 10 : 11);
      }
      const move = (pt) => {
        const r = host.getBoundingClientRect();
        showTip(host, pt.clientX - r.left, pt.clientY - r.top,
          `<div><b>${esc(it.label)}</b>: ${fmtNum(it.value)}</div>`);
      };
      const leave = () => hideTip(host);
      node.addEventListener("mousemove", move);
      node.addEventListener("mouseleave", leave);
      touchify(node, move, leave);
    });
    txt(el("text", { x: 14, y: M.t + 4 }, svg), opts.yLabel || "", t);
    return svg;
  }

  /* 导出 PNG:SVG(自带 presentation 属性)→ canvas → 下载 */
  function exportPNG(host, filename, scale) {
    const svg = host.querySelector("svg");
    if (!svg) return false;
    const vb = (svg.getAttribute("viewBox") || "0 0 960 420").split(/\s+/)
      .map(Number);
    const k = scale || (vb[2] < 620 ? 3 : 2);   /* 窄屏图表导出时放大,保持清晰 */
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    img.onload = () => {
      const cv = document.createElement("canvas");
      cv.width = vb[2] * k; cv.height = vb[3] * k;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = theme().surface;
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      cv.toBlob((blob) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }, "image/png");
    };
    img.src = url;
    return true;
  }

  global.PNCharts = { line, scatter, bars, styles, theme, fmtNum, exportPNG };
})(window);
