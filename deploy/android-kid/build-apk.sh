#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SDK_ROOT="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
KEYSTORE_DIR="/opt/huaban-territory/android-keystore"
OUT_APK="${1:-$SCRIPT_DIR/huaban-kid-2.0.apk}"

echo "[1/5] Checking JDK & Android SDK build-tools..."
if ! command -v javac >/dev/null 2>&1 || ! command -v zip >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq openjdk-17-jdk-headless unzip zip curl >/dev/null
fi

if [ ! -x "$SDK_ROOT/build-tools/34.0.0/aapt2" ] || [ ! -f "$SDK_ROOT/platforms/android-34/android.jar" ]; then
  mkdir -p "$SDK_ROOT/cmdline-tools"
  if [ ! -x "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" ]; then
    echo "Downloading Android cmdline-tools..."
    curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o /tmp/cmdtools.zip
    unzip -q -o /tmp/cmdtools.zip -d "$SDK_ROOT/cmdline-tools"
    rm -rf "$SDK_ROOT/cmdline-tools/latest"
    mv "$SDK_ROOT/cmdline-tools/cmdline-tools" "$SDK_ROOT/cmdline-tools/latest"
    rm -f /tmp/cmdtools.zip
  fi
  yes | "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK_ROOT" --licenses >/dev/null || true
  "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK_ROOT" "platforms;android-34" "build-tools;34.0.0" >/dev/null
fi

AAPT2="$SDK_ROOT/build-tools/34.0.0/aapt2"
D8="$SDK_ROOT/build-tools/34.0.0/d8"
ZIPALIGN="$SDK_ROOT/build-tools/34.0.0/zipalign"
APKSIGNER="$SDK_ROOT/build-tools/34.0.0/apksigner"
ANDROID_JAR="$SDK_ROOT/platforms/android-34/android.jar"

WORK="$(mktemp -d /tmp/huaban-apk-build.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/compiled_res" "$WORK/gen" "$WORK/classes" "$WORK/dex"

echo "[2/5] Compiling resources with aapt2..."
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$WORK/compiled_res/resources.zip"
"$AAPT2" link \
  -o "$WORK/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$WORK/gen" \
  --auto-add-overlay \
  "$WORK/compiled_res/resources.zip"

echo "[3/5] Compiling Java sources & converting to DEX..."
find "$SCRIPT_DIR/src" "$WORK/gen" -name "*.java" > "$WORK/sources.txt"
javac --release 11 -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$WORK/classes" @"$WORK/sources.txt"
find "$WORK/classes" -name "*.class" > "$WORK/classes.txt"
"$D8" --min-api 24 --lib "$ANDROID_JAR" --output "$WORK/dex" @"$WORK/classes.txt"

(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)

echo "[4/5] Aligning & signing APK (v1 + v2 + v3 for Huawei HarmonyOS)..."
"$ZIPALIGN" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"

mkdir -p "$KEYSTORE_DIR"
KEYSTORE="$KEYSTORE_DIR/huaban-kid-release.jks"
KS_PASS="Huaban2026Kid!"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair \
    -v \
    -keystore "$KEYSTORE" \
    -alias huaban_kid \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$KS_PASS" \
    -keypass "$KS_PASS" \
    -dname "CN=Huaban Classroom, OU=Education, O=HuluIDC, L=Shanghai, ST=Shanghai, C=CN" >/dev/null 2>&1
fi

mkdir -p "$(dirname "$OUT_APK")"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias huaban_kid \
  --ks-pass "pass:$KS_PASS" \
  --key-pass "pass:$KS_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$WORK/aligned.apk"

echo "[5/5] Verifying APK signature & manifest..."
"$APKSIGNER" verify --verbose "$OUT_APK"
"$AAPT2" dump badging "$OUT_APK" | head -n 12 || true
ls -lh "$OUT_APK"
