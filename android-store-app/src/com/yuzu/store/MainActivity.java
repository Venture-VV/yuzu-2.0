package com.yuzu.store;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.WebRequestError;
import org.mozilla.geckoview.WebResponse;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 柚子门店（店主 2026-12-20，docs/STORE_APPS.md 第 3 节）：一个全屏的 GeckoView，打开这台设备设好的门店系统。
 * 页面、版本、登录都在门店系统那边，外壳只管：对话框、摄像头权限、打印、下载、弹出窗口（打印页），以及本机硬件（Hardware）。
 *
 * 第一次打开填门店系统地址，读 /api/ping 显示是哪套实例（正式服 / 测试服…）让人确认；之后每次打开先核对再开页面，实例变了就挡住不进
 * （AGENTS.md「每套实例核对 YUZU_INSTANCE…标识错误须阻断」，规则见 InstanceGate）。左上角 3 秒内连点 5 下（或按菜单键）打开外壳设置。
 */
public final class MainActivity extends Activity {
    private static final int REQUEST_ANDROID_PERMISSIONS = 0x5100;
    private static final long TICK_MS = 60_000L;

    /** 在前台的那个 MainActivity（UpdateReceiver 弹安装确认用）；不在前台为 null */
    static volatile MainActivity foreground;

    interface Granted {
        void done(boolean granted);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<GeckoSession> stack = new ArrayList<>();
    private final Map<GeckoSession, Boolean> canGoBack = new HashMap<>();
    /** 向系统要权限的回调，按请求号对应（同时有两处在要时系统会把后一个直接回成拒绝，不能按先后顺序对） */
    private final Map<Integer, Runnable[]> pendingPermissions = new HashMap<>();
    private int nextPermissionRequest = 0;
    private StoreConfig config;
    private GeckoRuntime runtime;
    private GeckoView view;
    private FrameLayout root;
    private View overlay;
    private Prompts prompts;
    private Permissions permissions;
    private Printing printing;
    private boolean resumed = false;
    private long lastInteraction = SystemClock.elapsedRealtime();
    private long nextProbeAt = Long.MAX_VALUE;
    private boolean blocked = false;
    private int cornerTaps = 0;
    private long firstCornerTap = 0;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            ShellUpdater u = ShellUpdater.get(MainActivity.this);
            u.checkIfDue(false);
            u.maybeInstall(SystemClock.elapsedRealtime() - lastInteraction, resumed);
            Hardware.get(MainActivity.this).retryRelayIfNeeded();
            if (resumed && SystemClock.elapsedRealtime() >= nextProbeAt) probeInstance();
            main.postDelayed(this, TICK_MS);
        }
    };

    /** 核对过实例的门店系统地址（权限、弹窗只认它）；没核对过为空 */
    String serverOrigin() {
        return config.confirmedOrigin();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        config = new StoreConfig(this);
        blocked = !config.mismatchInstance().isEmpty(); // 上次挡住了：重开也先挡着，等核对对上
        applyWindowFlags();
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#F6F3EC"));
        view = new GeckoView(this);
        root.addView(view, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        runtime = Engine.runtime(this);
        prompts = new Prompts(this);
        permissions = new Permissions(this);
        printing = new Printing(this, config);
        Hardware.get(this).start(config);

        // 还没核对过是哪套实例（第一次打开，或打包时写了默认地址）：先让人确认；核对过的先读 /api/ping 再开页面
        if (InstanceGate.onStart(config.serverOrigin(), config.expectedInstance()) == InstanceGate.Action.SETUP) showSetup(null);
        else {
            showVerifying();
            probeInstance();
        }
        main.postDelayed(tick, 20_000L);
        handleIntent(getIntent());
    }

    void applyWindowFlags() {
        if (config.keepScreenOn()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        View decor = getWindow().getDecorView();
        if (config.fullscreen()) {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent != null && UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())) Hardware.get(this).usbAttached();
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        foreground = this;
        GeckoSession top = top();
        if (top != null) top.setActive(true);
        if (config.fullscreen()) applyWindowFlags();
        if (ShellUpdater.pendingConfirm != null) showPendingConfirm(this);
    }

    @Override
    protected void onPause() {
        resumed = false;
        if (foreground == this) foreground = null;
        super.onPause();
    }

    /** 弹系统的「安装新版」确认（ShellUpdater.pendingConfirm）；弹不出记成一次没装上 */
    static void showPendingConfirm(android.app.Activity a) {
        Intent confirm = ShellUpdater.pendingConfirm;
        ShellUpdater.pendingConfirm = null;
        if (confirm == null) return;
        try {
            a.startActivity(confirm);
        } catch (Throwable e) {
            ShellUpdater.get(a).installFailed("弹不出安装确认：" + e.getMessage());
        }
    }

    @Override
    protected void onDestroy() {
        if (foreground == this) foreground = null;
        main.removeCallbacksAndMessages(null);
        view.releaseSession();
        for (GeckoSession s : stack) s.close();
        stack.clear();
        super.onDestroy();
    }

    // ── 页面 ──

    private GeckoSession top() {
        return stack.isEmpty() ? null : stack.get(stack.size() - 1);
    }

    private GeckoSession newSession() {
        GeckoSession s = new GeckoSession(Engine.sessionSettings());
        s.setNavigationDelegate(navigation);
        s.setContentDelegate(content);
        s.setProgressDelegate(progress);
        s.setPromptDelegate(prompts);
        s.setPermissionDelegate(permissions);
        s.setPrintDelegate(printing);
        return s;
    }

    private void closeAll() {
        view.releaseSession();
        for (GeckoSession s : stack) s.close();
        stack.clear();
        canGoBack.clear();
    }

    private void openMain() {
        closeAll();
        if (config.confirmedOrigin().isEmpty() || blocked) return;
        GeckoSession s = newSession();
        s.open(runtime);
        stack.add(s);
        view.setSession(s);
        s.loadUri(config.confirmedOrigin() + "/");
    }

    private void show(GeckoSession s) {
        view.releaseSession();
        view.setSession(s);
    }

    private void closeTop() {
        if (stack.size() <= 1) return;
        GeckoSession s = stack.remove(stack.size() - 1);
        canGoBack.remove(s);
        view.releaseSession();
        s.close();
        show(top());
    }

    @Override
    public void onBackPressed() {
        if (overlay != null) return;
        GeckoSession t = top();
        if (t == null) return;
        if (Boolean.TRUE.equals(canGoBack.get(t))) t.goBack();
        else if (stack.size() > 1) closeTop();
        // 最底下一页不退出外壳：门店设备一直开着
    }

    private final GeckoSession.NavigationDelegate navigation = new GeckoSession.NavigationDelegate() {
        @Override
        public void onCanGoBack(GeckoSession session, boolean can) {
            canGoBack.put(session, can);
        }

        @Override
        public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession session, LoadRequest request) {
            String uri = request.uri == null ? "" : request.uri;
            String scheme = Uri.parse(uri).getScheme();
            if (scheme == null || "http".equals(scheme) || "https".equals(scheme) || "about".equals(scheme) || "blob".equals(scheme) || "data".equals(scheme)) {
                return GeckoResult.fromValue(AllowOrDeny.ALLOW);
            }
            // tel:、mailto:、intent: 之类交给系统
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Throwable ignored) {
            }
            return GeckoResult.fromValue(AllowOrDeny.DENY);
        }

        /** window.open（打印页、杯贴 ?auto=1）：开一个新页面叠在上面，页面 window.close 时拿掉 */
        @Override
        public GeckoResult<GeckoSession> onNewSession(GeckoSession session, String uri) {
            GeckoSession s = newSession();
            stack.add(s);
            show(s);
            return GeckoResult.fromValue(s);
        }

        @Override
        public GeckoResult<String> onLoadError(GeckoSession session, String uri, WebRequestError error) {
            // 交给 Gecko 自带的出错页（有「重试」）；连不上门店系统时外壳的设置页仍可从左上角打开
            return null;
        }
    };

    private final GeckoSession.ContentDelegate content = new GeckoSession.ContentDelegate() {
        @Override
        public void onCloseRequest(GeckoSession session) {
            if (session == top() && stack.size() > 1) closeTop();
        }

        @Override
        public void onExternalResponse(GeckoSession session, WebResponse response) {
            Downloads.save(MainActivity.this, response);
        }

        @Override
        public void onCrash(GeckoSession session) {
            reloadAfterCrash(session);
        }

        @Override
        public void onKill(GeckoSession session) {
            reloadAfterCrash(session);
        }
    };

    private final GeckoSession.ProgressDelegate progress = new GeckoSession.ProgressDelegate() {
    };

    /** 页面进程崩了或被系统杀掉：主页面重开，弹出的打印页直接关掉 */
    private void reloadAfterCrash(GeckoSession session) {
        main.post(() -> {
            if (stack.isEmpty() || !stack.contains(session)) return;
            if (session == stack.get(0)) openMain();
            else {
                stack.remove(session);
                canGoBack.remove(session);
                session.close();
                show(top());
            }
        });
    }

    // ── 实例核对 ──

    /** 读 /api/ping 核对实例（InstanceGate）：对得上（或连不上）开页面，对不上挡住 */
    private void probeInstance() {
        nextProbeAt = Long.MAX_VALUE;
        final String origin = config.serverOrigin();
        final String expected = config.expectedInstance();
        if (InstanceGate.onStart(origin, expected) == InstanceGate.Action.SETUP) return;
        new Thread(() -> {
            String got;
            try {
                got = Engine.ping(origin).instance;
            } catch (Throwable e) {
                got = null; // 连不上：页面自己显示断网，过 1 分钟再核对
            }
            final String instance = got;
            main.post(() -> {
                if (isFinishing() || !origin.equals(config.serverOrigin()) || !expected.equals(config.expectedInstance())) return; // 核对期间改了地址
                nextProbeAt = SystemClock.elapsedRealtime() + InstanceGate.nextProbeDelay(instance);
                switch (InstanceGate.afterProbe(expected, instance, blocked)) {
                    case OPEN:
                        if (blocked || stack.isEmpty()) {
                            blocked = false;
                            config.clearMismatch();
                            hideOverlay();
                            openMain();
                        } else if (verifying) {
                            hideOverlay();
                        }
                        break;
                    case BLOCK:
                        showWrongInstance(origin, expected, instance);
                        break;
                    case KEEP_BLOCKED:
                        // 没读到：照旧挡着（显示上次读到的实例），1 分钟后再核对
                        showWrongInstance(origin, expected, config.mismatchInstance());
                        break;
                    default:
                        showSetup(null);
                }
            });
        }, "yuzu-probe").start();
    }

    private boolean verifying = false;

    private void showVerifying() {
        LinearLayout box = panel();
        box.addView(title("正在核对门店系统…"));
        box.addView(text(config.serverOrigin() + "（" + Engine.instanceLabel(config.expectedInstance()) + "）"));
        showOverlay(box);
        verifying = true;
    }

    /** 实例对不上：页面关掉（读卡、扫码不再进页面），只留设置入口 */
    private void showWrongInstance(String origin, String expected, String actual) {
        blocked = true;
        if (actual != null && !actual.isEmpty()) config.setMismatch(actual);
        closeAll();
        LinearLayout box = panel();
        box.addView(title("门店系统换了实例，先别用"));
        box.addView(text("这台设备设的是「" + Engine.instanceLabel(expected) + "」（" + expected + "），\n" + origin + " 现在回的是「"
                + Engine.instanceLabel(actual) + "」（" + actual + "）。\n\n可能是地址填错、服务器换了库或切了服。确认无误后到外壳设置里重新核对地址。"));
        box.addView(button("再核对一次", v -> probeInstance()));
        box.addView(button("外壳设置", v -> SettingsDialog.show(this)));
        showOverlay(box);
    }

    /** 填门店系统地址 → 读 /api/ping → 显示实例与版本让人确认 → 记下并打开 */
    void showSetup(String prefill) {
        LinearLayout box = panel();
        box.addView(title("柚子门店：设置门店系统地址"));
        box.addView(text("填店里柚子系统的网址（浏览器里打开门店页面时地址栏前面那段，例如 https://门店域名）。"));
        EditText input = Prompts.field(this, prefill != null ? prefill : config.serverOrigin(), false);
        input.setHint("https://");
        box.addView(input);
        TextView result = text("");
        Button ok = button("核对", null);
        box.addView(ok);
        box.addView(result);
        ok.setOnClickListener(v -> {
            String origin = StoreConfig.originOf(input.getText().toString());
            if (origin == null) {
                result.setText("地址不对：要以 http:// 或 https:// 开头");
                return;
            }
            result.setText("正在核对 " + origin + " …");
            ok.setEnabled(false);
            new Thread(() -> {
                try {
                    Engine.Ping p = Engine.ping(origin);
                    main.post(() -> {
                        ok.setEnabled(true);
                        confirmInstance(origin, p);
                    });
                } catch (Throwable e) {
                    main.post(() -> {
                        ok.setEnabled(true);
                        result.setText("连不上或不是柚子门店系统：" + e.getMessage());
                    });
                }
            }, "yuzu-setup").start();
        });
        // 已核对过、页面开着时才能取消（第一次、实例对不上时不能绕过）
        if (!config.confirmedOrigin().isEmpty() && !blocked && !stack.isEmpty()) box.addView(button("取消", v -> hideOverlay()));
        showOverlay(box);
    }

    private void confirmInstance(String origin, Engine.Ping p) {
        String label = Engine.instanceLabel(p.instance);
        String warn = "prod".equals(p.instance) ? "" : "\n\n注意：这不是正式服，这里的数据不作数。";
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Light_Dialog_Alert)
                .setTitle("确认是这一套？")
                .setMessage(origin + "\n实例：" + label + "（" + p.instance + "）\n版本：" + p.version + (p.commit.isEmpty() ? "" : "（" + p.commit.substring(0, Math.min(7, p.commit.length())) + "）") + warn)
                .setPositiveButton("是这一套，打开", (d, w) -> {
                    config.setServer(origin, p.instance);
                    blocked = false;
                    hideOverlay();
                    Hardware.get(this).restart(config);
                    openMain();
                    nextProbeAt = SystemClock.elapsedRealtime() + InstanceGate.PROBE_EVERY_MS;
                })
                .setNegativeButton("不对", null)
                .show();
    }

    // ── 覆盖层（设置地址、实例不对） ──

    private LinearLayout panel() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        box.setPadding(pad, pad, pad, pad);
        box.setBackgroundColor(Color.WHITE);
        return box;
    }

    private TextView title(String s) {
        TextView t = text(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        t.setTextColor(Color.parseColor("#24493A"));
        t.setPadding(0, 0, 0, dp(12));
        return t;
    }

    private TextView text(String s) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        t.setTextColor(Color.parseColor("#1F2A24"));
        t.setPadding(0, dp(4), 0, dp(4));
        return t;
    }

    private Button button(String s, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setMinHeight(dp(48));
        if (l != null) b.setOnClickListener(l);
        return b;
    }

    private void showOverlay(View content) {
        hideOverlay();
        FrameLayout shade = new FrameLayout(this);
        shade.setBackgroundColor(Color.parseColor("#F6F3EC"));
        shade.setClickable(true);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Math.min(dp(560), getResources().getDisplayMetrics().widthPixels - dp(32)), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        shade.addView(content, lp);
        root.addView(shade, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        overlay = shade;
    }

    private void hideOverlay() {
        if (overlay != null) root.removeView(overlay);
        overlay = null;
        verifying = false;
    }

    int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ── 隐藏设置入口、空闲计时 ──

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        lastInteraction = SystemClock.elapsedRealtime();
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN && ev.getX() < dp(80) && ev.getY() < dp(80)) {
            long now = SystemClock.elapsedRealtime();
            if (now - firstCornerTap > 3000) {
                firstCornerTap = now;
                cornerTaps = 0;
            }
            if (++cornerTaps >= 5) {
                cornerTaps = 0;
                SettingsDialog.show(this);
                return true;
            }
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        lastInteraction = SystemClock.elapsedRealtime();
        if (event.getKeyCode() == KeyEvent.KEYCODE_MENU && event.getAction() == KeyEvent.ACTION_UP) {
            SettingsDialog.show(this);
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    void reloadPage() {
        GeckoSession t = top();
        if (t != null) t.reload();
    }

    // ── 系统权限 ──

    void requestAndroidPermissions(String[] perms, Runnable onGrant, Runnable onReject) {
        if (perms == null || perms.length == 0) {
            onGrant.run();
            return;
        }
        if (Build.VERSION.SDK_INT < 23) {
            onGrant.run();
            return;
        }
        boolean all = true;
        for (String p : perms) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) all = false;
        if (all) {
            onGrant.run();
            return;
        }
        int code = REQUEST_ANDROID_PERMISSIONS + (nextPermissionRequest++ & 0xff);
        pendingPermissions.put(code, new Runnable[]{onGrant, onReject});
        requestPermissions(perms, code);
    }

    void withCameraPermission(Granted cb) {
        requestAndroidPermissions(new String[]{Manifest.permission.CAMERA}, () -> cb.done(true), () -> cb.done(false));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] perms, int[] results) {
        super.onRequestPermissionsResult(requestCode, perms, results);
        Runnable[] cb = pendingPermissions.remove(requestCode);
        if (cb == null) return;
        boolean ok = results.length > 0;
        for (int r : results) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
        (ok ? cb[0] : cb[1]).run();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (!prompts.onActivityResult(requestCode, resultCode, data)) super.onActivityResult(requestCode, resultCode, data);
    }
}
