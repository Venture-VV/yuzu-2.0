package com.yuzu.store;

/**
 * 打开门店页面前核对「这台设备连的是哪套实例」（AGENTS.md「每套实例核对 YUZU_INSTANCE…标识错误须阻断」）。不依赖 Android 类，
 * test/GateCheck.java 在普通 JVM 上测。
 *
 * · 还没核对过（第一次打开，或打包时写了默认地址但没人确认过）：先填地址、读 /api/ping、人确认，之前不开页面、不开桥、不查更新；
 * · 核对过：每次打开先读 /api/ping，对得上才开页面；回的实例不一样就挡住（页面关掉、读卡不再发给页面），要人到设置里重新核对；
 * · 连不上（断网、服务器没起）：照常开页面（页面自己显示断网），1 分钟后再核对，联网后对不上照样挡住；
 * · 已经因为实例对不上挡住了：连不上时**继续挡着**（Codex #902 P1：读 /api/ping 失败不能当成「对上了」把错的实例放出来），
 *   要等读到的实例对上、或人在设置里重新核对。挡住这件事记在本机（StoreConfig.mismatchInstance），外壳重开、断网时也不放开。
 */
final class InstanceGate {
    enum Action {
        /** 显示「设置门店系统地址」，不开页面 */
        SETUP,
        /** 先读 /api/ping，读到之前不开页面 */
        VERIFY,
        /** 开页面 */
        OPEN,
        /** 挡住：实例对不上 */
        BLOCK,
        /** 之前已经挡住，这次没读到：继续挡着 */
        KEEP_BLOCKED
    }

    /** 连不上时多久再核对一次 */
    static final long RETRY_OFFLINE_MS = 60_000L;
    /** 对得上以后多久再核对一次 */
    static final long PROBE_EVERY_MS = 5 * 60_000L;

    private InstanceGate() {
    }

    static Action onStart(String origin, String expectedInstance) {
        if (isBlank(origin) || isBlank(expectedInstance)) return Action.SETUP;
        return Action.VERIFY;
    }

    /** pingInstance 为 null 表示没读到（连不上、不是 JSON、没有实例标识）；blocked：之前已因实例对不上挡住 */
    static Action afterProbe(String expectedInstance, String pingInstance, boolean blocked) {
        if (isBlank(expectedInstance)) return Action.SETUP;
        if (pingInstance == null) return blocked ? Action.KEEP_BLOCKED : Action.OPEN;
        return expectedInstance.equals(pingInstance) ? Action.OPEN : Action.BLOCK;
    }

    /** 下次核对前等多久 */
    static long nextProbeDelay(String pingInstance) {
        return pingInstance == null ? RETRY_OFFLINE_MS : PROBE_EVERY_MS;
    }

    private static boolean isBlank(String s) {
        return s == null || s.trim().isEmpty();
    }
}
