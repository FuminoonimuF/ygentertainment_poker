# 自研德州游戏(P0 规则引擎)

目标:摆脱内嵌 PokerNow 页面,自建“服务端权威”的德州对局系统。
当前为 **P0:纯规则引擎**(无网络/无 UI),已通过全部规则测试与 200 手模拟。

## 已落地规则(对应拍板需求)

| 需求 | 实现 |
| --- | --- |
| 座次按前一日收益排序,≤12 人 | `Table.seating_order()/assign_seats()`:优先前一日净盈亏降序,无记录者按到场顺序,座位 1..12 |
| 跑马(all-in 发两次) | `Hand` 内置:全下且未发完公共牌时进入 `rit` 待确认;双方(所有在局者)都同意才发两次;两次各用独立牌堆;每池对半拆、奇数筹码归第一轮;每人可为两轮分别胜出 |
| 可选 BB | `TableSettings.bb`(SB 自动=BB//2) |
| 详细日志+直接入库 | 原生结构化手牌历史(JSON):盲注/座次/逐个动作/公共牌/两轮牌面/分池明细/种子;`Table.export_log()` 含账本事件与全部手牌 |
| 头像与详情 | 引擎不涉及;客户端复用现有 `/ui/avatars`、`/api/player/<identity>` 与玩家详情页 |
| 翻牌动画等交互 | P2/P3 客户端工作,引擎已提供完整事件流(actions) |
| PC 迁移 | 计划 Web 客户端(WebView 内嵌 + Electron 复用) |
| 买入/卖出自助 + 上限 | `Table.buyin()/buyout()`:玩家自助下码/卖出;**累计买入不得超过房主设置的 `buy_cap`**,单次买入 ≥`min_buy`;卖出不超过当前筹码 |
| 记账沿用现有口径 | 账本事件 `buyin/buyout`;净盈亏 = 累计卖出 + 离桌筹码 − 累计买入;`settlement()` 可一键结算 |
| 语音 | 不变:继续用 Agora 现有 token/心跳/花名册 |

## 目录

```
game/
├── engine/
│   ├── cards.py      牌/牌堆(可种子化)
│   ├── evaluator.py  7 选 5(复用 pipeline/handparse.eval5 口径)
│   ├── pot.py        边池分层、偶数分配与奇数筹码
│   ├── hand.py       单手状态机(盲注/下注轮/全下/跑马/摊牌)
│   └── table.py      牌桌:座位、BB/买入上限设置、自助买卖、账本、日志
├── sim/simulate.py   无头模拟器(随机 Bot)
└── tests/test_engine.py
```

## 运行

```bash
# 规则测试(10 项:评估/边池/流程/跑马/买入上限/座位/守恒/回放)
python3 -m unittest discover -s game/tests -v

# 200 手模拟(浅筹码演示跑马;日志输出 JSON)
python3 -m game.sim.simulate --hands 200 --players 5 --bb 10 --stack-bb 12

# 实时服务(默认 8001;依赖 fastapi/uvicorn/websockets)
python3 -m pip install -r game/requirements.txt
./game/run.sh            # 或 PORT=8001 ./game/run.sh
# 牌桌只监听 127.0.0.1 即可,公网统一走 Flask 8787 桥接

# Flask 侧桥接额外依赖(静态页 + /game/ws 转发):
python3 -m pip install flask-sock websockets
./service/run.sh 8787

# WebSocket 冒烟测试(两名客户端打完整一手,校验筹码守恒)
python3 game/tests/ws_smoke.py                          # 直连 8001
python3 game/tests/ws_smoke.py ws://127.0.0.1:8787/game/ws Br   # 桥接 8787
```

公网入口:`http://101.34.67.45:8787/game/`(腾讯云安全组只放行 8787;8001 仅本机);
App 内入口:悬浮菜单 →「自研牌桌 Beta」。

## P1 现状(beta)

- **实时服务** `game/server.py`:FastAPI + WebSocket,单房间;行动计时 30s(超时自动
  过牌/弃牌);断线会立即自动弃牌并轮空,同名重连后自动恢复参战;
- **身份**:浏览器/App 携带 `pn_admin` Cookie(端口无关),服务端调 `/api/me` 验证,
  自动使用看板账号、头像与身份;未登录可用游客昵称;
- **自助筹码**:面板内买入/卖出(累计买入受房主 `buy_cap` 限制);对局进行中禁止操作;
- **机器人**:任何在座玩家可添加(beta 放宽),自动行动/自动补码,便于单人测试;
- **跑马**:全下未完牌时弹窗,全员同意才发两次(动画展示两轮牌面);
- **座位**:房主「按昨日收益排座」拉取 `/api/seats` 重新分配(≤12);
- **账本与日志**:每手结束按引擎账本口径结算,并将原生手牌 JSON 追加到
  `game/data/rooms/main-YYYYMMDD.jsonl`(P4 接入库与看板);
- **界面**:移动端优先牌桌(环绕座位、发牌/翻牌动画、行动计时、底池、两轮牌面、
  行动面板、筹码/设置/跑马弹窗),宽屏自适应。

**已知限制**:单房间、HTTP(未上 WSS)、无观战/多桌、语音仍需在 App 内使用 Agora;
正式上线前需 Nginx 反代 + WSS + systemd 守护 + 数据入库适配(P4/P5)。

实测:200 手 / 9 手触发跑马两次 / 每手筹码守恒 / 结算净额恒为 0。

## 关键规则约定(可配置/待产品确认)

- 跑马:默认询问,全员同意才发两次;奇数筹码归第一轮;
- 最小加注:上一次完整加注额;短码全下不足最小加注时不重新开放行动;
- 买入上限:`buy_cap` 为**累计**口径(含补码),房主开局设置;
- 座位:开局按前一日净盈亏定向排座,游戏中不重排;空位由迟到者按到场顺序补;
- 手牌种子入库,可完整回放与审计。

## 下一阶段(P1~P5)

1. **P1 实时服务**:FastAPI + WebSocket,房间 Actor、行动计时、断线重连;接 `/api/seats` 自动排座、接账号会话鉴权;
2. **P2 Web 牌桌**:WebSocket 事件渲染、下注面板、移动端竖屏布局;
3. **P3 体验**:发牌/翻牌/筹码/计时环动画、跑马二次发牌动画、头像点击进详情;
4. **P4 入库**:原生手牌日志适配 `pipeline`(统计/画像/PNPP/看板),灰度期与现有口径对照;
5. **P5 多端**:Nginx 反代 WSS、Electron PC 包、语音按钮接入 Agora。
