/* 音效单例:重复音 80ms 内去抖;未就绪(首帧渲染前)静默。 */
const SFX_FILES = {
  deal: "card-place.mp3", fold: "fold.mp3", chips: "chips.mp3",
  winner: "winner.mp3", tap: "two-taps.mp3",
};
const SFX_VOL = { deal: 0.5, fold: 0.6, chips: 0.45, winner: 0.6, tap: 0.4 };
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