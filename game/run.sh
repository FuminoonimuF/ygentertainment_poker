#!/usr/bin/env bash
# 启动自研牌桌实时服务(需先 pip install -r game/requirements.txt)
set -e
cd "$(dirname "$0")/.."
exec python3 -m uvicorn game.server:app --host 0.0.0.0 --port "${PORT:-8001}"
