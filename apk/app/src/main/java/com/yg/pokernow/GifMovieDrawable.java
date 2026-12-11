package com.yg.pokernow;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Movie;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;

/** API<28 的 GIF 动画兜底(android.graphics.Movie 逐帧重绘) */
public class GifMovieDrawable extends Drawable implements Runnable {

    private final Movie movie;
    private final long startT = SystemClock.uptimeMillis();
    private boolean scheduled;

    public GifMovieDrawable(Movie m) {
        this.movie = m;
    }

    @Override
    public int getIntrinsicWidth() {
        return movie.width();
    }

    @Override
    public int getIntrinsicHeight() {
        return movie.height();
    }

    @Override
    public void draw(Canvas canvas) {
        Rect b = getBounds();
        int iw = movie.width(), ih = movie.height();
        if (iw <= 0 || ih <= 0) return;
        float s = Math.min(b.width() / (float) iw, b.height() / (float) ih);
        int dw = Math.round(iw * s), dh = Math.round(ih * s);
        long dur = movie.duration();
        if (dur <= 0) dur = 100;
        movie.setTime((int) ((SystemClock.uptimeMillis() - startT) % dur));
        canvas.save();
        canvas.translate(b.left + (b.width() - dw) / 2f, b.top + (b.height() - dh) / 2f);
        canvas.scale(s, s);
        movie.draw(canvas, 0, 0);
        canvas.restore();
        if (!scheduled) {
            scheduled = true;
            scheduleSelf(this, SystemClock.uptimeMillis() + 80);
        }
    }

    @Override
    public void run() {
        scheduled = false;
        invalidateSelf();
    }

    @Override public void setAlpha(int alpha) { }
    @Override public void setColorFilter(ColorFilter cf) { }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
