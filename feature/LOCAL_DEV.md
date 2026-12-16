# 本地开发调试自研德州牌桌

> 适用范围：`game/web/` 前端、`game/engine/` 规则、`game/server.py` WebSocket 服务。
> 不需要构建前端；源码直接由 Flask/FastAPI 提供。

## 1. 一次性准备

```bash
cd wechat_pokernow
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
python3 -m pip install -r game/requirements.txt \
  flask flask-sock requests matplotlib watchfiles
```

可选：Agora 语音需要 `service/voice.env`，Android 原生包还需要 `apk/libs/agora-voice.aar`；
纯 HTML 牌桌开发不需要这两项。

## 2. 一键启动

```bash
./tools/dev.sh
```

打开：

```text
http://127.0.0.1:8787/game/
```

默认账号：

```text
用户名：dev
密码：  devpass
```

脚本使用独立开发数据库：

```text
.dev/poker_ledger.db
.dev/reports/
```

不会写入项目根的正式 `poker_ledger.db`、`ledger/`、`reports/`。

## 3. 手工启动（分开看日志）

终端 A，牌桌与规则服务：

```bash
source .venv/bin/activate
python3 -m uvicorn game.server:app \
  --host 127.0.0.1 --port 8001 --reload
```

终端 B，Flask 登录/大厅/桥接：

```bash
source .venv/bin/activate
POKER_ADMIN_USER=dev POKER_ADMIN_PASS=devpass \
POKER_DEFAULT_PASS=devpass \
POKER_DB="$PWD/.dev/poker_ledger.db" \
POKER_REPORTS="$PWD/.dev/reports" \
python3 service/app.py --host 127.0.0.1 --port 8787 --retry-min 0
```

打开 `http://127.0.0.1:8787/game/`。8001 只提供牌桌服务和 WebSocket，
登录入口与静态页/WS 桥接在 8787；不要只开 8001 访问 `/game/`。

## 4. 前端热调试

- 修改 `game/web/index.html`、`style.css`、`app.js`、`i18n.js`、`replayer.*` 后：
  - 直接刷新浏览器；
  - 推荐 DevTools → Network 勾选 **Disable cache**，或 `Ctrl+Shift+R`。
- 修改 `game/engine/*.py`、`game/server.py`：`uvicorn --reload` 自动重启。
- 修改 `service/app.py`：重启 Flask 进程。
- 浏览器移动端调试：
  - DevTools → Toggle device toolbar；
  - 常用尺寸：`390×844`、`320×568`、`844×390`（横屏）；
  - 也可用两个无痕窗口登录两个账号，测试多玩家视角。

## 5. 单人测试

1. 创建牌桌并买入；
2. 打开右上角「设置」；
3. 点「+机器人(测试)」补足 2–12 人；
4. 房主点右上角开始；
5. 需要两手人类视角时，再创建一个玩家账号（见下）。

## 6. 创建额外测试账号

先登录管理员拿 Cookie：

```bash
curl -c /tmp/yg.cookies \
  -H 'Content-Type: application/json' \
  -d '{"username":"dev","password":"devpass"}' \
  http://127.0.0.1:8787/api/login
```

创建两个玩家：

```bash
curl -b /tmp/yg.cookies \
  -H 'Content-Type: application/json' \
  -d '{"username":"dev1","password":"devpass","role":"player"}' \
  http://127.0.0.1:8787/api/users

curl -b /tmp/yg.cookies \
  -H 'Content-Type: application/json' \
  -d '{"username":"dev2","password":"devpass","role":"player"}' \
  http://127.0.0.1:8787/api/users
```

用 `dev1 / devpass`、`dev2 / devpass` 分别登录两个无痕窗口。

## 7. 测试与清理

```bash
# 规则测试
python3 -m unittest discover -s game/tests -v

# WebSocket 端到端（桥接 8787）
YGEPN_USER_A=dev1 YGEPN_PASS_A=devpass \
YGEPN_USER_B=dev2 YGEPN_PASS_B=devpass \
python3 game/tests/ws_smoke.py ws://127.0.0.1:8787/game/ws

# 只清理牌桌 Beta 测试数据，不动正式账本
python3 tools/beta_cleanup.py --yes
```

## 8. 常见问题

| 现象 | 原因/处理 |
| --- | --- |
| 登录按钮无响应 | 只开了 8001；必须启动 8787，访问 `/game/` |
| WS 一直重连 | 8001 未启动，或 Flask 无法访问 `127.0.0.1:8001` |
| 改了 CSS/JS 没变化 | 浏览器缓存；Disable cache / 强制刷新 |
| 服务启动报缺包 | 重跑第 1 节安装命令；Linux 还可能需要 `libgbm1` 等系统库 |
| 语音不可用 | 本地缺 `service/voice.env` 是正常的，牌桌功能不受影响 |
| 端口占用 | 结束旧的 `python3 service/app.py`、`uvicorn game.server:app` 进程 |
| 想恢复正式数据 | 不要删 `poker_ledger.db`；本地开发库在 `.dev/` |
