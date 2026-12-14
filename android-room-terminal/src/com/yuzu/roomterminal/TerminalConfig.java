package com.yuzu.roomterminal;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * 终端外壳持久化配置（SharedPreferences）
 * 支持正式服（prod）与演示服（demo）渠道自动切换，避免覆盖安装时残留旧环境地址。
 */
public final class TerminalConfig {
    public static final String SHELL_VERSION_NAME = BuildConfig.VERSION_NAME;
    public static final int SHELL_VERSION_CODE = BuildConfig.VERSION_CODE;
    public static final String DEFAULT_SERVER_URL = BuildConfig.DEFAULT_SERVER_URL;
    public static final String ENV_NAME = BuildConfig.ENV_NAME;
    public static final String ENV_LABEL = BuildConfig.ENV_LABEL;

    private static final String PREF_NAME = "yuzu_room_terminal_shell";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_CUSTOM_URL_SET = "custom_url_set";
    private static final String KEY_LAST_ENV = "last_build_env";
    private static final String KEY_FHD_ENHANCE = "fhd_enhance";
    private static final String KEY_TEXT_ZOOM = "text_zoom";
    private static final String KEY_AUTO_BOOT = "auto_boot";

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

    public int getTextZoom() {
        int z = prefs.getInt(KEY_TEXT_ZOOM, 100);
        return Math.max(80, Math.min(150, z));
    }

    public void setTextZoom(int zoom) {
        prefs.edit().putInt(KEY_TEXT_ZOOM, Math.max(80, Math.min(150, zoom))).apply();
    }

    public boolean isAutoBootEnabled() {
        return prefs.getBoolean(KEY_AUTO_BOOT, true);
    }

    public void setAutoBootEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_AUTO_BOOT, enabled).apply();
    }
}
