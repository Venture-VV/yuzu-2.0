package com.yuzu.roomterminal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;

/**
 * USB 读卡器管理器（Android 11 全链路防崩溃加固版 · v2.0.0）：
 * 1. 通过 UsbManager 静默检测外接 USB 读卡器插拔、产品名与协议类型（HID / CDC 串口 / CCID / 厂商自定义），
 *    所有系统调用均有异常保护，绝不因定制 Android 11 固件限制 USB 访问而导致启动闪退；
 * 2. 在 Activity.dispatchKeyEvent 层拦截外接 USB HID 免驱读卡器的毫秒级高速刷卡流
 *    （已实机验证匹配 Sycreader SYC ID&IC USB Reader [FFFF:0035] 等标准 HID 键盘口读卡器），
 *    同时兼容「带回车后缀」与「无回车后缀（180ms 静默自动提交）」两种硬件配置，不干扰屏幕软键盘。
 */
public class UsbCardReader {

    public interface Listener {
        void onCardRead(String uid, String deviceName);
        void onStatusChanged(boolean connected, String deviceName);
    }

    /** 硬件读卡器相邻字符最大间隔（毫秒）；人类键盘敲击一般 > 90ms */
    private static final long MAX_CHAR_GAP_MS = 120L;
    /** 无回车后缀读卡器：连续高速输入结束后 180ms 自动提交卡号 */
    private static final long NO_ENTER_FLUSH_MS = 180L;
    private static final int MIN_CARD_LEN = 4;
    private static final int MIN_NO_ENTER_LEN = 6;

    private final Context context;
    private final Listener listener;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private UsbManager usbManager;
    private final StringBuilder buffer = new StringBuilder(32);

    private long lastKeyTimeMs = 0L;
    private boolean sawHardwareBurst = false;
    private String lastKeyDeviceName = "USB 读卡器";
    private String lastReadUid = "";
    private boolean registered = false;
    private boolean paused = false;
    private boolean usbConnected = false;
    private String connectedDeviceName = "";
    private String detailedUsbSummary = "未检测到外接 USB 设备（HID 键盘口读卡器插入即自动生效）";

