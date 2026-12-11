/* 桌内语音:Agora Web SDK 4(esbuild 打包为 voice.bundle.js)
 * 与移动端同一房间号 pn-<gid>、同一 uid 哈希,跨端互通。 */
const AgoraRTC = require("agora-rtc-sdk-ng");

window.YGVoice = (function () {
  let client = null;
  let micTrack = null;
  let joined = false;
  let muted = false;
  let playbackOn = true;
  let myUid = 0;
  let micState = "unknown";   /* unknown | ok | denied:麦克风权限/设备状态 */
  const pendingPlay = new Map();   /* uid → 被自动播放策略拦下、待重试的远端音轨 */
  let playRetryTimer = null;

  /* 播放远端音轨;被拦截则入重试队列(秒级重试 + 任意用户点击时再试) */
  async function playWithRetry(uid, track) {
    try {
      await track.play();
      pendingPlay.delete(uid);
    } catch (e) {
      pendingPlay.set(uid, track);
      if (!playRetryTimer) {
        playRetryTimer = setInterval(() => {
          pendingPlay.forEach((t, id) => {
            t.play().then(() => pendingPlay.delete(id)).catch(() => { /* 继续等 */ });
          });
          if (!pendingPlay.size && playRetryTimer) {
            clearInterval(playRetryTimer);
            playRetryTimer = null;
          }
        }, 1000);
      }
    }
  }
  const remotes = new Map();   /* uid -> audioTrack */
  const cb = {};

  function fire(name, arg) { if (cb[name]) cb[name](arg); }

  async function join(appId, channel, token, uid) {
    if (joined) return true;
    myUid = uid;
    if (client) {           /* 上次失败残留的 client 先清掉,避免重复占用 */
      try { await client.leave(); } catch (e) { /* noop */ }
      client = null;
    }
    client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });
    client.on("user-joined", (u) => fire("users", client.remoteUsers.length + 1));
    client.on("user-left", () => fire("users", client.remoteUsers.length));
    client.on("user-published", async (u, mediaType) => {
      if (mediaType !== "audio") return;
      try {
        await client.subscribe(u, mediaType);
        remotes.set(u.uid, u.audioTrack);
        /* Web SDK 播放音量方法为 setVolume(原生 SDK 才叫 setPlaybackVolume) */
        if (typeof u.audioTrack.setVolume === "function") {
          u.audioTrack.setVolume(playbackOn ? 100 : 0);
        }
        await playWithRetry(u.uid, u.audioTrack);
      } catch (e) { fire("error", String(e && e.message || e)); }
    });
    client.on("user-unpublished", (u) => { remotes.delete(u.uid); pendingPlay.delete(u.uid); });
    client.on("volume-indicator", (vols) => {
      let local = 0;
      const remote = {};
      (vols || []).forEach((v) => {
        /* Web SDK:uid 0 为本地;自己的 uid 也计入本地电平 */
        if (v.uid === 0 || v.uid === myUid) local = Math.max(local, v.level);
        else remote[v.uid] = v.level;
      });
      fire("volume", { local, remote });
    });
    client.on("connection-state-change", (s) => fire("conn", s));
    try {
      await client.join(appId, channel, token || null, uid);
      try {
        micTrack = await AgoraRTC.createMicrophoneAudioTrack();
        micState = "ok";
      } catch (e2) {
        micState = "denied";
        throw new Error("麦克风不可用(权限被拒或设备被占用):" + ((e2 && e2.message) || e2));
      }
      await client.publish(micTrack);
    } catch (e) {
      try { await client.leave(); } catch (e2) { /* noop */ }
      client = null;
      joined = false;
      throw e;
    }
    /* Web SDK 方法名与原生不同:enableAudioVolumeIndicator(无参),
       事件 volume-indicator,音量量程 0~100(原生为 0~255) */
    client.enableAudioVolumeIndicator();
    joined = true;
    fire("joined", { channel, uid });
    return true;
  }

  async function leave() {
    if (!joined) return;
    try { if (micTrack) micTrack.close(); } catch (e) { /* noop */ }
    remotes.clear();
    pendingPlay.clear();
    if (playRetryTimer) { clearInterval(playRetryTimer); playRetryTimer = null; }
    try { await client.leave(); } catch (e) { /* noop */ }
    joined = false;
    fire("left", {});
  }

  return {
    on: (name, fn) => { cb[name] = fn; },
    join,
    leave,
    myUid: () => myUid,
    joined: () => joined,
    micState: () => micState,
    /* 诊断:远端轨数 / 待重试(被自动播放拦截)数 */
    stats: () => ({
      remotes: remotes.size,
      pending: pendingPlay.size,
      playing: remotes.size - pendingPlay.size,
    }),
    retryPlayAll: () => {
      remotes.forEach((t, uid) => playWithRetry(uid, t));
    },
    remoteUids: () => (client ? client.remoteUsers.map((u) => u.uid) : []),
    /* 主动轮询音量(Web 事件约 2s 一次太钝):0~100 */
    levels: () => {
      const remote = {};
      remotes.forEach((t, uid) => {
        try { if (typeof t.getVolumeLevel === "function") remote[uid] = t.getVolumeLevel() || 0; } catch (e) { /* noop */ }
      });
      let local = 0;
      try { if (micTrack) local = micTrack.getVolumeLevel() || 0; } catch (e) { /* noop */ }
      return { local, remote };
    },
    muted: () => muted,
    playbackOn: () => playbackOn,
    async setMuted(m) {
      muted = m;
      if (micTrack) await micTrack.setMuted(m);
    },
    async setPlayback(on) {
      playbackOn = on;
      remotes.forEach((t) => {
        try { if (typeof t.setVolume === "function") t.setVolume(on ? 100 : 0); } catch (e) { /* noop */ }
      });
    },
  };
})();
