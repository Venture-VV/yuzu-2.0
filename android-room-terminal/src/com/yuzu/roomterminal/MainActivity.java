package com.yuzu.roomterminal;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.text.InputType;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 柚子 · 包房技师终端 WebView 外壳（Shell v1.1.0）
 *
 * 设计原则：
 * 1. 直连正式服/门店地址（默认 https://sys.yuzusystem.xyz/room-terminal），并定时核对同源 /api/health
 *    云端版本（version + commit），云端一发新版本即自动清缓存热同步（保留登录 Cookie），无需重装 APK。
 * 2. 专为 Android 11（API 30）1920×1080 横屏智能面板打造：按真实物理像素与屏幕密度自动校正缩放、
 *    沉浸式全屏、常亮、持久化登录态。
 * 3. 全链路防闪退兜底：WebView 缺失/特权进程受限/渲染进程崩溃/老旧系统 WebView 均有清晰中文诊断页与自愈机制，
 *    绝不出现点开闪退或无提示白屏。
 * 4. 原生 USB HID 读卡器全局拦截，自动适配云端 RoomTerminalPage.tsx（含 #rt-badge / #rt-tag）。
 * 5. 原生中文 TextToSpeech 自动接管 window.speechSynthesis，未就绪时自动回退浏览器朗读。
 * 6. 左上角隐蔽热区 2.5 秒连点 5 下呼出「终端外壳设置」，随时查看云端同步版本、系统 WebView 版本与 USB 设备清单。
 */
public class MainActivity extends Activity implements UsbCardReader.Listener {

    private static final String OFFLINE_PAGE = "file:///android_asset/offline.html";
    /** 云端版本静默巡检间隔（10 分钟） */
    private static final long CLOUD_SYNC_INTERVAL_MS = 10 * 60 * 1000L;
    /** 线上页面现代语法所需推荐 WebView 最低主版本 */
    private static final int MIN_RECOMMENDED_WEBVIEW_MAJOR = 105;

    private static final Pattern JSON_VERSION_PAT = Pattern.compile("\"version\"\\s*:\\s*\"([^\"]{1,64})\"");
    private static final Pattern JSON_COMMIT_PAT = Pattern.compile("\"commit\"\\s*:\\s*\"([^\"]{1,64})\"");
    private static final Pattern JSON_INSTANCE_PAT = Pattern.compile("\"instance\"\\s*:\\s*\"([^\"]{1,32})\"");
    private static final Pattern SAFE_HOST_PAT = Pattern.compile("^[A-Za-z0-9.-]{1,253}$");

    private TerminalConfig config;
    private FrameLayout rootLayout;
    private WebView webView;
    private UsbCardReader usbCardReader;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private long lastBackPressMs = 0L;

    // 左上角连续 5 次点击呼出管理员外壳设置
    private int cornerTapCount = 0;
    private long firstCornerTapMs = 0L;

    // 运行期诊断状态
    private String webViewPkgName = "未知";
    private String webViewVersionName = "未知";
    private int webViewMajorVersion = 0;
    private String lastErrorTitle = "";
    private String lastErrorDetail = "";
    private String lastJsConsoleError = "";
    private String liveCloudVersion = "";
    private String liveCloudCommit = "";
    private String liveCloudInstance = "";
    private int physWidthPx = 1920;
    private int physHeightPx = 1080;
    private float screenDensity = 1.0f;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Runnable cloudSyncTicker = new Runnable() {
        @Override
        public void run() {
            checkCloudVersionAndSync(false);
            mainHandler.postDelayed(this, CLOUD_SYNC_INTERVAL_MS);
        }
    };
    private final Runnable mountWatchdog = this::verifyWebAppMounted;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        config = new TerminalConfig(this);
        detectScreenMetrics();
        detectSystemWebViewInfo();

        // 强制横屏 + 保持屏幕常亮
        try {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Throwable ignored) {
        }

        initTts();

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#F6F3EC"));
        setContentView(rootLayout);
        applyImmersiveFullscreen();

        usbCardReader = new UsbCardReader(this, this);
        usbCardReader.start();

        if (!createAndAttachWebView()) {
            return;
        }

