package com.yg.pokernow;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * 个人设置:修改密码 / 登出,逻辑与看板一致
 * (POST /api/change_password 验旧密码;POST /api/logout 清会话)。
 */
public class SettingsActivity extends Activity {

    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_settings);
        Session.init(this);

        TextView user = findViewById(R.id.setUser);
        TextView role = findViewById(R.id.setRole);
        Button change = findViewById(R.id.setChangePwd);
        Button logout = findViewById(R.id.setLogout);
        Button login = findViewById(R.id.setLogin);

        String name = Session.username();
        boolean logged = Session.hasSession();
        user.setText(name == null ? "-" : name);
        role.setText(getString(R.string.set_role,
                "admin".equals(Session.role()) ? "管理员" : "玩家",
                logged ? getString(R.string.set_logged) : getString(R.string.set_logged_out)));
        change.setEnabled(logged);
        logout.setVisibility(logged ? View.VISIBLE : View.GONE);
        login.setVisibility(logged ? View.GONE : View.VISIBLE);

        change.setOnClickListener(v -> showChangePwd());
        findViewById(R.id.setUpdate).setOnClickListener(v -> Updater.check(this, true));
        findViewById(R.id.setChangelog).setOnClickListener(v -> {
            TextView tv = new TextView(this);
            tv.setText(R.string.changelog_text);
            tv.setTextSize(13);
            tv.setLineSpacing(0, 1.5f);
            tv.setTextColor(0xFFE4E6EB);
            tv.setPadding(dp(22), dp(10), dp(22), dp(6));
            android.widget.ScrollView sv = new android.widget.ScrollView(this);
            sv.addView(tv);
            new AlertDialog.Builder(this, R.style.DlgTheme)
                    .setTitle(R.string.changelog_title)
                    .setView(sv)
                    .setPositiveButton(R.string.clip_cancel, null)
                    .show();
        });
        logout.setOnClickListener(v -> new AlertDialog.Builder(this, R.style.DlgTheme)
                .setTitle(R.string.set_logout)
                .setMessage(R.string.set_logout_confirm)
                .setPositiveButton(R.string.set_logout, (d, w) -> doLogout())
                .setNegativeButton(R.string.clip_cancel, null)
                .show());
        login.setOnClickListener(v -> {
            startActivity(new Intent(this, LoginActivity.class));
            finish();
        });
    }

    private void doLogout() {
        new Thread(() -> {
            Session.logout();
            main.post(() -> {
                Intent i = new Intent(this, LoginActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                startActivity(i);
                finish();
            });
        }).start();
    }

    private void showChangePwd() {
        LinearLayout lay = new LinearLayout(this);
        lay.setOrientation(LinearLayout.VERTICAL);
        lay.setPadding(dp(20), dp(4), dp(20), 0);
        final EditText oldEt = field(getString(R.string.set_pwd_old), false);
        final EditText newEt = field(getString(R.string.set_pwd_new), true);
        final EditText new2Et = field(getString(R.string.set_pwd_new2), true);
        lay.addView(oldEt);
        lay.addView(newEt);
        lay.addView(new2Et);
        new AlertDialog.Builder(this, R.style.DlgTheme)
                .setTitle(R.string.set_change)
                .setView(lay)
                .setPositiveButton(R.string.join_ok, (d, w) -> {
                    String o = oldEt.getText().toString();
                    String n = newEt.getText().toString();
                    String n2 = new2Et.getText().toString();
                    if (n.length() < 6) {
                        Toast.makeText(this, R.string.set_pwd_short, Toast.LENGTH_SHORT).show();
                        return;
                    }
                    if (!n.equals(n2)) {
                        Toast.makeText(this, R.string.set_pwd_mismatch, Toast.LENGTH_SHORT).show();
                        return;
                    }
                    new Thread(() -> {
                        final String err = Session.changePassword(o, n);
                        main.post(() -> Toast.makeText(this,
                                err == null ? getString(R.string.set_pwd_ok) : err,
                                Toast.LENGTH_SHORT).show());
                    }).start();
                })
                .setNegativeButton(R.string.clip_cancel, null)
                .show();
    }

    private EditText field(String hint, boolean password) {
        EditText et = new EditText(this);
        et.setHint(hint);
        et.setSingleLine(true);
        et.setBackground(getDrawable(R.drawable.bg_field));
        et.setPadding(dp(13), dp(12), dp(13), dp(12));
        et.setTextSize(14.5f);
        et.setTextColor(0xFFE4E6EB);
        et.setHintTextColor(0xFF8A919E);
        if (password) et.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.bottomMargin = dp(10);
        et.setLayoutParams(p);
        return et;
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
