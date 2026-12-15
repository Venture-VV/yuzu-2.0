#!/usr/bin/env bash
set -euo pipefail

# 用法：
#   bash android-room-terminal/build-apk.sh prod   （默认：正式服 https://sys.yuzusystem.xyz/room-terminal）
#   bash android-room-terminal/build-apk.sh demo   （演示服 https://demo.yuzusystem.xyz/room-terminal）

ENV_MODE="${1:-prod}"
VERSION_NAME="1.1.0"
VERSION_CODE="900110"

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$APP_DIR/.." && pwd)"

# 自动读取云端仓库当前版本作为参考基线（运行期仍通过同源 /api/health 实时自动同步云端最新版本）
CLOUD_BASELINE_VERSION="$(python3 -c "import json; print(json.load(open('$REPO_ROOT/package.json'))['version'])" 2>/dev/null || echo 'unknown')"

case "$ENV_MODE" in
  prod)
    DEFAULT_URL="https://sys.yuzusystem.xyz/room-terminal"
    ENV_LABEL="正式服"
    WEBVIEW_DEBUG="false"
    DEFAULT_OUT="$HOME/Downloads/yuzu-room-terminal-prod-v${VERSION_NAME}-android11-1080p.apk"
    ;;
  demo)
    DEFAULT_URL="https://demo.yuzusystem.xyz/room-terminal"
    ENV_LABEL="演示服"
    WEBVIEW_DEBUG="true"
    DEFAULT_OUT="$HOME/Downloads/yuzu-room-terminal-demo-v${VERSION_NAME}-android11-1080p.apk"
    ;;
  *)
    echo "未知环境: $ENV_MODE（请传 prod 或 demo）" >&2
    exit 1
    ;;
esac

JAVA_HOME="${JAVA_HOME:-$HOME/.android-dev-tools/jdk-17/jdk-17.0.21.1+2/Contents/Home}"
ANDROID_SDK="${ANDROID_SDK:-$HOME/Library/Android/sdk}"
BUILD_TOOLS="$ANDROID_SDK/build-tools/34.0.0"
ANDROID_JAR="$ANDROID_SDK/platforms/android-30/android.jar"

export PATH="$JAVA_HOME/bin:$BUILD_TOOLS:$ANDROID_SDK/platform-tools:$PATH"

BUILD_DIR="$APP_DIR/build"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res_compiled" "$BUILD_DIR/gen/com/yuzu/roomterminal" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/apk"

# 生成编译期环境配置 BuildConfig.java
cat > "$BUILD_DIR/gen/com/yuzu/roomterminal/BuildConfig.java" <<EOF
package com.yuzu.roomterminal;

public final class BuildConfig {
    public static final String ENV_NAME = "${ENV_MODE}";
    public static final String ENV_LABEL = "${ENV_LABEL}";
    public static final String DEFAULT_SERVER_URL = "${DEFAULT_URL}";
    public static final String VERSION_NAME = "${VERSION_NAME}";
    public static final int VERSION_CODE = ${VERSION_CODE};
    public static final String CLOUD_BASELINE_VERSION = "${CLOUD_BASELINE_VERSION}";
    public static final boolean WEBVIEW_DEBUG = ${WEBVIEW_DEBUG};
}
EOF

echo "=== 正在构建【${ENV_LABEL}】APK v${VERSION_NAME} (code ${VERSION_CODE} · 云端基线 v${CLOUD_BASELINE_VERSION}) → ${DEFAULT_URL} ==="

echo "[1/6] 编译资源 (aapt2 compile，含全套 5 档 mipmap PNG 图标)..."
aapt2 compile --dir "$APP_DIR/res" -o "$BUILD_DIR/res_compiled/resources.zip"

