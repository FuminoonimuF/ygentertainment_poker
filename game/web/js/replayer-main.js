/* YGEPN 手牌回放入口:装配复局器组件与页面级绑定。 */
import { $ } from "./core/dom.js";
import { build } from "./replayer/build.js";
import { go, share, startPlay, stopPlay } from "./replayer/controls.js";
import {
  goHand, loadCloth, loadHands, loadRecord,
} from "./replayer/loader.js";
import { render } from "./replayer/render.js";
import { rp } from "./replayer/state.js";
import { applyTab } from "./replayer/textlog.js";
import { loadTiming } from "./core/timing.js";

async function boot() {
  await loadTiming();
  const record = await loadRecord();
  if (!record) return;
  build(record);
  loadHands();
  loadCloth();
}

$("#backBtn").onclick = () => {
  location.href =
    rp.BASE + (rp.table ? "?table=" + encodeURIComponent(rp.table) : "");
};
$("#errorBack").onclick = () => $("#backBtn").click();
$("#loginBtn").onclick = () => {
  location.href = rp.BASE + "?next=" + encodeURIComponent(location.href);
};
$("#prevStep").onclick = () => go(-1);
$("#nextStep").onclick = () => go(1);
$("#playBtn").onclick = () => (rp.playing ? stopPlay() : startPlay());
$("#prevHand").onclick = () => goHand(1);
$("#nextHand").onclick = () => goHand(-1);
$("#prevHandLog").onclick = () => goHand(1);
$("#nextHandLog").onclick = () => goHand(-1);
$("#tabLog").onclick = () => applyTab("log");
$("#tabReplay").onclick = () => applyTab("replay");
$("#rpSlider").oninput = (e) => {
  stopPlay();
  rp.idx = Number(e.target.value);
  render(false);
};
$("#shareBtn").onclick = share;
$("#rpLang").value = (window.I18N && I18N.lang) || "zh";
$("#rpLang").onchange = (e) => { if (window.I18N) I18N.set(e.target.value); };
$("#rpSpeed").value = String(rp.playSpeed);
$("#rpSpeed").onchange = (e) => {
  rp.playSpeed = Number(e.target.value) || 1;
  localStorage.setItem("ygepn_replay_speed", String(rp.playSpeed));
  if (rp.playing) { stopPlay(); startPlay(); }
};
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") go(-1);
  else if (e.key === "ArrowRight") go(1);
  else if (e.key === " ") { e.preventDefault(); rp.playing ? stopPlay() : startPlay(); }
});
window.addEventListener("resize", () => { if (rp.frames.length) render(true); });

boot();