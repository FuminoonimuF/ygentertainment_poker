package com.yg.pokernow;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 圆形头像加载:看板头像(/ui/avatars/…)优先;无头像时画看板同款默认头像
 * (深色主题主色容器底 #244D7C + 用户名首字母 #D3E3FD)。带内存缓存。
 * load() 的回调在后台线程,调用方自行 post 回主线程。
 */
public final class AvatarLoader {

    private static final Map<String, Bitmap> CACHE = new HashMap<>();
    private static final int SIZE = 96;
    private static final int DEF_BG = 0xFF244D7C;
    private static final int DEF_FG = 0xFFD3E3FD;

    public interface Cb {
        void onBitmap(Bitmap bmp);
    }

    private AvatarLoader() {
    }

    public static void load(final String url, final String name, final Cb cb) {
        final String key = (url == null || url.isEmpty()) ? "name:" + name : url;
        synchronized (CACHE) {
            Bitmap hit = CACHE.get(key);
            if (hit != null) {
                cb.onBitmap(hit);
                return;
            }
        }
        if (url == null || url.isEmpty()) {
            Bitmap def = defaultAvatar(name);
            put(key, def);
            cb.onBitmap(def);
            return;
        }
        new Thread(() -> {
            Bitmap bmp = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(8000);
                if (c.getResponseCode() == 200) {
                    InputStream in = c.getInputStream();
                    Bitmap raw = BitmapFactory.decodeStream(in);
                    in.close();
                    if (raw != null) bmp = circle(raw);
                }
                c.disconnect();
            } catch (Exception ignored) { /* 失败回退默认头像 */ }
            if (bmp == null) bmp = defaultAvatar(name);
            put(key, bmp);
            cb.onBitmap(bmp);
        }).start();
    }

    /* ---------- 动画/裁剪感知头像(Settings 使用) ---------- */

    public interface DrawableCb {
        void onDrawable(android.graphics.drawable.Drawable d);
    }

    /** 加载看板头像(可为 GIF),按 crop 参数(zoom/dx/dy)渲染为圆形;回调在后台线程 */
    public static void loadDrawable(final String url, final String name,
                                    String cropJson, final DrawableCb cb) {
        float zoom = 1f, dx = 0f, dy = 0f;
        try {
            org.json.JSONObject c = new org.json.JSONObject(
                    cropJson == null || cropJson.isEmpty() ? "{}" : cropJson);
            zoom = (float) c.optDouble("zoom", 1);
            dx = (float) c.optDouble("dx", 0);
            dy = (float) c.optDouble("dy", 0);
        } catch (Exception ignored) { /* 默认参数 */ }
        final float fz = zoom, fx = dx, fy = dy;

        if (url == null || url.isEmpty()) {
            cb.onDrawable(new CircleMaskDrawable(
                    new android.graphics.drawable.BitmapDrawable(defaultAvatar(name)), 1, 0, 0));
            return;
        }
        new Thread(() -> {
            android.graphics.drawable.Drawable out = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(8000);
                if (c.getResponseCode() == 200) {
                    InputStream in = c.getInputStream();
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                    in.close();
                    byte[] data = bos.toByteArray();
                    boolean gif = data.length > 3
                            && data[0] == 'G' && data[1] == 'I' && data[2] == 'F';
                    if (gif && android.os.Build.VERSION.SDK_INT >= 28) {
                        android.graphics.ImageDecoder.Source src =
                                android.graphics.ImageDecoder.createSource(
                                        java.nio.ByteBuffer.wrap(data));
                        out = new CircleMaskDrawable(
                                android.graphics.ImageDecoder.decodeDrawable(src), fz, fx, fy);
                    } else if (gif) {
                        android.graphics.Movie m = android.graphics.Movie.decodeByteArray(
                                data, 0, data.length);
                        if (m != null) {
                            out = new CircleMaskDrawable(new GifMovieDrawable(m), fz, fx, fy);
                        }
                    } else {
                        Bitmap raw = BitmapFactory.decodeByteArray(data, 0, data.length);
                        if (raw != null) {
                            out = new CircleMaskDrawable(
                                    new android.graphics.drawable.BitmapDrawable(raw), fz, fx, fy);
                        }
                    }
                }
                c.disconnect();
            } catch (Exception ignored) { /* 回退默认 */ }
            if (out == null) {
                out = new CircleMaskDrawable(
                        new android.graphics.drawable.BitmapDrawable(defaultAvatar(name)), 1, 0, 0);
            }
            cb.onDrawable(out);
        }).start();
    }

    private static void put(String key, Bitmap bmp) {
        synchronized (CACHE) {
            CACHE.put(key, bmp);
        }
    }

    /** 中心裁方 + 圆形着色 */
    private static Bitmap circle(Bitmap src) {
        int side = Math.min(src.getWidth(), src.getHeight());
        Bitmap sq = Bitmap.createBitmap(src,
                (src.getWidth() - side) / 2, (src.getHeight() - side) / 2, side, side);
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(out);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setShader(new BitmapShader(Bitmap.createScaledBitmap(sq, SIZE, SIZE, true),
                Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        cv.drawCircle(SIZE / 2f, SIZE / 2f, SIZE / 2f, p);
        return out;
    }

    /** 看板同款默认头像:主色容器底 + 首字母 */
    public static Bitmap defaultAvatar(String name) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(out);
        Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
        bg.setColor(DEF_BG);
        cv.drawCircle(SIZE / 2f, SIZE / 2f, SIZE / 2f, bg);
        String letter = (name == null || name.isEmpty()) ? "?"
                : name.substring(0, 1).toUpperCase(Locale.ROOT);
        Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
        tp.setColor(DEF_FG);
        tp.setTextSize(SIZE * 0.44f);
        tp.setTextAlign(Paint.Align.CENTER);
        tp.setFakeBoldText(true);
        cv.drawText(letter, SIZE / 2f,
                SIZE / 2f - (tp.ascent() + tp.descent()) / 2f, tp);
        return out;
    }
}