echo "[2/6] 链接资源与清单 (aapt2 link)..."
aapt2 link \
  -I "$ANDROID_JAR" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -A "$APP_DIR/assets" \
  -R "$BUILD_DIR/res_compiled/resources.zip" \
  --java "$BUILD_DIR/gen" \
  --auto-add-overlay \
  --min-sdk-version 24 \
  --target-sdk-version 30 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  -o "$BUILD_DIR/apk/app-res.apk"

echo "[3/6] 编译 Java 源码 (javac --release 8)..."
find "$APP_DIR/src" "$BUILD_DIR/gen" -name "*.java" > "$BUILD_DIR/sources.txt"
javac \
  --release 8 \
  -encoding UTF-8 \
  -classpath "$ANDROID_JAR" \
  -d "$BUILD_DIR/classes" \
  @"$BUILD_DIR/sources.txt"

echo "[4/6] 转换为 Dalvik 字节码 (d8 --min-api 24) 并规范化写入 APK（零 POSIX 脏属性）..."
find "$BUILD_DIR/classes" -name "*.class" > "$BUILD_DIR/classes.txt"
d8 \
  --min-api 24 \
  --lib "$ANDROID_JAR" \
  --output "$BUILD_DIR/dex" \
  $(cat "$BUILD_DIR/classes.txt")

python3 - "$BUILD_DIR/apk/app-res.apk" "$BUILD_DIR/dex/classes.dex" "$BUILD_DIR/apk/app-unaligned.apk" <<'PY'
import sys, zipfile

res_apk, dex_path, out_apk = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(res_apk, "r") as zin, zipfile.ZipFile(out_apk, "w") as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        zi = zipfile.ZipInfo(item.filename, date_time=(1980, 1, 1, 0, 0, 0))
        zi.create_system = 0  # MS-DOS/FAT，消除 macOS POSIX 权限告警
        zi.external_attr = 0
        # Android 11 (API 30) 强制 resources.arsc 未压缩存储
        compress = zipfile.ZIP_STORED if item.filename == "resources.arsc" or item.compress_type == zipfile.ZIP_STORED else zipfile.ZIP_DEFLATED
        zout.writestr(zi, data, compress_type=compress)
    with open(dex_path, "rb") as fd:
        dex_bytes = fd.read()
    zi_dex = zipfile.ZipInfo("classes.dex", date_time=(1980, 1, 1, 0, 0, 0))
    zi_dex.create_system = 0
    zi_dex.external_attr = 0
    zout.writestr(zi_dex, dex_bytes, compress_type=zipfile.ZIP_DEFLATED)
PY

echo "[5/6] 4 字节对齐 (zipalign -p 4)..."
zipalign -f -p 4 "$BUILD_DIR/apk/app-unaligned.apk" "$BUILD_DIR/apk/app-aligned.apk"

echo "[6/6] 使用固定发布密钥签名 (apksigner v1+v2+v3)..."
KEY_DIR="$HOME/.android-dev-tools/keys"
mkdir -p "$KEY_DIR"
KEYSTORE="$KEY_DIR/yuzu-terminal-release.jks"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair \
    -v \
    -keystore "$KEYSTORE" \
    -alias yuzu_terminal \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass yuzu2026 \
    -keypass yuzu2026 \
    -dname "CN=Yuzu Room Terminal, OU=Operations, O=Yuzu, L=Hangzhou, ST=Zhejiang, C=CN"
fi

OUT_APK="${OUT_APK:-$DEFAULT_OUT}"
apksigner sign \
  --ks "$KEYSTORE" \
  --ks-key-alias yuzu_terminal \
  --ks-pass pass:yuzu2026 \
  --key-pass pass:yuzu2026 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/apk/app-aligned.apk"

echo "=== 三重校验 APK（签名 / 4 字节对齐 / 元信息与 PNG 图标） ==="
apksigner verify --verbose --min-sdk-version 21 "$OUT_APK"
zipalign -c -v 4 "$OUT_APK" | tail -n 15
aapt2 dump badging "$OUT_APK" | head -n 45
ls -lh "$OUT_APK"
