/* 弹窗通用关闭:右上角 × 注入与 Escape 逐层关闭。 */
import { $ } from "../core/dom.js";
import { tt } from "../core/i18n.js";

export function initDialogs(closeRaise) {
  document.querySelectorAll(".dlg-mask .dlg").forEach((dlg) => {
    if (dlg.querySelector(".dlg-x")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dlg-x";
    b.textContent = "×";
    b.title = tt("关闭");
    b.setAttribute("aria-label", tt("关闭"));
    b.onclick = () => { dlg.closest(".dlg-mask").hidden = true; };
    dlg.appendChild(b);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const open = [...document.querySelectorAll(".dlg-mask")].filter((m) => !m.hidden);
    if (open.length) {
      open[open.length - 1].hidden = true;
      return;
    }
    if (!$("#raiseWrap").hidden) closeRaise();
  });
}
