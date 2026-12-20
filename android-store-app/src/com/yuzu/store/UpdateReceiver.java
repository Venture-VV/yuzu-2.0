package com.yuzu.store;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * 安装新版的结果（只收自己发的）：要人点「安装」时弹系统确认（Android 11 及以下、第一次自更新）；外壳在后台时系统不让弹，
 * 留给 MainActivity 回到前台时弹。没装上记下次数与原因（ShellUpdater.installFailed），旧版照常用。
 */
public final class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, Integer.MIN_VALUE);
        ShellUpdater updater = ShellUpdater.get(context);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) return;
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ShellUpdater.pendingConfirm = confirm;
            Activity front = MainActivity.foreground;
            if (front != null) front.runOnUiThread(() -> MainActivity.showPendingConfirm(front));
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            updater.installFailed("没装上（" + status + (msg == null ? "" : "：" + msg) + "）");
        }
    }
}
