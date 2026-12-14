# 柚子 · 包房技师终端 Android 11 WebView 外壳（Shell v1.0.1）

- **包名**：`com.yuzu.roomterminal`
- **外壳版本**：`1.0.1`（`versionCode: 101`，独立于主仓库业务版本，仅硬件/系统层调整时递增）
- **目标设备**：Android 11（API 30，`minSdk=24`）· `1920×1080` 横屏智能面板 + 外接 USB 读卡器
- **默认直连地址**：
  - 正式服构建（`prod`，默认）：`https://sys.yuzusystem.xyz/room-terminal`（关闭 WebView 远程调试）
  - 演示服构建（`demo`）：`https://demo.yuzusystem.xyz/room-terminal`（开启 WebView 远程调试）

## 核心能力
1. **云端热同步 + 持久登录态**：默认加载云端/门店地址，遵循服务端 `Cache-Control: no-cache`；开启 `CookieManager` 持久化，设备账号登录一次后断电重启免重登；WebView 仅放行当前配置服务器同源导航，关闭 `allowBackup` 保护登录会话。
2. **Android 11 沉浸式常亮横屏 + 1920×1080 大屏增强**：强制横屏 `sensorLandscape`、隐藏系统状态栏与导航栏、屏幕常亮；大屏下自动放大倒计时与底部触控按钮（可在外壳设置里开关）。
3. **Android 11 官方合规开机直进（二选一）**：
   - **推荐（默认主屏幕 / Kiosk 模式）**：`MainActivity` 已声明 `HOME` + `DEFAULT` Launcher，在面板「系统设置 → 默认应用 → 主屏幕应用」选择「柚子包房终端」（或在外壳设置弹窗点「设为默认主屏幕」），通电开机 100% 直接进入终端，不受 Android 10/11 后台启动限制。
   - **兼容方案（上层显示豁免）**：在外壳设置弹窗点「授予开机拉起权限」（`SYSTEM_ALERT_WINDOW`），`BootReceiver` 收到 `BOOT_COMPLETED` 后即可合法拉起终端；未授权时发送高优先级通知提醒一键打开。
4. **USB 读卡器双保险接入**：监听 `UsbManager` 插拔、`configChanges` 防止插拔重载页面；原生 `dispatchKeyEvent` 拦截外接 USB HID 读卡器高速刷卡流，无需点击输入框即可自动填入云端 `#rt-badge` / `#rt-tag` 并触发「认技师」。
5. **Android 11 原生中文语音播报**：清单已按 API 30 规范声明 `<queries>` `TTS_SERVICE` 引擎可见性；仅当原生 `TextToSpeech` 就绪时接管 `window.speechSynthesis`，未就绪自动回退浏览器朗读，不静默丢失播报。
6. **隐蔽管理员外壳设置 & 断网自愈**：在屏幕**左上角区域 2.5 秒内连续轻点 5 下**（或按菜单键）即可呼出设置弹窗；断网时展示本地离线重连页（仅通过原生桥按可信配置重连，每 5 秒自动重试）。

## 重新编译打包

```bash
bash android-room-terminal/build-apk.sh
```

> 签名密钥默认保存在本机 `~/.android-dev-tools/keys/yuzu-terminal-release.jks`（不进入 Git，符合 `AGENTS.md` 安全红线）。