    private final Runnable noEnterFlushTask = () -> {
        if (paused) {
            resetBuffer();
            return;
        }
        if (sawHardwareBurst && buffer.length() >= MIN_NO_ENTER_LEN) {
            emitBufferedCard();
        } else {
            resetBuffer();
        }
    };

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (intent == null) {
                return;
            }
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
        try {
            this.usbManager = (UsbManager) this.context.getSystemService(Context.USB_SERVICE);
        } catch (Throwable ignored) {
            this.usbManager = null;
        }
    }

    private void resetBuffer() {
        mainHandler.removeCallbacks(noEnterFlushTask);
        buffer.setLength(0);
        lastKeyTimeMs = 0L;
        sawHardwareBurst = false;
    }

    private void emitBufferedCard() {
        mainHandler.removeCallbacks(noEnterFlushTask);
        String uid = buffer.toString().trim();
        buffer.setLength(0);
        lastKeyTimeMs = 0L;
        sawHardwareBurst = false;
        if (uid.length() < MIN_CARD_LEN) {
            return;
        }
        lastReadUid = uid;
        String devName = connectedDeviceName.isEmpty() ? lastKeyDeviceName : connectedDeviceName;
        if (listener != null) {
            listener.onCardRead(uid, devName);
        }
    }

    public void setPaused(boolean paused) {
        this.paused = paused;
        if (paused) {
            resetBuffer();
        }
    }

    public void start() {
        if (!registered) {
            try {
                IntentFilter filter = new IntentFilter();
                filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
                filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
                context.registerReceiver(usbReceiver, filter);
                registered = true;
            } catch (Throwable ignored) {
                registered = false;
            }
        }
        refreshUsbDevices();
    }

    public void stop() {
        resetBuffer();
        if (registered) {
            try {
                context.unregisterReceiver(usbReceiver);
            } catch (Throwable ignored) {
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

    public String getDetailedUsbSummary() {
        return detailedUsbSummary;
    }

    private static String describeUsbProtocol(UsbDevice d) {
        int cls = d.getDeviceClass();
        if (cls == UsbConstants.USB_CLASS_PER_INTERFACE && d.getInterfaceCount() > 0) {
            UsbInterface intf = d.getInterface(0);
            if (intf != null) {
                cls = intf.getInterfaceClass();
            }
        }
        switch (cls) {
            case UsbConstants.USB_CLASS_HID:
                return "HID(免驱键盘/读卡器)";
            case UsbConstants.USB_CLASS_COMM:
            case UsbConstants.USB_CLASS_CDC_DATA:
                return "CDC串口";
            case 11:
                return "CCID智能卡";
            case UsbConstants.USB_CLASS_VENDOR_SPEC:
                return "厂商自定义";
            default:
                return "Class-" + cls;
        }
    }

    public void refreshUsbDevices() {
        boolean found = false;
        String firstName = "";
        List<String> lines = new ArrayList<>();
        try {
            if (usbManager != null) {
                HashMap<String, UsbDevice> devices = usbManager.getDeviceList();
                if (devices != null) {
                    for (UsbDevice d : devices.values()) {
                        if (d == null || d.getDeviceClass() == UsbConstants.USB_CLASS_HUB) {
                            continue;
                        }
                        String label = "";
                        try {
                            String prod = d.getProductName();
                            if (prod != null && !prod.trim().isEmpty()) {
                                label = prod.trim();
                            }
                        } catch (Throwable ignored) {
                        }
                        String vidPid = String.format(Locale.US, "%04X:%04X", d.getVendorId(), d.getProductId());
                        if (label.isEmpty()) {
                            label = "USB-" + vidPid;
                        }
                        if (!found) {
                            found = true;
                            firstName = label;
                        }
                        lines.add(label + " [" + vidPid + " · " + describeUsbProtocol(d) + "]");
                    }
                }
            }
        } catch (Throwable ignored) {
            // 部分定制 Android 11 ROM 可能限制 USB 枚举：静默降级为纯 HID 键盘流监听，绝不闪退
        }

        usbConnected = found;
        connectedDeviceName = firstName;
        if (lines.isEmpty()) {
            detailedUsbSummary = "未检测到外接 USB 设备（HID 键盘口读卡器插入即自动生效）";
        } else {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < lines.size(); i++) {
                if (i > 0) sb.append("；");
                sb.append(lines.get(i));
            }
            detailedUsbSummary = sb.toString();
        }
        if (listener != null) {
            listener.onStatusChanged(usbConnected, connectedDeviceName);
        }
    }

    public boolean handleKeyEvent(KeyEvent event) {
        if (paused || event == null) {
            return false;
        }
        try {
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
                resetBuffer();
            }

            if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
                if (buffer.length() >= MIN_CARD_LEN) {
                    emitBufferedCard();
                    return true;
                }
                resetBuffer();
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
                    if (isBurst) {
                        sawHardwareBurst = true;
                    }
                    buffer.append(ch);
                    lastKeyTimeMs = now;
                    String n = device.getName();
                    if (n != null && !n.trim().isEmpty()) {
                        lastKeyDeviceName = n.trim();
                    }
                    mainHandler.removeCallbacks(noEnterFlushTask);
                    if (sawHardwareBurst && buffer.length() >= MIN_NO_ENTER_LEN) {
                        mainHandler.postDelayed(noEnterFlushTask, NO_ENTER_FLUSH_MS);
                    }
                    // 高速连续刷卡第 2 位起拦截，防止向当前焦点输入框双写
                    return isBurst && buffer.length() >= 2;
                }
            }
        } catch (Throwable ignored) {
            return false;
        }
        return false;
    }
}
