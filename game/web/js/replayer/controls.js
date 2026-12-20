/* 播放控制:播放/暂停、步进、速度与分享。 */
import { $, toast } from "../core/dom.js";
import { tt } from "../common/i18n.js";
import { playSfx } from "../common/sfx.js";
import { render } from "./render.js";
import { rp } from "./state.js";
import { tsec } from "../core/timing.js";

export function stopPlay() {
  rp.playing = false;
  if (rp.timer) { clearTimeout(rp.timer); rp.timer = null; }
  $("#playBtn").textContent = tt("播放");
}

function frameDelay(frame) {
  const d = frame && Number(frame.delay);
  return d > 0 ? d : tsec("replayer", "step_ms", 850);
}

function scheduleNext() {
  if (!rp.playing) return;
  const next = rp.frames[rp.idx + 1];
  if (!next) { stopPlay(); render(true); return; }
  const wait = Math.max(30, frameDelay(next) / (rp.playSpeed || 1));
  rp.timer = setTimeout(() => {
    rp.timer = null;
    if (!rp.playing) return;
    if (rp.idx >= rp.frames.length - 1) { stopPlay(); render(true); return; }
    rp.idx += 1;
    render(false);
    if (rp.idx >= rp.frames.length - 1) { stopPlay(); return; }
    scheduleNext();
  }, wait);
}

export function startPlay() {
  if (rp.frames.length < 2) return;
  if (rp.idx >= rp.frames.length - 1) rp.idx = 0;
  rp.playing = true;
  render(true);
  if (rp.frames[rp.idx] && rp.frames[rp.idx].sound) playSfx(rp.frames[rp.idx].sound);
  $("#playBtn").textContent = tt("暂停");
  scheduleNext();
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