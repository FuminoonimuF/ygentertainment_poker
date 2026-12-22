/* 本机特效开关:跑马河牌揭晓 / 收池与底池突破 / 连胜动画。
   按账号存 localStorage,默认开启。 */
import { loadFxPrefs, saveFxPref } from "./storage.js";

const KINDS = ["deal", "pot", "streak"];
let prefs = { deal: true, pot: true, streak: true };
let who = "";

export function initFxPrefs(name) {
  who = String(name || "");
  prefs = loadFxPrefs(who);
}

export const dealFxOn = () => prefs.deal !== false;
export const potFxOn = () => prefs.pot !== false;
export const streakFxOn = () => prefs.streak !== false;

export function setFxPref(kind, on) {
  if (!KINDS.includes(kind)) return;
  prefs[kind] = !!on;
  saveFxPref(who, kind, !!on);
}