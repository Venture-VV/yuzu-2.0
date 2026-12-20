package com.yuzu.store;

/**
 * 在普通 JVM 上核对外壳的两条规矩：开页面前核对实例（InstanceGate），以及自动更新的说明校验与失败停手（UpdatePolicy）。
 */
public final class GateCheck {
    private GateCheck() {
    }

    private static int failed = 0;

    private static void check(boolean ok, String what) {
        System.out.println((ok ? "✓ " : "✗ ") + what);
        if (!ok) failed++;
    }

    public static void main(String[] args) {
        // ── 实例核对 ──
        check(InstanceGate.onStart("", "") == InstanceGate.Action.SETUP, "第一次打开（没有地址）：先设置，不开页面");
        check(InstanceGate.onStart("https://store.example", "") == InstanceGate.Action.SETUP, "打包写了默认地址但没人确认过实例：先设置，不开页面");
        check(InstanceGate.onStart("https://store.example", "  ") == InstanceGate.Action.SETUP, "实例是空白：当没核对过");
        check(InstanceGate.onStart("https://store.example", "prod") == InstanceGate.Action.VERIFY, "核对过：先读 /api/ping 再开页面");
        check(InstanceGate.afterProbe("prod", "prod", false) == InstanceGate.Action.OPEN, "实例对得上：开页面");
        check(InstanceGate.afterProbe("prod", "test", false) == InstanceGate.Action.BLOCK, "正式服换成了测试服：挡住");
        check(InstanceGate.afterProbe("test", "prod", false) == InstanceGate.Action.BLOCK, "测试服换成了正式服：同样挡住");
        check(InstanceGate.afterProbe("prod", "Prod", false) == InstanceGate.Action.BLOCK, "大小写不同也算不同实例");
        check(InstanceGate.afterProbe("prod", null, false) == InstanceGate.Action.OPEN, "连不上：照常开页面（页面自己显示断网）");
        check(InstanceGate.afterProbe("", "prod", false) == InstanceGate.Action.SETUP, "没核对过就读到了：仍要人确认");
        check(InstanceGate.afterProbe("prod", null, true) == InstanceGate.Action.KEEP_BLOCKED, "已因实例不对挡住、这次没读到（超时、HTTP 错、不是 JSON）：继续挡着，不放开");
        check(InstanceGate.afterProbe("prod", "test", true) == InstanceGate.Action.BLOCK, "已挡住、读到的还是不对：继续挡");
        check(InstanceGate.afterProbe("prod", "prod", true) == InstanceGate.Action.OPEN, "已挡住、读到的对上了：放开");
        check(InstanceGate.afterProbe("", null, true) == InstanceGate.Action.SETUP, "已挡住、人清了实例重新设置：去设置");
        check(InstanceGate.nextProbeDelay(null) == InstanceGate.RETRY_OFFLINE_MS && InstanceGate.RETRY_OFFLINE_MS <= 60_000L, "连不上：1 分钟内再核对");
        check(InstanceGate.nextProbeDelay("prod") == InstanceGate.PROBE_EVERY_MS, "对得上：5 分钟后再核对");

        // ── 自动更新 ──
        String sha = "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12";
        String pkg = "com.yuzu.store";
        check(UpdatePolicy.rejectReason(pkg, pkg, 100100, 100000, "yuzu-store-1.0.1-arm64-v8a.apk", sha) == null, "更高版本、文件名与校验值正常：下载");
        check("latest".equals(UpdatePolicy.rejectReason(pkg, pkg, 100000, 100000, "yuzu-store-1.0.0-arm64-v8a.apk", sha)), "同一版本：已是最新");
        check("latest".equals(UpdatePolicy.rejectReason(pkg, pkg, 99000, 100000, "yuzu-store-0.9.9-arm64-v8a.apk", sha)), "说明退回旧版本：不降级");
        check(UpdatePolicy.rejectReason(pkg, "com.evil.app", 200000, 100000, "x.apk", sha) != null, "包名不对：不装");
        check(UpdatePolicy.rejectReason(pkg, null, 200000, 100000, "x.apk", sha) != null, "没写包名：不装");
        check(UpdatePolicy.fileReason("../../evil.apk", sha) != null, "文件名带路径：不装");
        check(UpdatePolicy.fileReason("https://evil.example/x.apk", sha) != null, "文件名是外部网址：不装");
        check(UpdatePolicy.fileReason(".hidden.apk", sha) != null, "文件名以点开头：不装");
        check(UpdatePolicy.fileReason("yuzu-store.zip", sha) != null, "不是 .apk：不装");
        check(UpdatePolicy.fileReason("yuzu-store.apk", "1234") != null, "校验值不是 64 位十六进制：不装");
        check(UpdatePolicy.fileReason("yuzu-store.apk", sha.toUpperCase()) == null, "校验值大写也认");
        check(UpdatePolicy.keepStaged(100100, 100100, null), "下好的版本说明里还在发：留着等空闲装");
        check(!UpdatePolicy.keepStaged(100100, 100000, "latest"), "说明退回到已装的版本（撤回新版）：丢掉下好的包，不装");
        check(!UpdatePolicy.keepStaged(100100, 99000, "latest"), "说明退回到更旧的版本：同样丢掉");
        check(!UpdatePolicy.keepStaged(100100, 100200, null), "说明换成了更新的版本：旧的下好的包丢掉，重下");
        check(!UpdatePolicy.keepStaged(100100, 100100, "更新说明里的校验值不对，不装"), "同一版本但说明有问题：丢掉");
        check(!UpdatePolicy.keepStaged(0, 0, null), "没有下好的包：没什么可留");
        check(UpdatePolicy.mayAutoInstall(100100, -1, 0), "没失败过：自动装");
        check(UpdatePolicy.mayAutoInstall(100100, 100100, UpdatePolicy.MAX_AUTO_FAILURES - 1), "失败次数没到上限：再试");
        check(!UpdatePolicy.mayAutoInstall(100100, 100100, UpdatePolicy.MAX_AUTO_FAILURES), "同一版本失败到上限：停手，等人点「立即安装」");
        check(UpdatePolicy.mayAutoInstall(100200, 100100, 99), "出了更新的版本：重新数");
        check(UpdatePolicy.failuresAfter(100100, 100100, 2) == 3 && UpdatePolicy.failuresAfter(100200, 100100, 2) == 1, "失败计数：同版本累加、换版本从 1 数");

        System.out.println(failed == 0 ? "实例核对与更新规则核对通过" : failed + " 项不对");
        if (failed > 0) System.exit(1);
    }
}
