package com.yuzu.roomterminal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;

import java.util.HashMap;

/**
 * USB 读卡器管理器（Android 11）：
 * 1. 通过 UsbManager 实时检测外接 USB 读卡器插拔与型号（如普瑞迪 RC300 / HID 免驱读卡器）。
 * 2. 在 Activity.dispatchKeyEvent 层拦截外接 USB HID 读卡器的毫秒级高速刷卡流，
 *    无需提前点击网页输入框，同时避免干扰人工慢速打字。
 */
public class UsbCardReader {

    public interface Listener {
        void onCardRead(String uid, String deviceName);
        void onStatusChanged(boolean connected, String deviceName);
    }

    /** 硬件读卡器相邻字符最大间隔（毫秒）；人类键盘敲击一般 > 90ms */
    private static final long MAX_CHAR_GAP_MS = 120L;
    private static final int MIN_CARD_LEN = 4;

    private final Context context;
    private final Listener listener;
    private final UsbManager usbManager;
    private final StringBuilder buffer = new StringBuilder(32);

    private long lastKeyTimeMs = 0L;
    private String lastKeyDeviceName = "USB 读卡器";
    private String lastReadUid = "";
    private boolean registered = false;
    private boolean paused = false;
    private boolean usbConnected = false;
    private String connectedDeviceName = "";

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            String action = intent.getAction();
            if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)
                    || UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                refreshUsbDevices();
            }
        }
    };

    public UsbCardReader(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        this.usbManager = (UsbManager) this.context.getSystemService(Context.USB_SERVICE);
    }

    public void setPaused(boolean paused) {
        this.paused = paused;
        if (paused) {
            buffer.setLength(0);
            lastKeyTimeMs = 0L;
        }
    }

    public void start() {
        if (!registered) {
            IntentFilter filter = new IntentFilter();
            filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
            filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
            context.registerReceiver(usbReceiver, filter);
            registered = true;
        }
        refreshUsbDevices();
    }

    public void stop() {
        if (registered) {
            try {
                context.unregisterReceiver(usbReceiver);
            } catch (IllegalArgumentException ignored) {
            }
            registered = false;
        }
    }

    public boolean isConnected() {
        return usbConnected;
    }

    public String getDeviceName() {
        return connectedDeviceName;
    }

    public String getLastReadUid() {
        return lastReadUid;
    }

    public void refreshUsbDevices() {
        boolean found = false;
        String name = "";
        if (usbManager != null) {
            HashMap<String, UsbDevice> devices = usbManager.getDeviceList();
            if (devices != null) {
                for (UsbDevice d : devices.values()) {
                    if (d.getDeviceClass() == UsbConstants.USB_CLASS_HUB) {
                        continue;
                    }
                    found = true;
                    String prod = d.getProductName();
                    if (prod != null && !prod.trim().isEmpty()) {
                        name = prod.trim();
                    } else {
                        name = String.format("USB-%04X:%04X", d.getVendorId(), d.getProductId());
                    }
                    break;
                }
            }
        }
        usbConnected = found;
        connectedDeviceName = name;
        if (listener != null) {
            listener.onStatusChanged(usbConnected, connectedDeviceName);
        }
    }

    public boolean handleKeyEvent(KeyEvent event) {
        if (paused || event == null) {
            return false;
        }
        int deviceId = event.getDeviceId();
        InputDevice device = event.getDevice();
        // 仅捕获外接物理硬件设备，绝不干扰屏幕软键盘
        if (deviceId <= 0 || device == null || device.isVirtual()) {
            return false;
        }
        int keyCode = event.getKeyCode();
        if (keyCode == KeyEvent.KEYCODE_BACK
                || keyCode == KeyEvent.KEYCODE_HOME
                || keyCode == KeyEvent.KEYCODE_MENU
                || keyCode == KeyEvent.KEYCODE_VOLUME_UP
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_POWER) {
            return false;
        }

        if (event.getAction() != KeyEvent.ACTION_DOWN) {
            return false;
        }

        long now = SystemClock.uptimeMillis();
        if (lastKeyTimeMs > 0 && (now - lastKeyTimeMs) > MAX_CHAR_GAP_MS) {
            buffer.setLength(0);
        }

        if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
            if (buffer.length() >= MIN_CARD_LEN) {
                String uid = buffer.toString().trim();
                buffer.setLength(0);
                lastKeyTimeMs = 0L;
                lastReadUid = uid;
                String devName = connectedDeviceName.isEmpty() ? lastKeyDeviceName : connectedDeviceName;
                if (listener != null) {
                    listener.onCardRead(uid, devName);
                }
                return true;
            }
            buffer.setLength(0);
            lastKeyTimeMs = 0L;
            return false;
        }

        int unicode = event.getUnicodeChar();
        if (unicode > 0) {
            char ch = (char) unicode;
            if ((ch >= '0' && ch <= '9')
                    || (ch >= 'a' && ch <= 'z')
                    || (ch >= 'A' && ch <= 'Z')
                    || ch == ':' || ch == '-' || ch == '_') {
                boolean isBurst = (lastKeyTimeMs > 0 && (now - lastKeyTimeMs) <= MAX_CHAR_GAP_MS);
                buffer.append(ch);
                lastKeyTimeMs = now;
                String n = device.getName();
                if (n != null && !n.trim().isEmpty()) {
                    lastKeyDeviceName = n.trim();
                }
                // 高速连续刷卡第 2 位起拦截，防止向当前焦点输入框双写
                return isBurst && buffer.length() >= 2;
            }
        }
        return false;
    }
}
