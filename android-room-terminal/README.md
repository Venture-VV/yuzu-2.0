# 柚子 · 包房技师终端 Android 11 WebView 外壳（Shell v1.1.0）

- **包名**：`com.yuzu.roomterminal`
- **外壳版本**：`1.1.0`（`versionCode: 900110`，高于历史所有早期测试/离线包，确保平滑覆盖升级）
- **目标设备**：Android 11（API 30，`minSdk=24`）· `1920×1080` 横屏智能面板 + 外接 USB 读卡器
- **默认直连地址**：
  - 正式服构建（`prod`，默认）：`https://sys.yuzusystem.xyz/room-terminal`（关闭 WebView 远程调试）
  - 演示服构建（`demo`）：`https://demo.yuzusystem.xyz/room-terminal`（开启 WebView 远程调试）

## 核心能力
1. **自动跟随云端版本迭代热同步 + 持久登录态**：
   - 默认直连云端正式服，遵循服务端 `Cache-Control: no-cache`；
   - 外壳启动、回到前台及每 10 分钟静默查询同源 `/api/health` 的 `version` 与 `commit`，一旦检测到云端发版即自动清缓存热刷新（**保留登录 Cookie 不掉线**），门店面板无需重装 APK 即可永久与云端最新版本同步；
   - WebView 仅放行同源地址与内置诊断页，关闭 `allowBackup` 保护登录态。
2. **标准多分辨率 PNG 图标与规范 APK 结构**：
   - 内置全套 5 档标准 PNG 位图图标（`mipmap-mdpi` 48px 至 `mipmap-xxxhdpi` 192px），不依赖矢量启动图标，并采用无 POSIX 脏属性的规范 ZIP + `zipalign -p 4` + `apksigner` v1/v2/v3 三方案签名，兼容国产商显主板安装器、定制桌面与批量预装工具。
3. **1920×1080 真实物理分辨率适配（密度无关）**：
   - 按设备真实物理像素（API 30 `WindowMetrics`）与 `density` 自动校正缩放：即使 1920×1080 面板被固件设为 240dpi（`1.5x`）或 320dpi（`2.0x`），也自动保持 1536 CSS px 宽屏三栏版式，不会落入窄屏布局；外壳设置支持 `0`（自动）或 `70–150%` 手动微调。
4. **全链路防闪退兜底与老旧 WebView 诊断**：
   - WebView 初始化、沉浸式全屏、USB 设备枚举、TTS 全部做异常隔离；若商显固件缺失/禁用 WebView，自动渲染纯原生中文诊断页（绝不闪退）；
   - 实现 `onRenderProcessGone` 渲染进程崩溃自愈；
   - 启动后自动检测系统内置 `Android System WebView` 版本（推荐 Chromium 105+）：若因出厂老旧 WebView（如原厂 Chrome 83）导致页面无法渲染，自动展示清晰升级指引与系统 WebView 版本号，绝不死白屏。
5. **Android 11 官方合规开机直进（二选一）**：
   - **推荐（默认主屏幕 / Kiosk 模式）**：`MainActivity` 已声明 `HOME` + `DEFAULT` Launcher，在面板「系统设置 → 默认应用 → 主屏幕应用」选择「柚子包房终端」（或在外壳设置弹窗点「设为默认主屏幕」），通电开机直进终端。
   - **兼容方案（上层显示豁免）**：在外壳设置弹窗点「授予开机拉起权限」（`SYSTEM_ALERT_WINDOW`），`BootReceiver` 收到 `BOOT_COMPLETED` 后即可合法拉起；未授权时发高优先级通知引导点击进入。
6. **USB 读卡器无干扰接入 + 协议诊断**：
   - 原生 `dispatchKeyEvent` 拦截外接 USB HID 免驱读卡器的毫秒级刷卡流，无需点击输入框即可自动填入云端 `#rt-badge` / `#rt-tag` 并触发「认技师」；
   - 移除易引发无关 USB 外设反复弹系统权限框的静态 `USB_DEVICE_ATTACHED` 声明，改用运行期无侵入 `UsbManager` 检测，并在「外壳设置」实时列出已接入设备的 VID/PID 与协议类别（HID / CDC 串口 / CCID / 厂商自定义）。
7. **隐蔽管理员外壳设置与诊断**：
   - 在屏幕**左上角区域 2.5 秒内连续轻点 5 下**（或按菜单键）呼出设置弹窗，可查看外壳版本、云端实时同步版本、本机 WebView 版本、物理分辨率、USB 设备列表，支持一键同步云端最新版、切服、调缩放与中文试音。

## 重新编译打包

```bash
bash android-room-terminal/build-apk.sh prod
```

> 签名密钥固定保存在本机 `~/.android-dev-tools/keys/yuzu-terminal-release.jks`（不进入 Git，符合 `AGENTS.md` 安全红线），后续每次外壳升级使用同一把密钥即可平滑覆盖安装。
