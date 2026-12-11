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
