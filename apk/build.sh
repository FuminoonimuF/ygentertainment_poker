#!/usr/bin/env bash
# YGEPN 安卓壳构建脚本(无 Gradle:aapt2 + javac + d8 + zipalign + apksigner)
# 依赖:JDK 17+、Android SDK(platforms;android-34、build-tools;34.0.0)、python3
# 可选:Agora 语音 — libs/agora-voice.aar 存在时自动集成(否则语音功能隐藏)
#
# 发版(服务器即时生效,无需重启):      ./build.sh
# 仅本地产物(不碰 dist/YGEPN.apk/清单): LOCAL=1 ./build.sh  → dist/local/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
BT_VER="${BT_VER:-34.0.0}"
API="${API:-34}"
BT="$SDK/build-tools/$BT_VER"
AJ="$SDK/platforms/android-$API/android.jar"

SRC="$ROOT/app/src/main"
BUILD="$ROOT/build"
DIST="$ROOT/dist"
KS="$ROOT/keystore/pokernow.keystore"
KS_PASS="${KS_PASS:-pokernow123}"
VER_NAME="${VER_NAME:-2.0.0-beta1.0}"
VER_CODE="${VER_CODE:-35}"
VER_NOTES="${VER_NOTES:-}"
LOCAL="${LOCAL:-0}"        # 1 = 只出本地产物,不发布
# 客户端自动升级拉取点;SERVER_HOST 仅用于清单里的绝对地址提示
SERVER_HOST="${SERVER_HOST:-101.34.67.45:8787}"
# 只保留真机 ABI(x86 系仅模拟器用,裁掉减小体积)
ABIS="${ABIS:-arm64-v8a armeabi-v7a}"

for tool in aapt2 d8 zipalign apksigner; do
  [ -x "$BT/$tool" ] || { echo "缺少 $BT/$tool,请先安装 build-tools;$BT_VER" >&2; exit 1; }
done
[ -f "$AJ" ] || { echo "缺少 $AJ,请先安装 platforms;android-$API" >&2; exit 1; }

rm -rf "$BUILD"
mkdir -p "$BUILD/gen/com/yg/pokernow" "$BUILD/obj" "$BUILD/dex" "$DIST"

echo "==> [1/8] 构建期配置(BuildConfig: Agora AppID)"
AGORA_ID=""
if [ -f "$ROOT/agora.properties" ]; then
  AGORA_ID="$(grep -E '^AGORA_APP_ID=' "$ROOT/agora.properties" | head -1 | cut -d= -f2- | tr -d ' \r' || true)"
fi
cat > "$BUILD/gen/com/yg/pokernow/BuildConfig.java" <<JAVA
package com.yg.pokernow;
public final class BuildConfig {
    public static final String AGORA_APP_ID = "$AGORA_ID";
}
JAVA
[ -n "$AGORA_ID" ] && echo "    Agora AppID: ${AGORA_ID:0:6}…" || echo "    Agora AppID: 未配置(语音功能隐藏)"

echo "==> [2/8] 解包 Agora AAR(可选)"
AGORA_JAR=""
AGORA_JNI=""
if [ -f "$ROOT/libs/agora-voice.aar" ]; then
  AGORA="$BUILD/agora"
  mkdir -p "$AGORA"
  unzip -q -o "$ROOT/libs/agora-voice.aar" -d "$AGORA"
  AGORA_JAR="$AGORA/libs/agora-rtc-sdk.jar"
  [ -f "$AGORA_JAR" ] || { echo "AAR 内缺少 libs/agora-rtc-sdk.jar" >&2; exit 1; }
  AGORA_JNI="$BUILD/agora-jni"
  rm -rf "$AGORA_JNI"; mkdir -p "$AGORA_JNI"
  for abi in $ABIS; do
    [ -d "$AGORA/jni/$abi" ] && cp -r "$AGORA/jni/$abi" "$AGORA_JNI/"
  done
  # 纯语音不需要的 Agora 扩展库(视频口型/空间音频/美声/AI 降噪·回声扩展),
  # 核心 rtc-sdk 自带基础 3A 处理;裁剪后 APK 约减小 40MB
  for ext in lip_sync_extension spatial_audio_extension audio_beauty_extension \
             ai_echo_cancellation_extension ai_echo_cancellation_ll_extension \
             ai_noise_suppression_extension ai_noise_suppression_ll_extension; do
    find "$AGORA_JNI" -name "libagora_${ext}.so" -delete 2>/dev/null || true
  done
  echo "    ABIs: $(ls "$AGORA_JNI" | tr '\n' ' ') | 裁剪扩展库 7 个/ABI"
