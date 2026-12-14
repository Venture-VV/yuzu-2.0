# 柚子 · 包房技师终端 Android 11 WebView 外壳（Shell v1.0.1）

- **包名**：`com.yuzu.roomterminal`
- **外壳版本**：`1.0.1`（`versionCode: 101`，独立于主仓库业务版本，仅硬件/系统层调整时递增）
- **目标设备**：Android 11（API 30，`minSdk=24`）· `1920×1080` 横屏智能面板 + 外接 USB 读卡器
- **默认直连地址**：
  - 正式服构建（`prod`，默认）：`https://sys.yuzusystem.xyz/room-terminal`（关闭 WebView 远程调试）
  - 演示服构建（`demo`）：`https://demo.yuzusystem.xyz/room-terminal`（开启 WebView 远程调试）

## 核心能力
1. **云端热同步 + 持久登录态**：默认加载云端/门店地址，遵循服务端 `Cache-Control: no-cache`；开启 `CookieManager` 持久化，设备账号登录一次后断电重启免重登。
2. **Android 11 沉浸式常亮横屏 + 1920×1080 大屏增强**：强制横屏 `sensorLandscape`、隐藏系统状态栏与导航栏、屏幕常亮、支持开机自启；大屏下自动放大倒计时与底部触控按钮（可在外壳设置里开关）。
3. **USB 读卡器双保险接入**：监听 `UsbManager` 插拔、`configChanges` 防止插拔重载页面；原生 `dispatchKeyEvent` 拦截外接 USB HID 读卡器高速刷卡流，无需点击输入框即可自动填入云端 `#rt-badge` / `#rt-tag` 并触发「认技师」。
4. **Android 11 原生中文语音播报**：自动接管网页 `window.speechSynthesis` 转发至 Android 原生 `TextToSpeech`（`Locale.CHINA`），解决系统 WebView 静音问题。
5. **隐蔽管理员外壳设置**：在屏幕**左上角区域 2.5 秒内连续轻点 5 下**（或按菜单键）即可呼出设置弹窗，支持修改服务器地址、调整缩放、清缓存强刷、试音及查看 USB 读卡器状态与最近刷卡 UID。
6. **断网自愈**：断网或服务器重启时展示柚子风格重连页，每 5 秒自动尝试重连。

## 重新编译打包

```bash
bash android-room-terminal/build-apk.sh
```

> 签名密钥默认保存在本机 `~/.android-dev-tools/keys/yuzu-terminal-release.jks`（不进入 Git，符合 `AGENTS.md` 安全红线）。
