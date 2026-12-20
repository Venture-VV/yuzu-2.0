package com.yuzu.store;

import java.util.Locale;

/**
 * 外壳自动更新的判断（ShellUpdater 用；不依赖 Android 类，test/GateCheck.java 在普通 JVM 上测）：
 * 更新说明（/apps/android/latest.json）能不能用、同一个新版装失败几次后停手。
 */
final class UpdatePolicy {
    /** 同一个版本自动装失败这么多次就不再自己装（每次都要重新下载几十 MB），等人在设置里点「立即安装」 */
    static final int MAX_AUTO_FAILURES = 3;

    private UpdatePolicy() {
    }

    /**
     * 更新说明里的一个安装包能不能下载：包名对、版本比装着的高、文件名只有安全字符、校验值是 64 位十六进制。
     * 返回 null = 可以；"latest" = 已是最新；其余是不装的原因。
     */
    static String rejectReason(String ownPackage, String pkg, long version, long installed, String file, String sha256) {
        String why = versionReason(ownPackage, pkg, version, installed);
        return why != null ? why : fileReason(file, sha256);
    }

    /** 包名与版本：null = 是更高的版本；"latest" = 已是最新 */
    static String versionReason(String ownPackage, String pkg, long version, long installed) {
        if (ownPackage == null || !ownPackage.equals(pkg)) return "更新说明的包名不对，不装";
        if (version <= installed) return "latest";
        return null;
    }

    /** 安装包的文件名（只在 /apps/android/ 下、不带路径）与 SHA-256 */
    static String fileReason(String file, String sha256) {
        if (file == null || !file.matches("[A-Za-z0-9._-]{1,120}\\.apk") || file.startsWith(".")) return "更新说明里的文件名不对，不装";
        if (sha256 == null || !sha256.toLowerCase(Locale.ROOT).matches("[0-9a-f]{64}")) return "更新说明里的校验值不对，不装";
        return null;
    }

    /**
     * 已下载、等着装的版本还留不留（Codex #902 P1）：刚读到的更新说明还在发这个版本、而且说明本身没问题才留；
     * 说明退回了旧版、换了版本、包名或文件不对，都说明这一版被撤了或换了，下好的包丢掉、不装。
     * offeredVersion：说明里的 versionCode；rejectWhy：versionReason / fileReason 的结果（null = 没问题）。
     */
    static boolean keepStaged(long stagedVersion, long offeredVersion, String rejectWhy) {
        return stagedVersion > 0 && stagedVersion == offeredVersion && rejectWhy == null;
    }

    /** 这个版本还能不能自动装（之前失败的次数没到上限） */
    static boolean mayAutoInstall(long version, long failedVersion, int failedCount) {
        return version != failedVersion || failedCount < MAX_AUTO_FAILURES;
    }

    /** 记一次失败后的次数：换了版本从 1 数起 */
    static int failuresAfter(long version, long failedVersion, int failedCount) {
        return version == failedVersion ? failedCount + 1 : 1;
    }
}
