package com.yg.pokernow;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;

/**
 * 语音按钮背景:圆形状态底 + 居中声波条。
 * setLevel(0~1) 由远端音量指示驱动;level 衰减由 draw 内时间函数完成,
 * 外部只需在通话期间周期 invalidate(约 8~10fps 即可)。
 */
public class VoiceWaveDrawable extends Drawable {

    private final Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint wave = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float level;          /* 远端音量 0~1 */
    private float localLevel;     /* 本地音量 0~1(外圈提示自己在说话) */
    private long levelTs;         /* 上次收到音量的时间,用于衰减 */
    private long localTs;

    public VoiceWaveDrawable() {
        bg.setStyle(Paint.Style.FILL);
        bg.setColor(0x66000000);
        wave.setStyle(Paint.Style.FILL);
        wave.setColor(0xB3FFFFFF);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(3f);
        ring.setColor(0x99FFFFFF);
    }

    public void setBaseColor(int color) {
        bg.setColor(color);
        invalidateSelf();
    }

    public void setLevel(float v) {
        level = Math.max(0f, Math.min(1f, v));
        levelTs = SystemClock.uptimeMillis();
        invalidateSelf();
    }

    public void setLocalLevel(float v) {
        localLevel = Math.max(0f, Math.min(1f, v));
        localTs = SystemClock.uptimeMillis();
        invalidateSelf();
    }

    /** 指数衰减后的当前电平 */
    private static float decayed(float lv, long ts, long now) {
        if (lv <= 0f) return 0f;
        double k = Math.exp(-(now - ts) / 260.0);
        return (float) (lv * k);
    }

    @Override
    public void draw(Canvas canvas) {
        Rect b = getBounds();
        float cx = b.centerX();
        float cy = b.centerY();
        float r = Math.min(b.width(), b.height()) / 2f;
        canvas.drawCircle(cx, cy, r, bg);

        long now = SystemClock.uptimeMillis();
        float lv = decayed(level, levelTs, now);
        float ll = decayed(localLevel, localTs, now);

        /* 自己在说话:外圈细环 */
        if (ll > 0.04f) {
            ring.setAlpha((int) (60 + 140 * Math.min(1f, ll)));
            canvas.drawCircle(cx, cy, r - 2f, ring);
        }
        /* 远端声波:5 根竖条,高度 = 电平 × 条形权重 × 时间抖动 */
        if (lv > 0.03f) {
            float[] wts = {0.45f, 0.75f, 1f, 0.75f, 0.45f};
            float bw = r * 0.14f;
            float gap = r * 0.12f;
            float total = wts.length * bw + (wts.length - 1) * gap;
            float x = cx - total / 2f;
            for (int i = 0; i < wts.length; i++) {
                double wig = 0.72 + 0.28 * Math.sin(now / 85.0 + i * 1.7);
                float h = r * 1.15f * lv * wts[i] * (float) wig;
                h = Math.max(h, r * 0.08f);
                canvas.drawRoundRect(x, cy + r * 0.62f - h,
                        x + bw, cy + r * 0.62f, bw / 2, bw / 2, wave);
                x += bw + gap;
            }
        }
    }

    @Override
    public void setAlpha(int alpha) {
        bg.setAlpha(alpha);
    }

    @Override
    public void setColorFilter(android.graphics.ColorFilter cf) {
        bg.setColorFilter(cf);
    }

    @Override
    public int getOpacity() {
        return android.graphics.PixelFormat.TRANSLUCENT;
    }
}
