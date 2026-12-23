#!/usr/bin/env bash
# 用「已构建好的历史 APK」重新发布清单(无需重新编译)。
# 典型用途:两段式升级 —— 先让旧客户端升级到小体积中间版(走自建服务器),
# 之后再切到 Gitee 版本。
#
# 用法:
#   ./tools/switch_release.sh <apk文件> <版本名> <versionCode> [gitee_tag]
# 例:
#   ./tools/switch_release.sh dist/YGEPN-v1.7.2.apk 1.7.2 13                 # 走服务器(相对地址)
#   ./tools/switch_release.sh dist/YGEPN-v1.7.3.apk 1.7.3 14 apk-v1.7.3      # 走 Gitee(绝对地址)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APK="${1:?用法: <apk文件> <版本名> <versionCode> [gitee_tag]}"
VER="${2:?缺少版本名}"
CODE="${3:?缺少 versionCode}"
TAG="${4:-}"
GITEE_REPO="${GITEE_REPO:-fumino/ygentertainment_pokernow}"
SERVER_HOST="${SERVER_HOST:-ygentertainment.top}"
NOTES="${NOTES:-}"

[ -f "$APK" ] || { echo "文件不存在: $APK" >&2; exit 1; }
cp -f "$APK" "$ROOT/dist/YGEPN.apk"
SHA=$(sha256sum "$ROOT/dist/YGEPN.apk" | cut -d' ' -f1)
SIZE=$(stat -c%s "$ROOT/dist/YGEPN.apk")
if [ -n "$TAG" ]; then
  URL="https://gitee.com/$GITEE_REPO/releases/download/$TAG/YGEPN.apk"
else
  URL="/api/app/download"
fi
cat > "$ROOT/dist/version.json" <<JSON
{"version_code": $CODE, "version_name": "$VER", "file": "YGEPN.apk", "sha256": "$SHA", "size": $SIZE, "url": "$URL", "server": "https://$SERVER_HOST", "notes": "$NOTES"}
JSON
echo "已切换发布清单:"
python3 -m json.tool "$ROOT/dist/version.json"