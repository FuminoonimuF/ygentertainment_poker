/* 播放控制:播放/暂停、步进、速度与分享。 */
import { $, toast } from "../core/dom.js";
import { tt } from "../common/i18n.js";
import { playSfx } from "../common/sfx.js";
import { render } from "./render.js";
import { rp } from "./state.js";

export function stopPlay() {
  rp.playing = false;
  if (rp.timer) { clearInterval(rp.timer); rp.timer = null; }
  $("#playBtn").textContent = tt("播放");
}

export function startPlay() {
  if (rp.frames.length < 2) return;
  if (rp.idx >= rp.frames.length - 1) rp.idx = 0;
  rp.playing = true;
  render(true);
  if (rp.frames[rp.idx] && rp.frames[rp.idx].sound) playSfx(rp.frames[rp.idx].sound);
  $("#playBtn").textContent = tt("暂停");
  rp.timer = setInterval(() => {
    if (rp.idx >= rp.frames.length - 1) { stopPlay(); render(true); return; }
    rp.idx += 1;
    render(false);
  }, 850 / rp.playSpeed);
}

export function go(delta) {
  stopPlay();
  rp.idx = Math.max(0, Math.min(rp.frames.length - 1, rp.idx + delta));
  render(false);
}

export async function share() {
  const url = location.href;
  try {
    if (navigator.share) {
      await navigator.share({ title: "YGEPN " + tt("手牌回放"), url: url });
      return;
    }
  } catch (e) { /* fall through */ }
  try {
    await navigator.clipboard.writeText(url);
    toast("回放链接已复制");
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("回放链接已复制"); }
    catch (e2) { toast(url); }
    ta.remove();
  }
}