        loadTargetUrl();
        mainHandler.postDelayed(cloudSyncTicker, 1500L);
    }

    private void detectScreenMetrics() {
        try {
            DisplayMetrics dm = getResources().getDisplayMetrics();
            screenDensity = dm.density > 0f ? dm.density : 1.0f;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Rect bounds = getWindowManager().getCurrentWindowMetrics().getBounds();
                physWidthPx = Math.max(bounds.width(), bounds.height());
                physHeightPx = Math.min(bounds.width(), bounds.height());
            } else {
                DisplayMetrics real = new DisplayMetrics();
                @SuppressWarnings("deprecation")
                android.view.Display disp = getWindowManager().getDefaultDisplay();
                if (disp != null) {
                    disp.getRealMetrics(real);
                    physWidthPx = Math.max(real.widthPixels, real.heightPixels);
                    physHeightPx = Math.min(real.widthPixels, real.heightPixels);
                } else {
                    physWidthPx = Math.max(dm.widthPixels, dm.heightPixels);
                    physHeightPx = Math.min(dm.widthPixels, dm.heightPixels);
                }
            }
        } catch (Throwable ignored) {
            physWidthPx = 1920;
            physHeightPx = 1080;
            screenDensity = 1.0f;
        }
    }

    private void detectSystemWebViewInfo() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PackageInfo pkg = WebView.getCurrentWebViewPackage();
                if (pkg != null) {
                    webViewPkgName = pkg.packageName != null ? pkg.packageName : "未知";
                    webViewVersionName = pkg.versionName != null ? pkg.versionName : "未知";
                    int dot = webViewVersionName.indexOf('.');
                    String majorStr = dot > 0 ? webViewVersionName.substring(0, dot) : webViewVersionName;
                    webViewMajorVersion = Integer.parseInt(majorStr.replaceAll("[^0-9]", ""));
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private boolean createAndAttachWebView() {
        try {
            if (webView != null) {
                try {
                    rootLayout.removeView(webView);
                    webView.destroy();
                } catch (Throwable ignored) {
                }
                webView = null;
            }
            WebView wv = new WebView(this);
            wv.setBackgroundColor(Color.parseColor("#F6F3EC"));
            wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
            rootLayout.removeAllViews();
            rootLayout.addView(wv, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));
            webView = wv;
            configureWebView(wv);
            return true;
        } catch (Throwable err) {
            showNativeFatalFallback("无法初始化系统 WebView 组件", err);
            return false;
        }
    }

    /**
     * 纯原生兜底诊断页：当商显固件缺失/禁用 Android System WebView 或特权进程限制 WebView 时展示，绝不闪退。
     */
    private void showNativeFatalFallback(String title, Throwable err) {
        rootLayout.removeAllViews();

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#F6F3EC"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(48), dp(40), dp(48), dp(40));
        scroll.addView(box);

        TextView tvTitle = new TextView(this);
        tvTitle.setText("柚子包房终端 · " + title);
        tvTitle.setTextSize(22f);
        tvTitle.setTextColor(Color.parseColor("#1C231F"));
        box.addView(tvTitle);

        TextView tvBody = new TextView(this);
        String msg = err != null ? (err.getClass().getSimpleName() + ": " + err.getMessage()) : "未知原因";
        tvBody.setText("\n本设备未能正常加载 Android 系统 WebView，请检查系统是否已启用或安装 Android System WebView。\n\n"
                + "系统版本：Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\n"
                + "设备型号：" + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                + "屏幕像素：" + physWidthPx + " × " + physHeightPx + " (density=" + screenDensity + ")\n"
                + "系统 WebView：" + webViewPkgName + " (" + webViewVersionName + ")\n"
                + "错误详情：" + msg + "\n");
        tvBody.setTextSize(15f);
        tvBody.setTextColor(Color.parseColor("#4A524C"));
        box.addView(tvBody);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);

        Button btnRetry = new Button(this);
        btnRetry.setText("重新检测并启动");
        btnRetry.setOnClickListener(v -> {
            detectSystemWebViewInfo();
            if (createAndAttachWebView()) {
                loadTargetUrl();
            }
        });
        actions.addView(btnRetry);

        Button btnApps = new Button(this);
        btnApps.setText("打开系统应用设置");
        btnApps.setOnClickListener(v -> openSystemAppSettings());
        actions.addView(btnApps);

        Button btnShell = new Button(this);
        btnShell.setText("终端外壳设置");
        btnShell.setOnClickListener(v -> showShellSettingsDialog());
        actions.addView(btnShell);

        box.addView(actions);
        rootLayout.addView(scroll, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void openSystemAppSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_SETTINGS));
        } catch (Throwable ignored) {
            try {
                startActivity(new Intent(Settings.ACTION_SETTINGS));
            } catch (Throwable ignored2) {
            }
        }
    }

    private int dp(int value) {
        return Math.round(value * screenDensity);
    }

    private void onCornerHotspotTap() {
        long now = SystemClock.uptimeMillis();
        if (now - firstCornerTapMs > 2500L) {
            firstCornerTapMs = now;
            cornerTapCount = 1;
        } else {
            cornerTapCount += 1;
        }
        if (cornerTapCount >= 5) {
            cornerTapCount = 0;
            firstCornerTapMs = 0L;
            showShellSettingsDialog();
        }
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(getApplicationContext(), status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    int res = tts.setLanguage(Locale.CHINA);
                    if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                        tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                    }
                    tts.setSpeechRate(0.95f);
                    ttsReady = true;
                }
            });
        } catch (Throwable ignored) {
            ttsReady = false;
        }
    }

    private boolean isFhdPhysicalPanel() {
        return physWidthPx >= 1600 && physHeightPx >= 900;
    }

    /**
     * 针对 1920×1080 面板的真实密度适配：
     * - 若设备把 1920×1080 设成 240dpi (density=1.5) 或 320dpi (density=2.0)，默认 WebView 会把 CSS 宽压到 960–1280px；
     * - 自动模式下按 setInitialScale(125) 固定到 1536 CSS px 宽屏（完整命中三栏 1080p 布局且字号清晰）；
     * - 160dpi (density=1.0) 或用户手动设了 textZoom 时沿用自然缩放 + 用户百分比。
     */
    private void applyViewportScaling(WebView view) {
        int manualZoom = config.getTextZoom();
        WebSettings s = view.getSettings();
        if (manualZoom > 0) {
            view.setInitialScale(0);
            s.setTextZoom(manualZoom);
        } else if (isFhdPhysicalPanel() && screenDensity > 1.35f) {
            // 1920 / 1.25 = 1536 CSS px，稳定落在宽屏三栏版式且字号与触控按钮放大 1.25x
            view.setInitialScale(125);
            s.setTextZoom(100);
        } else {
            view.setInitialScale(0);
            s.setTextZoom(100);
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView(WebView view) {
        try {
            WebView.setWebContentsDebuggingEnabled(BuildConfig.WEBVIEW_DEBUG);
        } catch (Throwable ignored) {
        }

        // 持久化 Cookie：设备专用账号登录一次后断电重启免重登
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(view, true);
        } catch (Throwable ignored) {
        }

        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // 遵循服务端 Cache-Control: no-cache，云端发版即刻同步最新代码
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        applyViewportScaling(view);

        view.addJavascriptInterface(new NativeBridge(), "YuzuNative");

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (consoleMessage != null && consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    String m = consoleMessage.message();
                    if (m != null && !m.trim().isEmpty()) {
                        lastJsConsoleError = m.trim();
                    }
                }
                return super.onConsoleMessage(consoleMessage);
            }
        });

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) {
                    return false;
                }
                Uri target = request.getUrl();
                if (isAllowedNavigationUri(target)) {
                    return false;
                }
                Toast.makeText(MainActivity.this, "已拦截非受信任域名的跳转", Toast.LENGTH_SHORT).show();
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                super.onPageFinished(v, url);
                try {
                    CookieManager.getInstance().flush();
                } catch (Throwable ignored) {
                }
                if (url != null && !url.startsWith(OFFLINE_PAGE)) {
                    injectRuntimeEnhancements();
                    pushUsbStatusToWeb();
                    mainHandler.removeCallbacks(mountWatchdog);
                    mainHandler.postDelayed(mountWatchdog, 6000L);
                }
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(v, request, error);
                if (request != null && request.isForMainFrame()) {
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : config.getServerUrl();
                    String desc = (error != null && error.getDescription() != null)
                            ? error.getDescription().toString()
                            : "无法连接到服务器";
                    if (!failingUrl.startsWith("file:///android_asset/")) {
                        showOfflineDiagnostic("暂时连不上门店服务器", desc);
                    }
                }
            }

            @Override
            public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse errorResponse) {
                super.onReceivedHttpError(v, request, errorResponse);
                if (request != null && request.isForMainFrame() && errorResponse != null) {
                    int code = errorResponse.getStatusCode();
                    if (code >= 500) {
                        showOfflineDiagnostic("服务器正在维护或重启（HTTP " + code + "）",
                                "云端服务返回状态码 " + code + "，终端将每 5 秒自动重试连接。");
                    }
                }
            }

            @Override
            public void onReceivedSslError(WebView v, SslErrorHandler handler, SslError error) {
                // 不跳过 TLS 证书校验，确保门店与云端通信安全；清晰提示检查设备系统时间
                if (handler != null) {
                    handler.cancel();
                }
                showOfflineDiagnostic("HTTPS 安全证书校验失败",
                        "请检查平板「系统设置 → 日期和时间」是否准确（系统时间错误会导致 HTTPS 无法打开），确认后点立即重连。");
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                // WebView 渲染进程崩溃自愈：立即重建 WebView 并重连，绝不黑屏或退出应用
                mainHandler.post(() -> {
                    if (!isFinishing() && createAndAttachWebView()) {
                        Toast.makeText(MainActivity.this, "页面渲染进程已自动恢复", Toast.LENGTH_SHORT).show();
                        loadTargetUrl();
                    }
                });
                return true;
            }
        });
    }

    private void showOfflineDiagnostic(String title, String detail) {
        mainHandler.removeCallbacks(mountWatchdog);
        lastErrorTitle = title != null ? title : "暂时连不上门店服务器";
        lastErrorDetail = detail != null ? detail : "网络未连接或服务器维护中";
        if (webView != null) {
            webView.loadUrl(OFFLINE_PAGE);
        }
    }

    /**
     * 加载完成后 6 秒检测前端 React 应用是否成功挂载：
     * 针对无 GMS 的国产 Android 11 商显板预装老旧 WebView（如 Chrome 83）白屏问题，主动给出明确诊断与升级指引。
     */
    private void verifyWebAppMounted() {
        if (webView == null || isFinishing()) return;
        String url = webView.getUrl();
        if (url == null || url.startsWith(OFFLINE_PAGE)) return;
        webView.evaluateJavascript(
                "(function(){var r=document.getElementById('root');var len=r?r.innerHTML.trim().length:document.body.innerText.trim().length;return String(len);})()",
                value -> {
                    int contentLen = 0;
                    if (value != null) {
                        try {
                            contentLen = Integer.parseInt(value.replace("\"", "").trim());
                        } catch (NumberFormatException ignored) {
                        }
                    }
                    if (contentLen == 0) {
                        if (webViewMajorVersion > 0 && webViewMajorVersion < MIN_RECOMMENDED_WEBVIEW_MAJOR) {
                            showOfflineDiagnostic(
                                    "设备内置 WebView 版本过低（v" + webViewMajorVersion + "）",
                                    "当前设备系统自带的 Android System WebView 版本为 " + webViewVersionName
                                            + "（" + webViewPkgName + "），低于云端页面运行所需的 Chromium "
                                            + MIN_RECOMMENDED_WEBVIEW_MAJOR + "+。\n"
                                            + (lastJsConsoleError.isEmpty() ? "" : ("页面报错：" + lastJsConsoleError + "\n"))
                                            + "解决方法：请联系硬件厂家或运维在本机安装新版「Android System WebView」APK（建议 114+ 版本），安装后重新打开即可。"
                            );
                        } else if (!lastJsConsoleError.isEmpty()) {
                            showOfflineDiagnostic(
                                    "页面脚本初始化异常",
                                    "页面未能完成渲染，控制台错误：" + lastJsConsoleError
                                            + "\n系统 WebView：" + webViewPkgName + " (" + webViewVersionName + ")"
                            );
                        }
                    }
                }
        );
    }

    /**
     * 云端版本迭代自动同步：
     * 向当前配置服务器同源的 /api/health 轻量查询 version/commit；
     * 一旦云端发布了新版本，自动清缓存并热刷新（保留登录 Cookie），保证设备上永远跟随云端最新迭代。
     */
    private void checkCloudVersionAndSync(boolean manual) {
        if (!manual && !config.isAutoSyncCloudEnabled()) {
            return;
        }
        final String configuredUrl = config.getServerUrl();
        final URL healthUrl = buildSameOriginHealthUrl(configuredUrl);
        if (healthUrl == null) {
            return;
        }

        ioExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) healthUrl.openConnection();
                conn.setRequestMethod("GET");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setUseCaches(false);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Cache-Control", "no-cache");

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    return;
                }
                InputStream is = conn.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[1024];
                int n;
                int total = 0;
                while ((n = is.read(buf)) > 0 && total < 4096) {
                    bos.write(buf, 0, n);
                    total += n;
                }
                is.close();
                String body = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                String ver = extractJsonField(JSON_VERSION_PAT, body);
                String commit = extractJsonField(JSON_COMMIT_PAT, body);
                String inst = extractJsonField(JSON_INSTANCE_PAT, body);
                if (ver.isEmpty() && commit.isEmpty()) {
                    return;
                }

                final String prevVer = config.getLastCloudVersion();
                final String prevCommit = config.getLastCloudCommit();
                final boolean changed = (!prevCommit.isEmpty() && !commit.isEmpty() && !prevCommit.equals(commit))
                        || (!prevVer.isEmpty() && !ver.isEmpty() && !prevVer.equals(ver));

                liveCloudVersion = ver;
                liveCloudCommit = commit;
                liveCloudInstance = inst;
                config.saveCloudBuild(ver, commit);

                if (changed || manual) {
                    mainHandler.post(() -> {
                        if (isFinishing() || webView == null) return;
                        if (changed) {
                            webView.clearCache(true);
                            try {
                                CookieManager.getInstance().flush();
                            } catch (Throwable ignored) {
                            }
                            Toast.makeText(MainActivity.this,
                                    "检测到云端已更新至 v" + ver + "，正在自动同步…",
                                    Toast.LENGTH_LONG).show();
                            loadTargetUrl();
                        } else if (manual) {
                            Toast.makeText(MainActivity.this,
                                    "已同步云端最新版本 v" + ver,
                                    Toast.LENGTH_SHORT).show();
                        }
                    });
                }
            } catch (Throwable ignored) {
                // 断网时静默跳过，不影响主页面与离线页自愈
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private static URL buildSameOriginHealthUrl(String serverUrl) {
        try {
            Uri u = Uri.parse(serverUrl);
            if (u == null) return null;
            String scheme = u.getScheme();
            String host = u.getHost();
            if (scheme == null || host == null) return null;
            String lowerScheme = scheme.toLowerCase(Locale.US);
            if (!"https".equals(lowerScheme) && !"http".equals(lowerScheme)) return null;
            if (!SAFE_HOST_PAT.matcher(host).matches()) return null;
            int port = u.getPort();
            if (port < -1 || port > 65535) return null;
            return new URI(lowerScheme, null, host, port, "/api/health", null, null).toURL();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String extractJsonField(Pattern pattern, String json) {
        if (json == null) return "";
        Matcher m = pattern.matcher(json);
        return m.find() && m.group(1) != null ? m.group(1).trim() : "";
    }

    /** 仅允许加载当前配置的门店/云端同源地址与内置离线重连页，防止外部非受信任页面访问原生桥 */
    private boolean isAllowedNavigationUri(Uri target) {
        if (target == null) return false;
        String url = target.toString();
        if (url.startsWith(OFFLINE_PAGE)) {
            return true;
        }
        Uri configured = Uri.parse(config.getServerUrl());
        if (configured == null || configured.getScheme() == null || configured.getHost() == null) {
            return false;
        }
        String tScheme = target.getScheme();
        String tHost = target.getHost();
        if (tScheme == null || tHost == null) {
            return false;
        }
        return configured.getScheme().equalsIgnoreCase(tScheme)
                && configured.getHost().equalsIgnoreCase(tHost)
                && configured.getPort() == target.getPort();
    }

    private void loadTargetUrl() {
        if (webView != null) {
            lastJsConsoleError = "";
            mainHandler.removeCallbacks(mountWatchdog);
            applyViewportScaling(webView);
            webView.loadUrl(config.getServerUrl());
        }
    }

    /**
     * 注入云端无侵入运行期增强脚本：
     * 1. 接管 window.speechSynthesis 到 Android 11 原生中文 TTS（云端代码零改动即发声）
     * 2. 提供 window.__yuzuShellReceiveCard(uid, dev) 自动驱动云端 RoomTerminalPage.tsx 的 React 19 受控输入框
     * 3. 基于设备真实物理像素（1920×1080）标记 .yuzu-panel-1080p，避免受 density=1.5/2.0 媒体查询失效影响
     */
    private void injectRuntimeEnhancements() {
        boolean enhanceFhd = config.isFhdEnhanceEnabled() && isFhdPhysicalPanel();
        String js = "(function(){"
                + "if(window.__yuzuShellInjected)return;window.__yuzuShellInjected=true;"
                + "window.__yuzuShellVersion='" + TerminalConfig.SHELL_VERSION_NAME + "';"
                + "if(window.YuzuNative && typeof window.YuzuNative.speak==='function'){"
                + "  try{"
                + "    var origSynth=window.speechSynthesis;"
                + "    var fakeVoice={lang:'zh-CN',name:'Android Native TTS',localService:true,default:true,voiceURI:'android-tts'};"
                + "    var useNativeTts=function(){try{return !!(window.YuzuNative.isTtsReady && window.YuzuNative.isTtsReady());}catch(e){return false;}};"
                + "    var bridgeSynth={"
                + "      speaking:false,pending:false,paused:false,"
                + "      getVoices:function(){"
                + "        if(useNativeTts())return [fakeVoice];"
                + "        return (origSynth&&origSynth.getVoices)?origSynth.getVoices():[];"
                + "      },"
                + "      addEventListener:function(t,fn){if(origSynth&&origSynth.addEventListener)origSynth.addEventListener(t,fn);},"
                + "      removeEventListener:function(t,fn){if(origSynth&&origSynth.removeEventListener)origSynth.removeEventListener(t,fn);},"
                + "      cancel:function(){"
                + "        try{window.YuzuNative.stopSpeak();}catch(e){}"
                + "        if(origSynth&&origSynth.cancel)try{origSynth.cancel();}catch(e){}"
                + "      },"
                + "      resume:function(){if(origSynth&&origSynth.resume)try{origSynth.resume();}catch(e){}},"
                + "      pause:function(){if(origSynth&&origSynth.pause)try{origSynth.pause();}catch(e){}},"
                + "      speak:function(u){"
                + "        var txt=(u&&typeof u.text==='string')?u.text:String(u||'');"
                + "        if(!txt)return;"
                + "        if(useNativeTts()){"
                + "          try{u&&u.onstart&&u.onstart();}catch(e){}"
                + "          try{window.YuzuNative.speak(txt);}catch(e){}"
                + "          setTimeout(function(){try{u&&u.onend&&u.onend();}catch(e){}},400);"
                + "          return;"
                + "        }"
                + "        if(origSynth&&origSynth.speak){origSynth.speak(u);}"
                + "      }"
                + "    };"
                + "    try{Object.defineProperty(window,'speechSynthesis',{value:bridgeSynth,configurable:true});}catch(e){}"
                + "    if(typeof window.SpeechSynthesisUtterance==='undefined'){"
                + "      window.SpeechSynthesisUtterance=function(t){this.text=t||'';this.lang='zh-CN';this.volume=1;this.rate=1;};"
                + "    }"
                + "  }catch(e){}"
                + "}"
                + "function setReactInput(el,val){"
                + "  var proto=window.HTMLInputElement&&window.HTMLInputElement.prototype;"
                + "  var desc=proto&&Object.getOwnPropertyDescriptor(proto,'value');"
                + "  if(desc&&desc.set){desc.set.call(el,val);}else{el.value=val;}"
                + "  el.dispatchEvent(new Event('input',{bubbles:true}));"
                + "  el.dispatchEvent(new Event('change',{bubbles:true}));"
                + "}"
                + "window.__yuzuShellReceiveCard=function(uid,dev){"
                + "  if(typeof window.onYuzuUsbCardRead==='function'){"
                + "    window.onYuzuUsbCardRead(uid,{deviceName:dev,source:'android-usb-hid'});return;"
                + "  }"
                + "  var badge=document.getElementById('rt-badge');"
                + "  if(badge&&!badge.disabled){"
                + "    badge.focus();setReactInput(badge,uid);"
                + "    setTimeout(function(){"
                + "      var go=document.querySelector('[data-testid=\"rt-badge-go\"]');"
                + "      if(go&&!go.disabled)go.click();"
                + "    },30);"
                + "    return;"
                + "  }"
                + "  var tag=document.getElementById('rt-tag');"
                + "  if(tag&&!tag.disabled){"
                + "    tag.focus();setReactInput(tag,uid);return;"
                + "  }"
                + "  var act=document.activeElement;"
                + "  if(act&&act.tagName==='INPUT'&&!act.disabled&&!act.readOnly){"
                + "    setReactInput(act,uid);"
                + "    act.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));"
                + "  }"
                + "};"
                + (enhanceFhd
                ? "document.documentElement.classList.add('yuzu-panel-1080p');"
                + "if(!document.getElementById('yuzu-fhd-1080p-style')){"
                + "  var st=document.createElement('style');st.id='yuzu-fhd-1080p-style';"
                + "  st.textContent='"
                + "    html.yuzu-panel-1080p [data-testid=\"room-terminal\"] header{height:68px!important;padding-left:28px!important;padding-right:28px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"room-terminal\"]>div.grid{grid-template-columns:320px minmax(0,1fr) 340px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"rt-countdown\"]{font-size:116px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"rt-extend\"],html.yuzu-panel-1080p [data-testid=\"rt-finish\"],html.yuzu-panel-1080p [data-testid=\"rt-pause\"],html.yuzu-panel-1080p [data-testid=\"rt-resume\"],html.yuzu-panel-1080p [data-testid=\"rt-more\"]{height:82px!important;font-size:19px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"rt-start\"]{max-width:720px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"rt-badge\"],html.yuzu-panel-1080p [data-testid=\"rt-tag\"]{height:54px!important;font-size:17px!important;}"
                + "    html.yuzu-panel-1080p [data-testid=\"rt-start-go\"]{height:64px!important;font-size:18px!important;}"
                + "  ';"
                + "  document.head&&document.head.appendChild(st);"
                + "}"
                : "")
                + "})();";
        runJs(js);
    }

    @SuppressWarnings("deprecation")
    private void applyImmersiveFullscreen() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                getWindow().setDecorFitsSystemWindows(false);
                WindowInsetsController controller = getWindow().getInsetsController();
                if (controller != null) {
                    controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
            } else {
                View decor = getWindow().getDecorView();
                decor.setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                );
            }
        } catch (Throwable ignored) {
        }
    }

    /**
     * 管理员外壳设置弹窗（左上角连点 5 下、菜单键或离线页点击呼出）
     */
    private void showShellSettingsDialog() {
        if (usbCardReader != null) {
            usbCardReader.setPaused(true);
            usbCardReader.refreshUsbDevices();
        }
        detectScreenMetrics();
        detectSystemWebViewInfo();

        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(16), dp(22), dp(12));
        scroll.addView(box);

        TextView info = new TextView(this);
        info.setTextSize(14f);
        info.setTextColor(Color.parseColor("#4A524C"));
        String usbDesc = usbCardReader != null ? usbCardReader.getDetailedUsbSummary() : "未初始化";
        String lastUid = (usbCardReader != null && !usbCardReader.getLastReadUid().isEmpty())
                ? usbCardReader.getLastReadUid()
                : "暂无";
        boolean overlayGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(this);
        String cloudDesc = !liveCloudVersion.isEmpty()
                ? ("v" + liveCloudVersion + (liveCloudCommit.length() >= 8 ? " (" + liveCloudCommit.substring(0, 8) + ")" : "")
                    + (liveCloudInstance.isEmpty() ? "" : " · " + liveCloudInstance))
                : (!config.getLastCloudVersion().isEmpty()
                    ? ("v" + config.getLastCloudVersion() + "（已缓存）")
                    : ("基线 v" + TerminalConfig.CLOUD_BASELINE_VERSION + "（连接中）"));
        String wvWarn = (webViewMajorVersion > 0 && webViewMajorVersion < MIN_RECOMMENDED_WEBVIEW_MAJOR)
                ? " [警告：版本偏低，建议升级至 105+]"
                : "";
        info.setText("外壳版本：v" + TerminalConfig.SHELL_VERSION_NAME + " (code " + TerminalConfig.SHELL_VERSION_CODE + ") · " + TerminalConfig.ENV_LABEL + "\n"
                + "云端同步版本：" + cloudDesc + "\n"
                + "系统版本：Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · " + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                + "物理分辨率：" + physWidthPx + " × " + physHeightPx + " (density=" + screenDensity + ")\n"
                + "系统 WebView：" + webViewPkgName + " " + webViewVersionName + wvWarn + "\n"
                + "原生中文语音：" + (ttsReady ? "已就绪" : "未就绪（将回退浏览器朗读）") + "\n"
                + "开机自启权限：" + (overlayGranted ? "已具备后台拉起豁免" : "建议设为默认主屏幕或授予上层显示权限") + "\n"
                + "USB 设备清单：" + usbDesc + "\n"
                + "最近刷卡 UID：" + lastUid + "\n"
                + "当前页面：" + (webView != null && webView.getUrl() != null ? webView.getUrl() : "-"));
        box.addView(info);

        LinearLayout bootTools = new LinearLayout(this);
        bootTools.setOrientation(LinearLayout.HORIZONTAL);
        bootTools.setPadding(0, dp(8), 0, 0);

        Button btnHome = new Button(this);
        btnHome.setText("设为默认主屏幕（推荐开机直进）");
        btnHome.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_HOME_SETTINGS));
            } catch (Throwable ignored) {
                Toast.makeText(this, "请在系统设置 → 默认应用中选择「柚子包房终端」", Toast.LENGTH_LONG).show();
            }
        });
        bootTools.addView(btnHome);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Button btnOverlay = new Button(this);
            btnOverlay.setText("授予开机拉起权限");
            btnOverlay.setOnClickListener(v -> {
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Throwable ignored) {
                }
            });
            bootTools.addView(btnOverlay);
        }
        box.addView(bootTools);

        TextView lblUrl = new TextView(this);
        lblUrl.setText("\n云端 / 门店服务器地址（云端发版自动热同步）：");
        lblUrl.setTextSize(14f);
        lblUrl.setTextColor(Color.parseColor("#1C231F"));
        box.addView(lblUrl);

        EditText etUrl = new EditText(this);
        etUrl.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        etUrl.setText(config.getServerUrl());
        etUrl.setHint(TerminalConfig.DEFAULT_SERVER_URL);
        box.addView(etUrl);

        TextView lblZoom = new TextView(this);
        lblZoom.setText("\n页面文字缩放百分比（0 = 1080p 自动适配，或手动 70–150）：");
        lblZoom.setTextSize(14f);
        lblZoom.setTextColor(Color.parseColor("#1C231F"));
        box.addView(lblZoom);

        EditText etZoom = new EditText(this);
        etZoom.setInputType(InputType.TYPE_CLASS_NUMBER);
        etZoom.setText(String.valueOf(config.getTextZoom()));
        box.addView(etZoom);

        CheckBox cbSync = new CheckBox(this);
        cbSync.setText("自动跟随云端版本迭代热同步（保留登录态，免重装 APK）");
        cbSync.setChecked(config.isAutoSyncCloudEnabled());
        box.addView(cbSync);

        CheckBox cbFhd = new CheckBox(this);
        cbFhd.setText("启用 1920×1080 大屏布局增强（放大倒计时与触控按钮）");
        cbFhd.setChecked(config.isFhdEnhanceEnabled());
        box.addView(cbFhd);

        CheckBox cbBoot = new CheckBox(this);
        cbBoot.setText("平板通电开机后自动启动包房终端");
        cbBoot.setChecked(config.isAutoBootEnabled());
        box.addView(cbBoot);

        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("柚子包房终端 · 外壳设置与诊断")
                .setView(scroll)
                .setPositiveButton("保存并重新加载", (d, w) -> {
                    config.setServerUrl(etUrl.getText().toString());
                    try {
                        config.setTextZoom(Integer.parseInt(etZoom.getText().toString().trim()));
                    } catch (NumberFormatException ignored) {
                    }
                    config.setAutoSyncCloudEnabled(cbSync.isChecked());
                    config.setFhdEnhanceEnabled(cbFhd.isChecked());
                    config.setAutoBootEnabled(cbBoot.isChecked());
                    loadTargetUrl();
                    checkCloudVersionAndSync(true);
                    Toast.makeText(this, "设置已保存并重新连接云端", Toast.LENGTH_SHORT).show();
                })
                .setNeutralButton("立即同步云端最新版 / 试音", (d, w) -> {
                    speakNow("语音播报正常，18号技师上钟，泰式古法舒压，90分钟");
                    if (webView != null) {
                        webView.clearCache(true);
                        loadTargetUrl();
                    }
                    checkCloudVersionAndSync(true);
                })
                .setNegativeButton("取消", null)
                .create();

        dlg.setOnDismissListener(d -> {
            if (usbCardReader != null) {
                usbCardReader.setPaused(false);
            }
            applyImmersiveFullscreen();
        });
        dlg.show();
    }

    private void speakNow(String text) {
        if (text == null || text.trim().isEmpty()) return;
        mainHandler.post(() -> {
            if (tts != null && ttsReady) {
                try {
                    tts.speak(text, TextToSpeech.QUEUE_ADD, null, "yuzu_" + System.currentTimeMillis());
                } catch (Throwable ignored) {
                }
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveFullscreen();
        checkCloudVersionAndSync(false);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (usbCardReader != null) {
            usbCardReader.refreshUsbDevices();
        }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev != null && ev.getAction() == MotionEvent.ACTION_DOWN) {
            if (ev.getX() <= dp(120) && ev.getY() <= dp(80)) {
                onCornerHotspotTap();
            }
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event != null && event.getAction() == KeyEvent.ACTION_DOWN
                && event.getKeyCode() == KeyEvent.KEYCODE_MENU) {
            showShellSettingsDialog();
            return true;
        }
        if (usbCardReader != null && usbCardReader.handleKeyEvent(event)) {
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressMs = now;
            Toast.makeText(this, "再按一次返回退出包房终端（左上角连点 5 下进设置）", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void onCardRead(String uid, String deviceName) {
        String safeUid = escapeJs(uid);
        String safeDev = escapeJs(deviceName);
        String js = "window.__yuzuShellReceiveCard && window.__yuzuShellReceiveCard('"
                + safeUid + "', '" + safeDev + "');";
        runJs(js);
    }

    @Override
    public void onStatusChanged(boolean connected, String deviceName) {
        pushUsbStatusToWeb();
    }

    private void pushUsbStatusToWeb() {
        if (usbCardReader == null) return;
        String safeDev = escapeJs(usbCardReader.getDeviceName());
        String js = "window.onYuzuUsbStatus && window.onYuzuUsbStatus({ connected: "
                + usbCardReader.isConnected()
                + ", deviceName: '" + safeDev + "' });";
        runJs(js);
    }

    private void runJs(String script) {
        mainHandler.post(() -> {
            if (webView != null) {
                try {
                    webView.evaluateJavascript(script, null);
                } catch (Throwable ignored) {
                }
            }
        });
    }

    private static String escapeJs(String raw) {
        if (raw == null) return "";
        return raw.replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\r", "")
                .replace("\n", "");
    }

    private static String escapeJson(String raw) {
        if (raw == null) return "";
        return raw.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\r", "")
                .replace("\n", "\\n");
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        ioExecutor.shutdownNow();
        if (usbCardReader != null) {
            usbCardReader.stop();
        }
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Throwable ignored) {
            }
        }
        if (webView != null) {
            try {
                webView.destroy();
            } catch (Throwable ignored) {
            }
        }
        super.onDestroy();
    }

    /**
     * 暴露给前端网页与本地诊断页的原生桥（window.YuzuNative）
     */
    private class NativeBridge {
        @JavascriptInterface
        public boolean isTtsReady() {
            return ttsReady;
        }

        @JavascriptInterface
        public void speak(String text) {
            speakNow(text);
        }

        @JavascriptInterface
        public void stopSpeak() {
            mainHandler.post(() -> {
                if (tts != null) {
                    try { tts.stop(); } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public String getShellInfo() {
            return "{\"shellVersion\":\"" + escapeJson(TerminalConfig.SHELL_VERSION_NAME)
                    + "\",\"shellCode\":" + TerminalConfig.SHELL_VERSION_CODE
                    + ",\"env\":\"" + escapeJson(TerminalConfig.ENV_LABEL)
                    + "\",\"cloudVersion\":\"" + escapeJson(!liveCloudVersion.isEmpty() ? liveCloudVersion : config.getLastCloudVersion())
                    + "\",\"android\":\"" + escapeJson(Build.VERSION.RELEASE)
                    + "\",\"sdk\":" + Build.VERSION.SDK_INT
                    + ",\"width\":" + physWidthPx
                    + ",\"height\":" + physHeightPx
                    + ",\"density\":" + screenDensity
                    + ",\"webviewPkg\":\"" + escapeJson(webViewPkgName)
                    + "\",\"webviewVersion\":\"" + escapeJson(webViewVersionName)
                    + "\",\"serverUrl\":\"" + escapeJson(config.getServerUrl()) + "\"}";
        }

        @JavascriptInterface
        public String getDiagnosticsJson() {
            return "{\"title\":\"" + escapeJson(lastErrorTitle)
                    + "\",\"detail\":\"" + escapeJson(lastErrorDetail)
                    + "\",\"serverUrl\":\"" + escapeJson(config.getServerUrl())
                    + "\",\"android\":\"" + escapeJson("Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")")
                    + "\",\"device\":\"" + escapeJson(Build.MANUFACTURER + " " + Build.MODEL)
                    + "\",\"resolution\":\"" + physWidthPx + "×" + physHeightPx + " (density=" + screenDensity + ")"
                    + "\",\"webview\":\"" + escapeJson(webViewPkgName + " " + webViewVersionName)
                    + "\",\"shell\":\"v" + escapeJson(TerminalConfig.SHELL_VERSION_NAME) + " (" + TerminalConfig.SHELL_VERSION_CODE + ")\"}";
        }

        @JavascriptInterface
        public String getUsbStatus() {
            boolean conn = usbCardReader != null && usbCardReader.isConnected();
            String dev = usbCardReader != null ? usbCardReader.getDeviceName() : "";
            return "{\"connected\":" + conn + ",\"deviceName\":\"" + escapeJson(dev) + "\"}";
        }

        @JavascriptInterface
        public void reloadTarget() {
            mainHandler.post(MainActivity.this::loadTargetUrl);
        }

        @JavascriptInterface
        public void openSettings() {
            mainHandler.post(MainActivity.this::showShellSettingsDialog);
        }

        @JavascriptInterface
        public void openSystemApps() {
            mainHandler.post(MainActivity.this::openSystemAppSettings);
        }
    }
}
