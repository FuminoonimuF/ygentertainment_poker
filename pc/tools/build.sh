#!/usr/bin/env bash
# YGEPN-PC 构建:esbuild 语音包 → electron-packager 交叉打 win32-x64 → tar.xz
# LOCAL=1 只出 dist/local 测试包,不写 version.json、不自动上传
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
VER="${VER:-2.0.0-beta1.0}"       # Electron/package.json 内部 semver
LABEL="${LABEL:-2.0_Beta1.0}"     # 对外文件名/发布标签
CODE="${CODE:-15}"
NOTES="${NOTES:-}"
LOCAL="${LOCAL:-0}"

echo "==> [1/4] esbuild 语音包"
npm run --silent build:voice

echo "==> [2/4] electron-packager(win32-x64)"
rm -rf dist/pkg
# --app-version 只改 exe 资源版本,不会写入 asar 内 package.json(app.getVersion 读后者),
# 因此在打包前把源 package.json 的 version 临时改为发布版本,打包后还原
ORIG_VER=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
npm pkg set version="$VER" >/dev/null
npx --yes electron-packager . YGEPN-PC \
  --platform=win32 --arch=x64 --out=dist/pkg --overwrite --asar \
  --icon=assets/icon.ico --app-version="$VER" \
  --extra-resource=assets/icon.ico \
  --ignore='^/dist' --ignore='^/tools' --ignore='^/node_modules' \
  --app-copyright="YG Entertainment" > /dev/null
npm pkg set version="$ORIG_VER" >/dev/null

echo "==> [3/4] 瘦身 + tar.xz 打包(目标 <100MB,兼容 Gitee Releases)"
PKG="dist/pkg/YGEPN-PC-win32-x64"
# 只保留中/英/繁三套 locale(55 套共 39MB);删 Chromium 许可 HTML(9MB)
find "$PKG/locales" -type f ! -name "zh-CN.pak" ! -name "en-US.pak" ! -name "zh-TW.pak" -delete 2>/dev/null || true
rm -f "$PKG/LICENSES.chromium.html"
ZIP="YGEPN-PC-${LABEL}-win32-x64.tar.xz"
tar cJf "dist/$ZIP" -C dist/pkg YGEPN-PC-win32-x64
echo "    瘦身后大小: $(du -h "dist/$ZIP" | cut -f1)"

if [ "$LOCAL" = "1" ]; then
  mkdir -p dist/local
  cp -f "dist/$ZIP" "dist/local/$ZIP"
  echo
  echo "本地构建模式:dist/local/$ZIP(未写 version.json,未上传)"
  echo "产物: dist/local/$ZIP ($(du -h "dist/local/$ZIP" | cut -f1))"
  exit 0
fi

echo "==> [3.5/4] Gitee 下载源(可选:设 GITEE_REPO+GITEE_TOKEN 即自动建发行版并上传)"
if [ -n "${GITEE_REPO:-}" ] && [ -n "${GITEE_TOKEN:-}" ]; then
  BIN_BASE="$(bash "$ROOT/tools/gitee_release.sh" "$GITEE_REPO" "${GITEE_TAG:-pc-v$VER}" "dist/$ZIP" "YGEPN-PC v$VER" "$NOTES")"
  echo "    BIN_BASE=$BIN_BASE"
else
  echo "    跳过(未设 GITEE_REPO/GITEE_TOKEN),清单走自建服务器"
fi

echo "==> [4/4] 发布清单"
SHA=$(sha256sum "dist/$ZIP" | cut -d' ' -f1)
SIZE=$(stat -c%s "dist/$ZIP")
# 二进制托管:设置 BIN_BASE 即把下载地址指到外部免费高带宽平台(R2/GitHub Releases 等),
# 需把同版本 zip 先上传到该基址;BIN_BASE 通常形如 https://<host>/<path>/(拼 $ZIP)
URL_FIELD="/api/pc/download"
if [ -n "${BIN_BASE:-}" ]; then URL_FIELD="${BIN_BASE%/}/$ZIP"; fi
cat > dist/version.json << JSON
{"version_code": $CODE, "version_name": "$VER", "file": "$ZIP", "sha256": "$SHA", "size": $SIZE, "url": "$URL_FIELD", "notes": "$NOTES"}
JSON
echo "    dist/version.json(versionCode=$CODE sha256=${SHA:0:12}…)"
echo
echo "产物: dist/$ZIP ($(du -h "dist/$ZIP" | cut -f1))"
