package com.yg.pokernow;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * YGEPN —— PokerNow 安卓壳:全屏 WebView 直达开局页,菜单可切换自研牌桌。
 *
 * 壳内能力(保持最小):
 *  - 右下角悬浮「⋮」按钮唤出菜单:新游戏 / 加入游戏 / 刷新 / 看板 / 自研牌桌 / 退出;
 *  - 沉浸式全屏:无状态栏、无导航栏(顶部不显示任何系统内容);
 *  - 进入应用时若系统剪贴板含 pokernow 游戏链接,询问是否直接打开本局;
 *  - 返回键 = 网页后退;非 http(s) 链接交系统;断网给可重试错误页。
 */
public class MainActivity extends Activity {

    public static final String HOME = "https://www.pokernow.com/start-game";
    /** 自建服务器(看板 + 自研牌桌 + 自动升级发布点) */
    public static final String SERVER = "https://ygentertainment.top";
    public static final String DASHBOARD_URL = SERVER + "/ui/";
    /** 自研德州牌桌:独立实时服务 */
    public static final String TABLE_URL = SERVER + "/game/";
    public static final String UPDATE_MANIFEST = SERVER + "/api/app/manifest";
    public static final String UPDATE_DOWNLOAD = SERVER + "/api/app/download";

    private static final int BG = 0xFF17191D;   /* 与图标/状态栏同色的深色底 */
    private static final String PN_HOST = "https://www.pokernow.com/";
    private static final Pattern GAME_URL =
            Pattern.compile("https?://[^\\s\"'<>]*?pokernow\\.com/games/[A-Za-z0-9_-]+");

    private static final int REQ_MIC = 1001;
    private static final int REQ_FILE = 1002;
    private static final Pattern GID_PAT =
            Pattern.compile("pokernow\\.com/games/([A-Za-z0-9_-]+)");

