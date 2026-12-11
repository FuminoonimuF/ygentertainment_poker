package com.yg.pokernow;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.AttributeSet;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;

/**
 * 圆形头像裁剪视图:单指拖动、双指捏合缩放;
 * 圆形取景框内即为最终头像区域。crop() 输出方形位图(供上传)。
 */
public class AvatarCropView extends View {

    private Bitmap bmp;
    private float zoom = 1f;        /* 1 = 覆盖取景框 */
    private float offX, offY;       /* 视图像素位移 */
    private float lastX, lastY;
    private boolean dragging;
    private final ScaleGestureDetector sgd;
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);

    public AvatarCropView(Context c) { this(c, null); }

    public AvatarCropView(Context c, AttributeSet a) {
        super(c, a);
        ring.setStyle(Paint.Style.STROKE);
        ring.setColor(0x99FFFFFF);
        ring.setStrokeWidth(dp(2));
        sgd = new ScaleGestureDetector(c,
                new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                    @Override
                    public boolean onScale(ScaleGestureDetector d) {
                        setZoom(zoom * d.getScaleFactor());
                        return true;
                    }
                });
    }

    private float dp(float v) {
        return v * getResources().getDisplayMetrics().density;
    }

    /** 取景圆直径(留边距) */
    private float side() {
        return Math.min(getWidth(), getHeight()) * 0.84f;
    }

    private float coverScale() {
        if (bmp == null) return 1f;
        return Math.max(side() / bmp.getWidth(), side() / bmp.getHeight());
    }

    private float pxScale() {
        return coverScale() * zoom;
    }

    public void setBitmap(Bitmap b) {
        bmp = b;
        zoom = 1f;
        offX = offY = 0;
        clamp();
        invalidate();
    }

    public void setZoom(float z) {
        zoom = Math.max(1f, Math.min(6f, z));
        clamp();
        invalidate();
    }

    public float getZoom() {
        return zoom;
    }

    private void clamp() {
        if (bmp == null) return;
        float s = side(), sp = pxScale();
        float maxX = Math.max(0, (bmp.getWidth() * sp - s) / 2f);
        float maxY = Math.max(0, (bmp.getHeight() * sp - s) / 2f);
        offX = Math.max(-maxX, Math.min(maxX, offX));
        offY = Math.max(-maxY, Math.min(maxY, offY));
    }

    @Override
    protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        clamp();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (bmp == null) return;
        float cx = getWidth() / 2f, cy = getHeight() / 2f, r = side() / 2f;
        float sp = pxScale();
        float dw = bmp.getWidth() * sp, dh = bmp.getHeight() * sp;

        canvas.save();
        Path clip = new Path();
        clip.addCircle(cx, cy, r, Path.Direction.CW);
        canvas.clipPath(clip);
        Matrix m = new Matrix();
        m.postScale(sp, sp);
        m.postTranslate(cx - dw / 2f + offX, cy - dh / 2f + offY);
        canvas.drawBitmap(bmp, m, null);
        canvas.restore();
        canvas.drawCircle(cx, cy, r - ring.getStrokeWidth() / 2f, ring);
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        sgd.onTouchEvent(ev);
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                lastX = ev.getX();
                lastY = ev.getY();
                dragging = true;
                return true;
            case MotionEvent.ACTION_MOVE:
                if (dragging && !sgd.isInProgress() && ev.getPointerCount() == 1) {
                    offX += ev.getX() - lastX;
                    offY += ev.getY() - lastY;
                    lastX = ev.getX();
                    lastY = ev.getY();
                    clamp();
                    invalidate();
                }
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                dragging = false;
                return true;
            default:
                return true;
        }
    }

    /** 换算为看板同款裁剪参数:zoom 以 contain 为基准,dx/dy 为取景框百分比 */
    public String cropJson() {
        try {
            if (bmp == null) return "{\"zoom\":1,\"dx\":0,\"dy\":0}";
            float S = Math.max(1f, side());
            float w = bmp.getWidth(), h = bmp.getHeight();
            float ratio = Math.max(w, h) / Math.min(w, h);
            double wz = Math.min(8.0, Math.max(0.5, zoom * ratio));
            double dx = Math.max(-300f, Math.min(300f, offX / S * 100f));
            double dy = Math.max(-300f, Math.min(300f, offY / S * 100f));
            return String.format(java.util.Locale.US,
                    "{\"zoom\":%.3f,\"dx\":%.2f,\"dy\":%.2f}", wz, dx, dy);
        } catch (Exception e) {
            return "{\"zoom\":1,\"dx\":0,\"dy\":0}";
        }
    }

    /** 输出取景圆内的方形位图(默认 256px) */
    public Bitmap crop(int size) {
        if (bmp == null) return null;
        float S = side(), sp = pxScale();
        float cx = getWidth() / 2f, cy = getHeight() / 2f;
        float leftView = cx - S / 2f, topView = cy - S / 2f;
        float tx = cx - bmp.getWidth() * sp / 2f + offX;
        float ty = cy - bmp.getHeight() * sp / 2f + offY;
        float leftSrc = (leftView - tx) / sp;
        float topSrc = (topView - ty) / sp;
        float sideSrc = S / sp;
        int l = Math.max(0, Math.round(leftSrc));
        int t = Math.max(0, Math.round(topSrc));
        int sw = Math.min(bmp.getWidth() - l, Math.round(sideSrc));
        int sh = Math.min(bmp.getHeight() - t, Math.round(sideSrc));
        int s = Math.max(1, Math.min(sw, sh));
        Bitmap square = Bitmap.createBitmap(bmp, l, t, s, s);
        return Bitmap.createScaledBitmap(square, size, size, true);
    }
}
