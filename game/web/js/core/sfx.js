/* 音效单例:重复音 80ms 内去抖;未就绪(首帧渲染前)静默。 */
const SFX_FILES = {
  deal: "card-place.mp3", fold: "fold.mp3", chips: "chips.mp3",
  winner: "winner.mp3", tap: "two-taps.mp3",
  /* 道具互动与火箭:合成音效,路径与既有音效同目录(sfx/) */
  "throw-tomato": "throw-tomato.wav",
  "throw-egg": "throw-egg.wav",
  "throw-slipper": "throw-slipper.wav",
  "throw-water": "throw-water.wav",
  "throw-poop": "throw-poop.wav",
  "throw-cappuccino": "throw-cappuccino.wav",
  "throw-whoosh": "throw-whoosh.wav",
  "rocket-launch": "rocket-launch.wav",
  /* 娱乐层:连胜与 bad beat */
  streak: "streak.wav",
  badbeat: "badbeat.wav",
};
const SFX_VOL = {
  deal: 0.5, fold: 0.6, chips: 0.45, winner: 0.6, tap: 0.4,
  "throw-tomato": 0.55, "throw-egg": 0.6, "throw-slipper": 0.6,
  "throw-water": 0.55, "throw-poop": 0.5, "throw-cappuccino": 0.55,
  "throw-whoosh": 0.45, "rocket-launch": 0.8,
  streak: 0.6, badbeat: 0.7,
};
let lastSfx = { name: "", t: 0 };
let ready = false;

export function isSfxReady() { return ready; }
export function setSfxReady(v) { ready = !!v; }

/* 不做就绪门控的底层播放,复局器直接使用。 */
export function playSfxNow(name, delay, vol) {
  setTimeout(() => {
    const now = performance.now();
    if (name === lastSfx.name && now - lastSfx.t < 80) return;
    lastSfx = { name, t: now };
    try {
      const a = new Audio("sfx/" + (SFX_FILES[name] || SFX_FILES.deal));
      a.volume = Math.min(1, vol || SFX_VOL[name] || 0.5);
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* ignore */ }
  }, delay || 0);
}

export function playSfx(name, delay, vol) {
  if (!ready) return;
  playSfxNow(name, delay, vol);
}
