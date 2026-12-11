#!/bin/bash
# 启动分析服务(后台;token 已移除,改为管理员登录鉴权)
#   ./service/run.sh [port]
# 读接口公开(玩家直接浏览);写操作(分析/抓取/上传/AI)需管理员登录。
# 管理员凭证:service/admin.json(首次启动自动生成随机密码,明文只在日志出现一次);
# 也可用环境变量 POKER_ADMIN_USER / POKER_ADMIN_PASS 固定。
# 忘记密码:rm service/admin.json 后重启,重新生成。
set -e
cd "$(dirname "$0")/.."
PORT="${1:-8787}"

mkdir -p logs

# AI 复盘凭证(可选):service/ai.env 里按 KEY=VALUE 每行一条,例如
#   ANTHROPIC_AUTH_TOKEN=xxx
#   ANTHROPIC_BASE_URL=https://...        (自建/代理网关时)
#   POKER_AI_MODEL=claude-opus-5-5        (缺省即此值)
if [ -f service/ai.env ]; then
  set -a
  . service/ai.env
  set +a
fi

# 已在运行则先停掉旧进程
if pgrep -f "python3 service/app.py" > /dev/null; then
  pkill -f "python3 service/app.py" || true
  sleep 1
fi

BEFORE=$(wc -l < logs/service.log 2>/dev/null || echo 0)
nohup python3 service/app.py --port "$PORT" >> logs/service.log 2>&1 &
sleep 2

echo "服务已启动: http://0.0.0.0:$PORT (读接口公开,写操作需管理员登录)"
# 首次启动自动生成管理员凭证时,明文密码只出现在日志里一次,这里透传出来
tail -n +"$((BEFORE + 1))" logs/service.log | grep "已生成管理员凭证" || true
echo "管理员凭证: service/admin.json(只存哈希;忘记密码删掉该文件重启重新生成)"
echo "运行日志: logs/service.log"
