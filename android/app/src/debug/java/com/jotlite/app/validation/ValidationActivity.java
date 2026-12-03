package com.jotlite.app.validation;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class ValidationActivity extends Activity {
    private static final String TAG = "JotLiteValidation";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private TextView output;
    private Button write;
    private Button verify;
    private Button checkAuth;
    private Button webDav;

    @Override protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

        ScrollView scroll = new ScrollView(this);
        scroll.setFitsSystemWindows(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = (int) (20 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding, padding, padding);
        content.setFocusableInTouchMode(true);
        if (Build.VERSION.SDK_INT >= 26) {
            content.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        }
        scroll.addView(content);
        setContentView(scroll);

        addText(content, "JotLite Android 验证", 24);
        addText(content, "A03 本地存储", 18);
        addText(content, "写入样本后，从系统应用信息强制停止 JotLite。重新打开此入口并读取样本。", 14);
        StorageCheck storage = new StorageCheck(this);
        write = addButton(content, "写入样本");
        verify = addButton(content, "读取并验证");
        write.setOnClickListener(view -> startStorage(storage::write));
        verify.setOnClickListener(view -> startStorage(storage::verify));

        addText(content, "A02 坚果云 WebDAV", 18);
        checkAuth = addButton(content, "检查未登录响应");
        checkAuth.setOnClickListener(view -> startWebDav(WebDavCheck::checkAuthentication));
        addText(content, "先在坚果云创建 JotLiteValidation 文件夹并给第三方应用授权。验证在其中写入本轮临时文件，结束时尝试清理。", 14);
        EditText email = addInput(content, "坚果云账号邮箱",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        EditText password = addInput(content, "坚果云第三方应用密码",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        webDav = addButton(content, "运行 WebDAV 验证");
        webDav.setOnClickListener(view -> {
            String account = email.getText().toString().trim();
            String secret = password.getText().toString();
            if (account.isEmpty() || account.indexOf(':') >= 0 || secret.isEmpty()) {
                show("请输入坚果云账号邮箱和第三方应用密码。");
                return;
            }
            password.getText().clear();
            startWebDav(check -> check.run(account, secret));
        });

        output = addText(content, "验证结果会显示在这里。", 14);
        output.setTextIsSelectable(true);
    }

    private void startStorage(StorageAction action) {
        start("A03 开始", () -> {
            try {
                String result = action.run();
                Log.i(TAG, result);
                show(result);
            } catch (Exception error) {
                String reason = error instanceof IllegalStateException ? error.getMessage() : error.getClass().getSimpleName();
                show("A03 未通过：" + reason);
            }
        });
    }

    private void startWebDav(WebDavAction action) {
        start("A02 开始", () -> {
            try {
                action.run(new WebDavCheck(this::showWebDav));
            } catch (WebDavCheck.CheckFailure failure) {
                showWebDav("A02 未完成：" + failure.getMessage());
            } catch (IOException failure) {
                showWebDav("A02 网络请求失败：" + failure.getClass().getSimpleName());
            }
        });
    }

    private void showWebDav(String message) {
        Log.i(TAG, message);
        show(message);
    }

    private void start(String message, Runnable job) {
        output.setText(message + "\n");
        setBusy(true);
        worker.execute(() -> {
            try {
                job.run();
            } catch (RuntimeException error) {
                show("验证中止：" + error.getClass().getSimpleName());
            } finally {
                runOnUiThread(() -> { if (!isDestroyed()) setBusy(false); });
            }
        });
    }

    private void setBusy(boolean busy) {
        write.setEnabled(!busy);
        verify.setEnabled(!busy);
        checkAuth.setEnabled(!busy);
        webDav.setEnabled(!busy);
    }

    private void show(String message) {
        runOnUiThread(() -> {
            if (!isDestroyed()) output.append(message + "\n");
        });
    }

    private TextView addText(LinearLayout container, String title, int size) {
        TextView view = new TextView(this);
        view.setText(title);
        view.setTextSize(size);
        container.addView(view);
        return view;
    }

    private Button addButton(LinearLayout container, String title) {
        Button button = new Button(this);
        button.setText(title);
        container.addView(button);
        return button;
    }

    private EditText addInput(LinearLayout container, String hint, int inputType) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setInputType(inputType);
        input.setSingleLine(true);
        input.setSaveEnabled(false);
        container.addView(input);
        return input;
    }

    @Override protected void onDestroy() {
        worker.shutdown();
        super.onDestroy();
    }

    @FunctionalInterface
    private interface StorageAction {
        String run() throws Exception;
    }

    @FunctionalInterface
    private interface WebDavAction {
        void run(WebDavCheck check) throws IOException;
    }
}
