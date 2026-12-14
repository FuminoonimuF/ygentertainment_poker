package com.yg.pokernow;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.AttributeSet;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 六维能力雷达图(继承看板 Rank 详情):盈利/攻击/摊牌/选牌/稳定/经验。
 * 网格 4 环 + 轴线 + 数据多边形 + 轴标签与数值。
 */
public class RadarView extends View {

    private final Paint grid = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint axis = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint valTxt = new Paint(Paint.ANTI_ALIAS_FLAG);

    private final List<String> names = new ArrayList<>();
    private final List<Float> values = new ArrayList<>();

    public RadarView(Context c) { this(c, null); }

    public RadarView(Context c, AttributeSet a) {
        super(c, a);
        grid.setStyle(Paint.Style.STROKE);
        grid.setStrokeWidth(dp(1));
        grid.setColor(0xFF363A43);
        axis.setStyle(Paint.Style.STROKE);
        axis.setStrokeWidth(dp(1));
        axis.setColor(0xFF363A43);
        axis.setAlpha(150);
        fill.setStyle(Paint.Style.FILL);
        fill.setColor(0xFF4DA3FF);
        fill.setAlpha(56);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(dp(2));
        stroke.setColor(0xFF4DA3FF);
        dot.setStyle(Paint.Style.FILL);
        dot.setColor(0xFF4DA3FF);
        label.setTextAlign(Paint.Align.CENTER);
        label.setTextSize(sp(11));
        label.setColor(0xFFE4E6EB);
        label.setFakeBoldText(true);
        valTxt.setTextAlign(Paint.Align.CENTER);
        valTxt.setTextSize(sp(10));
        valTxt.setColor(0xFFB6BCC8);
    }

    public void setAxes(JSONArray axes) {
        names.clear();
        values.clear();
        if (axes != null) {
            for (int i = 0; i < axes.length(); i++) {
                JSONObject o = axes.optJSONObject(i);
                if (o == null) continue;
                names.add(o.optString("name", ""));
                values.add((float) Math.max(0, Math.min(100, o.optDouble("value", 0))));
            }
        }
        invalidate();
    }

    private float dp(float v) {
        return v * getResources().getDisplayMetrics().density;
    }

    private float sp(float v) {
        return v * getResources().getDisplayMetrics().scaledDensity;
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int n = names.size();
        if (n < 3) return;
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        float R = Math.min(getWidth(), getHeight()) / 2f - dp(30);

        /* 网格:4 环 */
        for (int ring = 1; ring <= 4; ring++) {
            Path p = new Path();
            float rr = R * ring / 4f;
            for (int i = 0; i < n; i++) {
                double a = -Math.PI / 2 + i * 2 * Math.PI / n;
                float x = cx + rr * (float) Math.cos(a);
                float y = cy + rr * (float) Math.sin(a);
                if (i == 0) p.moveTo(x, y); else p.lineTo(x, y);
            }
            p.close();
            canvas.drawPath(p, grid);
        }
        /* 轴线 */
        for (int i = 0; i < n; i++) {
            double a = -Math.PI / 2 + i * 2 * Math.PI / n;
            canvas.drawLine(cx, cy,
                    cx + R * (float) Math.cos(a), cy + R * (float) Math.sin(a), axis);
        }
        /* 数据多边形 */
        Path data = new Path();
        for (int i = 0; i < n; i++) {
            double a = -Math.PI / 2 + i * 2 * Math.PI / n;
            float rr = R * values.get(i) / 100f;
            float x = cx + rr * (float) Math.cos(a);
            float y = cy + rr * (float) Math.sin(a);
            if (i == 0) data.moveTo(x, y); else data.lineTo(x, y);
        }
        data.close();
        canvas.drawPath(data, fill);
        canvas.drawPath(data, stroke);
        for (int i = 0; i < n; i++) {
            double a = -Math.PI / 2 + i * 2 * Math.PI / n;
            float rr = R * values.get(i) / 100f;
            canvas.drawCircle(cx + rr * (float) Math.cos(a),
                    cy + rr * (float) Math.sin(a), dp(2.5f), dot);
        }
        /* 标签 */
        float pad = dp(20);
        for (int i = 0; i < n; i++) {
            double a = -Math.PI / 2 + i * 2 * Math.PI / n;
            float lx = cx + (R + pad) * (float) Math.cos(a);
            float ly = cy + (R + pad) * (float) Math.sin(a);
            float align = (float) Math.cos(a);
            label.setTextAlign(Math.abs(align) < 0.3f ? Paint.Align.CENTER
                    : (align > 0 ? Paint.Align.LEFT : Paint.Align.RIGHT));
            valTxt.setTextAlign(label.getTextAlign());
            canvas.drawText(names.get(i), lx, ly + dp(2), label);
            canvas.drawText(Math.round(values.get(i)) + "", lx, ly + dp(14), valTxt);
        }
    }
}
