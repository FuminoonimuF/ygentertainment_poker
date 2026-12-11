#!/usr/bin/env bash
# 获取 Agora 纯语音 SDK(agora-special-voice 4.6.3.1,约 72MB)
# 该 AAR 体积过大不入库,构建前执行一次本脚本即可。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/libs/agora-voice.aar"
URL="https://maven.aliyun.com/repository/public/io/agora/rtc/agora-special-voice/4.6.3.1/agora-special-voice-4.6.3.1.aar"

if [ -f "$DEST" ]; then
  echo "已存在: $DEST"
  exit 0
fi
mkdir -p "$(dirname "$DEST")"
echo "下载 Agora SDK …"
curl -sSL -o "$DEST" "$URL"
echo "完成: $DEST ($(du -h "$DEST" | cut -f1))"