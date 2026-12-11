package com.yg.pokernow;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * 语音通话期间的前台服务:保活进程 + 通知栏提示,切后台/锁屏语音不断。
 * 不持有 RtcEngine(引擎在 Activity),仅负责前台驻留。
 */
public class VoiceService extends Service {

    public static final int NOTIF_ID = 4387;
    private static final String CH_ID = "ygepn_voice";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForegroundTyped();
        return START_NOT_STICKY;
    }

    private void startForegroundTyped() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(
                    CH_ID, "语音通话", NotificationManager.IMPORTANCE_LOW));
        }
        Notification n = new Notification.Builder(this, CH_ID)
                .setContentTitle("YGEPN 语音通话中")
                .setContentText("返回应用可管理麦克风")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIF_ID, n);
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
