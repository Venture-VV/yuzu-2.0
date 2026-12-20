package com.yuzu.store;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

/**
 * 外壳自己的自动更新（docs/STORE_APPS.md 第 3.4 节）。页面的更新不靠这里（页面每次从门店系统打开，发版后空闲时自动刷新）。
 *
 * 每 30 分钟看一次门店系统上的 /apps/android/latest.json：有更高版本就下载到本机、核对 SHA-256、包名、版本号和签名与正在用的同一把密钥，
 * 等没人用（10 分钟没碰屏幕或在后台）再装。Android 12 以上、上一版也是自己装的：不用人点；更早的系统或第一次自更新要点一下「安装」
 * （外壳在后台时系统不让弹确认，等回到前台再弹）。装好后系统会重开外壳（BootReceiver 收 MY_PACKAGE_REPLACED）。
 * 同一个版本自动装失败 3 次就停手（UpdatePolicy），设置页显示原因，人点「立即安装」再试；装不上时旧版照常用。
 * 只查核对过实例的门店系统（StoreConfig.confirmedOrigin）。
 */
final class ShellUpdater {
    private static final String TAG = "YuzuUpdater";
    static final long CHECK_EVERY_MS = 30 * 60_000L;
    static final long IDLE_BEFORE_INSTALL_MS = 10 * 60_000L;
    private static final long MAX_APK_BYTES = 400L * 1024 * 1024;
    private static ShellUpdater sInstance;
    /** 要人点「安装」的系统确认页：外壳在后台时弹不出来，回到前台（MainActivity.onResume）再弹 */
    static volatile Intent pendingConfirm;

    private final Context context;
    private final StoreConfig config;
    private volatile File ready;
    private volatile int readyVersion;
    /** 最近一次读更新说明时它还在发 ready 这个版本。没读到（断网、说明被拿掉）时为 false，先不自动装，免得装上已撤回的版本 */
    private volatile boolean readyOffered = false;
    private volatile String status = "还没检查";
    private volatile boolean busy = false;
    private volatile long lastCheck = 0;

    private ShellUpdater(Context context) {
        this.context = context.getApplicationContext();
        this.config = new StoreConfig(this.context);
    }

    static synchronized ShellUpdater get(Context context) {
        if (sInstance == null) sInstance = new ShellUpdater(context);
        return sInstance;
    }

    String status() {
        String err = config.prefs().getString("update_error", "");
        return err.isEmpty() ? status : status + "（上次安装：" + err + "）";
    }

    /** 下载好、等着装的新版（设置页显示「立即安装」） */
    boolean hasReady() {
        File f = ready;
        return f != null && f.isFile();
    }

    boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || context.getPackageManager().canRequestPackageInstalls();
    }

    long installedVersion() {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return BuildConfig.VERSION_CODE;
        }
    }

    /** 到时间了就后台检查一次（manual：设置页上点「检查更新」，不管间隔） */
    void checkIfDue(boolean manual) {
        if (busy) return;
        if (!manual && (!config.autoUpdate() || System.currentTimeMillis() - lastCheck < CHECK_EVERY_MS)) return;
        String origin = config.confirmedOrigin();
        if (origin.isEmpty()) return;
        busy = true;
        lastCheck = System.currentTimeMillis();
        new Thread(() -> {
            try {
                check(origin);
            } catch (Throwable e) {
                readyOffered = false;
                status = "检查更新失败：" + e.getMessage();
                Log.w(TAG, "check", e);
            } finally {
                busy = false;
            }
        }, "yuzu-updater").start();
    }

    private void check(String origin) throws Exception {
        String base = origin + "/apps/android/";
        JSONObject latest;
        try {
            latest = Engine.getJson(base + "latest.json");
        } catch (IOException e) {
            readyOffered = false; // 没读到说明：撤没撤回不知道，下好的包先不自动装
            status = "门店系统上没有放安卓更新（" + e.getMessage() + "）";
            return;
        }
        int version = latest.optInt("versionCode", 0);
        String versionName = latest.optString("versionName", String.valueOf(version));
        JSONObject apks = latest.optJSONObject("apks");
        JSONObject apk = apks == null ? null : apks.optJSONObject(BuildConfig.ABI);
        String why = UpdatePolicy.versionReason(context.getPackageName(), latest.optString("package"), version, installedVersion());
        String fileWhy = why == null && apk != null ? UpdatePolicy.fileReason(apk.optString("file"), apk.optString("sha256")) : why;
        if (ready != null && !UpdatePolicy.keepStaged(readyVersion, version, apk == null && why == null ? "没有本机的安装包" : fileWhy)) {
            // 说明不再发下好的那一版（撤回、退回旧版、换了版本或说明有问题）：丢掉，不装（Codex #902 P1）
            discardStaged();
        } else if (ready == null && "latest".equals(why)) {
            // 装好了（或说明退回了旧版）：之前留下的安装包不再用，腾出空间
            discardStaged();
        }
        if ("latest".equals(why)) {
            status = "已是最新（" + BuildConfig.VERSION_NAME + "，" + time() + " 检查）";
            return;
        }
        if (why != null) {
            status = why;
            return;
        }
        if (apk == null) {
            status = "新版 " + versionName + " 没有 " + BuildConfig.ABI + " 的安装包";
            return;
        }
        String file = apk.optString("file");
        String sha = apk.optString("sha256").toLowerCase(Locale.ROOT);
        why = UpdatePolicy.fileReason(file, sha);
        if (why != null) {
            status = why;
            return;
        }
        if (ready != null && readyVersion == version && ready.isFile()) {
            readyOffered = true;
            status = "新版 " + versionName + " 已下载，等没人用时安装";
            return;
        }
        File dir = new File(context.getFilesDir(), "update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("没法建下载目录");
        File apkFile = new File(dir, file);
        // 上次下好但没装上（或外壳重开过）：校验值对得上就不再下载
        boolean reuse = apkFile.isFile() && sha.equals(sha256(apkFile));
        if (!reuse) {
            status = "正在下载新版 " + versionName;
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File part = new File(dir, file + ".part");
            String got = download(base + file, part);
            if (!got.equals(sha)) {
                part.delete();
                status = "新版 " + versionName + " 下载后校验不对（SHA-256），已丢掉";
                return;
            }
            if (!part.renameTo(apkFile)) throw new IOException("改名失败");
        }
        String bad = verifyPackage(apkFile, version);
        if (bad != null) {
            apkFile.delete();
            status = "新版 " + versionName + " 不装：" + bad;
            return;
        }
        ready = apkFile;
        readyVersion = version;
        readyOffered = true;
        status = "新版 " + versionName + " 已下载，等没人用时安装";
    }

    /** 丢掉下好、还没装的安装包（说明已不再发这一版），连同目录里剩下的文件 */
    private void discardStaged() {
        ready = null;
        readyVersion = 0;
        readyOffered = false;
        File[] old = new File(context.getFilesDir(), "update").listFiles();
        if (old != null) for (File f : old) f.delete();
    }

    private static String time() {
        return new java.text.SimpleDateFormat("HH:mm", Locale.ROOT).format(new java.util.Date());
    }

    private static String hex(byte[] digest) {
        StringBuilder sb = new StringBuilder();
        for (byte b : digest) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return sb.toString();
    }

    private static String sha256(File f) {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) >= 0) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (Exception e) {
            return "";
        }
    }

    private static String download(String url, File to) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setUseCaches(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("下载新版 HTTP " + c.getResponseCode());
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    total += n;
                    if (total > MAX_APK_BYTES) throw new IOException("安装包太大");
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            }
            return hex(md.digest());
        } finally {
            c.disconnect();
        }
    }

    /** 包名、版本号与说明一致，签名与正在用的一样；对不上返回原因 */
    @SuppressWarnings("deprecation")
    private String verifyPackage(File apk, int version) {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? 0x08000000 /* GET_SIGNING_CERTIFICATES */ : PackageManager.GET_SIGNATURES;
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (archive == null) return "安装包读不出来";
        if (!context.getPackageName().equals(archive.packageName)) return "包名不对";
        if (archive.versionCode != version) return "版本号与说明不符";
        try {
            PackageInfo self = pm.getPackageInfo(context.getPackageName(), flags);
            Signature[] a = signers(archive);
            Signature[] b = signers(self);
            if (a != null && b != null && !Arrays.equals(a, b)) return "签名和正在用的不是同一把密钥";
        } catch (Throwable e) {
            Log.w(TAG, "signature", e);
            // 读不出签名时交给系统：签名不同系统会拒绝覆盖安装
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) throws Exception {
        if (Build.VERSION.SDK_INT >= 28) {
            Object signingInfo = PackageInfo.class.getField("signingInfo").get(info);
            if (signingInfo == null) return null;
            return (Signature[]) signingInfo.getClass().getMethod("getApkContentsSigners").invoke(signingInfo);
        }
        return info.signatures;
    }

    /** 每分钟 MainActivity 调一次：下载好了、开着自动更新、没人用（或外壳在后台）就装 */
    void maybeInstall(long idleMs, boolean foreground) {
        File apk = ready;
        if (apk == null || !apk.isFile() || !config.autoUpdate() || busy || !readyOffered) return;
        if (foreground && idleMs < IDLE_BEFORE_INSTALL_MS) return;
        if (!canInstall()) {
            status = "新版已下载，要先在设置里允许「柚子门店」安装应用";
            return;
        }
        SharedPreferences p = config.prefs();
        if (!UpdatePolicy.mayAutoInstall(readyVersion, p.getLong("update_failed_version", -1), p.getInt("update_failed_count", 0))) {
            status = "新版已下载，自动安装失败 " + UpdatePolicy.MAX_AUTO_FAILURES + " 次，先停下（到设置里点「立即安装」再试）";
            return;
        }
        install(apk);
    }

    /** 设置页上点「立即安装」：不管失败过几次、不等空闲，马上装 */
    void installNow() {
        File apk = ready;
        if (apk == null || !apk.isFile() || busy) return;
        config.edit().remove("update_failed_version").remove("update_failed_count").apply();
        install(apk);
    }

    /** UpdateReceiver 收到「没装上」：记下次数与原因，下好的安装包留着（下次不用再下载） */
    void installFailed(String message) {
        SharedPreferences p = config.prefs();
        long version = p.getLong("update_installing_version", -1);
        long failedVersion = p.getLong("update_failed_version", -1);
        int count = UpdatePolicy.failuresAfter(version, failedVersion, p.getInt("update_failed_count", 0));
        p.edit().putLong("update_failed_version", version).putInt("update_failed_count", count).putString("update_error", message).apply();
        File dir = new File(context.getFilesDir(), "update");
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.getName().endsWith(".apk") && version > 0) {
                    ready = f;
                    readyVersion = (int) version;
                }
            }
        }
        status = "新版没装上（第 " + count + " 次），旧版照常用";
    }

    private void install(File apk) {
        ready = null;
        busy = true;
        final int version = readyVersion;
        new Thread(() -> {
            try {
                PackageInstaller installer = context.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(context.getPackageName());
                if (Build.VERSION.SDK_INT >= 31) {
                    try {
                        // USER_ACTION_NOT_REQUIRED = 2：自己更新自己时不弹确认（Android 12+）
                        Method m = PackageInstaller.SessionParams.class.getMethod("setRequireUserAction", int.class);
                        m.invoke(params, 2);
                    } catch (Throwable ignored) {
                    }
                }
                int id = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
                        session.fsync(out);
                    }
                    Intent intent = new Intent(context, UpdateReceiver.class).setPackage(context.getPackageName());
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                    if (Build.VERSION.SDK_INT >= 31) flags |= 1 << 25; /* FLAG_MUTABLE：系统要往里填安装结果 */
                    PendingIntent pi = PendingIntent.getBroadcast(context, id, intent, flags);
                    config.edit().putString("update_error", "").putLong("update_installing_version", version).apply();
                    status = "正在安装新版";
                    session.commit(pi.getIntentSender());
                }
            } catch (Throwable e) {
                status = "安装失败：" + e.getMessage();
                ready = apk;
                readyVersion = version;
                Log.w(TAG, "install", e);
            } finally {
                busy = false;
            }
        }, "yuzu-installer").start();
    }
}
