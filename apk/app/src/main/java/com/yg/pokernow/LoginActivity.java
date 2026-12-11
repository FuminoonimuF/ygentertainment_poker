package com.yg.pokernow;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * 登录页:沿用看板账号密码体系(POST /api/login),成功后记住用户
 * (Cookie + 用户名持久化,并同步进 WebView CookieManager)。
 */
public class LoginActivity extends Activity {

    private final Handler main = new Handler(Looper.getMainLooper());
    private EditText userEt, passEt;
    private TextView errTv;
    private Button btn;
    private ProgressBar prog;
    private boolean busy;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);
        Session.init(this);

        userEt = findViewById(R.id.loginUser);
        passEt = findViewById(R.id.loginPass);
        errTv = findViewById(R.id.loginErr);
        btn = findViewById(R.id.loginBtn);
        prog = findViewById(R.id.loginProg);

        String saved = Session.username();      /* 记住用户:预填用户名 */
        if (saved != null) userEt.setText(saved);
        passEt.setOnEditorActionListener((v, id, ev) -> {
            if (id == EditorInfo.IME_ACTION_DONE || id == EditorInfo.IME_ACTION_GO) {
                submit();
                return true;
            }
            return false;
        });
        btn.setOnClickListener(v -> submit());
    }

    private void submit() {
        if (busy) return;
        String u = userEt.getText().toString().trim();
        String p = passEt.getText().toString();
        if (u.isEmpty() || p.isEmpty()) {
            errTv.setText(R.string.login_err_empty);
            errTv.setVisibility(View.VISIBLE);
            return;
        }
        busy = true;
        errTv.setVisibility(View.GONE);
        prog.setVisibility(View.VISIBLE);
        btn.setEnabled(false);
        new Thread(() -> {
            final String err = Session.login(u, p);
            main.post(() -> {
                busy = false;
                prog.setVisibility(View.GONE);
                btn.setEnabled(true);
                if (err == null) {
                    startActivity(new Intent(LoginActivity.this, MainActivity.class));
                    finish();
                } else {
                    errTv.setText(err);
                    errTv.setVisibility(View.VISIBLE);
                }
            });
        }).start();
    }
}
