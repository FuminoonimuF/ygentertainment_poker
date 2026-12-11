package com.yg.pokernow;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;

/**
 * 圆形遮罩 + 看板同款裁剪变换(zoom 以 contain 为基准,dx/dy 为取景框百分比)。
 * 包裹静态或动画 Drawable(GIF);动画回调透传,支持 start()/stop()。
 */
public class CircleMaskDrawable extends Drawable implements Drawable.Callback {

    private final Drawable inner;
    private final float zoom;
    private final float dxPct, dyPct;
    private final Paint paint = new Paint();
    private final Path clip = new Path();

    public CircleMaskDrawable(Drawable inner, float zoom, float dxPct, float dyPct) {
        this.inner = inner;
        this.zoom = Math.max(0.5f, Math.min(8f, zoom));
        this.dxPct = Math.max(-300f, Math.min(300f, dxPct));
        this.dyPct = Math.max(-300f, Math.min(300f, dyPct));
        if (inner != null) inner.setCallback(this);
    }

    public void start() {
        if (Build.VERSION.SDK_INT >= 28 && inner instanceof AnimatedImageDrawable) {
            try { ((AnimatedImageDrawable) inner).start(); } catch (Exception ignored) { }
        }
    }

    @Override
    public void draw(Canvas canvas) {
        if (inner == null) return;
        Rect b = getBounds();
        float cx = b.exactCenterX(), cy = b.exactCenterY();
        float r = Math.min(b.width(), b.height()) / 2f;
        canvas.save();
        clip.reset();
        clip.addCircle(cx, cy, r, Path.Direction.CW);
        canvas.clipPath(clip);

        float dx = dxPct / 100f * b.width();
        float dy = dyPct / 100f * b.height();
        canvas.translate(cx + dx, cy + dy);
        canvas.scale(zoom, zoom);
        canvas.translate(-cx, -cy);

        int iw = inner.getIntrinsicWidth(), ih = inner.getIntrinsicHeight();
        if (iw <= 0 || ih <= 0) {
            inner.setBounds(b);
        } else {
            float s = Math.min(b.width() / (float) iw, b.height() / (float) ih);
            int dw = Math.max(1, Math.round(iw * s));
            int dh = Math.max(1, Math.round(ih * s));
            inner.setBounds(Math.round(cx - dw / 2f), Math.round(cy - dh / 2f),
                    Math.round(cx + dw / 2f), Math.round(cy + dh / 2f));
        }
        inner.draw(canvas);
        canvas.restore();
    }

    @Override
    public void setAlpha(int alpha) {
        paint.setAlpha(alpha);
        if (inner != null) inner.setAlpha(alpha);
    }

    @Override
    public void setColorFilter(ColorFilter cf) {
        if (inner != null) inner.setColorFilter(cf);
    }

    @Override
    public int getOpacity() {
        return android.graphics.PixelFormat.TRANSLUCENT;
    }

    @Override
    public void setBounds(int l, int t, int r, int b) {
        super.setBounds(l, t, r, b);
        invalidateSelf();
    }

    /* Drawable.Callback:把内容的自刷新转发给外层 View */
    @Override public void invalidateDrawable(Drawable who) { invalidateSelf(); }
    @Override public void scheduleDrawable(Drawable who, Runnable what, long when) {
        scheduleSelf(what, when);
    }
    @Override public void unscheduleDrawable(Drawable who, Runnable what) {
        unscheduleSelf(what);
    }
}
