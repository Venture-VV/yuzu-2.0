package com.yuzu.roomterminal;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.text.InputType;
import android.util.DisplayMetrics;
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
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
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

import java.util.Locale;

/**
 * 柚子 · 包房技师终端 WebView 外壳（Shell v1.0.0）
 *
 * 设计原则：
 * 1. 直连云端/门店地址（默认 https://demo.yuzusystem.xyz/room-terminal），云端每次发版网页自动热同步，无需重装 APK。
 * 2. 专为 Android 11（API 30）1920×1080 横屏智能面板打造：强制横屏、沉浸式全屏、常亮、持久化登录 Cookie。
 * 3. 原生 USB HID 读卡器全局拦截，自动适配云端 RoomTerminalPage.tsx 的 React 19 受控输入框（#rt-badge / #rt-tag）。
 * 4. 原生中文 TextToSpeech 自动接管 window.speechSynthesis，保证 Android 11 上钟语音清晰播报。
 * 5. 左上角隐蔽热区 2.5 秒连点 5 下呼出「终端外壳设置」，支持切换服务器地址、1080p 缩放、清缓存与刷卡自测。
 */
public class MainActivity extends Activity implements UsbCardReader.Listener {

    private static final String OFFLINE_PAGE = "file:///android_asset/offline.html";

    private TerminalConfig config;
    private WebView webView;
    private UsbCardReader usbCardReader;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private long lastBackPressMs = 0L;

    // 左上角连续 5 次点击呼出管理员外壳设置
    private int cornerTapCount = 0;
    private long firstCornerTapMs = 0L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        config = new TerminalConfig(this);

        // 强制横屏 + 保持屏幕常亮
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        initTts();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#F6F3EC"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F6F3EC"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);
        applyImmersiveFullscreen();
        configureWebView(webView);

        usbCardReader = new UsbCardReader(this, this);
        usbCardReader.start();

        loadTargetUrl();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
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

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView(WebView view) {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.WEBVIEW_DEBUG);

