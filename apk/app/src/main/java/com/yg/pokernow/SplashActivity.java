package com.yg.pokernow;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.widget.ImageView;
import android.widget.TextView;

/**
 * 启动首屏:Material 深色风格动画(YG monogram 缩放淡入 + 标题上浮 + 线性进度),
 * 动画期间后台校验看板会话:有会话且有效(或服务器不可达)→ 主界面;无/失效 → 登录页。
 */
public class SplashActivity extends Activity {

    private static final long MIN_ANIM_MS = 1500;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash);
        Session.init(this);

        ImageView logo = findViewById(R.id.splashLogo);
        TextView title = findViewById(R.id.splashTitle);
        TextView sub = findViewById(R.id.splashSub);
        title.setAlpha(0f);
        sub.setAlpha(0f);
        logo.setScaleX(0.82f);
        logo.setScaleY(0.82f);
        logo.setAlpha(0f);
        logo.animate().scaleX(1f).scaleY(1f).alpha(1f)
                .setDuration(620).setInterpolator(new DecelerateInterpolator()).start();
        title.animate().alpha(1f).translationYBy(-8f).setStartDelay(260).setDuration(420).start();
        sub.animate().alpha(1f).setStartDelay(420).setDuration(420).start();

        final long t0 = System.currentTimeMillis();
        final boolean hasSession = Session.hasSession();
        new Thread(() -> {
            int r = hasSession ? Session.check() : 0;   /* 1 有效 0 无效 -1 网络失败 */
            final boolean goMain = hasSession && (r == 1 || r == -1);
            long wait = MIN_ANIM_MS - (System.currentTimeMillis() - t0);
            main.postDelayed(() -> {
                startActivity(new Intent(SplashActivity.this,
                        goMain ? MainActivity.class : LoginActivity.class));
                finish();
                overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out);
            }, Math.max(0, wait));
        }).start();
    }
}
