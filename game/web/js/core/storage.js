/* 本机个性化偏好(localStorage):牌面/牌背/桌布。键含用户名,互不串号。 */
const keyFor = (kind, name) =>
  "ygepn_" + kind + "_" + String(name || "").toLowerCase();

export function loadCardPrefs(name, faces, backs) {
  const prefs = { face: "classic", back: "red" };
  if (!name) return prefs;
  try {
    const face = localStorage.getItem(keyFor("card_face", name));
    const back = localStorage.getItem(keyFor("card_back", name));
    if (faces.includes(face)) prefs.face = face;
    if (backs.includes(back)) prefs.back = back;
  } catch (e) { /* ignore */ }
  return prefs;
}

export function saveCardPref(name, kind, value, allowed) {
  if (!name || !allowed.includes(value)) return;
  try {
    localStorage.setItem(keyFor(kind, name), value);
  } catch (e) { /* ignore */ }
}

export function loadClothPrefs(name) {
  const cloth = { type: "none", value: "", opacity: 0 };
  if (!name) return cloth;
  try {
    const raw = localStorage.getItem(keyFor("cloth", name));
    if (!raw) return cloth;
    const d = JSON.parse(raw);
    if (d && (d.type === "color" || d.type === "image") && d.value) {
      cloth.type = d.type;
      cloth.value = String(d.value);
      cloth.opacity = Math.max(0, Math.min(1, Number(d.opacity) || 0));
    }
  } catch (e) { /* ignore */ }
  return cloth;
}

export function saveClothPrefs(name, cloth) {
  if (!name) return true;
  try {
    localStorage.setItem(keyFor("cloth", name), JSON.stringify(cloth));
    return true;
  } catch (e) {
    return false;
  }
}

export function removeClothPrefs(name) {
  if (!name) return;
  try { localStorage.removeItem(keyFor("cloth", name)); } catch (e) { /* ignore */ }
}

export const POT_FX_STYLES = ["rocket", "volcano", "earthquake", "tsunami", "blackhole"];

export function loadFxPrefs(name) {
  const prefs = { deal: true, pot: true, streak: true, potStyle: "rocket", volume: 80 };
  if (!name) return prefs;
  try {
    for (const k of ["deal", "pot", "streak"]) {
      if (localStorage.getItem(keyFor("fx_" + k, name)) === "0") prefs[k] = false;
    }
    const ps = localStorage.getItem(keyFor("fx_pot_style", name));
    if (POT_FX_STYLES.includes(ps)) prefs.potStyle = ps;
    const raw = localStorage.getItem(keyFor("fx_volume", name));
    if (raw !== null && raw !== "") {
      const v = Number(raw);
      if (Number.isFinite(v)) prefs.volume = Math.max(0, Math.min(100, Math.round(v)));
    }
  } catch (e) { /* ignore */ }
  return prefs;
}

export function saveFxPref(name, kind, value) {
  if (!name) return;
  try {
    if (kind === "potStyle") {
      if (POT_FX_STYLES.includes(value)) {
        localStorage.setItem(keyFor("fx_pot_style", name), value);
      }
    } else if (kind === "volume") {
      const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
      localStorage.setItem(keyFor("fx_volume", name), String(v));
    } else {
      localStorage.setItem(keyFor("fx_" + kind, name), value ? "1" : "0");
    }
  } catch (e) { /* ignore */ }
}