    private WebView web;
    private ProgressBar progress;               /* 顶部加载进度条 */
    private TextView backBtn;                   /* 看板页的「返回游戏」悬浮胶囊 */
    private ImageButton voiceBtn;               /* 桌内语音悬浮按钮 */
    private VoiceWaveDrawable voiceWave;        /* 按钮底:状态色 + 远端声波 */
    private VoiceClient voice;
    private AlertDialog voiceDlg;               /* 语音房详情对话框 */
    private TextView voiceDlgStatus;
    private WaveformView voiceWaveView;
    private android.widget.LinearLayout rosterCont;   /* 花名册容器 */
    private android.widget.Button dlgJoin, dlgLeave, dlgSpk;
    private final java.util.List<RosterUser> roster = new java.util.ArrayList<>();
    private android.util.SparseIntArray lastRemote = new android.util.SparseIntArray();
    private int lastLocalVol;
    private String lastTrackedUrl;              /* URL 轮询去重 */
    private String lastGameUrl;                 /* 进入看板前最后停留的 pokernow 页面 */
    private String currentGid;                  /* 当前游戏页 gid(语音房号来源) */
    private boolean allowStartGame = true;      /* 仅用户主动「新游戏」时允许停在 start-game */
    private boolean isGamePage = false;          /* 牌桌页不显示加载进度条,避免闪烁 */
    private android.webkit.ValueCallback<Uri[]> filePathCallback;  /* 桌布本地图片选择 */
    private String lastClipAsked;               /* 已询问过的剪贴板链接,避免重复弹窗 */
    private final android.os.Handler main =
            new android.os.Handler(android.os.Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Session.init(this);          /* 恢复会话 Cookie 到 WebView */

        web = new WebView(this);
        web.setBackgroundColor(BG);
        setupWeb();

        /* 全屏 WebView + 顶部加载进度条 + 右下角半透明悬浮菜单按钮 */
        FrameLayout root = new FrameLayout(this);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(0xFF4DA3FF));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(0x00000000));
        progress.setVisibility(View.GONE);
        FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(3));
        plp.gravity = Gravity.TOP;
        root.addView(progress, plp);

        ImageButton menuBtn = new ImageButton(this);
        menuBtn.setImageResource(R.drawable.ic_more);
        menuBtn.setBackground(getDrawable(R.drawable.bg_menu_btn));
        menuBtn.setContentDescription(getString(R.string.app_name) + " 菜单(可拖动)");
        menuBtn.setScaleType(android.widget.ImageView.ScaleType.CENTER);
        menuBtn.setPadding(dp(10), dp(10), dp(10), dp(10));
        menuBtn.setAlpha(0.55f);
        menuBtn.setOnClickListener(v -> showMenu(menuBtn));
        /* 位置纯用 x/y 控制:gravity 固定左上,初始/记忆位置在布局完成后设置 */
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(46), dp(46));
        lp.gravity = Gravity.TOP | Gravity.START;
        root.addView(menuBtn, lp);
        menuBtn.setVisibility(View.INVISIBLE);
        root.post(() -> placeButton(menuBtn, root, "menu_x", "menu_y",
                root.getWidth() - menuBtn.getWidth() - dp(16),
                root.getHeight() - menuBtn.getHeight() - dp(20), true));
        makeDraggable(menuBtn, root, "menu_x", "menu_y");

        /* 仅在看板页出现的「返回游戏」胶囊:左下角,一键回到进看板前那局 */
        backBtn = new TextView(this);
        backBtn.setText(R.string.back_to_game);
        backBtn.setTextColor(0xFFFFFFFF);
        backBtn.setTextSize(13);
        backBtn.setGravity(Gravity.CENTER);
        backBtn.setBackground(getDrawable(R.drawable.bg_pill));
        backBtn.setPadding(dp(18), dp(10), dp(18), dp(10));
        backBtn.setVisibility(View.GONE);
        backBtn.setOnClickListener(v -> {
            if (lastGameUrl != null) web.loadUrl(lastGameUrl);
            else if (web.canGoBack()) web.goBack();
            else web.loadUrl(HOME);
        });
        FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.gravity = Gravity.BOTTOM | Gravity.START;
        blp.leftMargin = dp(16);
        blp.bottomMargin = dp(24);
        root.addView(backBtn, blp);

        /* 桌内语音悬浮按钮:游戏页/通话中可见;轻点=加入或静音,长按=离房 */
        voice = new VoiceClient(this, new VoiceClient.Listener() {
            @Override
            public void onJoined(String channel, int users) {
                startService(new Intent(MainActivity.this, VoiceService.class));
                updateVoiceBtn();
                startWave();
                startHeartbeat();
                toast(getString(R.string.voice_joined));
            }

            @Override
            public void onLeft() {
                stopService(new Intent(MainActivity.this, VoiceService.class));
                updateVoiceBtn();
                syncVoiceVisibility();
                stopWave();
                stopHeartbeat();
                toast(getString(R.string.voice_left));
            }

            @Override
            public void onUserJoined() {
                toast(getString(R.string.voice_user_join));
            }

            @Override
            public void onUserLeft() {
                toast(getString(R.string.voice_user_left));
            }

            @Override
            public void onError(String msg) {
                toast(msg);
            }

            @Override
            public void onVolume(int localVol, android.util.SparseIntArray remote) {
                int max = 0;
                for (int i = 0; i < remote.size(); i++) max = Math.max(max, remote.valueAt(i));
                lastRemote = remote;
                lastLocalVol = localVol;
                voiceWave.setLevel(max / 255f);             /* 远端声波 */
                voiceWave.setLocalLevel(localVol / 255f);   /* 自己说话外圈提示 */
                if (voiceWaveView != null) {
                    voiceWaveView.setLevels(localVol, max); /* 详情面板大波形 */
                }
                updateSpeaking();                           /* 花名册"谁在说话" */
            }
        });
        voiceBtn = new ImageButton(this);
        voiceBtn.setContentDescription("桌内语音");
        voiceBtn.setScaleType(android.widget.ImageView.ScaleType.CENTER);  /* 图标精确居中 */
        voiceBtn.setPadding(dp(10), dp(10), dp(10), dp(10));
        voiceBtn.setAlpha(0.8f);
        voiceWave = new VoiceWaveDrawable();
        voiceBtn.setBackground(voiceWave);
        voiceBtn.setVisibility(View.GONE);
        voiceBtn.setOnClickListener(v -> onVoiceClick());
        voiceBtn.setOnLongClickListener(v -> {
            if (voice.joined()) {
                leaveVoice();
                return true;
            }
            toast(getString(R.string.voice_hint));
            return true;
        });
        FrameLayout.LayoutParams vlp = new FrameLayout.LayoutParams(dp(46), dp(46));
        vlp.gravity = Gravity.TOP | Gravity.START;
        root.addView(voiceBtn, vlp);
        voiceBtn.setVisibility(View.GONE);
        root.post(() -> placeButton(voiceBtn, root, "voice_x", "voice_y",
                root.getWidth() - voiceBtn.getWidth() - dp(12), dp(12), false));
        makeDraggable(voiceBtn, root, "voice_x", "voice_y");
        updateVoiceBtn();

        setContentView(root);
        enableImmersive();
        web.addJavascriptInterface(new NavBridge(), "YGEPN");
        main.post(urlPoll);

        /* 进程被杀重建时,恢复上次停留的游戏页作为兜底跳转目标 */
        lastGameUrl = getSharedPreferences("ygepn", MODE_PRIVATE)
                .getString("last_game_url", null);

        if (savedInstanceState == null) {
            web.loadUrl(HOME);
        } else {
            web.restoreState(savedInstanceState);
        }
        Updater.check(this, false);   /* 启动时静默检查自动升级 */
        maybeShowSeatPush();          /* 首次启动推送今日座次(每统计日一次) */
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();     /* 暂停 JS 定时器/渲染,降低后台被杀概率 */
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        enableImmersive();
        /* 回前台自愈:若页面掉回 start-game 而我们有游戏页记录,直接回游戏 */
        String cur = web == null ? null : web.getUrl();
        if (cur != null && cur.startsWith(HOME) && lastGameUrl != null && !allowStartGame) {
            web.loadUrl(lastGameUrl);
        }
        maybeOfferClipboardGame();
    }

    private void setupWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);   /* 桌布上传需要读取 content:// 图片 */
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " YGEPN/1.1");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap fav) {
                trackUrl(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                injectNickname(url);
                view.evaluateJavascript(NAV_HOOK, null);   /* 监听 SPA 路由(pushState) */
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return route(view, url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return route(view, req.getUrl().toString());
            }

            @Override
            public void onReceivedError(WebView view, int code, String desc, String failing) {
                if (failing != null && failing.startsWith("http")) {
                    view.loadDataWithBaseURL(null, errorHtml(failing),
                            "text/html", "utf-8", failing);
                }
            }
        });

        /* 站点若 window.open 弹新窗,把目标 URL 收回主 WebView,保证开局流程不断 */
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                String u = view.getUrl();
                boolean game = isGamePage ||
                        (u != null && u.startsWith(SERVER + "/game"));
                if (game) {                     /* 牌桌内不显示顶部进度条 */
                    progress.setVisibility(View.GONE);
                    return;
                }
                if (newProgress >= 100) {
                    progress.setProgress(100);
                    progress.postDelayed(() -> progress.setVisibility(View.GONE), 250);
                } else {
                    progress.setVisibility(View.VISIBLE);
                    progress.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view,
                                             android.webkit.ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    if (intent.getType() == null) intent.setType("image/*");
                    startActivityForResult(intent, REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    toast("无法打开图片选择器");
                    return false;
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog,
                                          boolean isUserGesture, android.os.Message msg) {
                WebView tmp = new WebView(view.getContext());
                tmp.setWebViewClient(new WebViewClient() {
                    @SuppressWarnings("deprecation")
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, String url) {
                        view.loadUrl(url);
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) msg.obj;
                transport.setWebView(tmp);
                msg.sendToTarget();
                return true;
            }
        });
    }

    /* ---------------- 全屏 ---------------- */

    private void enableImmersive() {
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableImmersive();   /* 下拉状态栏收回后自动复原 */
            /* 部分 ROM 在窗口真正获焦后才允许读剪贴板,延迟补检一次 */
            main.postDelayed(this::maybeOfferClipboardGame, 500);
        }
    }

    /* ---------------- 悬浮按钮:可拖动 + 位置记忆(菜单/麦按钮共用) -------- */

    /** 布局完成后定位:有记忆位置用记忆位置,否则用默认坐标;reveal=定位后是否显示 */
    private void placeButton(View btn, View root, String kx, String ky,
                             int defX, int defY, boolean reveal) {
        android.content.SharedPreferences sp = getSharedPreferences("ygepn", MODE_PRIVATE);
        int x = sp.getInt(kx, -1);
        int y = sp.getInt(ky, -1);
        if (x < 0 || y < 0) {
            x = defX;
            y = defY;
        }
        btn.setX(clampX(x, btn, root));
        btn.setY(clampY(y, btn, root));
        if (reveal) btn.setVisibility(View.VISIBLE);
    }

    private float clampX(float x, View btn, View root) {
        return Math.max(0, Math.min(Math.max(0, root.getWidth() - btn.getWidth()), x));
    }

    private float clampY(float y, View btn, View root) {
        return Math.max(0, Math.min(Math.max(0, root.getHeight() - btn.getHeight()), y));
    }

    /** 触摸区分拖动/长按/点击:位移超 touchSlop=拖动并实时跟随;
     *  未移动但按住超过长按阈值=长按;否则=点击 */
    private void makeDraggable(final View btn, final View root,
                               final String kx, final String ky) {
        final int slop = ViewConfiguration.get(this).getScaledTouchSlop();
        final long longPressMs = ViewConfiguration.getLongPressTimeout();
        final float[] down = new float[2];
        final float[] origin = new float[2];
        final boolean[] moved = {false};
        final long[] t0 = {0};
        btn.setOnTouchListener((v, ev) -> {
            switch (ev.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    down[0] = ev.getRawX();
                    down[1] = ev.getRawY();
                    origin[0] = v.getX();
                    origin[1] = v.getY();
                    moved[0] = false;
                    t0[0] = android.os.SystemClock.uptimeMillis();
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = ev.getRawX() - down[0];
                    float dy = ev.getRawY() - down[1];
                    if (!moved[0] && (dx * dx + dy * dy) > slop * slop) {
                        moved[0] = true;
                        v.setAlpha(0.9f);          /* 拖动中提亮,提示正在移动 */
                    }
                    if (moved[0]) {
                        v.setX(clampX(origin[0] + dx, v, root));
                        v.setY(clampY(origin[1] + dy, v, root));
                    }
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.setAlpha(btn == voiceBtn && voice.joined() ? 0.8f : 0.55f);
                    if (moved[0]) {
                        getSharedPreferences("ygepn", MODE_PRIVATE).edit()
                                .putInt(kx, (int) v.getX())
                                .putInt(ky, (int) v.getY())
                                .apply();
                    } else if (android.os.SystemClock.uptimeMillis() - t0[0] >= longPressMs) {
                        v.performLongClick();
                    } else {
                        v.performClick();
                    }
                    return true;
                default:
                    return true;
            }
        });
    }

    /* ---------------- 自定义菜单 ---------------- */

    /** 底部菜单(Material 面板):图标+文字行,圆角、拖拽条、涟漪反馈 */
    private void showMenu(View anchor) {
        final android.app.Dialog d = new android.app.Dialog(this, R.style.SheetTheme);
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        box.setBackground(getDrawable(R.drawable.bg_sheet));
        int pad = dp(18);
        box.setPadding(pad, dp(10), pad, dp(16));

        View grip = new View(this);
        android.graphics.drawable.GradientDrawable gd =
                new android.graphics.drawable.GradientDrawable();
        gd.setCornerRadius(dp(2));
        gd.setColor(0xFF4A5060);
        grip.setBackground(gd);
        android.widget.LinearLayout.LayoutParams gp =
                new android.widget.LinearLayout.LayoutParams(dp(44), dp(4));
        gp.gravity = Gravity.CENTER_HORIZONTAL;
        gp.bottomMargin = dp(12);
        box.addView(grip, gp);

        TextView title = new TextView(this);
        title.setText("菜单");
        title.setTextSize(13);
        title.setTextColor(0xFF8A919E);
        title.setPadding(dp(10), 0, 0, dp(6));
        box.addView(title);

        addSheetItem(box, d, R.drawable.ic_newgame, "新游戏", () -> {
            allowStartGame = true;
            web.loadUrl(HOME);
        });
        addSheetItem(box, d, R.drawable.ic_join, "加入游戏", this::showJoinDialog);
        addSheetItem(box, d, R.drawable.ic_refresh, "刷新", () -> web.reload());
        addSheetItem(box, d, R.drawable.ic_dashboard, "看板",
                () -> web.loadUrl(DASHBOARD_URL));
        addSheetItem(box, d, R.drawable.ic_cards, "自研牌桌",
                () -> web.loadUrl(TABLE_URL));
        addSheetItem(box, d, R.drawable.ic_seat, "座次",
                () -> showSeatReminder(true));
        addSheetItem(box, d, R.drawable.ic_people, "语音", this::showVoiceInfo);
        addSheetItem(box, d, R.drawable.ic_gear, "设置",
                () -> startActivity(new Intent(this, SettingsActivity.class)));
        addSheetItem(box, d, R.drawable.ic_power, "退出", this::finish);

        d.setContentView(box);
        android.view.Window w = d.getWindow();
        if (w != null) {
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            w.setGravity(Gravity.BOTTOM);
            w.setDimAmount(0.5f);
            w.addFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        }
        d.show();
    }

    private void addSheetItem(android.widget.LinearLayout parent, final android.app.Dialog d,
                              int icon, String label, final Runnable action) {
        android.widget.LinearLayout row = new android.widget.LinearLayout(this);
        row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(10), dp(11), dp(10), dp(11));

        android.graphics.drawable.GradientDrawable rg =
                new android.graphics.drawable.GradientDrawable();
        rg.setColor(0x00000000);
        rg.setCornerRadius(dp(14));
        row.setBackground(new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(0x33FFFFFF), rg, null));

        android.widget.ImageView iv = new android.widget.ImageView(this);
        iv.setImageResource(icon);
        row.addView(iv, new android.widget.LinearLayout.LayoutParams(dp(22), dp(22)));
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextSize(15);
        tv.setTextColor(0xFFE4E6EB);
        android.widget.LinearLayout.LayoutParams tp = new android.widget.LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tp.leftMargin = dp(14);
        tv.setLayoutParams(tp);
        row.addView(tv);
        row.setOnClickListener(v -> {
            d.dismiss();
            action.run();
        });
        parent.addView(row);
    }


    /* ---------------- SPA 路由监听:pushState 换 URL 也触发 trackUrl --------
       pokernow 建局后是 history.pushState 换址(无整页加载),onPageStarted 不触发,
       故用 JS 桥(pushState/replaceState/popstate 钩子)+ 1s URL 轮询双保险。 */

    private static final String NAV_HOOK =
            "(function(){if(window.__ygNavHooked)return;window.__ygNavHooked=1;"
                    + "function n(){try{window.YGEPN.nav(location.href)}catch(e){}}"
                    + "var ps=history.pushState,rs=history.replaceState;"
                    + "history.pushState=function(){var r=ps.apply(this,arguments);n();return r;};"
                    + "history.replaceState=function(){var r=rs.apply(this,arguments);n();return r;};"
                    + "window.addEventListener('popstate',n);n();})();";

    /** URL 轮询兜底:每 900ms 比对 web.getUrl() */
    private final Runnable urlPoll = new Runnable() {
        @Override
        public void run() {
            if (web != null) {
                String u = web.getUrl();
                if (u != null && !u.equals(lastTrackedUrl)) trackUrl(u);
            }
            main.postDelayed(this, 900);
        }
    };

    public class NavBridge {
        @android.webkit.JavascriptInterface
        public void nav(String url) {
            main.post(() -> trackUrl(url));
        }
    }

    /* ---------------- start-game 昵称代填(用看板登录名) ---------------- */

    private void injectNickname(String url) {
        final String name = Session.username();
        if (name == null || url == null || !url.contains("start-game")) return;
        /* 用原生 value setter + input 事件,兼容 React/Vue 受控输入 */
        final String js = "(function(){var n=" + org.json.JSONObject.quote(name) + ";"
                + "var set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
                + "var els=document.querySelectorAll('input[placeholder=\"Your Nickname\"]');"
                + "for(var i=0;i<els.length;i++){var el=els[i];if(!el.value){"
                + "set.call(el,n);el.dispatchEvent(new Event('input',{bubbles:true}));"
                + "el.dispatchEvent(new Event('change',{bubbles:true}));}}})();";
        web.evaluateJavascript(js, null);
        main.postDelayed(() -> web.evaluateJavascript(js, null), 700);
        main.postDelayed(() -> web.evaluateJavascript(js, null), 1800);
    }

    /* ---------------- 手动加入游戏(剪贴板识别不到时的兜底) ---------------- */

    private void showJoinDialog() {
        final android.widget.EditText input = new android.widget.EditText(this);
        input.setHint(R.string.join_hint);
        input.setSingleLine(true);
        input.setText(readGameUrlFromClipboard());   /* 有剪贴板链接则预填 */
        if (input.getText().length() > 0) input.selectAll();
        int pad = dp(18);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, dp(6), pad, 0);
        box.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        new AlertDialog.Builder(this, R.style.DlgTheme)
                .setTitle(R.string.join_title)
                .setView(box)
                .setPositiveButton(R.string.join_ok, (d, w) -> {
                    String url = normalizeGameInput(input.getText().toString());
                    if (url == null) {
                        toast(getString(R.string.join_bad));
                    } else {
                        web.loadUrl(url);
                    }
                })
                .setNegativeButton(R.string.clip_cancel, null)
                .show();
    }

    /** 接受完整游戏链接、games/<gid> 片段或裸 gid,统一补全为完整 URL */
    private String normalizeGameInput(String raw) {
        String t = raw == null ? "" : raw.trim();
        if (t.isEmpty()) return null;
        Matcher m = GAME_URL.matcher(t);
        if (m.find()) return m.group();
        if (t.matches("(?i)games/[A-Za-z0-9_-]{6,}")) {
            return "https://www.pokernow.com/" + t;
        }
        if (t.matches("[A-Za-z0-9_-]{6,}")) {
            return "https://www.pokernow.com/games/" + t;
        }
        return null;
    }

    /* ---------------- 剪贴板游戏链接检测 ---------------- */

    private void maybeOfferClipboardGame() {
        String url = readGameUrlFromClipboard();
        if (url == null || url.equals(lastClipAsked)) return;  /* 同一条内容只问一次 */
        lastClipAsked = url;
        new AlertDialog.Builder(this, R.style.DlgTheme)
                .setTitle(R.string.clip_title)
                .setMessage("剪贴板检测到以下游戏链接,是否直接打开本局?\n" + url)
                .setPositiveButton(R.string.clip_open, (d, w) -> web.loadUrl(url))
                .setNegativeButton(R.string.clip_cancel, null)
                .show();
    }

    /** 遍历剪贴板所有条目(文本 + URI 两种载体)找 pokernow 游戏链接 */
    private String readGameUrlFromClipboard() {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip()) return null;
            ClipData cd = cm.getPrimaryClip();
            if (cd == null) return null;
            for (int i = 0; i < cd.getItemCount(); i++) {
                ClipData.Item it = cd.getItemAt(i);
                Uri u = it.getUri();
                if (u != null) {
                    Matcher mu = GAME_URL.matcher(u.toString());
                    if (mu.find()) return mu.group();
                }
                CharSequence cs = it.coerceToText(this);
                if (cs == null) continue;
                Matcher mt = GAME_URL.matcher(cs.toString());
                if (mt.find()) return mt.group();
            }
        } catch (Exception ignored) { /* 个别 ROM 剪贴板服务异常时静默跳过 */ }
        return null;
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }

    /* ---------------- 今日座次推送(首次启动,每统计日一次) ---------------- */

    private void maybeShowSeatPush() {
        showSeatReminder(false);
    }

    /** 座次提醒:manual=true 时忽略"每统计日一次"限制(菜单「座次」重复触发) */
    private void showSeatReminder(final boolean manual) {
        if (!Session.hasSession()) {
            if (manual) toast("请先登录");
            return;
        }
        new Thread(() -> {
            try {
                String identity = Session.identity();
                String username = Session.username();
                if (identity == null || identity.isEmpty()) identity = Session.fetchIdentity();
                if (identity == null) identity = "";
                /* 口径:看板「今日座次」弹窗的数据 —— 最近统计日(通常前一日)
                   按当日净盈亏排序的盈利排行;座次即该顺序的编号 */
                JSONObject seats = getJson(SERVER + "/api/seats");
                if (seats == null) return;
                final String date = seats.optString("date", "");
                if (date.isEmpty()) return;
                final String shown = getSharedPreferences("ygepn", MODE_PRIVATE)
                        .getString("seat_push_date", "");
                if (!manual && date.equals(shown)) return;   /* 本统计日已推送过 */

                org.json.JSONArray sp = seats.optJSONArray("players");
                if (sp == null) return;
                int pos = 0;
                double net = Double.NaN;
                for (int i = 0; i < sp.length(); i++) {
                    JSONObject p = sp.optJSONObject(i);
                    if (p != null && matchUser(p, identity, username)) {
                        pos = i + 1;
                        if (!p.isNull("net")) net = p.optDouble("net");
                        break;
                    }
                }
                if (pos == 0) {                      /* 无座次不打扰 */
                    if (manual) main.post(() -> toast("暂无今日座次"));
                    return;
                }
                final double fNet = net;
                final int fRank = pos;               /* 盈利排行(前一日) */
                final int fSeat = pos;               /* 今日座次号 */
                main.post(() -> {
                    if (isFinishing()) return;
                    new AlertDialog.Builder(this, R.style.DlgTheme)
                            .setTitle("今日座次")
                            .setView(buildSeatView(fNet, fRank, fSeat, date))
                            .setPositiveButton("我知道了", (d, w) ->
                                    getSharedPreferences("ygepn", MODE_PRIVATE).edit()
                                            .putString("seat_push_date", date).apply())
                            .setCancelable(false)
                            .show();
                });
            } catch (Exception ignored) {
                if (manual) main.post(() -> toast("座次加载失败,请检查网络"));
            }
        }).start();
    }

    /** 座次推送卡片:突出「盈利 / 排行 / 今日座次」三块 */
    private View buildSeatView(double net, int rank, int seat, String date) {
        android.widget.LinearLayout col = new android.widget.LinearLayout(this);
        col.setOrientation(android.widget.LinearLayout.VERTICAL);
        col.setPadding(dp(20), dp(4), dp(20), 0);

        TextView sub = new TextView(this);
        sub.setText("统计日 " + date + " · 净盈亏排行");
        sub.setTextSize(12);
        sub.setTextColor(0xFF8A919E);
        android.widget.LinearLayout.LayoutParams slp =
                new android.widget.LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT);
        slp.bottomMargin = dp(12);
        sub.setLayoutParams(slp);
        col.addView(sub);

        android.widget.LinearLayout row = new android.widget.LinearLayout(this);
        row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        row.addView(seatTile("盈利", netText(net),
                net >= 0 ? 0xFF7FD185 : 0xFFF2847F), weighted());
        row.addView(seatTile("排行", String.valueOf(rank), 0xFFA8C7FA), weighted());
        row.addView(seatTile("今日座次", String.valueOf(seat), 0xFF4DA3FF), weighted());
        col.addView(row);

        TextView hint = new TextView(this);
        hint.setText("请按座次入座,祝手气长虹");
        hint.setTextSize(12);
        hint.setTextColor(0xFFB6BCC8);
        android.widget.LinearLayout.LayoutParams hlp =
                new android.widget.LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT);
        hlp.topMargin = dp(14);
        hint.setLayoutParams(hlp);
        col.addView(hint);
        return col;
    }

    private View seatTile(String label, String value, int valueColor) {
        android.widget.LinearLayout tile = new android.widget.LinearLayout(this);
        tile.setOrientation(android.widget.LinearLayout.VERTICAL);
        tile.setGravity(Gravity.CENTER);
        tile.setPadding(dp(6), dp(12), dp(6), dp(12));
        android.graphics.drawable.GradientDrawable bg =
                new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xFF262931);
        bg.setCornerRadius(dp(14));
        bg.setStroke(dp(1), 0xFF363A43);
        tile.setBackground(bg);

        TextView lab = new TextView(this);
        lab.setText(label);
        lab.setTextSize(12);
        lab.setTextColor(0xFF8A919E);
        lab.setGravity(Gravity.CENTER);
        tile.addView(lab);

        TextView val = new TextView(this);
        val.setText(value);
        val.setTextSize(21);
        val.setTextColor(valueColor);
        val.setTypeface(null, android.graphics.Typeface.BOLD);
        val.setGravity(Gravity.CENTER);
        android.widget.LinearLayout.LayoutParams vlp =
                new android.widget.LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT);
        vlp.topMargin = dp(4);
        val.setLayoutParams(vlp);
        tile.addView(val);
        return tile;
    }

    private android.widget.LinearLayout.LayoutParams weighted() {
        android.widget.LinearLayout.LayoutParams lp =
                new android.widget.LinearLayout.LayoutParams(
                        0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lp.leftMargin = dp(4);
        lp.rightMargin = dp(4);
        return lp;
    }

    private static String netText(double n) {
        if (Double.isNaN(n)) return "-";
        String abs = String.format(java.util.Locale.CHINA, "%,.0f", Math.abs(n));
        return (n > 0 ? "+" : n < 0 ? "-" : "") + abs;
    }

    private static boolean matchUser(JSONObject p, String identity, String username) {
        String pid = p.optString("identity", "");
        String nick = p.optString("nick", "");
        if (!identity.isEmpty() && pid.equalsIgnoreCase(identity)) return true;
        if (username != null && !username.isEmpty()) {
            if (pid.equalsIgnoreCase(username)) return true;
            if (nick.equalsIgnoreCase(username)) return true;
        }
        return false;
    }

    /** 无 Cookie 的公开 JSON 请求(座次/榜单接口公开读) */
    private static JSONObject getJson(String url) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(6000);
            if (c.getResponseCode() != 200) return null;
            JSONObject o = new JSONObject(Updater.readAll(c.getInputStream()));
            c.disconnect();
            return o;
        } catch (Exception e) {
            return null;
        }
    }

    /* ---------------- 杂项 ---------------- */

    /** 记录最后停留的 pokernow 页面;看板页显示「返回游戏」胶囊;游戏页显示语音按钮 */
    private void trackUrl(String url) {
        if (url == null) return;
        boolean isGame = url.startsWith(SERVER + "/game");
        isGamePage = isGame;
        if (isGame) {
            lastGameUrl = url;
            /* 牌桌 ID 作为语音房号,桌内即可拉起语音 */
            String tableId = Uri.parse(url).getQueryParameter("table");
            if (tableId != null && tableId.matches("[A-Za-z0-9_-]{6,}")) {
                currentGid = tableId;
            } else {
                Matcher gm = GID_PAT.matcher(url);
                currentGid = gm.find() ? gm.group(1) : null;
            }
            allowStartGame = false;
            getSharedPreferences("ygepn", MODE_PRIVATE).edit()
                    .putString("last_game_url", url).apply();
        } else {
            if (url.startsWith(PN_HOST)) lastGameUrl = url;
            Matcher gm = GID_PAT.matcher(url);
            currentGid = gm.find() ? gm.group(1) : null;
            if (currentGid != null) {
                allowStartGame = false;
                getSharedPreferences("ygepn", MODE_PRIVATE).edit()
                        .putString("last_game_url", url).apply();
            }
        }
        boolean isDashboard = url.startsWith(DASHBOARD_URL);
        backBtn.setVisibility(isDashboard && lastGameUrl != null
                ? View.VISIBLE : View.GONE);
        lastTrackedUrl = url;
        syncVoiceVisibility();
    }

    private void syncVoiceVisibility() {
        boolean show = VoiceClient.configured()
                && (currentGid != null || voice.joined());
        voiceBtn.setVisibility(show ? View.VISIBLE : View.GONE);
    }

    /* ---------------- 桌内语音(Agora) ---------------- */

    private void onVoiceClick() {
        if (!VoiceClient.configured()) {
            toast(getString(R.string.voice_unconfigured));
            return;
        }
        if (!voice.joined()) {
            if (currentGid == null) return;
            if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                joinVoice();
            } else {
                requestPermissions(
                        new String[]{android.Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            }
            return;
        }
        boolean mute = !voice.muted();
        voice.setMuted(mute);
        updateVoiceBtn();
        toast(getString(mute ? R.string.voice_muted : R.string.voice_unmuted));
    }

    private void joinVoice() {
        final String ch = "pn-" + currentGid;
        toast(getString(R.string.voice_joining));
        /* 先向服务端取入房 token(项目开了 App Certificate,空 token 会报 110) */
        new Thread(() -> {
            String token = null;
            String err = null;
            try {
                HttpURLConnection c = (HttpURLConnection)
                        new URL(SERVER + "/api/voice/token?channel=" + Uri.encode(ch))
                                .openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(8000);
                if (c.getResponseCode() == 200) {
                    JSONObject o = new JSONObject(Updater.readAll(c.getInputStream()));
                    token = o.optString("token", "");
                    if (token.isEmpty()) err = o.optString("error", "empty token");
                } else {
                    err = "HTTP " + c.getResponseCode();
                }
                c.disconnect();
            } catch (Exception e) {
                err = String.valueOf(e.getMessage());
            }
            final String tk = token;
            final String er = err;
            main.post(() -> {
                if (tk == null || tk.isEmpty()) {
                    toast("语音服务未就绪:" + er);
                    return;
                }
                boolean ok = voice.join(ch, tk, uidFor(Session.username()));
                if (!ok) toast(getString(R.string.voice_unconfigured));
                updateVoiceBtn();
            });
        }).start();
    }

    /** 菜单「语音」:实时状态 + 加入/退出/听筒开关 按钮 */
    private void showVoiceInfo() {
        if (voiceDlg != null) voiceDlg.dismiss();
        android.widget.LinearLayout lay = new android.widget.LinearLayout(this);
        lay.setOrientation(android.widget.LinearLayout.VERTICAL);
        lay.setPadding(dp(20), dp(6), dp(20), 0);
        voiceWaveView = new WaveformView(this);
        lay.addView(voiceWaveView, new android.widget.LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(46)));

        voiceDlgStatus = new TextView(this);
        voiceDlgStatus.setTextSize(13);
        voiceDlgStatus.setLineSpacing(0, 1.45f);
        lay.addView(voiceDlgStatus);

        rosterCont = new android.widget.LinearLayout(this);
        rosterCont.setOrientation(android.widget.LinearLayout.VERTICAL);
        rosterCont.setPadding(0, dp(10), 0, 0);
        lay.addView(rosterCont);

        android.widget.LinearLayout row = new android.widget.LinearLayout(this);
        row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        row.setPadding(0, dp(14), 0, dp(4));
        dlgJoin = new android.widget.Button(this);
        dlgLeave = new android.widget.Button(this);
        dlgSpk = new android.widget.Button(this);
        dlgJoin.setText(R.string.vinfo_join);
        dlgLeave.setText(R.string.vinfo_leave);
        for (android.widget.Button b : new android.widget.Button[]{dlgJoin, dlgLeave, dlgSpk}) {
            android.widget.LinearLayout.LayoutParams p = new android.widget.LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            p.rightMargin = dp(6);
            row.addView(b, p);
        }
        lay.addView(row);

        voiceDlg = new AlertDialog.Builder(this, R.style.DlgTheme)
                .setTitle("语音")
                .setView(lay)
                .setPositiveButton(R.string.clip_cancel, (d, w) -> {
                    voiceDlg = null;
                    voiceDlgStatus = null;
                    rosterCont = null;
                    if (voiceWaveView != null) {
                        voiceWaveView.stop();
                        voiceWaveView = null;
                    }
                })
                .setOnDismissListener(d -> {
                    voiceDlg = null;
                    voiceDlgStatus = null;
                    rosterCont = null;
                    if (voiceWaveView != null) {
                        voiceWaveView.stop();
                        voiceWaveView = null;
                    }
                    stopRoomPoll();
                })
                .show();
        startRoomPoll();
        dlgJoin.setOnClickListener(v -> {
            if (!voice.joined()) onVoiceClick();
            updateVoiceDlgStatus();
        });
        dlgLeave.setOnClickListener(v -> {
            if (voice.joined()) leaveVoice();
            updateVoiceDlgStatus();
        });
        dlgSpk.setOnClickListener(v -> {
            voice.setSpeakerOn(!voice.speakerOn());
            updateVoiceDlgStatus();
        });
        updateVoiceDlgStatus();
    }

    /** 详情面板实时刷新:连接状态/错误码/音量/人数/路由 */
    private void updateVoiceDlgStatus() {
        if (voiceDlgStatus == null || voiceDlg == null) return;
        String appId = BuildConfig.AGORA_APP_ID;
        android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder();
        statusLine(sb, "配置", VoiceClient.configured()
                ? "Agora AppID " + appId.substring(0, Math.min(6, appId.length())) + "…"
                : "未配置 AppID(语音不可用)");
        statusLine(sb, "麦克风权限",
                checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED
                        ? "已授权" : "未授权(轻点麦按钮时申请)");
        String conn = connStateName(voice.connState());
        if (voice.lastError() >= 0) conn += "(最近错误 " + voice.lastError() + ")";
        statusLine(sb, "连接", conn);
        if (voice.joined()) {
            statusLine(sb, "麦克风", voice.muted() ? "已静音" : "开启");
            statusLine(sb, "路由", voice.speakerOn() ? "扬声器外放" : "听筒");
            statusLine(sb, "房内人数", String.valueOf(voice.users()));
            statusLine(sb, "接收", "远端 " + (voice.users() > 1 ? voice.users() - 1 : 0) + " 路");
        } else {
            statusLine(sb, "操作", "轻点麦按钮加入/静音,长按离开");
        }
        voiceDlgStatus.setText(sb);
        if (dlgJoin != null) {
            dlgJoin.setEnabled(!voice.joined() && currentGid != null && VoiceClient.configured());
            dlgLeave.setEnabled(voice.joined());
            dlgSpk.setEnabled(voice.joined());
            dlgSpk.setText(getString(voice.speakerOn()
                    ? R.string.vinfo_speaker_on : R.string.vinfo_speaker_off));
        }
        syncRosterRows();
    }

    /** 语音状态行:冒号前的标签加粗 */
    private static void statusLine(android.text.SpannableStringBuilder sb,
                                   String label, String value) {
        int st = sb.length();
        sb.append(label);
        sb.setSpan(new android.text.style.StyleSpan(
                        android.graphics.Typeface.BOLD), st, sb.length(),
                android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        sb.append(' ').append(value).append('\n');
    }

    /** 花名册:uid 集合变化才重建行,音量只刷"说话中"标记,避免头像闪烁 */
    private void syncRosterRows() {
        if (rosterCont == null) return;
        boolean same = rosterCont.getChildCount() == roster.size();
        if (same) {
            for (int i = 0; i < roster.size(); i++) {
                Object tag = rosterCont.getChildAt(i).getTag();
                if (!(tag instanceof Integer) || (Integer) tag != roster.get(i).uid) {
                    same = false;
                    break;
                }
            }
        }
        if (!same) buildRosterRows();
        updateSpeaking();
    }

    private void buildRosterRows() {
        rosterCont.removeAllViews();
        if (roster.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText(R.string.vinfo_empty);
            empty.setTextSize(12);
            empty.setTextColor(0xFFB6BCC8);
            rosterCont.addView(empty);
            return;
        }
        for (final RosterUser u : roster) {
            android.widget.LinearLayout row = new android.widget.LinearLayout(this);
            row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(0, dp(5), 0, dp(5));
            row.setTag(u.uid);

            final android.widget.ImageView iv = new android.widget.ImageView(this);
            android.widget.LinearLayout.LayoutParams ip =
                    new android.widget.LinearLayout.LayoutParams(dp(34), dp(34));
            iv.setLayoutParams(ip);
            iv.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
            iv.setImageBitmap(AvatarLoader.defaultAvatar(u.name));   /* 先默认,异步换真头像 */
            row.addView(iv);
            String avUrl = (u.avatar == null || u.avatar.isEmpty()) ? null : SERVER + u.avatar;
            AvatarLoader.load(avUrl, u.name, bmp -> main.post(() -> {
                /* 行仍在册才设图,避免复用到重建前的旧行 */
                if (rosterCont == null) return;
                View r = rosterCont.findViewWithTag(u.uid);
                if (r instanceof ViewGroup) {
                    ((android.widget.ImageView) ((ViewGroup) r).getChildAt(0))
                            .setImageBitmap(bmp);
                }
            }));

            TextView name = new TextView(this);
            name.setText(u.name + (u.uid == voice.myUid() ? "(我)" : ""));
            name.setTextSize(13.5f);
            name.setTextColor(0xFFE4E6EB);
            android.widget.LinearLayout.LayoutParams np =
                    new android.widget.LinearLayout.LayoutParams(
                            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            np.leftMargin = dp(10);
            name.setLayoutParams(np);
            row.addView(name);

            View dot = new View(this);
            android.graphics.drawable.GradientDrawable dgd =
                    new android.graphics.drawable.GradientDrawable();
            dgd.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            dgd.setColor(0xFF7FD185);
            dot.setBackground(dgd);
            android.widget.LinearLayout.LayoutParams dlp =
                    new android.widget.LinearLayout.LayoutParams(dp(9), dp(9));
            dlp.leftMargin = dp(8);
            dot.setVisibility(View.GONE);
            row.addView(dot, dlp);

            final String ident = (u.identity == null || u.identity.isEmpty())
                    ? u.name.toLowerCase(java.util.Locale.ROOT) : u.identity;
            row.setOnClickListener(v -> {
                Intent it = new Intent(MainActivity.this, PlayerProfileActivity.class);
                it.putExtra("identity", ident);
                it.putExtra("name", u.name);
                startActivity(it);
            });
            rosterCont.addView(row);
        }
    }

    /** 按最近一次音量指示刷新每行"说话中"标记 */
    private void updateSpeaking() {
        if (rosterCont == null) return;
        for (int i = 0; i < rosterCont.getChildCount(); i++) {
            View row = rosterCont.getChildAt(i);
            if (!(row.getTag() instanceof Integer)) continue;
            int uid = (Integer) row.getTag();
            int vol = uid == voice.myUid() ? lastLocalVol : lastRemote.get(uid, 0);
            View spk = ((ViewGroup) row).getChildAt(2);
            spk.setVisibility(vol > 18 ? View.VISIBLE : View.GONE);
        }
    }

    private String connStateName(int s) {
        switch (s) {
            case 1: return "已断开";
            case 2: return "建立中";
            case 3: return "已连接";
            case 4: return "重连中";
            case 5: return "连接失败";
            default: return "未连接";
        }
    }

    private void leaveVoice() {
        voice.leave();
        stopService(new Intent(this, VoiceService.class));
        updateVoiceBtn();
        syncVoiceVisibility();
        toast(getString(R.string.voice_left));
    }

    /** 按钮三态:未加入=灰麦禁 / 已加入=绿麦 / 静音=琥珀麦禁;底色交给声波 Drawable */
    private void updateVoiceBtn() {
        boolean joined = voice.joined();
        boolean muted = voice.muted();
        voiceBtn.setImageResource(joined && !muted ? R.drawable.ic_mic : R.drawable.ic_mic_off);
        voiceWave.setBaseColor(joined ? (muted ? 0xCCDD9A15 : 0xCC2E9E63) : 0x66000000);
    }

    /** 登录用户名 → 稳定 Agora uid(1~2^31-2),花名册据此对号"谁在说话" */
    private static int uidFor(String name) {
        String n = (name == null || name.isEmpty()) ? "guest" : name;
        return (int) (Math.abs((long) n.hashCode()) % 2147483646L) + 1;
    }

    /* ---------------- 语音房心跳与花名册 ---------------- */

    private final Runnable hbTick = new Runnable() {
        @Override
        public void run() {
            if (voice != null && voice.joined()) {
                final String ch = voice.channel();
                final int uid = voice.myUid();
                final String name = Session.username();
                if (ch != null && name != null) {
                    new Thread(() -> {
                        try {
                            HttpURLConnection c = (HttpURLConnection)
                                    new URL(SERVER + "/api/voice/heartbeat").openConnection();
                            c.setRequestMethod("POST");
                            c.setRequestProperty("Content-Type", "application/json");
                            c.setConnectTimeout(4000);
                            c.setReadTimeout(5000);
                            c.setDoOutput(true);
                            c.getOutputStream().write(new JSONObject()
                                    .put("channel", ch).put("uid", uid)
                                    .put("username", name).toString().getBytes("utf-8"));
                            c.getResponseCode();
                            c.disconnect();
                        } catch (Exception ignored) { /* 心跳失败静默 */ }
                    }).start();
                }
            }
            main.postDelayed(this, 10000);
        }
    };

    private void startHeartbeat() {
        main.removeCallbacks(hbTick);
        main.post(hbTick);
    }

    private void stopHeartbeat() {
        main.removeCallbacks(hbTick);
    }

    private final Runnable roomPoll = new Runnable() {
        @Override
        public void run() {
            if (voiceDlg == null) return;
            final String ch = voice != null ? voice.channel() : null;
            if (ch != null) {
                new Thread(() -> {
                    final java.util.List<RosterUser> list = new java.util.ArrayList<>();
                    try {
                        HttpURLConnection c = (HttpURLConnection)
                                new URL(SERVER + "/api/voice/room?channel=" + Uri.encode(ch))
                                        .openConnection();
                        c.setConnectTimeout(4000);
                        c.setReadTimeout(5000);
                        if (c.getResponseCode() == 200) {
                            JSONObject o = new JSONObject(Updater.readAll(c.getInputStream()));
                            org.json.JSONArray arr = o.optJSONArray("users");
                            if (arr != null) {
                                for (int i = 0; i < arr.length(); i++) {
                                    JSONObject u = arr.optJSONObject(i);
                                    if (u != null) {
                                        list.add(new RosterUser(u.optInt("uid"),
                                                u.optString("username"),
                                                u.optString("avatar_url"),
                                                u.optString("identity")));
                                    }
                                }
                            }
                        }
                        c.disconnect();
                    } catch (Exception ignored) { /* 静默 */ }
                    main.post(() -> {
                        roster.clear();
                        roster.addAll(list);
                        updateVoiceDlgStatus();
                    });
                }).start();
            }
            main.postDelayed(this, 2500);
        }
    };

    private void startRoomPoll() {
        main.removeCallbacks(roomPoll);
        main.post(roomPoll);
    }

    private void stopRoomPoll() {
        main.removeCallbacks(roomPoll);
    }

    private static final class RosterUser {
        final int uid;
        final String name;
        final String avatar;
        final String identity;

        RosterUser(int uid, String name, String avatar, String identity) {
            this.uid = uid;
            this.name = name;
            this.avatar = avatar;
            this.identity = identity;
        }
    }

    /** 声波动画循环:通话期间 ~9fps 重绘,让衰减与抖动可见 */
    private final Runnable waveTick = new Runnable() {
        @Override
        public void run() {
            voiceWave.invalidateSelf();
            if (voice != null && voice.joined()) main.postDelayed(this, 110);
        }
    };

    private void startWave() {
        main.removeCallbacks(waveTick);
        main.post(waveTick);
    }

    private void stopWave() {
        main.removeCallbacks(waveTick);
        voiceWave.setLevel(0);
        voiceWave.setLocalLevel(0);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (filePathCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null) {
                    android.content.ClipData clip = data.getClipData();
                    if (clip != null && clip.getItemCount() > 0) {
                        result = new Uri[clip.getItemCount()];
                        for (int i = 0; i < clip.getItemCount(); i++) {
                            result[i] = clip.getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        result = new Uri[]{data.getData()};
                    }
                }
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        super.onRequestPermissionsResult(req, perms, res);
        if (req == REQ_MIC) {
            if (res.length > 0 && res[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                joinVoice();
            } else {
                toast(getString(R.string.voice_denied));
            }
        }
    }

    /** http(s) 留在壳内,其余 scheme(如 mailto)交系统 */
    private boolean route(WebView view, String url) {
        if (url == null) return false;
        /* 保活游戏:非用户主动「新游戏」时,站点自重定向回 start-game 一律拦回游戏页 */
        if (!allowStartGame && lastGameUrl != null && url.startsWith(HOME)) {
            view.loadUrl(lastGameUrl);
            return true;
        }
        Uri u = Uri.parse(url);
        String sch = u.getScheme();
        if ("http".equals(sch) || "https".equals(sch)) {
            view.loadUrl(url);
            return true;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (Exception ignored) { /* 无应用可处理时静默忽略 */ }
        return true;
    }

    private String errorHtml(String url) {
        return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<style>body{background:#17191d;color:#e4e6eb;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;"
                + "margin:0;text-align:center}a{display:inline-block;margin-top:18px;"
                + "padding:10px 26px;border-radius:999px;background:#1976d2;color:#fff;"
                + "text-decoration:none;font-weight:600}p{color:#b6bcc8;font-size:13px;"
                + "word-break:break-all;max-width:80vw}</style></head><body><div>"
                + "<h2>无法打开页面</h2><p>请检查网络后重试<br>" + url + "</p>"
                + "<a href=\"" + url + "\">重试</a></div></body></html>";
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent event) {
        if (code == KeyEvent.KEYCODE_BACK && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(code, event);
    }

    @Override
    protected void onDestroy() {
        stopWave();
        stopHeartbeat();
        stopRoomPoll();
        main.removeCallbacks(urlPoll);
        if (voice != null) voice.release();
        stopService(new Intent(this, VoiceService.class));
        if (web != null) {
            web.stopLoading();
            web.destroy();
        }
        super.onDestroy();
    }
}
