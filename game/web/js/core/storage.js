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

export function loadFxPrefs(name) {
  const prefs = { deal: true, pot: true, streak: true };
  if (!name) return prefs;
  try {
    for (const k of ["deal", "pot", "streak"]) {
      if (localStorage.getItem(keyFor("fx_" + k, name)) === "0") prefs[k] = false;
    }
  } catch (e) { /* ignore */ }
  return prefs;
}

export function saveFxPref(name, kind, on) {
  if (!name) return;
  try {
    localStorage.setItem(keyFor("fx_" + kind, name), on ? "1" : "0");
  } catch (e) { /* ignore */ }
}