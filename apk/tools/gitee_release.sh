#!/usr/bin/env bash
# Gitee Releases 自动化:创建/复用发行版 → 上传附件(≤100MB)→ 校验直链 → 输出 BIN_BASE
# 用法:
#   GITEE_TOKEN=xxx ./gitee_release.sh <owner/repo> <tag> <file> [title] [body]
# 说明:
#   - 私人令牌:gitee.com → 设置 → 安全设置 → 私人令牌(勾选 projects)
#   - stdout 只有一行:BIN_BASE(可给 build.sh 的 BIN_BASE 使用);其余日志走 stderr
#   - 附件直链规则:https://gitee.com/<owner/repo>/releases/download/<tag>/<文件名>
set -euo pipefail

REPO="${1:?用法: <owner/repo> <tag> <file> [title] [body]}"
TAG="${2:?缺少 tag}"
FILE="${3:?缺少文件路径}"
TITLE="${4:-$TAG}"
BODY="${5:-}"
: "${GITEE_TOKEN:?需要环境变量 GITEE_TOKEN(私人令牌,勾选 projects 权限)}"
[ -f "$FILE" ] || { echo "文件不存在: $FILE" >&2; exit 1; }

API="https://gitee.com/api/v5/repos/$REPO"
NAME="$(basename "$FILE")"
SZ=$(stat -c%s "$FILE")
if [ "$SZ" -gt 104857600 ]; then
  echo "附件 $((SZ/1048576))MB 超过 Gitee 单文件 100MB 限制" >&2
  exit 1
fi

jget() { python3 -c "import json,sys
try:
  print(json.load(sys.stdin).get('$1',''))
except Exception:
  print('')"; }

# 1) 查找同 tag 的已有发行版(公开接口也可匿名查),没有则创建
RID="$(curl -s --max-time 20 "$API/releases?access_token=$GITEE_TOKEN&per_page=100" \
  | python3 -c "import json,sys
tag=sys.argv[1]
try:
  for r in json.load(sys.stdin):
    if r.get('tag_name')==tag:
      print(r.get('id','')); break
except Exception: pass" "$TAG")"
if [ -z "$RID" ]; then
  echo "创建发行版 tag=$TAG …" >&2
  RID="$(curl -s --max-time 20 -X POST "$API/releases" \
    --data-urlencode "access_token=$GITEE_TOKEN" \
    --data-urlencode "tag_name=$TAG" \
    --data-urlencode "name=$TITLE" \
    --data-urlencode "body=$BODY" \
    --data-urlencode "target_commitish=master" | jget id)"
fi
[ -n "$RID" ] || { echo "创建/查询发行版失败(检查 token 权限)" >&2; exit 1; }
echo "release id=$RID tag=$TAG" >&2

# 2) 上传附件
echo "上传 $NAME ($((SZ/1048576))MB)…" >&2
UP="$(curl -s --max-time 600 -X POST "$API/releases/$RID/attach_files" \
  -F "access_token=$GITEE_TOKEN" -F "file=@$FILE")"
AID="$(printf '%s' "$UP" | jget id)"
if [ -z "$AID" ]; then
  echo "上传失败: $UP" >&2
  exit 1
fi
echo "附件 id=$AID" >&2

# 3) 直链校验(未生效时给警告,不阻断)
BASE="https://gitee.com/$REPO/releases/download/$TAG"
CODE="$(curl -sIL -A "Mozilla/5.0" --max-time 30 -o /dev/null -w "%{http_code}" "$BASE/$NAME" || true)"
echo "直链校验: $CODE  $BASE/$NAME" >&2
echo "$BASE"