package com.yg.pokernow;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.SystemClock;
import android.util.AttributeSet;
import android.view.View;

/**
 * 音量波浪可视化:本地/远端两路电平(0~1)驱动的动态波形。
 * 用于语音房详情面板,顶部展示"谁在说话、有多响"。
 */
public class WaveformView extends View {

    private final Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float local, remote;
    private long localTs, remoteTs;
    private boolean running;

    public WaveformView(Context c) { this(c, null); }

    public WaveformView(Context c, AttributeSet a) {
        super(c, a);
        barPaint.setColor(0xFF7FD185);
    }

    /** 本地/远端电平,量程 0~255(与 Agora 原生一致) */
    public void setLevels(int localVol, int remoteVol) {
        local = Math.max(0, Math.min(1f, localVol / 255f));
        remote = Math.max(0, Math.min(1f, remoteVol / 255f));
        localTs = SystemClock.uptimeMillis();
        remoteTs = localTs;
        if (!running) {
            running = true;
            postInvalidateOnAnimation();
        }
    }

    public void stop() {
        running = false;
        local = remote = 0;
        invalidate();
    }

    private static float decay(float v, long ts, long now) {
        if (v <= 0f) return 0f;
        return (float) (v * Math.exp(-(now - ts) / 300.0));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth(), h = getHeight();
        if (w <= 0 || h <= 0) return;
        long now = SystemClock.uptimeMillis();
        float lv = decay(local, localTs, now);
        float rv = decay(remote, remoteTs, now);
        float level = Math.max(lv, rv);

        int n = 24;
        float bw = Math.max(2f, w / (float) n / 2.2f);
        float gap = (w - n * bw) / (n + 1f);
        float mid = h / 2f;
        for (int i = 0; i < n; i++) {
            double wig = 0.55 + 0.45 * Math.sin(now / 110.0 + i * 0.9);
            float base = 0.06f + 0.94f * level * (float) wig *
                    (0.35f + 0.65f * (float) Math.sin(Math.PI * i / (n - 1)));
            float bh = Math.max(3f, h * base);
            float x = gap + i * (bw + gap);
            int alpha = 60 + (int) (195 * Math.min(1f, 0.2f + level));
            barPaint.setAlpha(alpha);
            canvas.drawRoundRect(x, mid - bh / 2f, x + bw, mid + bh / 2f,
                    bw / 2f, bw / 2f, barPaint);
        }
        if (running) postInvalidateOnAnimation();
    }
}