        // 持久化 Cookie：设备专用账号登录一次后断电重启免重登
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(view, true);

        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(config.getTextZoom());
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // 遵循服务端 Cache-Control: no-cache，云端发版即刻同步最新代码
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        view.addJavascriptInterface(new NativeBridge(), "YuzuNative");

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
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
                CookieManager.getInstance().flush();
                if (url != null && !url.startsWith(OFFLINE_PAGE)) {
                    injectRuntimeEnhancements();
                    pushUsbStatusToWeb();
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
                        String offline = OFFLINE_PAGE + "?err=" + Uri.encode(desc);
                        v.loadUrl(offline);
                    }
                }
            }
        });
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
            webView.getSettings().setTextZoom(config.getTextZoom());
            webView.loadUrl(config.getServerUrl());
        }
    }

    /**
     * 注入云端无侵入运行期增强脚本：
     * 1. 接管 window.speechSynthesis 到 Android 11 原生中文 TTS（云端代码零改动即发声）
     * 2. 提供 window.__yuzuShellReceiveCard(uid, dev) 自动驱动云端 RoomTerminalPage.tsx 的 React 19 受控输入框
     * 3. 当开启 1920×1080 大屏增强时，针对 [data-testid="room-terminal"] 优化 1080p 宽屏三栏/倒计时/按钮尺寸
     */
    private void injectRuntimeEnhancements() {
        boolean enhanceFhd = config.isFhdEnhanceEnabled();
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
                ? "if(!document.getElementById('yuzu-fhd-1080p-style')){"
                + "  var st=document.createElement('style');st.id='yuzu-fhd-1080p-style';"
                + "  st.textContent='@media (min-width:1500px){"
                + "    [data-testid=\"room-terminal\"] header{height:68px!important;padding-left:28px!important;padding-right:28px!important;}"
                + "    [data-testid=\"room-terminal\"]>div.grid{grid-template-columns:340px minmax(0,1fr) 360px!important;}"
                + "    [data-testid=\"rt-countdown\"]{font-size:120px!important;}"
                + "    [data-testid=\"rt-extend\"],[data-testid=\"rt-finish\"],[data-testid=\"rt-pause\"],[data-testid=\"rt-resume\"],[data-testid=\"rt-more\"]{height:84px!important;font-size:19px!important;}"
                + "    [data-testid=\"rt-start\"]{max-width:720px!important;}"
                + "    [data-testid=\"rt-badge\"],[data-testid=\"rt-tag\"]{height:54px!important;font-size:17px!important;}"
                + "    [data-testid=\"rt-start-go\"]{height:64px!important;font-size:18px!important;}"
                + "  }';"
                + "  document.head&&document.head.appendChild(st);"
                + "}"
                : "")
                + "})();";
        runJs(js);
    }

    @SuppressWarnings("deprecation")
    private void applyImmersiveFullscreen() {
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
    }

    /**
     * 管理员外壳设置弹窗（左上角连点 5 下或离线页点击呼出）
     */
    private void showShellSettingsDialog() {
        if (usbCardReader != null) {
            usbCardReader.setPaused(true);
            usbCardReader.refreshUsbDevices();
        }
        DisplayMetrics dm = getResources().getDisplayMetrics();

        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(16), dp(22), dp(12));
        scroll.addView(box);

        TextView info = new TextView(this);
        info.setTextSize(14f);
        info.setTextColor(Color.parseColor("#4A524C"));
        String usbDesc = (usbCardReader != null && usbCardReader.isConnected())
                ? ("已连接：" + usbCardReader.getDeviceName())
                : "未检测到额外 USB 设备（HID 键盘口读卡器插入即生效）";
        String lastUid = (usbCardReader != null && !usbCardReader.getLastReadUid().isEmpty())
                ? usbCardReader.getLastReadUid()
                : "暂无";
        boolean overlayGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(this);
        info.setText("外壳版本：v" + TerminalConfig.SHELL_VERSION_NAME + " (code " + TerminalConfig.SHELL_VERSION_CODE + ") · " + TerminalConfig.ENV_LABEL + "\n"
                + "系统版本：Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\n"
                + "物理分辨率：" + dm.widthPixels + " × " + dm.heightPixels + " (density=" + dm.density + ")\n"
                + "原生中文语音：" + (ttsReady ? "已就绪" : "未就绪（将回退浏览器朗读）") + "\n"
                + "开机自启权限：" + (overlayGranted ? "已具备后台拉起豁免" : "建议设为默认主屏幕或授予上层显示权限") + "\n"
                + "USB 读卡器：" + usbDesc + "\n"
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
        lblUrl.setText("\n云端 / 门店服务器地址（云端发版自动同步）：");
        lblUrl.setTextSize(14f);
        lblUrl.setTextColor(Color.parseColor("#1C231F"));
        box.addView(lblUrl);

        EditText etUrl = new EditText(this);
        etUrl.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        etUrl.setText(config.getServerUrl());
        etUrl.setHint(TerminalConfig.DEFAULT_SERVER_URL);
        box.addView(etUrl);

        TextView lblZoom = new TextView(this);
        lblZoom.setText("\n页面文字缩放百分比（80 - 150，默认 100）：");
        lblZoom.setTextSize(14f);
        lblZoom.setTextColor(Color.parseColor("#1C231F"));
        box.addView(lblZoom);

        EditText etZoom = new EditText(this);
        etZoom.setInputType(InputType.TYPE_CLASS_NUMBER);
        etZoom.setText(String.valueOf(config.getTextZoom()));
        box.addView(etZoom);

        CheckBox cbFhd = new CheckBox(this);
        cbFhd.setText("启用 1920×1080 大屏布局增强（放大倒计时与触控按钮）");
        cbFhd.setChecked(config.isFhdEnhanceEnabled());
        box.addView(cbFhd);

        CheckBox cbBoot = new CheckBox(this);
        cbBoot.setText("平板通电开机后自动启动包房终端");
        cbBoot.setChecked(config.isAutoBootEnabled());
        box.addView(cbBoot);

        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("柚子包房终端 · 外壳设置")
                .setView(scroll)
                .setPositiveButton("保存并重新加载", (d, w) -> {
                    config.setServerUrl(etUrl.getText().toString());
                    try {
                        config.setTextZoom(Integer.parseInt(etZoom.getText().toString().trim()));
                    } catch (NumberFormatException ignored) {
                    }
                    config.setFhdEnhanceEnabled(cbFhd.isChecked());
                    config.setAutoBootEnabled(cbBoot.isChecked());
                    loadTargetUrl();
                    Toast.makeText(this, "设置已保存并重新连接云端", Toast.LENGTH_SHORT).show();
                })
                .setNeutralButton("清缓存刷新 / 试音", (d, w) -> {
                    speakNow("语音播报正常，18号技师上钟，泰式古法舒压，90分钟");
                    if (webView != null) {
                        webView.clearCache(true);
                        loadTargetUrl();
                    }
                    Toast.makeText(this, "已清除缓存并拉取云端最新版本", Toast.LENGTH_SHORT).show();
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
                tts.speak(text, TextToSpeech.QUEUE_ADD, null, "yuzu_" + System.currentTimeMillis());
            }
        });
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
                webView.evaluateJavascript(script, null);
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

    @Override
    protected void onDestroy() {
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
            webView.destroy();
        }
        super.onDestroy();
    }

    /**
     * 暴露给前端网页的原生桥（window.YuzuNative）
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
            DisplayMetrics dm = getResources().getDisplayMetrics();
            return "{\"shellVersion\":\"" + TerminalConfig.SHELL_VERSION_NAME
                    + "\",\"shellCode\":" + TerminalConfig.SHELL_VERSION_CODE
                    + ",\"android\":\"" + Build.VERSION.RELEASE
                    + "\",\"sdk\":" + Build.VERSION.SDK_INT
                    + ",\"width\":" + dm.widthPixels
                    + ",\"height\":" + dm.heightPixels
                    + ",\"serverUrl\":\"" + config.getServerUrl().replace("\"", "\\\"") + "\"}";
        }

        @JavascriptInterface
        public String getUsbStatus() {
            boolean conn = usbCardReader != null && usbCardReader.isConnected();
            String dev = usbCardReader != null ? usbCardReader.getDeviceName() : "";
            return "{\"connected\":" + conn + ",\"deviceName\":\"" + dev.replace("\"", "\\\"") + "\"}";
        }

        @JavascriptInterface
        public void reloadTarget() {
            mainHandler.post(MainActivity.this::loadTargetUrl);
        }

        @JavascriptInterface
        public void openSettings() {
            mainHandler.post(MainActivity.this::showShellSettingsDialog);
        }
    }
}
