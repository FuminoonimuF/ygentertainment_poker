package com.yg.pokernow;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 玩家详情页(移动端):头像/签名/当前形象/盈利 + 看板个人数据全景。
 * 从语音花名册点击头像进入,数据来自 /api/player/<identity> 与 /api/rank。
 */
public class PlayerProfileActivity extends Activity {

    private final Handler main = new Handler(Looper.getMainLooper());
    private LinearLayout content;
    private String identity = "";
    private String nick = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        identity = getIntent().getStringExtra("identity");
        nick = getIntent().getStringExtra("name");
        if (identity == null) identity = "";
        if (nick == null) nick = identity;

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(0xFF111318);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16), dp(12), dp(16), dp(28));
        sv.addView(content);
        setContentView(sv);

        content.addView(buildTopBar());
        LinearLayout loading = new LinearLayout(this);
        loading.setGravity(Gravity.CENTER);
        loading.setPadding(0, dp(60), 0, 0);
        ProgressBar pb = new ProgressBar(this);
        loading.addView(pb);
        content.addView(loading);

        load();
    }

    private View buildTopBar() {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        TextView back = new TextView(this);
        back.setText("‹ 返回");
        back.setTextSize(14);
        back.setTextColor(0xFFA8C7FA);
        back.setPadding(dp(14), dp(8), dp(14), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x00000000);
        bg.setCornerRadius(dp(999));
        bg.setStroke(dp(1), 0xFF6F7683);
        back.setBackground(bg);
        back.setOnClickListener(v -> finish());
        row.addView(back);

        TextView title = new TextView(this);
        title.setText("玩家详情");
        title.setTextSize(16);
        title.setTextColor(0xFFE4E6EB);
        title.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.leftMargin = dp(14);
        title.setLayoutParams(tp);
        row.addView(title);
        return row;
    }

    /* ---------------- 数据加载 ---------------- */

    private void load() {
        new Thread(() -> {
            JSONObject p = getJson(MainActivity.SERVER + "/api/player/" + identity);
            JSONObject rank = getJson(MainActivity.SERVER + "/api/rank");
            main.post(() -> {
                content.removeAllViews();
                content.addView(buildTopBar());
                if (p == null) {
                    TextView err = new TextView(this);
                    err.setText("加载失败,请稍后重试");
                    err.setTextColor(0xFFF2847F);
                    err.setPadding(dp(4), dp(40), 0, dp(14));
                    content.addView(err);
                    TextView retry = new TextView(this);
                    retry.setText("重新加载");
                    retry.setTextColor(0xFFA8C7FA);
                    retry.setPadding(dp(4), dp(6), dp(4), dp(6));
                    retry.setOnClickListener(v -> {
                        content.removeAllViews();
                        content.addView(buildTopBar());
                        LinearLayout loading = new LinearLayout(this);
                        loading.setGravity(Gravity.CENTER);
                        loading.setPadding(0, dp(60), 0, 0);
                        loading.addView(new ProgressBar(this));
                        content.addView(loading);
                        load();
                    });
                    content.addView(retry);
                    return;
                }
                render(p, rank);
            });
        }).start();
    }

    private void render(JSONObject p, JSONObject rank) {
        JSONObject career = p.optJSONObject("career");
        if (career == null) career = new JSONObject();
        String displayName = p.optString("nick", nick);
        String image = p.optString("image", "");
        String summary = p.optString("summary", "");
        String signature = p.optString("signature", "");
        String avatarUrl = p.optString("avatar_url", "");
        String crop = p.optString("avatar_crop", "");
        String ident = p.optString("identity", identity);

        /* ---- 头部资料卡 ---- */
        LinearLayout head = card();

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);

        final ImageView av = new ImageView(this);
        av.setLayoutParams(new LinearLayout.LayoutParams(dp(84), dp(84)));
        av.setScaleType(ImageView.ScaleType.FIT_CENTER);
        top.addView(av);
        AvatarLoader.loadDrawable(avatarUrl.isEmpty() ? null : MainActivity.SERVER + avatarUrl,
                displayName, crop, d -> main.post(() -> {
                    av.setImageDrawable(d);
                    if (d instanceof CircleMaskDrawable) ((CircleMaskDrawable) d).start();
                }));

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        cp.leftMargin = dp(14);
        col.setLayoutParams(cp);

        TextView nameTv = new TextView(this);
        nameTv.setText(displayName);
        nameTv.setTextSize(21);
        nameTv.setTextColor(0xFFE4E6EB);
        nameTv.setTypeface(null, Typeface.BOLD);
        col.addView(nameTv);

        TextView sigTv = new TextView(this);
        sigTv.setText(signature.isEmpty() ? "这位玩家还没有填写签名" : "“" + signature + "”");
        sigTv.setTextSize(12.5f);
        sigTv.setTextColor(signature.isEmpty() ? 0xFF6F7683 : 0xFFB6BCC8);
        sigTv.setMaxLines(3);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.topMargin = dp(4);
        sigTv.setLayoutParams(sp);
        col.addView(sigTv);

        LinearLayout badges = new LinearLayout(this);
        badges.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = dp(8);
        badges.setLayoutParams(bp);
        if (!image.isEmpty()) badges.addView(badge(image, 0xFF244D7C, 0xFFD3E3FD));
        int rankPos = 0;
        double score = 0;
        if (rank != null) {
            JSONArray rp = rank.optJSONArray("players");
            if (rp != null) {
                for (int i = 0; i < rp.length(); i++) {
                    JSONObject r = rp.optJSONObject(i);
                    if (r != null && ident.equalsIgnoreCase(r.optString("identity"))) {
                        rankPos = i + 1;
                        score = r.optDouble("score", 0);
                        break;
                    }
                }
            }
        }
        if (rankPos > 0) {
            String pnpp = "PNPP " + Math.round(score) + " · 第" + rankPos + "名";
            View b = badge(pnpp, 0xFF33205E, 0xFFC7AEF7);
            LinearLayout.LayoutParams b2 = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            b2.leftMargin = dp(6);
            b.setLayoutParams(b2);
            badges.addView(b);
        }
        col.addView(badges);

        top.addView(col);
        head.addView(top);
        content.addView(head);

        /* ---- 数据概览 ---- */
        content.addView(sectionTitle("数据概览"));

        String net = netText(career.isNull("net") ? Double.NaN : career.optDouble("net"));
        content.addView(tileRow(
                tile("盈利", net, career.optDouble("net", 0) >= 0 ? 0xFF7FD185 : 0xFFF2847F),
                tile("百手盈亏", signed1(career.isNull("bb100") ? null : career.optDouble("bb100")),
                        0xFFA8C7FA),
                tile("手数", intText(career.optLong("hands", 0)), 0xFFE4E6EB)));
        content.addView(tileRow(
                tile("场次", intText(career.optLong("games", 0)), 0xFFE4E6EB),
                tile("重买", intText(career.optLong("rebuys", 0)), 0xFFE4E6EB),
                tile("当前形象", image.isEmpty() ? "-" : image, 0xFFE4E6EB)));
        content.addView(tileRow(
                tile("VPIP", pctText(career, "vpip_pct"), 0xFFE4E6EB),
                tile("PFR", pctText(career, "pfr_pct"), 0xFFE4E6EB),
                tile("3Bet", pctText(career, "threebet_pct"), 0xFFE4E6EB)));
        content.addView(tileRow(
                tile("AF", decText(career, "af"), 0xFFE4E6EB),
                tile("CBet", pctText(career, "cbet_pct"), 0xFFE4E6EB),
                tile("WTSD", pctText(career, "wtsd_pct"), 0xFFE4E6EB)));
        content.addView(tileRow(
                tile("W$SD", pctText(career, "wsd_pct"), 0xFFE4E6EB),
                tile("总买入", numText(career.optDouble("buyin", 0)), 0xFFE4E6EB),
                tile("见面", shortDate(career.optString("first_seen", "")), 0xFFB6BCC8)));

        /* ---- 近期评价 ---- */
        content.addView(sectionTitle("近期评价"));
        LinearLayout adviceCard = card();
        JSONArray advice = p.optJSONArray("advice");
        boolean any = false;
        if (advice != null) {
            for (int i = 0; i < advice.length(); i++) {
                String a = advice.optString(i, "");
                if (a.isEmpty()) continue;
                any = true;
                TextView tv = new TextView(this);
                tv.setText("• " + a);
                tv.setTextSize(12.5f);
                tv.setTextColor(0xFFB6BCC8);
                tv.setLineSpacing(0, 1.4f);
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.topMargin = i == 0 ? 0 : dp(8);
                tv.setLayoutParams(lp);
                adviceCard.addView(tv);
            }
        }
        if (!any) {
            TextView tv = new TextView(this);
            tv.setText(summary.isEmpty() ? "暂无评价数据" : summary);
            tv.setTextSize(12.5f);
            tv.setTextColor(0xFFB6BCC8);
            adviceCard.addView(tv);
        }
        content.addView(adviceCard);

        /* ---- 最近战绩(最近 5 个统计日) ---- */
        JSONArray daily = p.optJSONArray("daily");
        if (daily != null && daily.length() > 0) {
            content.addView(sectionTitle("最近战绩"));
            LinearLayout dcard = card();
            int n = Math.min(5, daily.length());
            for (int i = 0; i < n; i++) {
                JSONObject d = daily.optJSONObject(i);
                if (d == null) continue;
                double dnet = d.isNull("net_ledger") ? Double.NaN : d.optDouble("net_ledger");
                String line = d.optString("game_date", "") + "   " +
                        (d.optString("image", "").isEmpty() ? "" : d.optString("image") + "   ") +
                        netText(dnet) + "   " + d.optLong("games", 0) + "场 / " +
                        d.optLong("hands", 0) + "手";
                TextView tv = new TextView(this);
                tv.setText(line);
                tv.setTextSize(12.5f);
                tv.setTextColor(dnet >= 0 ? 0xFF7FD185 : 0xFFF2847F);
                if (i > 0) {
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT);
                    lp.topMargin = dp(6);
                    tv.setLayoutParams(lp);
                }
                dcard.addView(tv);
            }
            content.addView(dcard);
        }

        /* 底部留白提示 */
        TextView foot = new TextView(this);
        foot.setText("数据来自看板生涯统计 · " + (summary.isEmpty() ? "" : summary));
        foot.setTextSize(11);
        foot.setTextColor(0xFF6F7683);
        foot.setPadding(dp(2), dp(14), 0, 0);
        content.addView(foot);
    }

    /* ---------------- UI 小件 ---------------- */

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(getDrawable(R.drawable.bg_card));
        c.setPadding(dp(16), dp(16), dp(16), dp(16));
        return c;
    }

    private TextView sectionTitle(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(13);
        tv.setTextColor(0xFF8A919E);
        tv.setPadding(dp(4), dp(18), 0, dp(8));
        return tv;
    }

    private LinearLayout tileRow(View a, View b, View c) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(6);
        row.setLayoutParams(rp);
        row.addView(a, weighted());
        row.addView(b, weighted());
        row.addView(c, weighted());
        return row;
    }

    private LinearLayout.LayoutParams weighted() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lp.leftMargin = dp(4);
        lp.rightMargin = dp(4);
        return lp;
    }

    private View tile(String label, String value, int color) {
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setGravity(Gravity.CENTER);
        tile.setPadding(dp(4), dp(10), dp(4), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xFF1C1E23);
        bg.setCornerRadius(dp(14));
        bg.setStroke(dp(1), 0xFF363A43);
        tile.setBackground(bg);

        TextView lab = new TextView(this);
        lab.setText(label);
        lab.setTextSize(11.5f);
        lab.setTextColor(0xFF8A919E);
        lab.setGravity(Gravity.CENTER);
        tile.addView(lab);

        TextView val = new TextView(this);
        val.setText(value);
        val.setTextSize(17);
        val.setTextColor(color);
        val.setTypeface(null, Typeface.BOLD);
        val.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        vlp.topMargin = dp(3);
        val.setLayoutParams(vlp);
        tile.addView(val);
        return tile;
    }

    private TextView badge(String text, int bgColor, int fgColor) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(11.5f);
        tv.setTextColor(fgColor);
        tv.setPadding(dp(10), dp(4), dp(10), dp(4));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(999));
        tv.setBackground(bg);
        return tv;
    }

    /* ---------------- 格式化 ---------------- */

    private static String netText(double n) {
        if (Double.isNaN(n)) return "-";
        return (n > 0 ? "+" : n < 0 ? "-" : "") +
                String.format(java.util.Locale.CHINA, "%,.0f", Math.abs(n));
    }

    private static String intText(long v) {
        return String.valueOf(v);
    }

    private static String numText(double v) {
        return String.format(java.util.Locale.CHINA, "%,.0f", v);
    }

    private static String signed1(Double v) {
        if (v == null) return "-";
        return (v > 0 ? "+" : v < 0 ? "-" : "") +
                String.format(java.util.Locale.CHINA, "%.1f", Math.abs(v));
    }

    private static String pctText(JSONObject o, String k) {
        if (o.isNull(k)) return "-";
        return String.format(java.util.Locale.CHINA, "%.1f%%", o.optDouble(k));
    }

    private static String decText(JSONObject o, String k) {
        if (o.isNull(k)) return "-";
        return String.format(java.util.Locale.CHINA, "%.2f", o.optDouble(k));
    }

    private static String shortDate(String ts) {
        if (ts == null || ts.length() < 10) return "-";
        return ts.substring(2, 10);
    }

    private static JSONObject getJson(String url) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(9000);
            if (c.getResponseCode() != 200) return null;
            JSONObject o = new JSONObject(Updater.readAll(c.getInputStream()));
            c.disconnect();
            return o;
        } catch (Exception e) {
            return null;
        }
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}