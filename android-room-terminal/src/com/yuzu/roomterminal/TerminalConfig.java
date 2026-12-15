package com.yuzu.roomterminal;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * 终端外壳持久化配置（SharedPreferences）
 * - 支持正式服（prod）与演示服（demo）渠道自动切换，避免覆盖安装时残留旧环境地址；
 * - 记录云端已同步的 version/commit，云端发版后自动清缓存热同步至最新版本（不丢登录 Cookie）；
 * - 支持 1920×1080 按物理密度自动缩放（textZoom=0）或人工指定 70%–150%。
 */
public final class TerminalConfig {
    public static final String SHELL_VERSION_NAME = BuildConfig.VERSION_NAME;
    public static final int SHELL_VERSION_CODE = BuildConfig.VERSION_CODE;
    public static final String DEFAULT_SERVER_URL = BuildConfig.DEFAULT_SERVER_URL;
    public static final String ENV_NAME = BuildConfig.ENV_NAME;
    public static final String ENV_LABEL = BuildConfig.ENV_LABEL;
    public static final String CLOUD_BASELINE_VERSION = BuildConfig.CLOUD_BASELINE_VERSION;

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

    private final SharedPreferences prefs;

    public TerminalConfig(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        // 若安装包从演示版升级为正式版（或切换了构建渠道），自动切换为新渠道默认地址，防止误连旧环境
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

    /** 0 表示自动按 1920×1080 面板物理密度适配；70–150 表示手动百分比 */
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

    public void saveCloudBuild(String version, String commit) {
        prefs.edit()
                .putString(KEY_CLOUD_VERSION, version == null ? "" : version)
                .putString(KEY_CLOUD_COMMIT, commit == null ? "" : commit)
                .apply();
    }
}
