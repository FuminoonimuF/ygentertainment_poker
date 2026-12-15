package com.yg.pokernow;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.AttributeSet;
import android.view.View;

import org.json.JSONObject;

/**
 * 七维数据雷达:VPIP / PFR / 3Bet / AF / CBet / WTSD / W$SD。
 * 每维按常见上限归一化(见 CAP),轴标签第一行为「缩写+数值」,第二行为中文译名。
 */
public class StatRadarView extends View {

    public static final String[] AB = {"VPIP", "PFR", "3Bet", "AF", "CBet", "WTSD", "W$SD"};
    public static final String[] ZH = {"入池率", "加注率", "3Bet率", "激进因子",
            "持续下注", "摊牌率", "摊牌胜率"};
    public static final String[] KEYS = {"vpip_pct", "pfr_pct", "threebet_pct",
            "af", "cbet_pct", "wtsd_pct", "wsd_pct"};
    private static final double[] CAP = {80, 60, 20, 5, 90, 50, 100};

    private double[] vals;   /* 原始值,NaN=缺失 */

    private final Paint grid = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint axis = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label1 = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label2 = new Paint(Paint.ANTI_ALIAS_FLAG);

    public StatRadarView(Context c) { this(c, null); }

    public StatRadarView(Context c, AttributeSet a) {
        super(c, a);
        grid.setStyle(Paint.Style.STROKE);
        grid.setStrokeWidth(dp(1));
        grid.setColor(0xFF363A43);
        axis.setStyle(Paint.Style.STROKE);
        axis.setStrokeWidth(dp(1));
        axis.setColor(0xFF2A2E36);
        fill.setStyle(Paint.Style.FILL);
        fill.setColor(0x554DA3FF);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeWidth(dp(2));
        line.setColor(0xFF4DA3FF);
        dot.setStyle(Paint.Style.FILL);
        dot.setColor(0xFFA8C7FA);
        label1.setColor(0xFFE4E6EB);
        label1.setTextSize(dp(10.5f));
        label1.setFakeBoldText(true);
        label2.setColor(0xFF8A919E);
        label2.setTextSize(dp(9.5f));
    }

    public void setStats(double[] v) {
        vals = v;
        invalidate();
    }

    public static double[] fromCareer(JSONObject career) {
        double[] v = new double[KEYS.length];
        for (int i = 0; i < KEYS.length; i++) {
            v[i] = career == null || career.isNull(KEYS[i])
                    ? Double.NaN : career.optDouble(KEYS[i]);
        }
        return v;
    }

    private float dp(float v) {
        return v * getResources().getDisplayMetrics().density;
    }

    private static String fmt(int i, double v) {
        if (Double.isNaN(v)) return "-";
        if (i == 3) return String.format(java.util.Locale.CHINA, "%.2f", v);
        return String.format(java.util.Locale.CHINA, "%.1f%%", v);
    }

    private float ratio(int i, double v) {
        if (Double.isNaN(v)) return 0f;
        return (float) Math.max(0, Math.min(1, v / CAP[i]));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int n = AB.length;
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        float R = Math.min(getWidth() / 2f - dp(66), getHeight() / 2f - dp(34));
        if (R <= dp(20)) return;

        /* 网格环 */
        for (int ring = 1; ring <= 4; ring++) {
            float r = R * ring / 4f;
            Path p = new Path();
            for (int i = 0; i < n; i++) {
                double ang = -Math.PI / 2 + i * 2 * Math.PI / n;
                float x = cx + r * (float) Math.cos(ang);
                float y = cy + r * (float) Math.sin(ang);
                if (i == 0) p.moveTo(x, y); else p.lineTo(x, y);
            }
            p.close();
            canvas.drawPath(p, grid);
        }
        /* 轴线 */
        for (int i = 0; i < n; i++) {
            double ang = -Math.PI / 2 + i * 2 * Math.PI / n;
            canvas.drawLine(cx, cy, cx + R * (float) Math.cos(ang),
                    cy + R * (float) Math.sin(ang), axis);
        }
        /* 数据多边形 */
        if (vals != null && vals.length == n) {
            Path p = new Path();
            for (int i = 0; i < n; i++) {
                double ang = -Math.PI / 2 + i * 2 * Math.PI / n;
                float r = R * ratio(i, vals[i]);
                float x = cx + r * (float) Math.cos(ang);
                float y = cy + r * (float) Math.sin(ang);
                if (i == 0) p.moveTo(x, y); else p.lineTo(x, y);
            }
            p.close();
            canvas.drawPath(p, fill);
            canvas.drawPath(p, line);
            for (int i = 0; i < n; i++) {
                double ang = -Math.PI / 2 + i * 2 * Math.PI / n;
                float r = R * ratio(i, vals[i]);
                canvas.drawCircle(cx + r * (float) Math.cos(ang),
                        cy + r * (float) Math.sin(ang), dp(3), dot);
            }
        }
        /* 轴标签:缩写+数值 / 中文译名 */
        for (int i = 0; i < n; i++) {
            double ang = -Math.PI / 2 + i * 2 * Math.PI / n;
            float lr = R + dp(16);
            float x = cx + lr * (float) Math.cos(ang);
            float y = cy + lr * (float) Math.sin(ang);
            float cosv = (float) Math.cos(ang);
            Paint.Align align = Math.abs(cosv) < 0.22f ? Paint.Align.CENTER
                    : (cosv > 0 ? Paint.Align.LEFT : Paint.Align.RIGHT);
            label1.setTextAlign(align);
            label2.setTextAlign(align);
            String v = vals != null && vals.length == n ? fmt(i, vals[i]) : "-";
            float baseY = y + (float) Math.sin(ang) * dp(2);
            canvas.drawText(AB[i] + " " + v, x, baseY, label1);
            canvas.drawText(ZH[i], x, baseY + dp(12), label2);
        }
    }
}