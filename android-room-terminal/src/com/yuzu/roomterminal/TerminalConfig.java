package com.yuzu.roomterminal;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * 终端外壳持久化配置（SharedPreferences · Shell v2.0.0）
 * - 内置 Mozilla GeckoView 128 ESR 独立现代内核，彻底脱离老旧系统 WebView（如 Chrome 83）限制；
 * - 支持正式服（prod）与演示服（demo）渠道自动切换，避免覆盖安装时残留旧环境地址；
 * - 记录云端已同步的 version / commit / client 入口脚本，云端发版后在空闲时自动清缓存热同步（保留登录态与房号绑定）；
 * - 支持 1920×1080 物理密度自适应与 70%–150% 手动字号缩放。
 */
public final class TerminalConfig {
    public static final String SHELL_VERSION_NAME = BuildConfig.VERSION_NAME;
    public static final int SHELL_VERSION_CODE = BuildConfig.VERSION_CODE;
    public static final String DEFAULT_SERVER_URL = BuildConfig.DEFAULT_SERVER_URL;
    public static final String ENV_NAME = BuildConfig.ENV_NAME;
    public static final String ENV_LABEL = BuildConfig.ENV_LABEL;
    public static final String CLOUD_BASELINE_VERSION = BuildConfig.CLOUD_BASELINE_VERSION;
    public static final String ENGINE_LABEL = "GeckoView 128 ESR (独立现代内核)";

    private static final String PREF_NAME = "yuzu_room_terminal_shell";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_CUSTOM_URL_SET = "custom_url_set";
    private static final String KEY_LAST_ENV = "last_build_env";
    private static final String KEY_FHD_ENHANCE = "fhd_enhance";
    private static final String KEY_TEXT_ZOOM = "text_zoom";
    private static final String KEY_AUTO_BOOT = "auto_boot";
    private static final String KEY_AUTO_SYNC_CLOUD = "auto_sync_cloud";
    private static final String KEY_CLOUD_VERSION = "cloud_version";
    private static final String KEY_CLOUD_COMMIT = "cloud_commit";
    private static final String KEY_CLOUD_CLIENT = "cloud_client";

    private final SharedPreferences prefs;

    public TerminalConfig(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String lastEnv = prefs.getString(KEY_LAST_ENV, "");
        if (!ENV_NAME.equals(lastEnv)) {
            prefs.edit()
                    .putString(KEY_LAST_ENV, ENV_NAME)
                    .putString(KEY_SERVER_URL, DEFAULT_SERVER_URL)
                    .putBoolean(KEY_CUSTOM_URL_SET, false)
                    .apply();
        }
    }

    public String getServerUrl() {
        if (!prefs.getBoolean(KEY_CUSTOM_URL_SET, false)) {
            return DEFAULT_SERVER_URL;
        }
        String url = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL);
        if (url == null || url.trim().isEmpty()) {
            return DEFAULT_SERVER_URL;
        }
        return url.trim();
    }

    public void setServerUrl(String url) {
        String clean = (url == null || url.trim().isEmpty()) ? DEFAULT_SERVER_URL : url.trim();
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            clean = "https://" + clean;
        }
        boolean isCustom = !clean.equals(DEFAULT_SERVER_URL);
        prefs.edit()
                .putString(KEY_SERVER_URL, clean)
                .putBoolean(KEY_CUSTOM_URL_SET, isCustom)
                .apply();
    }

    public void resetServerUrl() {
        prefs.edit()
                .putString(KEY_SERVER_URL, DEFAULT_SERVER_URL)
                .putBoolean(KEY_CUSTOM_URL_SET, false)
                .apply();
    }

    public boolean isFhdEnhanceEnabled() {
        return prefs.getBoolean(KEY_FHD_ENHANCE, true);
    }

    public void setFhdEnhanceEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_FHD_ENHANCE, enabled).apply();
    }

    /** 0 表示 1080p 自动适配；70–150 表示手动字号缩放百分比 */
    public int getTextZoom() {
        int z = prefs.getInt(KEY_TEXT_ZOOM, 0);
        if (z == 0) {
            return 0;
        }
        return Math.max(70, Math.min(150, z));
    }

    public void setTextZoom(int zoom) {
        int clean = (zoom <= 0) ? 0 : Math.max(70, Math.min(150, zoom));
        prefs.edit().putInt(KEY_TEXT_ZOOM, clean).apply();
    }

    public boolean isAutoBootEnabled() {
        return prefs.getBoolean(KEY_AUTO_BOOT, true);
    }

    public void setAutoBootEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_AUTO_BOOT, enabled).apply();
    }

    public boolean isAutoSyncCloudEnabled() {
        return prefs.getBoolean(KEY_AUTO_SYNC_CLOUD, true);
    }

    public void setAutoSyncCloudEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_AUTO_SYNC_CLOUD, enabled).apply();
    }

    public String getLastCloudVersion() {
        return prefs.getString(KEY_CLOUD_VERSION, "");
    }

    public String getLastCloudCommit() {
        return prefs.getString(KEY_CLOUD_COMMIT, "");
    }

    public String getLastCloudClient() {
        return prefs.getString(KEY_CLOUD_CLIENT, "");
    }

    public void saveCloudBuild(String version, String commit, String client) {
        prefs.edit()
                .putString(KEY_CLOUD_VERSION, version == null ? "" : version)
                .putString(KEY_CLOUD_COMMIT, commit == null ? "" : commit)
                .putString(KEY_CLOUD_CLIENT, client == null ? "" : client)
                .apply();
    }
}
