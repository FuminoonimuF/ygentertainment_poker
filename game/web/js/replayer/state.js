/* 复局器运行时状态。可变单例:各模块通过 rp.* 读写。 */
const baseEl = document.querySelector("base");
export const rp = {
  BASE: new URL(
    (baseEl || {}).getAttribute ? baseEl.getAttribute("href") : "/",
    location.href).href,
  table: "",        // 由 loader 解析
  handId: "",
  currentTab: "log",
  playSpeed: Number(localStorage.getItem("ygepn_replay_speed")) || 1,
  REC: null,
  H: null,
  frames: [],
  idx: 0,
  timer: null,
  playing: false,
  hands: [],
  handIdx: -1,
  seatEls: new Map(),
  lastSoundIdx: -1,
};