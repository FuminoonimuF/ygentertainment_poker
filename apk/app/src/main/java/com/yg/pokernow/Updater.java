package com.yg.pokernow;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * 自动升级:拉清单 → 比对 versionCode → 弹窗 → 下载(进度)→ sha256 → 系统安装器。
 * 由设置页「检查更新」与启动时静默检查共用。
 */
public final class Updater {

    private Updater() {
    }

    public static void check(final Activity act, final boolean manual) {
        final Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            String err = null;
            JSONObject o = null;
            try {
                HttpURLConnection c = (HttpURLConnection)
                        new URL(MainActivity.UPDATE_MANIFEST).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(8000);
                if (c.getResponseCode() == 200) {
                    o = new JSONObject(readAll(c.getInputStream()));
                } else {
                    err = "HTTP " + c.getResponseCode();
                }
                c.disconnect();
            } catch (Exception e) {
                err = String.valueOf(e.getMessage());
            }
            final JSONObject jo = o;
            final String errMsg = err;
            main.post(() -> {
                if (jo == null) {
                    if (manual) toast(act, act.getString(R.string.upd_fail) + ":" + errMsg);
                    return;
                }
                int code = jo.optInt("version_code", 0);
                if (code <= versionCode(act)) {
                    if (manual) toast(act, act.getString(R.string.upd_ok)
                            + " v" + versionName(act));
                    return;
                }
                offerUpdate(act, jo);
            });
        }).start();
    }

    private static void offerUpdate(final Activity act, final JSONObject jo) {
        String name = jo.optString("version_name", "?");
        String notes = jo.optString("notes", "");
        final String sha = jo.optString("sha256", "");
        /* 清单 url 为绝对地址时走外部二进制托管,否则走自建服务器 */
        final String dlUrl = jo.optString("url", "");
        new AlertDialog.Builder(act, R.style.DlgTheme)
                .setTitle(act.getString(R.string.upd_title) + " v" + name)
                .setMessage("当前 v" + versionName(act) + " → v" + name
                        + (notes.isEmpty() ? "" : "\n\n" + notes))
                .setPositiveButton(R.string.upd_now, (d, w) -> downloadAndInstall(act, sha, dlUrl))
                .setNegativeButton(R.string.upd_later, null)
                .show();
    }

    private static void downloadAndInstall(final Activity act, final String sha,
                                           final String manifestUrl) {
        final Handler main = new Handler(Looper.getMainLooper());
        final ProgressBar bar = new ProgressBar(act, null,
                android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        FrameLayout box = new FrameLayout(act);
        box.setPadding(dp(act, 20), dp(act, 10), dp(act, 20), 0);
        box.addView(bar);
        final AlertDialog dlg = new AlertDialog.Builder(act, R.style.DlgTheme)
                .setTitle(R.string.upd_dl)
                .setView(box)
                .setCancelable(false)
                .show();
        new Thread(() -> {
            String err = null;
            File out = null;
            try {
                String target = (manifestUrl != null && manifestUrl.startsWith("http"))
                        ? manifestUrl : MainActivity.UPDATE_DOWNLOAD;
                HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(30000);
                int total = c.getContentLength();
                InputStream in = c.getInputStream();
                out = new File(act.getCacheDir(), "YGEPN-update.apk");
                FileOutputStream fos = new FileOutputStream(out);
                byte[] buf = new byte[8192];
                long got = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                    got += n;
                    if (total > 0) {
                        final int p = (int) (got * 100 / total);
                        main.post(() -> bar.setProgress(p));
                    }
                }
                fos.close();
                in.close();
                c.disconnect();
                if (!sha.isEmpty() && !sha.equalsIgnoreCase(sha256(out))) {
                    out.delete();
                    out = null;
                    err = "sha256 校验失败";
                }
            } catch (Exception e) {
                err = String.valueOf(e.getMessage());
            }
            final String errMsg = err;
            final File apk = out;
            main.post(() -> {
                dlg.dismiss();
                if (apk == null) {
                    toast(act, "下载更新失败:" + errMsg);
                } else {
                    installApk(act, apk);
                }
            });
        }).start();
    }

    private static void installApk(Activity act, File apk) {
        if (Build.VERSION.SDK_INT >= 26
                && !act.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(act, R.style.DlgTheme)
                    .setTitle(R.string.inst_title)
                    .setMessage(R.string.inst_msg)
                    .setPositiveButton(R.string.inst_go, (d, w) -> {
                        try {
                            act.startActivity(new Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + act.getPackageName())));
                        } catch (Exception ignored) { /* 个别 ROM 无此设置页 */ }
                    })
                    .setNegativeButton(R.string.clip_cancel, null)
                    .show();
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(ApkProvider.uriFor(apk),
                "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        act.startActivity(i);
    }

    static int versionCode(Activity act) {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    static String versionName(Activity act) {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    static String readAll(InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        in.close();
        return new String(bos.toByteArray(), "utf-8");
    }

    static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        InputStream in = new java.io.FileInputStream(f);
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        in.close();
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    static void toast(Activity act, String msg) {
        Toast.makeText(act, msg, Toast.LENGTH_SHORT).show();
    }

    static int dp(Activity act, float v) {
        return Math.round(v * act.getResources().getDisplayMetrics().density);
    }
}
