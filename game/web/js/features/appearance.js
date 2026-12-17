/* 本机个性化外观:牌面/牌背/桌布(仅自己可见,按用户名存本机)。 */
import { $, toast } from "../core/dom.js";
import { loc } from "../core/i18n.js";
import {
  loadCardPrefs, saveCardPref, loadClothPrefs, saveClothPrefs, removeClothPrefs,
} from "../core/storage.js";
import { rt } from "../state/rt.js";

let cloth = { type: "none", value: "", opacity: 0 };
let cardFace = "classic";
let cardBack = "red";
const CARD_FACES = ["classic", "cream", "midnight", "four"];
const CARD_BACKS = ["red", "blue", "green", "black", "wpt", "brand"];

/* ---------------- 本机个性化外观 ---------------- */
export function loadCardAppearance() {
  const prefs = loadCardPrefs(rt.NAME, CARD_FACES, CARD_BACKS);
  cardFace = prefs.face;
  cardBack = prefs.back;
  applyCardAppearance();
  renderCardStyleControls();
}
function applyCardAppearance() {
  document.body.dataset.cardFace = cardFace;
  document.body.dataset.cardBack = cardBack;
}
export function renderCardStyleControls() {
  const fs = $("#faceSwatches");
  const bs = $("#backSwatches");
  if (fs) fs.querySelectorAll("[data-face]").forEach((b) => {
    b.classList.toggle("active", b.dataset.face === cardFace);
  });
  if (bs) bs.querySelectorAll("[data-back]").forEach((b) => {
    b.classList.toggle("active", b.dataset.back === cardBack);
  });
}
function saveCardAppearance(kind, value, valid) {
  saveCardPref(rt.NAME, kind, value, valid);
}

/* ---------------- 个人桌布 ---------------- */
export function loadCloth() {
  cloth = loadClothPrefs(rt.NAME);
  applyCloth();
  renderClothControls();
}
export function saveCloth() {
  if (!rt.NAME) return;
  if (!saveClothPrefs(rt.NAME, cloth)) {
    toast("图片较大,本机保存失败,请换小一点的图片");
  }
}
function applyCloth() {
  const el = $("#feltCloth");
  if (!el) return;
  const felt = document.querySelector("#tableView .felt");
  const custom = cloth.type !== "none";
  if (felt) felt.classList.toggle("custom-cloth", custom);
  if (!custom || !cloth.opacity) {
    el.style.backgroundImage = "";
    el.style.backgroundColor = "transparent";
    el.style.opacity = "0";
    return;
  }
  if (cloth.type === "image") {
    el.style.backgroundColor = "transparent";
    el.style.backgroundImage = `url("${cloth.value}")`;
  } else {
    el.style.backgroundImage = "";
    el.style.backgroundColor = cloth.value;
  }
  el.style.opacity = String(cloth.opacity);
}
export function renderClothControls() {
  const sw = $("#clothSwatches");
  if (!sw) return;
  sw.querySelectorAll(".cloth-sw").forEach((b) => {
    const v = b.dataset.cloth;
    const active = v === "none"
      ? cloth.type === "none"
      : (cloth.type === "color" && cloth.value.toLowerCase() === v.toLowerCase());
    b.classList.toggle("active", active);
  });
  const op = $("#clothOpacity");
  const pct = Math.round((1 - (cloth.opacity || 0)) * 100);
  op.value = String(pct);
  op.disabled = cloth.type === "none";
  $("#clothOpacityVal").textContent = pct + "%";
  $("#clothHint").textContent = cloth.type === "image"
    ? "已使用本地图片桌布(仅自己可见)"
    : (cloth.type === "none"
      ? "仅自己可见;图片会压缩后保存在本机。"
      : "已使用纯色桌布(仅自己可见)");
  loc($("#clothHint"));
}
export function pickClothImage(file) {
  if (!file) return;
  if (!/^image\//.test(file.type || "")) { toast("请选择图片文件"); return; }
  const reader = new FileReader();
  reader.onerror = () => toast("读取图片失败");
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => toast("图片加载失败");
    img.onload = () => {
      const max = 1400;
      let w = img.width, h = img.height;
      if (Math.max(w, h) > max) {
        const k = max / Math.max(w, h);
        w = Math.max(1, Math.round(w * k));
        h = Math.max(1, Math.round(h * k));
      }
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#202024"; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let data;
      try { data = canvas.toDataURL("image/jpeg", 0.82); }
      catch (e) { toast("图片处理失败"); return; }
      cloth = { type: "image", value: data,
                opacity: cloth.type !== "none" && cloth.opacity > 0.01
                  ? cloth.opacity : 0.7 };
      saveCloth(); applyCloth(); renderClothControls();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

/* ---- 由事件绑定调用的外观操作(状态保持在本模块) ---- */
export function setCardFace(value) {
  cardFace = value;
  saveCardAppearance("card_face", cardFace, CARD_FACES);
  applyCardAppearance();
  renderCardStyleControls();
}
export function setCardBack(value) {
  cardBack = value;
  saveCardAppearance("card_back", cardBack, CARD_BACKS);
  applyCardAppearance();
  renderCardStyleControls();
}
export function pickClothColor(v) {
  if (v === "none") {
    cloth = { type: "none", value: "", opacity: 0 };
  } else {
    const keep = cloth.type !== "none" && cloth.opacity > 0.01
      ? cloth.opacity : 0.6;
    cloth = { type: "color", value: v, opacity: keep };
  }
  saveCloth(); applyCloth(); renderClothControls();
}
export function setClothOpacity(pct) {
  if (cloth.type === "none") return;
  cloth.opacity = 1 - Number(pct) / 100;
  $("#clothOpacityVal").textContent = pct + "%";
  applyCloth();
}
export function resetCloth() {
  cloth = { type: "none", value: "", opacity: 0 };
  removeClothPrefs(rt.NAME);
  applyCloth(); renderClothControls();
}
