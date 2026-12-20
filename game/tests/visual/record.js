/* 录制器:启动 mock 服务 → 逐场景跑 Playwright → 录屏转 GIF → 写 report.json。
   用法:
     node record.js               # 全部场景(throw + rocket)
     node record.js throw         # 只录道具互动
     node record.js rocket        # 只录火箭
   环境变量:
     BROWSER_CHANNEL=msedge|chrome   (默认 msedge;没有则退回 playwright-core 自带 chromium)
     FFMPEG_PATH=...                 (默认 PATH 里的 ffmpeg)
     HEADLESS=0                      (默认无头)
*/
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startMock } from "./mock_server.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, "out");
const VIEWPORT = { width: 1180, height: 760 };
const PORTRAIT = { width: 390, height: 844 };

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { ...opts, windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => resolve({ code: -1, out: String(e) }));
    p.on("close", (code) => resolve({ code, out }));
    });
}

async function findFfmpeg() {
  const cands = [process.env.FFMPEG_PATH, "ffmpeg", process.env.FFMPEG_EXE].filter(Boolean);
  for (const c of cands) {
    const r = await run(c, ["-version"]);
    if (r.code === 0) return c;
  }
  return null;
}

async function loadPlaywright() {
  const mod = await import("playwright-core");
  return mod.chromium;
}

async function launch(chromium) {
  const channel = process.env.BROWSER_CHANNEL || "msedge";
  const common = { headless: process.env.HEADLESS !== "0", args: ["--autoplay-policy=no-user-gesture-required"] };
  try {
    return await chromium.launch({ channel, ...common });
  } catch (e) {
    return chromium.launch(common);
  }
}

/* 把 Playwright 录屏(webm)转成 GIF:调色板两遍法,大小控制在 640 宽 */
async function toGif(ffmpeg, video, gif, fps = 12) {
  if (!ffmpeg) return { ok: false, reason: "ffmpeg not found" };
  const palette = gif.replace(/\.gif$/, "-palette.png");
  const f1 = await run(ffmpeg, ["-y", "-i", video, "-vf", `fps=${fps},scale=640:-1:flags=lanczos,palettegen=stats_mode=diff`, palette]);
  if (f1.code !== 0) return { ok: false, reason: f1.out.slice(-400) };
  const f2 = await run(ffmpeg, ["-y", "-i", video, "-i", palette,
    "-lavfi", `fps=${fps},scale=640:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3`,
    "-loop", "0", gif]);
  if (f2.code !== 0) return { ok: false, reason: f2.out.slice(-400) };
  fs.rmSync(palette, { force: true });
  return { ok: true, bytes: fs.statSync(gif).size };
}

async function loadScenarios(only) {
  const dir = path.join(HERE, "scenarios");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort();
  const out = [];
  for (const f of files) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    const sc = mod.default;
    if (!sc) continue;
    if (only.length && !only.includes(sc.name)) continue;
    out.push(sc);
  }
  return out;
}

async function recordScenario(chromium, ffmpeg, scenario) {
  const mock = await startMock({ state: scenario.state && scenario.state() });
  const viewport = scenario.viewport || VIEWPORT;
  const runName = scenario.runName || scenario.name;
  const result = {
    name: runName,
    title: scenario.title || scenario.name,
    viewport,
    ok: true,
    gif: null,
    screenshots: [],
    steps: [],
    consoleErrors: [],
    pageErrors: [],
    mock: {},
  };
  const browser = await launch(chromium);
  const context = await browser.newContext({
    viewport,
    recordVideo: { dir: path.join(OUT_DIR, runName, "video"), size: viewport },
  });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") result.consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => result.pageErrors.push(String(e && e.message || e)));
  result.badResponses = [];
  page.on("response", (r) => {
    if (r.status() >= 400) result.badResponses.push(`${r.status()} ${r.url()}`);
  });
  const shot = async (name) => {
    const file = path.join(OUT_DIR, runName, `${name}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file });
    result.screenshots.push(path.basename(file));
    return file;
  };
  const step = (name, ok, extra) => result.steps.push({ name, ok: !!ok, ...(extra || {}) });
  /* Playwright >=1.30: video.path() 返回 Promise,必须等 context 关闭后再取 */
  const videoPath = async () => {
    const v = page.video();
    if (!v) return null;
    try { return await v.path(); } catch (e) { return null; }
  };
  try {
    await page.goto(mock.url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#tableView:not(.hidden)", { timeout: 15000 });
    await page.waitForSelector(".seat:not(.empty)", { timeout: 15000 });
    await page.waitForTimeout(400);
    const ctx = { page, mock, shot, step, result, ss: (name) => page.waitForTimeout(name) };
    await scenario.run(ctx);
  } catch (e) {
    result.ok = false;
    result.error = String(e && e.stack || e);
    try { await shot("error"); } catch (e2) { /* ignore */ }
  }
  const video = await videoPath();
  for (const s of result.steps) if (!s.ok) result.ok = false;
  if (result.consoleErrors.length || result.pageErrors.length) result.ok = false;
  await context.close();
  await browser.close();
  // Playwright 在 context 关闭后把视频落盘
  if (video && fs.existsSync(video)) {
    const dir = path.join(OUT_DIR, runName);
    fs.mkdirSync(dir, { recursive: true });
    const gif = path.join(dir, `${runName}.gif`);
    const enc = await toGif(ffmpeg, video, gif);
    result.gif = enc.ok ? path.relative(HERE, gif) : null;
    if (!enc.ok) { result.gifError = enc.reason; }
    const keep = path.join(dir, "video", path.basename(video));
    if (fs.existsSync(keep)) result.video = path.relative(HERE, keep);
  }
  await mock.close();
  return result;
}

async function main() {
  const only = process.argv.slice(2);
  const started = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const ffmpeg = await findFfmpeg();
  const chromium = await loadPlaywright();
  const scenarios = await loadScenarios(only);
  if (!scenarios.length) {
    console.error("no scenarios matched", only);
    process.exitCode = 1;
    return;
  }
  const report = {
    generatedAt: new Date().toISOString(),
    viewport: VIEWPORT,
    ffmpeg: ffmpeg || null,
    orientations: ["landscape", "portrait"],
    results: [],
  };
  /* 全量跑时,每个场景都过一遍横屏与竖屏;场景自带 viewport 的只跑自己的尺寸 */
  const runs = [];
  for (const sc of scenarios) {
    if (sc.viewport) {
      runs.push(sc);
      continue;
    }
    runs.push(sc);
    if (process.env.ORIENT !== "landscape") {
      runs.push({ ...sc, runName: `${sc.name}@portrait`, viewport: PORTRAIT });
    }
  }
  for (const run of runs) {
    const t0 = Date.now();
    const r = await recordScenario(chromium, ffmpeg, run);
    r.seconds = Math.round((Date.now() - t0) / 100) / 10;
    report.results.push(r);
    const tag = r.ok ? "ok" : "FAIL";
    console.log(`[${tag}] ${r.name} (${r.seconds}s) gif=${r.gif || "-"}` +
      (r.ok ? "" : ` errors=${r.consoleErrors.length + r.pageErrors.length}`));
  }
  report.totalSeconds = Math.round((Date.now() - started) / 100) / 10;
  report.ok = report.results.every((r) => r.ok);
  fs.writeFileSync(path.join(OUT_DIR, "report.json"), JSON.stringify(report, null, 2));
  console.log(`report: out/report.json  ok=${report.ok}  total=${report.totalSeconds}s`);
  process.exitCode = report.ok ? 0 : 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
