package io.github.narmanb.candybox2;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.AtomicFile;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public final class GameActivity extends Activity {
    private static final String HOST = "game.candybox2.invalid";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int PAPER = Color.rgb(248, 240, 223);
    private static final int MAX_SAVE_SIZE = 160_000;

    private FrameLayout root;
    private WebView webView;
    private AtomicFile progress;
    private boolean foreground;
    private boolean immersive;
    private boolean rendererRecovered;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        progress = new AtomicFile(new File(getFilesDir(), "progress.txt"));
        configureWindow();
        root = new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        setContentView(root);
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            applyInsets(view, windowInsets);
            return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : windowInsets.consumeSystemWindowInsets();
        });
        openGame();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
    }

    private void configureWindow() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setNavigationBarContrastEnforced(false);
        }
        applyImmersive();
    }

    private void applyInsets(View view, WindowInsets windowInsets) {
        if (Build.VERSION.SDK_INT >= 30) {
            int types = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.ime() | WindowInsets.Type.mandatorySystemGestures();
            Insets insets = windowInsets.getInsets(types);
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
        } else {
            view.setPadding(windowInsets.getSystemWindowInsetLeft(), windowInsets.getSystemWindowInsetTop(),
                    windowInsets.getSystemWindowInsetRight(), windowInsets.getSystemWindowInsetBottom());
        }
    }

    private void applyImmersive() {
        View decor = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller == null) return;
            int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(lightBars, lightBars);
            controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (immersive) controller.hide(WindowInsets.Type.systemBars());
            else controller.show(WindowInsets.Type.systemBars());
        } else {
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if (immersive) {
                flags |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    @SuppressLint("SetJavaScriptEnabled") // The game uses bundled script on a single allowlisted origin.
    private void openGame() {
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        WebView view = new WebView(this);
        webView = view;
        view.setBackgroundColor(PAPER);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setSaveEnabled(false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSafeBrowsingEnabled(false);
        settings.setTextZoom(100);

        // The asset allowlist and the document CSP prevent external documents and frames.
        view.addJavascriptInterface(new LocalGame(), "AndroidGame");
        view.setWebViewClient(new OfflineClient());
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        view.loadUrl(HOME);
    }

    private final class OfflineClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!"GET".equals(request.getMethod()) || !"https".equals(uri.getScheme())
                    || !HOST.equals(uri.getEncodedAuthority()) || uri.getEncodedQuery() != null) {
                return missing();
            }
            String path = uri.getEncodedPath();
            if (path == null) return missing();
            String mime = switch (path) {
                case "/index.html" -> "text/html";
                case "/candybox2.js", "/app.js", "/progress.js", "/libs/jquery-1.9.1.min.js" ->
                    "application/javascript";
                case "/app.css", "/css/design.css", "/css/invertColors.css" -> "text/css";
                case "/licenses/GPL-3.0.txt", "/licenses/CC-BY-SA-3.0.txt",
                    "/licenses/jQuery-MIT.txt", "/licenses/ASCII-Credits.txt" -> "text/plain";
                default -> null;
            };
            if (mime == null) return missing();
            try {
                return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
            } catch (IOException exception) {
                return missing();
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            root.removeView(view);
            view.destroy();
            webView = null;
            if (isFinishing()) return true;
            if (!detail.didCrash() || !rendererRecovered) {
                rendererRecovered = detail.didCrash();
                openGame();
            } else {
                TextView message = new TextView(GameActivity.this);
                message.setText(R.string.renderer_stopped);
                message.setPadding(24, 24, 24, 24);
                root.addView(message);
            }
            return true;
        }

        private WebResourceResponse missing() {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private final class LocalGame {
        @JavascriptInterface
        public String readProgress() {
            synchronized (progress) {
                try {
                    return new String(progress.readFully(), StandardCharsets.UTF_8);
                } catch (FileNotFoundException exception) {
                    return "";
                } catch (IOException exception) {
                    return null;
                }
            }
        }

        @JavascriptInterface
        public boolean writeProgress(String code) {
            if (code == null || code.isEmpty() || code.length() > MAX_SAVE_SIZE) return false;
            synchronized (progress) {
                FileOutputStream stream = null;
                try {
                    stream = progress.startWrite();
                    stream.write(code.getBytes(StandardCharsets.UTF_8));
                    progress.finishWrite(stream);
                    return true;
                } catch (IOException exception) {
                    if (stream != null) progress.failWrite(stream);
                    return false;
                }
            }
        }

        @JavascriptInterface
        public void fullscreen(boolean enabled) {
            runOnUiThread(() -> {
                immersive = enabled;
                applyImmersive();
            });
        }

        @JavascriptInterface
        public float textScale() {
            return getResources().getConfiguration().fontScale;
        }
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        applyImmersive();
        evaluate("clearInput()");
        evaluate("updateTextScale()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        if (webView != null) webView.onResume();
        evaluate("setForeground(true)");
        applyImmersive();
    }

    @Override
    protected void onPause() {
        foreground = false;
        WebView view = webView;
        if (view != null) {
            view.evaluateJavascript("window.CandyAndroid && CandyAndroid.setForeground(false)", result -> {
                if (!foreground && webView == view) view.onPause();
            });
        }
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) evaluate("clearInput()");
        else if (immersive) applyImmersive();
    }

    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation") // Android 13+ uses the registered OnBackInvokedCallback.
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (webView == null) {
            moveTaskToBack(true);
            return;
        }
        webView.evaluateJavascript("window.CandyAndroid && CandyAndroid.back()", result -> {
            if (!"true".equals(result) && !isFinishing()) moveTaskToBack(true);
        });
    }

    private void evaluate(String call) {
        if (webView != null) webView.evaluateJavascript("window.CandyAndroid && CandyAndroid." + call, null);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            root.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
