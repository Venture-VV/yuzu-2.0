package com.yuzu.roomterminal;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

/**
 * 安卓 11 包房面板开机自启广播接收器：
 * - 首选官方商用面板方案：在系统「默认主屏幕应用（HOME）」中选中「柚子包房终端」，系统通电直接进终端，不受后台启动限制。
 * - 次选方案（已授予「显示在其他应用上层」SYSTEM_ALERT_WINDOW 权限，属 Android 官方后台启动 Activity 豁免条件）：
 *   收到 BOOT_COMPLETED 后直接拉起 MainActivity。
 * - 若两项均未配置：不静默撞墙，改为发送高优先级启动通知，点击即可立即进入终端。
 */
public class BootReceiver extends BroadcastReceiver {

    private static final String CHANNEL_ID = "yuzu_terminal_boot";
    private static final int NOTIFY_ID = 1001;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            return;
        }
        try {
            TerminalConfig cfg = new TerminalConfig(context);
            if (!cfg.isAutoBootEnabled()) {
                return;
            }

            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

            boolean canBackgroundLaunch = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                    || Settings.canDrawOverlays(context);

            if (canBackgroundLaunch) {
                try {
                    context.startActivity(launch);
                    return;
                } catch (Throwable ignored) {
                    // 失败则降级到通知入口
                }
            }

            postLaunchNotification(context, launch);
        } catch (Throwable ignored) {
            // 开机广播兜底，防止异常触发系统异常弹窗
        }
    }

    private void postLaunchNotification(Context context, Intent launchIntent) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "包房终端开机启动",
                    NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("面板开机后提醒或快速进入柚子包房终端");
            nm.createNotificationChannel(ch);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(context, 0, launchIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context);

        Notification notification = builder
                .setSmallIcon(R.drawable.ic_stat_yuzu)
                .setContentTitle("柚子包房终端已就绪")
                .setContentText("点击打开包房终端（可在外壳设置中配置开机直进）")
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();

        nm.notify(NOTIFY_ID, notification);
    }
}
