#!/usr/bin/env bash
# 本地开发:Flask 8787(登录/大厅/桥接) + 自研牌桌 8001(WebSocket/引擎)
# 前端 game/web/* 为纯静态,修改后刷新浏览器即可,无需构建。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PY="${PYTHON:-python3}"
export POKER_ADMIN_USER="${POKER_ADMIN_USER:-dev}"
export POKER_ADMIN_PASS="${POKER_ADMIN_PASS:-devpass}"
export POKER_DEFAULT_PASS="${POKER_DEFAULT_PASS:-devpass}"
export POKER_DB="${POKER_DB:-$ROOT/.dev/poker_ledger.db}"
export POKER_REPORTS="${POKER_REPORTS:-$ROOT/.dev/reports}"
mkdir -p "$(dirname "$POKER_DB")" "$POKER_REPORTS"

if ! "$PY" -c "import fastapi, uvicorn, flask, flask_sock, websockets, requests, matplotlib, watchfiles"; then
  echo "缺少依赖，请先执行:" >&2
  echo "  python3 -m pip install -r game/requirements.txt flask flask-sock requests matplotlib watchfiles" >&2
  exit 1
fi

cleanup() {
  trap - EXIT INT TERM
  kill "${GAME_PID:-}" "${FLASK_PID:-}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "==> 启动牌桌服务 127.0.0.1:8001 (代码改动自动重载)"
"$PY" -m uvicorn game.server:app --host 127.0.0.1 --port 8001 --reload &
GAME_PID=$!

echo "==> 启动 Flask 8787 (关闭外部自动补抓)"
"$PY" service/app.py --host 127.0.0.1 --port 8787 --retry-min 0 &
FLASK_PID=$!

sleep 2
cat <<MSG

本地开发地址: http://127.0.0.1:8787/game/
登录账号:     ${POKER_ADMIN_USER} / ${POKER_ADMIN_PASS}
开发数据库:   ${POKER_DB}

提示:
- 修改 game/web/*.html|css|js 后直接刷新,无需重启。
- 修改 game/engine/*.py、game/server.py 会被 uvicorn --reload 自动加载。
- 修改 service/app.py 需重启本脚本。
- 单人可用房主设置里的「+机器人(测试)」补足牌桌人数。
- 测试结束: python3 tools/beta_cleanup.py --yes (不会删除正式账本)
MSG

wait
