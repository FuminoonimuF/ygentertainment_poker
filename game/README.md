# YGEPN 自研德州(2.0 Beta)

目标:摆脱内嵌 PokerNow 页面,自建“服务端权威”的德州对局系统。
当前为 **2.0 Beta**:多桌大厅 + 固定座位 + 房主全流程控制 + 跑马模式 + 测试数据留存。

## 2.0 Beta 行为(对应拍板需求)

| 需求 | 实现 |
| --- | --- |
| 必须登录后使用 | 牌桌大厅与 WebSocket 均要求看板账号会话;未登录显示登录页,服务端拒绝无 Cookie 连接 |
| 不再使用 PokerNow 外置网页 | App 启动直达 `/game/`;主页为牌桌大厅,无外置页入口、无剪贴板链接引导 |
| 没有牌桌时显示创建 | 大厅为空时显示「创建牌桌」;有牌桌时显示列表,点击即可加入 |
| 牌桌 ID 沿用旧格式 | `pgl` + 22 位字母数字(共 25 位),例:`pgl7hKkTIyRIK52XdTOo5UENp` |
| 座次不可自调 | 固定 1..12 号;1 号位于 Dealer 位,顺时针编号;空位同样显示号码与「空位」 |
| 号码由前一日盈亏确定 | 未开桌时每次有人加入/开桌都按 `/api/seats` 前一日净盈亏降序重排(1 号=最高);开桌后锁定,迟到者补空位 |
| 仅房主控制 | 服务端校验:开始/结束/暂停游戏、盲注、买入上限、跑马设置、排座、机器人仅房主可用 |
| 开始/结束显眼 | 牌桌下方大按钮「开始游戏 / 结束游戏」;其余在「设置」 |
| 暂停 | 当前手继续,结束后不再自动开下一手;「继续游戏」恢复 |
| 结束游戏 | 等待本手结束后,所有人剩余筹码自动卖出、记录净盈亏、关闭牌桌并回到主页(二次确认) |
| 跑马三模式 | 房主设置:发一次 / 发两次 / 询问玩家;引擎按模式自动执行或弹出确认 |
| 连续对局 | 开始游戏后每手结束 3 秒自动开下一手,直到暂停/结束 |

## PokerNow 风格与手牌回放

牌桌与回放均按 PokerNow 回放页的视觉语言重做:深色背景、绿色圆角牌桌、深色身份牌、
红色牌背、扇形底牌、白色 Dealer 按钮、桌内筹码。

- **历史入口**:牌桌右上角「历史」列出本桌已结束手牌;每手结算横幅也可直接「回放」。
- **回放页**:`/game/hand-replayer/game/<牌桌ID>/hand/<手牌ID>`,结构与 PokerNow 一致;
  支持上一步/下一步/自动播放/进度拖动/显示底牌/上一手/下一手/分享。
- **回放内容**:底牌、盲注、逐条下注、公共牌、跑马两轮牌面、底池、赢家与牌型、最终筹码;
  发牌逐张推进,配 PokerNow 同款落牌/弃牌/筹码/赢家音效。
- **文字日志页签**:手牌页默认打开文字日志,一页一手,按 PREFLOP/FLOP/TURN/RIVER
  列出每一街每个人的动作与投入,可切「回放」页签看画面。
- **权限**:回放与历史都要求看板账号登录;分享链接打开发登录页,登录后自动跳回该手。
- **数据源**:`game/data/beta/hands-YYYYMMDD.jsonl`;Beta 数据清理后旧回放将不可用。

## BetaD 界面与交互

- **竖屏铺满**:牌桌区域占满页面,12 个头像沿矩形边缘一圈(1 号底部 Dealer 位);横屏保留圆桌;
- **牌面**:数字在左上角、花色居中;公共牌按手机宽度控制在 40px,五张并排不会压到头像;
  下注筹码显示在牌桌内而不是头像旁;
- **音效**:直接使用 PokerNow 的落牌/弃牌/筹码/赢家/敲桌音效(`game/web/sfx/*.mp3`),
  公共牌逐张翻开、每张一个音效;
- **字体**:内置 Mulish(与 PokerNow 的 Muli 同源),中文回退系统字体;
- **桌布**:每个玩家可在「设置 → 我的桌布」选择纯色或上传本地图片,并可调透明度
  (0%=完全显示,100%=透明且显示灰黑无边框底色);仅自己可见,按账号存本机。
  App 内已实现 WebView 文件选择器,可直接选手机相册图片。
- **房主控制**:右上角小按钮「开始/暂停/继续」+「结束」,取消底部大按钮;
- **自定义加注**:滑块 + 数字输入;低于最小加注会自动校正,高于全下会按全下处理;
- **加载体验**:牌桌内不显示 App 顶部加载进度条。

## 目录

```
game/
├── engine/
│   ├── cards.py      牌/牌堆(可种子化)
│   ├── evaluator.py  7 选 5(复用 pipeline/handparse.eval5 口径)
│   ├── pot.py        边池分层、偶数分配与奇数筹码
│   ├── hand.py       单手状态机(盲注/下注轮/全下/跑马/摊牌)
│   └── table.py      牌桌:座位、BB/买入上限/跑马设置、自助买卖、账本、日志
├── server.py         多桌实时服务(FastAPI + WebSocket)
├── web/              大厅 + 牌桌前端(移动端优先)
├── sim/simulate.py   无头模拟器(随机 Bot)
├── tests/            引擎测试 + 多桌 WS 冒烟
└── data/beta/        Beta 测试数据(事件 + 手牌,JSONL)
```

