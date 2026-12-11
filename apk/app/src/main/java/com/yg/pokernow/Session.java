package com.yg.pokernow;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 看板账号会话:与 webui 同一套认证(POST /api/login 的 pn_admin Cookie)。
 * Cookie 与用户名持久化在 SharedPreferences(记住用户),并同步进 WebView
 * CookieManager,使壳内打开看板 /ui/ 时同为登录态。
 * 所有网络方法为阻塞调用,须在后台线程执行。
 */
public final class Session {

    private static final String PREF = "ygepn_session";
    private static final String COOKIE = "pn_admin";

    private static Context ctx;

    private Session() {
    }

    public static void init(Context c) {
        ctx = c.getApplicationContext();
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            String pair = cookiePair();
            if (pair != null) cm.setCookie(MainActivity.SERVER, pair);
            cm.flush();
        } catch (Exception ignored) { /* WebView 未初始化时忽略,稍后重试 */ }
    }

    private static SharedPreferences sp() {
        return ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    public static String username() {
        return sp().getString("username", null);
    }

    public static String role() {
        return sp().getString("role", "");
    }

    /** 玩家身份(users.identity,通常为小写昵称);登录校验时自动缓存 */
    public static String identity() {
        return sp().getString("identity", "");
    }

    /** 主动拉取 /api/me 的身份(阻塞,后台线程调用) */
    public static String fetchIdentity() {
        String pair = cookiePair();
        if (pair == null) return null;
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/me", "GET");
            c.setRequestProperty("Cookie", pair);
            if (c.getResponseCode() != 200) return null;
            JSONObject o = new JSONObject(readBody(c));
            String id = o.optString("identity", "");
            if (!id.isEmpty()) sp().edit().putString("identity", id).apply();
            return id;
        } catch (Exception e) {
            return null;
        }
    }

    public static String cookiePair() {
        return sp().getString("cookie", null);
    }

    public static boolean hasSession() {
        return cookiePair() != null;
    }

    public static void clear() {
        sp().edit().remove("cookie").remove("username").remove("role").apply();
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setCookie(MainActivity.SERVER,
                    COOKIE + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
            cm.flush();
        } catch (Exception ignored) { /* noop */ }
    }

    /* ---------------- 网络调用(阻塞,后台线程) ---------------- */

    /** 登录成功返回 null,失败返回错误文案 */
    public static String login(String user, String pwd) {
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/login", "POST");
            writeJson(c, new JSONObject()
                    .put("username", user).put("password", pwd).toString());
            int code = c.getResponseCode();
            String body = readBody(c);
            if (code == 200) {
                String pair = null;
                for (int i = 0; ; i++) {
                    String h = c.getHeaderField(i);
                    if (h == null) break;
                    String name = c.getHeaderFieldKey(i);
                    if (name != null && name.equalsIgnoreCase("Set-Cookie")
                            && h.startsWith(COOKIE + "=")) {
                        pair = h.split(";", 2)[0];
                    }
                }
                if (pair == null) return "服务端未返回会话 Cookie";
                JSONObject o = new JSONObject(body);
                sp().edit()
                        .putString("cookie", pair)
                        .putString("username", o.optString("username", user))
                        .putString("role", o.optString("role", ""))
                        .apply();
                try {
                    CookieManager cm = CookieManager.getInstance();
                    cm.setCookie(MainActivity.SERVER, pair);
                    cm.flush();
                } catch (Exception ignored) { /* noop */ }
                return null;
            }
            return errOf(body, code);
        } catch (Exception e) {
            return "网络错误:" + e.getMessage();
        }
    }

    /** 校验会话:1=有效(顺带刷新用户名/角色) 0=无效或过期 -1=网络不可达 */
    public static int check() {
        String pair = cookiePair();
        if (pair == null) return 0;
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/me", "GET");
            c.setRequestProperty("Cookie", pair);
            if (c.getResponseCode() != 200) return 0;
            JSONObject o = new JSONObject(readBody(c));
            if (!o.optBoolean("logged_in")) return 0;
            sp().edit().putString("username", o.optString("username", ""))
                    .putString("role", o.optString("role", ""))
                    .putString("identity", o.optString("identity", "")).apply();
            return 1;
        } catch (Exception e) {
            return -1;
        }
    }

    /** 登出;返回错误文案或 null */
    public static String logout() {
        String pair = cookiePair();
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/logout", "POST");
            if (pair != null) c.setRequestProperty("Cookie", pair);
            writeJson(c, "{}");
            c.getResponseCode();
        } catch (Exception ignored) { /* 网络失败也清本地 */ }
        clear();
        return null;
    }

    /** 改密;成功返回 null,失败返回服务端错误文案 */
    public static String changePassword(String oldPwd, String newPwd) {
        String pair = cookiePair();
        if (pair == null) return "未登录";
        try {
            HttpURLConnection c = open(
                    MainActivity.SERVER + "/api/change_password", "POST");
            c.setRequestProperty("Cookie", pair);
            writeJson(c, new JSONObject()
                    .put("old_password", oldPwd)
                    .put("new_password", newPwd).toString());
            int code = c.getResponseCode();
            String body = readBody(c);
            if (code == 200) return null;
            return errOf(body, code);
        } catch (Exception e) {
            return "网络错误:" + e.getMessage();
        }
    }

    /* ---------------- 资料(头像/签名) ---------------- */

    /** 拉取 /api/me 资料(阻塞,后台线程调用) */
    public static JSONObject profile() {
        String pair = cookiePair();
        if (pair == null) return null;
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/me", "GET");
            c.setRequestProperty("Cookie", pair);
            if (c.getResponseCode() != 200) return null;
            JSONObject o = new JSONObject(readBody(c));
            return o.optBoolean("logged_in") ? o : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** 更新签名(≤100 字);成功返回 null */
    public static String updateSignature(String sig) {
        String pair = cookiePair();
        if (pair == null) return "未登录";
        try {
            HttpURLConnection c = open(MainActivity.SERVER + "/api/profile", "POST");
            c.setRequestProperty("Cookie", pair);
            c.setRequestProperty("Content-Type",
                    "application/x-www-form-urlencoded; charset=utf-8");
            writeJson(c, "signature=" + java.net.URLEncoder.encode(sig, "UTF-8"));
            int code = c.getResponseCode();
            String body = readBody(c);
            return code == 200 ? null : errOf(body, code);
        } catch (Exception e) {
            return "网络错误:" + e.getMessage();
        }
    }

    /** 上传原始图片字节(png/jpg/gif/webp,服务端校验 magic 与 ≤2MB)+ 裁剪参数;成功返回 null */
    public static String uploadAvatarRaw(byte[] data, String ext, String cropJson) {
        String pair = cookiePair();
        if (pair == null) return "未登录";
        try {
            String boundary = "----ygepn" + System.currentTimeMillis();
            HttpURLConnection c = open(MainActivity.SERVER + "/api/profile", "POST");
            c.setRequestProperty("Cookie", pair);
            c.setRequestProperty("Content-Type",
                    "multipart/form-data; boundary=" + boundary);
            c.setDoOutput(true);
            String mime = ext.equals(".gif") ? "image/gif"
                    : ext.equals(".png") ? "image/png"
                    : ext.equals(".webp") ? "image/webp" : "image/jpeg";
            java.io.OutputStream os = c.getOutputStream();
            os.write(("--" + boundary + "\r\nContent-Disposition: form-data; "
                    + "name=\"avatar_crop\"\r\n\r\n" + cropJson + "\r\n")
                    .getBytes("UTF-8"));
            os.write(("--" + boundary + "\r\nContent-Disposition: form-data; "
                    + "name=\"file\"; filename=\"avatar" + ext + "\"\r\n"
                    + "Content-Type: " + mime + "\r\n\r\n").getBytes("UTF-8"));
            os.write(data);
            os.write(("\r\n--" + boundary + "--\r\n").getBytes("UTF-8"));
            os.close();
            int code = c.getResponseCode();
            String body = readBody(c);
            return code == 200 ? null : errOf(body, code);
        } catch (Exception e) {
            return "上传失败:" + e.getMessage();
        }
    }

    /* ---------------- 工具 ---------------- */

    private static HttpURLConnection open(String url, String method)
            throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(6000);
        c.setReadTimeout(8000);
        c.setRequestProperty("Content-Type", "application/json");
        return c;
    }

    private static void writeJson(HttpURLConnection c, String json)
            throws Exception {
        c.setDoOutput(true);
        OutputStream os = c.getOutputStream();
        os.write(json.getBytes(StandardCharsets.UTF_8));
        os.close();
    }

    private static String readBody(HttpURLConnection c) throws Exception {
        java.io.InputStream in = c.getResponseCode() < 400
                ? c.getInputStream() : c.getErrorStream();
        if (in == null) return "";
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        in.close();
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String errOf(String body, int code) {
        try {
            String e = new JSONObject(body).optString("error", "");
            if (!e.isEmpty()) return e;
        } catch (Exception ignored) { /* noop */ }
        return "HTTP " + code;
    }
}
