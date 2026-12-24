/* YGEPN 统一登录页:表单交互、安全回跳与科技感动态背景 */
(() => {
  "use strict";

  const REMEMBER_KEY = "pn_remember_user";
  const $ = (id) => document.getElementById(id);

  const form = $("loginForm");
  const userInput = $("username");
  const passInput = $("password");
  const passToggle = $("passToggle");
  const rememberBox = $("rememberUser");
  const errBox = $("loginErr");
  const submitBtn = $("submitBtn");
  const submitLabel = submitBtn?.querySelector(".submit-label");
  const logoutNotice = $("logoutNotice");
  if (!form || !userInput || !passInput || !submitBtn) return;

  /* ---------- 安全 next:仅允许回到同源 /ui/ 或 /game/ ---------- */
  function safeNext(raw) {
    const fallback = "/ui/";
    const s = (raw || "").trim();
    if (!s || s[0] !== "/" || s[1] === "/" || s[1] === "\\") return fallback;
    if (/[\u0000-\u001f\u007f\\]/.test(s)) return fallback;
    let u;
    try { u = new URL(s, location.origin); } catch (_) { return fallback; }
    if (u.origin !== location.origin) return fallback;
    const path = u.pathname;
    if (path.includes("%") || path.split("/").includes("..")) return fallback;
    if (path === "/login" || path === "/login/" || path.startsWith("/auth/")) return fallback;
    const ok = path === "/ui" || path.startsWith("/ui/") ||
               path === "/game" || path.startsWith("/game/");
    if (!ok) return fallback;
    if (path === "/ui" || path === "/game") u.pathname = path + "/";
    return u.pathname + u.search + u.hash;
  }

  const params = new URLSearchParams(location.search);
  const nextTarget = safeNext(params.get("next"));

  if (params.get("logout") === "1" && logoutNotice) {
    logoutNotice.hidden = false;
  }
  if (params.has("logout")) {
    params.delete("logout");
    const q = params.toString();
    try {
      history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
    } catch (_) { /* 忽略 */ }
  }

  /* ---------- 记住用户名 ---------- */
  try {
    const remembered = localStorage.getItem(REMEMBER_KEY) || "";
    if (remembered && !userInput.value) {
      userInput.value = remembered;
      if (rememberBox) rememberBox.checked = true;
    }
  } catch (_) { /* 隐私模式等 */ }

  /* ---------- 全站共享语言切换 ---------- */
  const langSel = $("loginLang");
  if (langSel && window.I18N) {
    langSel.value = I18N.lang;
    langSel.addEventListener("change", () => I18N.set(langSel.value));
  }

  /* ---------- 显示/隐藏密码 ---------- */
  if (passToggle) {
    passToggle.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const show = passInput.type === "password";
      passInput.type = show ? "text" : "password";
      passToggle.classList.toggle("visible", show);
      const label = show ? "隐藏密码" : "显示密码";
      passToggle.setAttribute("aria-label", label);
      passToggle.title = label;
      passInput.focus({ preventScroll: true });
    });
  }

  /* ---------- 错误与加载状态 ---------- */
  let busy = false;
  let errTimer = 0;

  function showError(msg) {
    if (!errBox) return;
    errBox.textContent = msg || "登录失败，请稍后重试";
    errBox.hidden = false;
    clearTimeout(errTimer);
    errTimer = setTimeout(() => { errBox.hidden = true; }, 6000);
  }

  function clearError() {
    if (errBox) errBox.hidden = true;
    clearTimeout(errTimer);
  }

  function setBusy(on) {
    busy = on;
    submitBtn.disabled = on;
    submitBtn.classList.toggle("loading", on);
    submitBtn.setAttribute("aria-busy", on ? "true" : "false");
    if (submitLabel) submitLabel.textContent = on ? "验证中…" : "登录";
  }

  [userInput, passInput].forEach((el) => {
    el.addEventListener("input", () => {
      if (!errBox?.hidden) clearError();
    });
  });

  /* ---------- 提交登录 ---------- */
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    clearError();

    const username = userInput.value.trim();
    const password = passInput.value;
    if (!username) {
      showError("请输入用户名");
      userInput.focus();
      return;
    }
    if (!password) {
      showError("请输入密码");
      passInput.focus();
      return;
    }

    setBusy(true);
    try {
      const resp = await fetch("/api/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ username, password })
      });
      let data = null;
      try { data = await resp.json(); } catch (_) { /* 非 JSON 响应 */ }

      if (!resp.ok || !data || !data.ok) {
        if (resp.status === 429) {
          showError("尝试过于频繁，请稍后再试");
        } else {
          showError((data && data.error) || "用户名或密码错误");
        }
        setBusy(false);
        passInput.select();
        return;
      }

      try {
        if (rememberBox && rememberBox.checked) {
          localStorage.setItem(REMEMBER_KEY, username);
        } else {
          localStorage.removeItem(REMEMBER_KEY);
        }
      } catch (_) { /* 忽略存储异常 */ }

      if (submitLabel) submitLabel.textContent = "正在进入…";
      location.replace(nextTarget);
    } catch (_) {
      showError("网络异常，无法连接登录服务，请检查网络后重试");
      setBusy(false);
    }
  });

  /* 浏览器后退恢复页面时复位按钮 */
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      setBusy(false);
      clearError();
    }
  });

  /* 聚焦首个空输入框 */
  requestAnimationFrame(() => {
    const target = userInput.value ? passInput : userInput;
    try { target.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
  });

  /* ---------- 动态背景:漂浮节点、连线与数据流 ---------- */
  const canvas = $("fxCanvas");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let W = 0, H = 0, DPR = 1;
  let particles = [];
  let streaks = [];
  let rafId = 0;
  let lastT = 0;
  let running = true;
  const pointer = { x: -9999, y: -9999, active: false };
  const COLORS = ["110, 214, 255", "150, 188, 255", "146, 150, 255", "194, 235, 255"];

  function rand(a, b) { return a + Math.random() * (b - a); }

  function build() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width || window.innerWidth));
    H = Math.max(1, Math.round(rect.height || window.innerHeight));
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    const area = W * H;
    const count = Math.max(28, Math.min(96, Math.round(area / 18000)));
    particles = Array.from({ length: count }, () => {
      const depth = rand(0.35, 1);
      return {
        x: rand(0, W), y: rand(0, H),
        vx: rand(-17, 17) * depth, vy: rand(-23, 10) * depth,
        r: rand(0.7, 1.9) * (0.6 + depth * 0.6),
        a: rand(0.24, 0.74) * depth,
        c: COLORS[(Math.random() * COLORS.length) | 0],
        phase: rand(0, Math.PI * 2),
        twinkle: rand(0.6, 1.8)
      };
    });

    const streakCount = W < 700 ? 6 : 11;
    streaks = Array.from({ length: streakCount }, () => {
      const len = rand(70, 230);
      return {
        x: rand(-len, W), y: rand(0, H),
        len,
        speed: rand(160, 420),
        slope: rand(-0.14, 0.06),
        w: rand(0.6, 1.5),
        a: rand(0.12, 0.34),
        c: COLORS[(Math.random() * COLORS.length) | 0]
      };
    });
  }

  function drawStatic() {
    ctx.clearRect(0, 0, W, H);
    for (const s of streaks) {
      ctx.strokeStyle = `rgba(${s.c}, ${(s.a * 0.6).toFixed(3)})`;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.moveTo(s.x - s.len, s.y + s.len * s.slope);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }
    for (const p of particles) {
      ctx.beginPath();
      ctx.fillStyle = `rgba(${p.c}, ${(p.a * 0.7).toFixed(3)})`;
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawFrame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016);
    lastT = now;
    const t = now / 1000;
    ctx.clearRect(0, 0, W, H);

    // 数据流光束
    for (const s of streaks) {
      s.x += s.speed * dt;
      if (s.x - s.len > W + 40) {
        s.x = -s.len;
        s.y = rand(0, H);
        s.speed = rand(160, 420);
        s.slope = rand(-0.14, 0.06);
        s.len = rand(70, 230);
        s.a = rand(0.12, 0.34);
      }
      const tx = s.x - s.len, ty = s.y + s.len * s.slope;
      const g = ctx.createLinearGradient(tx, ty, s.x, s.y);
      g.addColorStop(0, `rgba(${s.c}, 0)`);
      g.addColorStop(0.78, `rgba(${s.c}, ${(s.a * 0.55).toFixed(3)})`);
      g.addColorStop(1, `rgba(${s.c}, ${s.a.toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();

      const hg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 8);
      hg.addColorStop(0, `rgba(${s.c}, ${(s.a * 0.7).toFixed(3)})`);
      hg.addColorStop(1, `rgba(${s.c}, 0)`);
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 粒子运动 + 鼠标轻微排斥
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.x < -24) p.x = W + 24; else if (p.x > W + 24) p.x = -24;
      if (p.y < -24) p.y = H + 24; else if (p.y > H + 24) p.y = -24;

      if (pointer.active) {
        const dx = p.x - pointer.x, dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 19000 && d2 > 1) {
          const f = (1 - d2 / 19000) * 30 * dt;
          const d = Math.sqrt(d2);
          p.x += (dx / d) * f;
          p.y += (dy / d) * f;
        }
      }
    }

    // 节点连线
    const linkDist = W < 700 ? 106 : 134;
    ctx.lineWidth = 0.7;
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > linkDist * linkDist) continue;
        const d = Math.sqrt(d2);
        const alpha = (1 - d / linkDist) * 0.21;
        ctx.strokeStyle = `rgba(${a.c}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      if (pointer.active) {
        const dx = a.x - pointer.x, dy = a.y - pointer.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 190) {
          const alpha = (1 - d / 190) * 0.32;
          ctx.strokeStyle = `rgba(${a.c}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(pointer.x, pointer.y);
          ctx.stroke();
        }
      }
    }

    // 发光粒子与短拖尾
    for (const p of particles) {
      const tw = 0.72 + Math.sin(t * p.twinkle + p.phase) * 0.28;
      const alpha = Math.min(1, p.a * tw);
      const glow = p.r * 3.6;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glow);
      g.addColorStop(0, `rgba(${p.c}, ${(alpha * 0.55).toFixed(3)})`);
      g.addColorStop(1, `rgba(${p.c}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, glow, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${p.c}, ${(alpha * 0.34).toFixed(3)})`;
      ctx.lineWidth = p.r * 0.85;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * 0.14, p.y - p.vy * 0.14);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      ctx.fillStyle = `rgba(${p.c}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (pointer.active) {
      const g = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 130);
      g.addColorStop(0, "rgba(110, 205, 255, 0.11)");
      g.addColorStop(1, "rgba(110, 205, 255, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, 130, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function loop(now) {
    if (!running) return;
    drawFrame(now);
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (reduceMotion) {
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      drawStatic();
      return;
    }
    if (!rafId) {
      lastT = performance.now();
      rafId = requestAnimationFrame(loop);
    }
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  let resizeTimer = 0;
  function scheduleResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (reduceMotion) stop();
      build();
      if (reduceMotion) start();
      else if (!rafId && running) start();
    }, 120);
  }
  window.addEventListener("resize", scheduleResize);
  if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(canvas.parentElement);
  }

  window.addEventListener("pointermove", (e) => {
    if (reduceMotion) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    pointer.x = x;
    pointer.y = y;
    pointer.active = inside && e.pointerType !== "touch";
  }, { passive: true });
  window.addEventListener("pointerleave", () => { pointer.active = false; });
  window.addEventListener("blur", () => { pointer.active = false; });

  document.addEventListener("visibilitychange", () => {
    running = !document.hidden;
    if (document.hidden) stop();
    else start();
  });

  build();
  start();
})();
