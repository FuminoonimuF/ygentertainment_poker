/* 音效单例:重复音 80ms 内去抖;未就绪(首帧渲染前)静默。 */
const SFX_FILES = {
  deal: "card-place.mp3", fold: "fold.mp3", chips: "chips.mp3",
  winner: "winner.mp3", tap: "two-taps.mp3", turn: "turn-prompt.wav",
  rit: "rit-beep.wav",
  "throw-tomato": "throw-tomato.wav", "throw-egg": "throw-egg.wav",
  "throw-slipper": "throw-slipper.wav", "throw-water": "throw-water.wav",
  "throw-poop": "throw-poop.wav", "throw-cappuccino": "throw-cappuccino.wav",
  "throw-whoosh": "throw-whoosh.wav", "rocket-launch": "rocket-launch.wav",
  streak: "streak.wav", badbeat: "badbeat.wav",
};
const SFX_VOL = {
  deal: 0.5, fold: 0.6, chips: 0.45, winner: 0.6, tap: 0.4, turn: 0.55, rit: 0.7,
  "throw-tomato": 0.55, "throw-egg": 0.6, "throw-slipper": 0.6,
  "throw-water": 0.55, "throw-poop": 0.5, "throw-cappuccino": 0.55,
  "throw-whoosh": 0.45, "rocket-launch": 0.8, streak: 0.6, badbeat: 0.7,
};
let lastSfx = { name: "", t: 0 };
// 音频也加版本号,避免 WebView 缓存住旧音效
const SFX_VER = "20261225";
let ready = false;
let master = 1;

export function setSfxVolume(v) {
  const n = Number(v);
  master = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}
export function getSfxVolume() { return master; }

export function isSfxReady() { return ready; }
export function setSfxReady(v) { ready = !!v; }

/* 不做就绪门控的底层播放,复局器直接使用。 */
export function playSfxNow(name, delay, vol) {
  setTimeout(() => {
    if (master <= 0.001) return;
    const now = performance.now();
    if (name === lastSfx.name && now - lastSfx.t < 80) return;
    lastSfx = { name, t: now };
    try {
      const a = new Audio("sfx/" + (SFX_FILES[name] || SFX_FILES.deal)
        + "?v=" + SFX_VER);
      const base = vol || SFX_VOL[name] || 0.5;
      a.volume = Math.min(1, Math.max(0, base * master));
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* ignore */ }
  }, delay || 0);
}

export function playSfx(name, delay, vol) {
  if (!ready) return;
  playSfxNow(name, delay, vol);
}

/* ---------------- 大底池特效合成音(无外部音频文件) ---------------- */
let audioCtx = null;
function getAudioCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  } catch (e) { return null; }
}
function noiseBuffer(ac, secs) {
  const len = Math.max(1, Math.floor(ac.sampleRate * secs));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}
function playNoise(ac, out, type, freq, q, gain, t0, dur, sweepTo) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, dur + 0.1);
  const flt = ac.createBiquadFilter();
  flt.type = type; flt.frequency.setValueAtTime(freq, t0);
  if (sweepTo) flt.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t0 + dur);
  flt.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + dur * 0.22);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt); flt.connect(g); g.connect(out);
  src.start(t0); src.stop(t0 + dur + 0.05);
}
function playTone(ac, out, type, f0, f1, gain, t0, dur) {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(out);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

/* 按当前选择的大底池特效播放对应合成音;受总音量 master 控制 */
export function playBigPotSound(style) {
  if (!ready || master <= 0.001) return;
  if (!style || style === "rocket") {
    playSfxNow("rocket-launch", 60, 0.75);
    return;
  }
  const ac = getAudioCtx();
  if (!ac) return;
  const t0 = ac.currentTime + 0.03;
  const out = ac.createGain();
  out.gain.value = Math.min(0.9, 0.72 * master);
  out.connect(ac.destination);
  if (style === "volcano") {
    playTone(ac, out, "sine", 82, 34, 0.9, t0, 1.9);
    playTone(ac, out, "sawtooth", 46, 28, 0.35, t0, 1.7);
    playNoise(ac, out, "bandpass", 180, 0.8, 0.55, t0, 2.0, 720);
    playNoise(ac, out, "lowpass", 320, 0.5, 0.35, t0 + 0.1, 1.6, 60);
  } else if (style === "earthquake") {
    playTone(ac, out, "sine", 52, 30, 0.9, t0, 2.8);
    playTone(ac, out, "square", 34, 26, 0.25, t0, 2.6);
    playNoise(ac, out, "lowpass", 95, 1.2, 0.75, t0, 2.9, 42);
    playNoise(ac, out, "bandpass", 420, 2.0, 0.22, t0 + 0.25, 2.2, 180);
  } else if (style === "tsunami") {
    playNoise(ac, out, "lowpass", 420, 0.6, 0.25, t0, 2.4, 2600);
    playNoise(ac, out, "bandpass", 900, 1.0, 0.5, t0 + 0.35, 2.2, 2200);
    playTone(ac, out, "sine", 110, 58, 0.5, t0, 2.3);
    playNoise(ac, out, "highpass", 1800, 0.7, 0.2, t0 + 1.1, 1.3, 4200);
  } else if (style === "blackhole") {
    playTone(ac, out, "sine", 420, 38, 0.65, t0, 2.7);
    playTone(ac, out, "triangle", 210, 24, 0.35, t0 + 0.1, 2.5);
    playTone(ac, out, "sine", 58, 28, 0.85, t0 + 0.35, 2.4);
    playNoise(ac, out, "bandpass", 1200, 2.2, 0.22, t0, 2.2, 140);
  }
}
