/* DOM 小工具:查询、toast、复制。 */
import { tt } from "./i18n.js";

export const $ = (s) => document.querySelector(s);

export function toast(msg, ms) {
  const t = $("#toast");
  t.textContent = tt(msg);
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.hidden = true), ms || 2400);
}

export async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast(message);
    } catch (e2) {
      toast(text, 3500);
    }
    ta.remove();
  }
}