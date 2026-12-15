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
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlp.bottomMargin = dp(12);
        row.setLayoutParams(rlp);
        return row;
    }

    /* ---------------- 数据加载 ---------------- */

    private void load() {
        new Thread(() -> {
            JSONObject p = getJson(MainActivity.SERVER + "/api/player/" + identity);
            JSONObject rank = getJson(MainActivity.SERVER + "/api/rank");
            JSONObject rankDetail = getJson(MainActivity.SERVER + "/api/rank/" + identity);
            JSONObject hl = getJson(MainActivity.SERVER + "/api/highlights/" + identity);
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
                render(p, rank, rankDetail, hl);
            });
        }).start();
    }

    private void render(JSONObject p, JSONObject rank, JSONObject rankDetail, JSONObject hl) {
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

        final android.widget.FrameLayout avWrap = new android.widget.FrameLayout(this);
        avWrap.setLayoutParams(new LinearLayout.LayoutParams(dp(84), dp(84)));
        final ImageView av = new ImageView(this);
        avWrap.addView(av, new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        av.setScaleType(ImageView.ScaleType.FIT_CENTER);
        final ProgressBar avPb = new ProgressBar(this);
        android.widget.FrameLayout.LayoutParams avPp = new android.widget.FrameLayout.LayoutParams(
                dp(26), dp(26), Gravity.CENTER);
        avWrap.addView(avPb, avPp);
        top.addView(avWrap);
        AvatarLoader.loadDrawable(avatarUrl.isEmpty() ? null : MainActivity.SERVER + avatarUrl,
                displayName, crop, d -> main.post(() -> {
                    avPb.setVisibility(View.GONE);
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

        /* ---- 能力雷达(继承看板 Rank 详情六维) ---- */
        content.addView(sectionTitle("能力雷达"));
        LinearLayout radarCard = card();
        JSONArray axes = rankDetail == null ? null : rankDetail.optJSONArray("axes");
        if (axes != null && axes.length() >= 3) {
            RadarView rv = new RadarView(this);
            rv.setAxes(axes);
            radarCard.addView(rv, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(236)));
            TextView rHint = new TextView(this);
            rHint.setText("盈利 / 攻击 / 摊牌 / 选牌 / 稳定 / 经验(0~100,与看板口径一致)");
            rHint.setTextSize(11);
            rHint.setTextColor(0xFF6F7683);
            rHint.setPadding(0, dp(4), 0, 0);
            radarCard.addView(rHint);
        } else {
            TextView t = new TextView(this);
            t.setText("暂无足够数据生成能力雷达(需计分局数)");
            t.setTextSize(12.5f);
            t.setTextColor(0xFF8A919E);
            radarCard.addView(t);
        }
        content.addView(radarCard);

        /* ---- 生涯高光:最大底池 / 最大牌面 ---- */
        JSONObject pot = hl == null ? null : hl.optJSONObject("highlight_pot");
        JSONObject best = hl == null ? null : hl.optJSONObject("best_hand");
        if (pot != null || best != null) {
            content.addView(sectionTitle("生涯高光"));
            LinearLayout hcard = card();
            boolean first = true;
            if (pot != null) {
                hcard.addView(highlightBlock("最大底池", pot, true));
                first = false;
            }
            if (best != null) {
                View vb = highlightBlock("最大牌面", best, false);
                if (!first) {
                    LinearLayout.LayoutParams vp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT);
                    vp.topMargin = dp(14);
                    vb.setLayoutParams(vp);
                }
                hcard.addView(vb);
            }
            content.addView(hcard);
        }

        /* ---- 数据雷达(七维:VPIP/PFR/3Bet/AF/CBet/WTSD/W$SD) ---- */
        content.addView(sectionTitle("数据雷达"));
        LinearLayout statRadarCard = card();
        StatRadarView statRadar = new StatRadarView(this);
        statRadarCard.addView(statRadar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(280)));
        statRadar.setStats(StatRadarView.fromCareer(career));
        TextView rnote = new TextView(this);
        rnote.setText("按常见上限归一化:VPIP 80 / PFR 60 / 3Bet 20 / AF 5 / " +
                "CBet 90 / WTSD 50 / W$SD 100");
        rnote.setTextSize(10.5f);
        rnote.setTextColor(0xFF6F7683);
        rnote.setLineSpacing(0, 1.3f);
        rnote.setPadding(0, dp(6), 0, 0);
        statRadarCard.addView(rnote);
        content.addView(statRadarCard);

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

    /** 高光块:最大底池(isPot)或最大牌面 */
    private View highlightBlock(String title, JSONObject h, boolean isPot) {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);

        TextView t = new TextView(this);
        t.setText("• " + title);
        t.setTextSize(12.5f);
        t.setTextColor(0xFF8A919E);
        col.addView(t);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(4);
        row.setLayoutParams(rp);

        TextView main = new TextView(this);
        main.setText(isPot ? netText(h.optDouble("pot", 0))
                : h.optString("cat", "-"));
        main.setTextSize(19);
        main.setTextColor(0xFFA8C7FA);
        main.setTypeface(null, Typeface.BOLD);
        row.addView(main);

        String cat = h.optString("cat", "");
        String date = h.optString("date", "");
        TextView sub = new TextView(this);
        sub.setText(isPot
                ? (cat.isEmpty() ? "" : " · " + cat) + " · " + date
                : " · 底池 " + netText(h.optDouble("pot", 0)) + " · " + date);
        sub.setTextSize(12);
        sub.setTextColor(0xFFB6BCC8);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.leftMargin = dp(8);
        sub.setLayoutParams(sp);
        row.addView(sub);
        col.addView(row);

        JSONArray c5 = h.optJSONArray("cards5");
        if (c5 != null && c5.length() > 0) col.addView(cardsRow(c5));

        String hole = h.optString("hole", "");
        String board = h.optString("board", "");
        if (!hole.isEmpty() || !board.isEmpty()) {
            TextView foot = new TextView(this);
            foot.setText("手牌 " + hole.replace(",", " ")
                    + (board.isEmpty() ? "" : " · 公共牌 " + board));
            foot.setTextSize(11);
            foot.setTextColor(0xFF6F7683);
            foot.setPadding(0, dp(6), 0, 0);
            col.addView(foot);
        }
        return col;
    }

    /** 五张牌小牌面(红色花色高亮) */
    private View cardsRow(JSONArray c5) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(8);
        row.setLayoutParams(rp);
        for (int i = 0; i < c5.length(); i++) {
            String c = c5.optString(i, "");
            if (c.length() < 2) continue;
            TextView chip = new TextView(this);
            chip.setText(c);
            chip.setTextSize(15);
            chip.setTypeface(null, Typeface.BOLD);
            char suit = c.charAt(c.length() - 1);
            chip.setTextColor(suit == '♥' || suit == '♦' ? 0xFFF2847F : 0xFFE4E6EB);
            chip.setGravity(Gravity.CENTER);
            chip.setPadding(dp(8), dp(7), dp(8), dp(7));
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(0xFF1C1E23);
            bg.setCornerRadius(dp(8));
            bg.setStroke(dp(1), 0xFF363A43);
            chip.setBackground(bg);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.rightMargin = dp(5);
            chip.setLayoutParams(lp);
            row.addView(chip);
        }
        return row;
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