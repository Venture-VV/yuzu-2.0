package com.yuzu.roomterminal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 安卓 11 包房面板通电开机后自动拉起终端应用
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            return;
        }
        TerminalConfig cfg = new TerminalConfig(context);
        if (!cfg.isAutoBootEnabled()) {
            return;
        }
        Intent launch = new Intent(context, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            context.startActivity(launch);
        } catch (Throwable ignored) {
        }
    }
}
