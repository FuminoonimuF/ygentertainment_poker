/* 本机特效偏好:跑马河牌揭晓 / 收池与大底池特效 / 连胜动画 / 音效音量。
   按账号存 localStorage,默认开启;大底池特效默认火箭。 */
import { loadFxPrefs, saveFxPref, POT_FX_STYLES } from "./storage.js";
import { setSfxVolume } from "./sfx.js";

let prefs = { deal: true, pot: true, streak: true, potStyle: "rocket", volume: 80 };
let who = "";

export function initFxPrefs(name) {
  who = String(name || "");
  prefs = loadFxPrefs(who);
  setSfxVolume((Number(prefs.volume) || 0) / 100);
}

export const dealFxOn = () => prefs.deal !== false;
export const potFxOn = () => prefs.pot !== false;
export const streakFxOn = () => prefs.streak !== false;
export const potFxStyle = () => prefs.potStyle || "rocket";
export const sfxVolume = () => Number(prefs.volume) || 0;

export function setFxPref(kind, value) {
  if (kind === "potStyle") {
    if (!POT_FX_STYLES.includes(value)) return;
    prefs.potStyle = value;
    saveFxPref(who, kind, value);
    return;
  }
  if (kind === "volume") {
    const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    prefs.volume = v;
    saveFxPref(who, kind, v);
    setSfxVolume(v / 100);
    return;
  }
  if (!["deal", "pot", "streak"].includes(kind)) return;
  prefs[kind] = !!value;
  saveFxPref(who, kind, !!value);
}