else
  echo "    无 libs/agora-voice.aar,跳过语音集成"
fi

echo "==> [3/8] aapt2 compile 资源"
"$BT/aapt2" compile --dir "$SRC/res" -o "$BUILD/res.zip"

echo "==> [4/8] aapt2 link"
"$BT/aapt2" link -o "$BUILD/base.apk" -I "$AJ" \
  --manifest "$SRC/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --version-code "$VER_CODE" --version-name "$VER_NAME" --replace-version \
  "$BUILD/res.zip"

echo "==> [5/8] javac 编译"
find "$BUILD/gen" "$SRC/java" -name '*.java' > "$BUILD/sources.txt"
CP="$AJ"
[ -n "$AGORA_JAR" ] && CP="$CP:$AGORA_JAR"
javac -nowarn -encoding utf-8 -classpath "$CP" -d "$BUILD/obj" @"$BUILD/sources.txt"

echo "==> [6/8] d8 转 dex(含 Agora SDK 类)"
{
  find "$BUILD/obj" -name '*.class'
  [ -n "$AGORA_JAR" ] && echo "$AGORA_JAR"
} > "$BUILD/classes.txt"
"$BT/d8" --release --min-api 21 --lib "$AJ" --output "$BUILD/dex" @"$BUILD/classes.txt"

echo "==> [7/8] 打包 dex + native libs + zipalign"
python3 "$ROOT/tools/pack_extra.py" "$BUILD/base.apk" "$BUILD/dex/classes.dex" \
  "$BUILD/unsigned.apk" "${AGORA_JNI:-}"
"$BT/zipalign" -p -f 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"

echo "==> [8/8] apksigner 签名"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -alias pokernow -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=PokerNow, OU=Shell, O=Ygentertainment, C=CN"
  echo "    已生成签名 keystore: $KS(密码见 README,正式分发请自行更换)"
fi
if [ "$LOCAL" = "1" ]; then
  OUT="$DIST/local/YGEPN_${VER_NAME}_Beta.apk"
  mkdir -p "$DIST/local"
else
  OUT="$DIST/YGEPN.apk"
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$KS_PASS" \
  --key-pass "pass:$KS_PASS" --out "$OUT" "$BUILD/aligned.apk"
rm -f "$OUT.idsig"                          # apksigner v4 副产物,分发不需要

if [ "$LOCAL" = "1" ]; then
  echo "    本地构建模式:不更新 dist/YGEPN.apk 与 version.json(未发布)"
else
  cp -f "$OUT" "$DIST/YGEPN-v$VER_NAME.apk"   # 带版本号的留档副本
  # 可选:自动上传到 Gitee Releases,下载地址写入清单(需 GITEE_REPO/GITEE_TOKEN)
  if [ -n "${GITEE_REPO:-}" ] && [ -n "${GITEE_TOKEN:-}" ]; then
    BIN_BASE="$(bash "$ROOT/tools/gitee_release.sh" "$GITEE_REPO" "${GITEE_TAG:-apk-v$VER_NAME}" "$OUT" "YGEPN Android v$VER_NAME" "$VER_NOTES")"
    echo "    BIN_BASE=$BIN_BASE"
  fi
  # 发布清单:服务端 /api/app/manifest 原样透传,客户端据此判断升级
  SHA=$(sha256sum "$OUT" | cut -d' ' -f1)
  SIZE=$(stat -c%s "$OUT")
  # 二进制托管:设置 BIN_BASE 即指向外部免费高带宽平台(R2/GitHub Releases 等)
  URL_FIELD="/api/app/download"
  if [ -n "${BIN_BASE:-}" ]; then URL_FIELD="${BIN_BASE%/}/YGEPN.apk"; fi
  cat > "$DIST/version.json" <<JSON
{"version_code": $VER_CODE, "version_name": "$VER_NAME", "file": "YGEPN.apk", "sha256": "$SHA", "size": $SIZE, "url": "$URL_FIELD", "server": "http://$SERVER_HOST", "notes": "$VER_NOTES"}
JSON
  echo "    已发布:dist/YGEPN.apk + version.json(versionCode=$VER_CODE sha256=${SHA:0:12}…)"
fi

echo
echo "==> 校验"
"$BT/apksigner" verify --verbose "$OUT" | head -4
"$BT/aapt2" dump badging "$OUT" | grep -E "package:|application-label:|launchable|sdkVersion|targetSdk" | head -5
echo
echo "产物: $OUT ($(du -h "$OUT" | cut -f1))"
