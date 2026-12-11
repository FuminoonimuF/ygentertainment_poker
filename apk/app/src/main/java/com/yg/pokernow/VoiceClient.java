package com.yg.pokernow;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import io.agora.rtc2.Constants;
import io.agora.rtc2.IRtcEngineEventHandler;
import io.agora.rtc2.RtcEngine;

/**
 * Agora 纯语音房封装:房间号 = 对局 gid,进局即进房。
 * AppID 来自构建期生成的 BuildConfig(agora.properties),未配置时功能自动隐藏。
 */
public class VoiceClient {

    public interface Listener {
        void onJoined(String channel, int users);

        void onLeft();

        void onUserJoined();

        void onUserLeft();

        void onError(String msg);

        /** 音量指示(每 ~300ms):本地音量 + 远端 uid→音量(0~255),用于声波与"谁在说话" */
        void onVolume(int localVol, android.util.SparseIntArray remote);
    }

    private final Context ctx;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private RtcEngine engine;
    private String channel;
    private boolean muted;
    private boolean speakerOn = true;      /* 默认扬声器外放,避免只听筒无声 */
    private int users = 1;
    private int myUid;
    private int lastError = -1;
    private int connState = -1;
    private int activeUid = -1;

    public VoiceClient(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
    }

    public static boolean configured() {
        return BuildConfig.AGORA_APP_ID != null && !BuildConfig.AGORA_APP_ID.isEmpty();
    }

    public boolean joined() {
        return channel != null;
    }

    public boolean muted() {
        return muted;
    }

    public int users() {
        return users;
    }

    public boolean speakerOn() {
        return speakerOn;
    }

    /** 听筒/扬声器切换 */
    public void setSpeakerOn(boolean on) {
        speakerOn = on;
        if (engine != null) engine.setEnableSpeakerphone(on);
    }

    public int lastError() {
        return lastError;
    }

    /** 连接状态:1=已断开 2=建立中 3=已连接 4=重连中 5=失败 */
    public int connState() {
        return connState;
    }

    public int activeUid() {
        return activeUid;
    }

    public int myUid() {
        return myUid;
    }

    public String channel() {
        return channel;
    }

    /** uid = 登录用户名的稳定哈希(Agora 要求 1~2^31-2),用于花名册对号"谁在说话" */
    public synchronized boolean join(String ch, String token, int uid) {
        if (!configured() || ch == null) return false;
        try {
            if (engine == null) {
                engine = RtcEngine.create(ctx, BuildConfig.AGORA_APP_ID,
                        new IRtcEngineEventHandler() {
                            @Override
                            public void onJoinChannelSuccess(String c, int uid, int elapsed) {
                                main.post(() -> listener.onJoined(c, users));
                            }

                            @Override
                            public void onUserJoined(int uid, int elapsed) {
                                users++;
                                main.post(listener::onUserJoined);
                            }

                            @Override
                            public void onUserOffline(int uid, int reason) {
                                users = Math.max(1, users - 1);
                                main.post(listener::onUserLeft);
                            }

                            @Override
                            public void onLeaveChannel(RtcStats stats) {
                                main.post(listener::onLeft);
                            }

                            @Override
                            public void onError(int err) {
                                lastError = err;
                                main.post(() -> listener.onError("Agora 错误码 " + err));
                            }

                            @Override
                            public void onConnectionStateChanged(int state, int reason) {
                                connState = state;
                            }

                            @Override
                            public void onActiveSpeaker(int uid) {
                                activeUid = uid;
                            }

                            @Override
                            public void onAudioVolumeIndication(
                                    IRtcEngineEventHandler.AudioVolumeInfo[] vols, int total) {
                                int local = 0;
                                android.util.SparseIntArray remote =
                                        new android.util.SparseIntArray();
                                if (vols != null) {
                                    for (IRtcEngineEventHandler.AudioVolumeInfo v : vols) {
                                        if (v.uid == 0) local = Math.max(local, v.volume);
                                        else remote.put(v.uid, v.volume);
                                    }
                                }
                                final int lm = local;
                                final android.util.SparseIntArray rm = remote;
                                main.post(() -> listener.onVolume(lm, rm));
                            }
                        });
                engine.setChannelProfile(Constants.CHANNEL_PROFILE_COMMUNICATION);
                engine.enableAudio();
                /* 关键:通信模式默认走听筒,必须显式默认扬声器外放,否则"入房却无声" */
                engine.setDefaultAudioRoutetoSpeakerphone(true);
                /* 音量指示:300ms 间隔,用于声波与"谁在说话" */
                engine.enableAudioVolumeIndication(300, 3, true);
            }
            users = 1;
            muted = false;
            /* 项目开启了 App Certificate:必须带服务端签发的 token 入房 */
            myUid = uid;
            int r = engine.joinChannel(
                    (token == null || token.isEmpty()) ? null : token, ch, "", uid);
            if (r == 0) {
                channel = ch;
                engine.setEnableSpeakerphone(speakerOn);   /* 入房后再确认一次路由 */
            }
            return r == 0;
        } catch (Exception e) {
            main.post(() -> listener.onError(String.valueOf(e.getMessage())));
            return false;
        }
    }

    public synchronized void setMuted(boolean m) {
        muted = m;
        if (engine != null) engine.muteLocalAudioStream(m);
    }

    public synchronized void leave() {
        if (engine != null && channel != null) {
            engine.leaveChannel();
        }
        channel = null;
    }

    public synchronized void release() {
        if (engine != null) {
            try {
                engine.leaveChannel();
            } catch (Exception ignored) { /* 已经离房时忽略 */ }
            RtcEngine.destroy();
            engine = null;
        }
        channel = null;
    }
}