## 运行

```bash
# 规则测试(12 项:评估/边池/流程/跑马三模式/买入上限/座位/守恒/回放)
python3 -m unittest discover -s game/tests -v

# 200 手模拟(浅筹码演示跑马;日志输出 JSON)
python3 -m game.sim.simulate --hands 200 --players 5 --bb 10 --stack-bb 12

# 实时服务(默认 8001;依赖 fastapi/uvicorn/websockets)
python3 -m pip install -r game/requirements.txt
./game/run.sh            # 或 PORT=8001 ./game/run.sh
# 牌桌只监听本机即可,公网统一走 Flask 8787 桥接

# Flask 侧桥接额外依赖(静态页 + /game/ws 转发):
python3 -m pip install flask-sock websockets
./service/run.sh 8787

# 多桌 WS 冒烟(创建→大厅可见→加入→权限→一手→暂停→结束结算)
# 牌桌要求登录:脚本默认用预置账号 YG / Rainbow(可用环境变量覆盖)
python3 game/tests/ws_smoke.py                          # 直连 8001
python3 game/tests/ws_smoke.py ws://127.0.0.1:8787/game/ws   # 桥接 8787
# YGEPN_USER_A / YGEPN_PASS_A / YGEPN_USER_B / YGEPN_PASS_B 覆盖账号
```

公网入口:`http://101.34.67.45:8787/game/`(腾讯云安全组只放行 8787;8001 仅本机);
App 内入口:启动即大厅,悬浮菜单 →「牌桌」可随时返回。

## WS 协议(客户端 ↔ 服务端)

```jsonc
// 客户端 → 服务端
{"t":"create"}                                  // 创建并进入牌桌(房主)
{"t":"join","table":"pgl..."}                   // 从大厅加入
{"t":"leave_table"}
{"t":"buyin","amount":1000} / {"t":"buyout","amount":null}
{"t":"action","action":"fold|check|call|raise_to","amount":0}
{"t":"rit","agree":true}
{"t":"start_game"} / {"t":"pause_game"} / {"t":"resume_game"} / {"t":"end_game"}
{"t":"config","bb":10,"buy_cap":10000,"rit_mode":"once|twice|ask"}
{"t":"seating"} / {"t":"add_bot"}

// 服务端 → 客户端
{"t":"lobby","tables":[{id,host,players,active,session,bb,sb,buy_cap}]}
{"t":"state", ...}                              // 牌桌快照(含 12 座位/底池/合法动作)
{"t":"table_closed","settlement":[...]}         // 结束游戏结算
{"t":"error","msg":"..."}
```

## Beta 测试数据(重要)

从 2.0.0-betaC 起,所有 Beta 牌桌事件与手牌都会落盘到 `game/data/beta/`:

- `BETA_START.json`:数据起点、版本、清理说明;
- `events-YYYYMMDD.jsonl`:建桌/加入/买入/卖出/开始/暂停/结束/结算;
- `hands-YYYYMMDD.jsonl`:每手原生手牌历史、座位、设置与玩家账目快照。

Beta 结束后删除期间测试数据:

```bash
python3 tools/beta_cleanup.py          # 预览将删除的文件(默认 dry-run)
python3 tools/beta_cleanup.py --yes    # 删除 game/data/beta 与 game/data/rooms
```

清理脚本**不会**动 `poker_ledger.db`(正式账本);2.0 游戏暂未写入正式库。

## BetaG 桌面细节

- 座位只显示头像、码量、位次与 Dealer 标记;移除玩家名和空位文字,头像放大;
- 只渲染在座玩家,并按各自位次沿圆角长方形边缘均匀分散,不再挤在角落;
- 公共牌字号加大、五张并排缩小;ALL IN 用红色高亮身份牌与脉冲徽标突出;
- 每手结束保留牌面 5 秒:可点右下角小「Show」选择亮出一张底牌;摊牌时自动亮牌,
  并在结果下方列出每位摊牌玩家的牌型;之后自动开下一手;
- 横屏:日志在左、操作在右,底栏高度压缩,桌布更宽,座位沿长方形分散;
- 底池只显示金额;跑马提示文字与两轮编号移除。

## 已知限制

- 必须登录看板账号;会话过期后需重新登录;
- 房间与手牌状态在内存中,重启 8001 会清空当前牌桌(测试期可接受);
- 单进程、HTTP/WSS 未做 Nginx 反代与 systemd 守护;
- 语音仍由 App 内 Agora 提供(桌内按钮以牌桌 ID 作为频道);
- 手牌日志尚未接入 pipeline 统计/画像/看板(P4)。

## 下一阶段

1. **P2 体验**:头像点击详情、发牌/筹码动画细化、桌面语音状态;
2. **P4 入库**:Beta 手牌日志适配 `pipeline`,与现有口径对账;
3. **P5 上线**:WSS + Nginx + systemd、房间持久化/崩溃恢复、Electron 复用。