# wechat_pokernow — PokerNow 对局数据分析

对 PokerNow(德州扑克)对局做**全流程**数据抓取、入库、每手深度复盘、
玩家形象/技术统计与长期演进分析,结果汇总到按日期命名的报告目录。

## 快速开始

```bash
# 全流程:给 URL 或桌子 ID 即可(可多个)
python3 run_pipeline.py https://www.pokernow.com/games/pglXXXXXXXX
python3 run_pipeline.py pglXXXXXXXX pglYYYYYYYY

# 离线导入本地 ledger/ 目录下全部 CSV(网络不可用时)
python3 run_pipeline.py --import-local

# 不抓取,仅用库内数据重建报告
python3 run_pipeline.py --rebuild-reports
```

常用参数:

| 参数 | 说明 |
|---|---|
| `-o/--outdir` | 报告根目录(默认 `reports/`) |
| `--date YYYY-MM-DD` | 报告目录日期(默认今天,UTC+8) |
| `--no-network` | 离线模式:只用缓存与本地 CSV |
| `--force-fetch` | 忽略缓存强制重新抓取 |
| `--delay` | 每手日志抓取间隔秒数(默认 0.25) |
| `--db` | SQLite 路径(默认 `poker_ledger.db`) |

### 全流程步骤

1. **抓取**:下载该局 ledger CSV + 每手完整日志(`log_v3`),
   缓存到 `data/raw/<gid>/`(ledger.csv / logs_cache.json);
   网络失败自动回退本地 `ledger/ledger_<gid>.csv`。
2. **入库**:写入 `poker_ledger.db`(表结构见下),
   并同步旧表 `player_records`(server.py / web/ 继续使用)。
3. **复盘**:每手解析(牌力评估、摊牌胜负、All-in、用时),
   生成 `reports/<日期>/games/<gid>/复盘_<gid>.md` + 图表。
4. **统计与形象**:单局 HUD(VPIP/PFR/3Bet/AF/CBet/WTSD/W$SD/bb/100)
   与生涯长期指标;玩家形象分类(紧凶/松凶/跟注站/…)、优化建议、
   跨局形象演进 → `reports/<日期>/players/<昵称>/形象档案_<昵称>.md`。
5. **汇总**: `reports/<日期>/summary.md` + `index.md` + 全局趋势图。

## 输出结构

```
reports/2026-10-17/
├── index.md                 # 索引
├── summary.md               # 汇总(对局清单/长期总榜/形象速览/全局图表)
├── all_trend.png            # 全员长期盈亏趋势
├── career_style_map.png     # 生涯 VPIP×PFR 风格地图(需手牌日志)
├── games/<gid>/
│   ├── 复盘_<gid>.md        # 单局复盘:榜单/每人点评/关键牌局/All-in
│   ├── cumulative.png       # 单局累计盈亏曲线
│   └── style_map.png        # 单局风格地图
└── players/<昵称>/
    ├── 形象档案_<昵称>.md   # 当前形象/长期技术数据/每场记录/演进/建议
    └── trend_<昵称>.png     # 长期趋势(盈亏 / VPIP-PFR / bb100)
```

## 数据库(poker_ledger.db)

| 表 | 内容 |
|---|---|
| `games` | 每局元信息(日期/时间/手数/总买入/是否有日志) |
| `ledger_records` | 每次买入离桌明细(带 gid) |
| `hands` / `hand_players` | 每手牌局与每人投入/收益/HUD 事件 |
| `game_player_stats` | 每局每人聚合技术指标 + 单局形象 |
| `player_career` | 生涯长期累计(按归一化身份聚合) |
| `profile_history` | 每局形象快照(长期演进的时间序列) |
| `player_aliases` | raw player_id → 归一化身份映射 |
| `player_records`(旧) | 兼容 server.py / web/,pipeline 自动同步 |

> **身份归一化**:PokerNow 游客账号每局 player_id 可能不同,
> 掉线重进时还可能因不允许重名被迫在昵称后加数字(如 YG→YG1)。
> pipeline 以「昵称去尾部数字后缀 + 小写」作为身份键,合并同人多 ID
> (如 FYH 的 6 个平台 ID)与改名变体;**同一局内**同名玩家的数据
> (净盈亏/买入/重买/HUD)也合并为一行,玩家榜与本局榜单不再分开列,
> 展示统一用去后缀的原名。

## PNPP 水平分(Rank 页签)

**PNPP(PokerNow Performance Point)v1.2**:局本位水平分 + **osu! 式最佳场次
加权**——先按 v1.1 规则算每场**单场 PNPP**(= 经验PP + 技术PP),再把历史
所有场次**从高到低排序,取前 50 场**,第 k 高场次乘权重 **0.95^(k-1)**
求和(前 10 场权重最高:100%→63%,第 11~50 场 60%→8%);**50 场以外不计**,
堆局数不再线性涨分,只有刷出更高分对局才能提升总分。只统计有手牌日志的局,
每局入库后从日志**全量确定性重算**(`player_rank` / `rank_history` 表,
`GET /api/rank`、`GET /api/rank/<identity>`)。单场公式沿用 v1.1:
经验按**参与的局数**阶梯计(第 1~10 局 +15/局、11~25 局 +10/局、26 局起 +6/局);
每局技术分由**六项技术指标 + EV 决策数据**合成(0~100 的局技术分 GQ ×
折扣/加成因子,满标 60),与「打了多少手」「赢了多少」**解耦**——
赢最多 ≠ 分最高。

- **六组件权重**:入池纪律 VPIP 20%(25~45% 带内满分)、摊牌胜率 W$SD 20%
  (30→0 分、60→满分)、EV 决策 20%(该局全下时刻平均权益,40→0 分、65→满分)、
  翻前攻击 PFR 15%、翻后攻击系数 AF 15%、C-Bet 率 10%;无机会记中性 0.5;
- **折扣/加成因子**:入池过高折扣(VPIP>50% 起每 +1% ×(1−0.012),最低 ×0.70)、
  跟注站折扣(WTSD>35%,最低 ×0.80)、摊牌胜率加成(W$SD>50%,最高 ×1.25)、
  翻前攻击加成(PFR>18%,最高 ×1.15);
- **小样本收缩**:局技术分按手数向中性 50 收缩(先验 12 手),防短局刷极端分;
- **分数精确分解**(Rank 表「查看详情」modal,两项严格可加和):
  `PNPP = 加权经验PP + 加权技术PP`(仅入选的最佳 ≤50 场参与加权),
  并展示**最佳场次加权明细**(日期/单场 PNPP/权重/贡献)、入选场次的
  六组件/四因子均值、全下时刻平均权益与**能力六维多边形图**
  (盈利/攻击/摊牌/选牌/稳定/经验,全部由库内数据客观计算;
  攻击/摊牌/选牌与 v1.1 组件同口径(comp_json 局均值),
  稳定性=**局胜率**,即正收益局占比,按 40% 先验轻微收缩防小样本失真);
- **EV 决策数据**:全下争议手用「全下时刻牌面 + 各方亮牌」重建真实权益
  (可精确则枚举,否则 300 次定种子蒙特卡洛;未亮牌按随机手近似),
  既作为 c_ev 组件入分,也用于「运气调整 bb/100」**展示列**(不进分);
- **展示**:Rank 页签含排名表(头像/分数/上分情况/计分局数/运气调整
  bb100/暂定标记,<5 局为暂定分)与算法简介、版本 Changelog;玩家档案页含
  **Best Performance(TOP 50 PNPP 对局)** 最佳场次加权表(排名/日期/对局/
  单场 PNPP/权重/加权贡献);无段位名称,纯分数衡量。

## GTO 策略实验室(GTO 页签,纯前端)

教学用 GTO/剥削策略工具(`webui/lib/gto.js` + `lib/gtodoc.js`,零依赖):

- **翻前热力图**:13×13 矩阵 × 6 场景(UTG/MP/CO/BTN 开局、SB vs BB、
  BB 防 BTN),色块按行动概率分段着色,支持频率数字、悬浮提示、单牌详情;
- **剥削调整**:对手类型下拉与「玩家档案」形象体系一致(平衡/疯狂/松凶/
  紧凶/跟注站/松弱/紧弱/极紧),按牌型类别偏移行动概率并逐条给出理由;
- **模拟器**:翻前/FLOP/TURN/RIVER 逐街决策 + 全街模拟;内置 7 张选 5 牌力
  评估、听牌补牌检测、牌面湿度与 IP/OOP、面对下注等局面;
- 频率为启发式近似(非 solver 精确解),页内含完整「GTO 表怎么看」文档。

**Changelog 页签**(`webui/lib/changelog.js`):记录看板历次更新;每次功能
更新在文档最上方追加一条(日期倒序)。

## 模块结构

```
pipeline/
├── db.py        # schema / 连接 / 时间转换 / 身份归一
├── fetcher.py   # 抓取 + 缓存 + 本地回退
├── handparse.py # 每手深度解析(牌力评估/摊牌/事件)
├── ingest.py    # 入库 + 生涯重算
├── rank.py      # PN-Rank 水平分(EV 权益重建 + 累计引擎)
├── profiles.py  # 形象分类 / 优化建议 / 演进分析
├── charts.py    # 图表(matplotlib, 校验过的配色)
└── report.py    # Markdown 报告生成
run_pipeline.py  # 统一入口
```

旧脚本仍可独立使用:`pokernow_stats.py`(单局抓取+HUD)、
`deep_analysis.py`(基于缓存的深度分析)、`csv2sqlite.py`(旧版刷库)、
`server.py`(微信公众号,见下节)、`web/app.py`(旧看板,读旧表)。

## 微信公众号服务(server.py)

公众号只承担一个职责:**把看板访问方式发给用户**。
用户发送任意文本(含 `/help`)或关注公众号时,自动回复
**看板 URL + 使用方法**(看板已移除 token,玩家打开即看,无需凭证);
旧版查分功能(`/leged` 上传 CSV、`/today` 今日盈亏图、`/trend#` K线图、
`/rank` 总排名)已全部移除,数据查询一律走网页看板。

```bash
sudo python3 server.py          # 端口 80(微信回调要求 80/443)
```

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `WECHAT_TOKEN` | `pokernow` | 须与公众平台「服务器配置」签名 Token 一致 |
| `POKER_UI_URL` | `http://101.34.67.45:8787/ui/` | 回复给用户的看板地址 |
| `PORT` | `80` | 监听端口 |

## 分析服务(HTTP API)

把上述工作流变成常驻服务,供 Chrome 插件/其他前端消费:

```bash
./service/run.sh [port]          # 推荐:后台启动(首次自动生成管理员凭证)
python3 service/app.py --port 8787                    # 或手动启动
POKER_ADMIN_USER=admin POKER_ADMIN_PASS=xxx python3 service/app.py  # 固定管理员凭证
POKER_DB=/path/db POKER_REPORTS=/path/reports python3 service/app.py
```

**鉴权(用户系统:管理员 admin / 玩家 player 两级角色)**:
- 所有**读接口**(games/game/players/trend/jobs/health/ai_review 状态等)
  完全公开,游客打开看板即可浏览全部数据,无需任何凭证;
- **登录用户(玩家+管理员)**:运行分析、抓取日志、上传 ledger/Full Log、
  AI 复盘、修改自己的头像与签名(`POST /api/profile`);
- **仅管理员**:注册用户、删除用户(`/api/users*`)、清空当日数据
  (`POST /api/clear_day`,需原样输入日期确认,连带删除缓存/ledger/复盘文件
  并重算生涯与当日数据);
- **账号**:管理员凭证来自环境变量 `POKER_ADMIN_USER`/`POKER_ADMIN_PASS`
  或 `service/admin.json`(首次启动自动生成随机密码,明文只出现在
  `logs/service.log` 一次;**忘记密码**:`rm service/admin.json` 后重启);
  **玩家账号按 `player_career` 现有玩家自动预置**(用户名=玩家昵称、
  自动关联身份,初始密码 `POKER_DEFAULT_PASS`,默认 `ygentertainment`),
  新玩家入库后自动补建;管理员也可在用户面板手动添加(用户名与玩家
  昵称同名即自动关联其生涯数据);
- 登录入口:看板右上角「🔐 登录」;登录后显示**头像**,点击出下拉菜单
  (个人信息 / 设置 / 登出)。**个人信息**为独立整页:头像上传
  (方形视口显示原图,圆形参考线裁剪,滚轮/滑杆缩放+拖动,GIF 动画保留,
  只存裁剪参数不重编码)、个性签名、**修改密码**(验证当前密码)、
  生涯概览、**生涯高光 Pot** 与**生涯最大牌面**(五张最佳牌 CSS 绘制,
  附官方回放深链);管理员额外看到用户管理(添加/删除/**改密/重置密码**)
  与清空当日数据区块。**设置面板**(抽屉)收纳服务状态、主题切换与
  四个数据操作按钮;**玩家档案页**每位玩家英雄区展示头像+签名(引用样式),
  「👤 查看个人信息」弹出名片 modal(玩家名/头像/签名/生涯最大底池/
  生涯最大牌面);所有接口请求带顶部 Material 线性加载条(快请求防闪烁,
  慢请求平滑淡入)与局部 spinner;
- 会话:HttpOnly 签名 Cookie(7 天,SameSite=Lax);登录防爆破:同 IP
  5 分钟内失败 10 次限流(429);签名密钥 `service/.secret` 或
  `POKER_SESSION_SECRET`。

**日志**:滚动写入 `logs/service.log`(5MB × 3,含请求行/任务起止/鉴权拒绝/
异常栈),同时输出到 stdout。

**代理**:本机出网受限时(如云主机屏蔽境外 IP),可用能访问 pokernow 的代理:
`POKER_PROXY=http://user:pass@host:port ./service/run.sh` 或 `--proxy`。

**推送通道(本机无国际出口时)**:在有网的电脑上运行
`tools/push_logs.py <url或gid> --service http://<服务地址>:8787 --user admin --password <管理员密码>`
(单文件、仅依赖 requests;密码也可用环境变量 `POKER_ADMIN_PASS`),
脚本先登录管理员获取会话 Cookie,抓取 ledger+每手日志后 POST `/api/upload`,
服务端离线入库并生成复盘/统计;看板数据随即更新。

**手动兜底上传(无任何抓取通道时)**:看板顶栏「上传 ledger」「上传 Full Log」
可直接上传 PokerNow 页面导出的账本 CSV 与 Full Log。Full Log 首选页面导出的
CSV(表头 `entry,at,order`,整局倒序,服务端按时间还原后以
「`-- starting hand #N`」消息自动分手);也兼容 JSON:平铺条目数组(按
`handNumber` 字段或同一消息分手)与 `{手号:[条目]}` 结构(push_logs 的
logs 格式)。归一化后写入 `data/raw/<gid>/logs_cache.json`(与已有缓存按手
合并)并离线解析入库;需该局已有 ledger(否则先「上传 ledger」)。
另外:顶栏标题旁的 gid 胶囊可点击,在新窗口打开 PokerNow 原始对局页。

**自动补抓**:服务每 `POKER_RETRY_MIN`(默认 10,`--retry-min 0` 关闭)分钟
廉价探测一次目标站;一旦可达,自动为所有 `has_hand_logs=0` 的对局排队
「抓取详细日志」,无需手动点。重试策略为错误类型感知:路由不可达/DNS 失败
立即回退(重试无意义),超时/429/5xx 指数退避重试。

| 接口 | 权限 | 说明 |
|---|---|---|
| `POST /api/login` `{"username","password"}` | 公开 | 用户登录(管理员/玩家),签发会话 Cookie |
| `POST /api/logout` / `GET /api/me` | 公开 | 退出 / 查询当前会话身份与角色 |
| `GET /api/users` / `POST /api/users` | ★★管理员 | 用户列表 / 注册用户(缺省密码=预置密码) |
| `POST /api/users/delete` `{"username"}` | ★★管理员 | 删除用户(不可删自己/最后一个管理员) |
| `POST /api/users/set_password` | ★★管理员 | 重置(`reset:true`→预置密码)或修改玩家密码(`new_password`) |
| `POST /api/clear_day` `{"date","confirm"}` | ★★管理员 | 清空某日全部数据(confirm 须原样填日期) |
| `POST /api/profile` | ★登录 | 改自己签名 / 上传头像+裁剪(png/jpg/gif/webp ≤2MB,`avatar_crop`) |
| `POST /api/change_password` | ★登录 | 修改自己的密码(需验证当前密码,新密码≥6位) |
| `GET /api/my_highlights` | ★登录 | 我的生涯概览 + 高光 Pot + 最大牌面(五张牌) |
| `GET /api/highlights/<identity>` | 公开 | 任意玩家生涯高光 + 关联账号签名/头像(档案页「查看个人信息」弹窗) |
| `POST /api/analyze` `{"target":"<url或gid>"}` | ★登录 | 触发全流程(后台线程),返回任务状态 |
| `POST /api/fetch_logs` `{"target":"<url或gid>"}` | ★登录 | 强制重抓该局**每手详细日志**并重算当日/长期 HUD |
| `POST /api/upload` | ★登录 | 推送通道:外部抓好的 ledger/日志入库 |
| `POST /api/upload_ledger` | ★登录 | 手动上传 ledger CSV(multipart)离线入库 |
| `POST /api/upload_logs` | ★登录 | 兜底:手动上传 Full Log(CSV/JSON),按手合并缓存并离线解析入库 |
| `POST /api/ai_review` `{"target":"<url或gid>"}` | ★登录 | 触发 Claude AI 复盘(每局仅一次,409=已锁定) |
| `GET /api/jobs/<gid>` | 公开 | 任务进度(running/done/failed + 阶段 + note) |
| `GET /api/health` | 公开 | 服务与库状态 |
| `GET /api/games` | 公开 | 对局列表 |
| `GET /api/game/<gid>` | 公开 | 单局统计/形象/建议 + 最大底池 + All-in |
| `GET /api/game/<gid>/series` | 公开 | 单局每人逐手累计盈亏 |
| `GET /api/game/<gid>/review` | 公开 | 复盘 Markdown |
| `GET /api/ai_review/<gid>` | 公开 | AI 复盘状态/结果 |
| `GET /api/players` / `GET /api/player/<identity>` | 公开 | 生涯概览 / 单人长期档案+演进+**当日 HUD**(player_day_stats) |
| `GET /api/rank` | 公开 | PN-Rank 水平分排行(非零和累计制)+ 算法参数 + 逐局分数曲线 |
| `GET /api/trend/all` / `GET /api/trend/day` | 公开 | 全员跨场次 / 当日累计盈亏 |

★=需登录(玩家/管理员);★★=需管理员。未登录/权限不足返回
`401 {"need_admin": true, "need_login": true}`,看板捕获后自动弹登录框,登录成功即重试原请求。

CORS 全开,仅建议本机/内网部署。

## Chrome 插件 + 服务端托管看板(自动更新架构)

**架构**:会频繁变化的部分(看板 UI、图表、导出功能)全部由服务端托管在
`http://<服务>:8787/ui/`,改 UI 只需改服务器上的 `webui/` 文件,
**所有用户零发布立即生效**;插件(`extension/`,Manifest V3)退化为薄壳,
只负责:对局页注入按钮、pokernow 同源代抓、更新检查。
插件内置固定密钥(`manifest.key`),所有用户扩展 ID 一致
(`cdlamjmomcjflfilhdglgcndppfagije`);网页看板经 `externally_connectable`
调用插件,在 pokernow 标签页内同源代抓(无跨域 Origin 头,规避限流)。

1. `chrome://extensions` → 开发者模式 →「加载已解压的扩展程序」→ 选 `extension/`。
2. 打开任意 PokerNow 对局页,右上角「📊 数据复盘」→ 新标签页打开服务端看板
   `<服务>/ui/?gid=…`;页签:本局 / Replayer / 玩家档案 / PNPP / GTO / 长期趋势 /
   AI复盘文档 / Changelog / 帮助。「Replayer」以 iframe 内嵌
   `pokernow.com/hand-replayer/game/<gid>` 官方回放播放器(懒加载,
   需浏览者本机能访问 pokernow;若对方限制内嵌导致空白,可用页内
   「在新窗口打开」按钮)。「最大底池 Top10」「All-in 时刻」表每行带
   「▶ 回放」按钮:一键切到 Replayer 并用官方深链
   `/hand-replayer/game/<gid>/hand/<hand_id>` 精准定位该手(hand_id 来自
   日志「-- starting hand #N (id: …)」标记,解析时已入 `hands` 表;
   「在新窗口打开」同样带手数)。顶栏 gid 胶囊点击亦可打开原始对局页。
3. **客户端抓取**:看板内「运行分析」/「抓取详细日志」由**你的浏览器**直连
   pokernow 抓 ledger + 每手 log_v3(限流自动退避重试、断点续抓),
   再 `POST /api/upload` 推送服务端入库/复盘/统计;失败自动回退服务端抓取。
   抓取时保持任意 pokernow 标签页开着效果最佳。
4. **导出图像**:「长期趋势」页含**当日收益变化曲线**(可选日期;有手牌日志
   按逐手、否则按场次)与**全局收益变化图**;每张图(含本局曲线/风格地图/
   玩家逐场图)右上「导出 PNG」按钮,SVG→Canvas 2x 分辨率下载。
5. **插件自更新**:后台每 6 小时及启动时对比 `GET /api/extension/manifest`;
   有新版本图标打「↑」角标,弹窗显示最新版本并**一键下载**
   `/ext/pokernow-ext.zip`(服务端按需打包 extension/ 目录);
   解压覆盖 extension/ 后在 chrome://extensions「重新加载」即可。
   UI/图表/接口类更新无需此步骤(服务端托管,即时生效)。
6. 弹窗可配置服务地址(默认 `http://101.34.67.45:8787`);看板右上角
   「🔐 登录」后用**头像下拉菜单**操作:「设置」面板收纳服务状态/主题切换/
   运行分析/抓取详细日志/上传 ledger/上传 Full Log(玩家与管理员均可);
   「个人信息」打开用户面板(头像/签名/生涯高光;管理员含用户管理与
   清空当日数据)。会话 Cookie 7 天免重复登录;未登录游客只能浏览数据。
7. 玩家档案页含「当日 HUD(按日聚合)」表:每日手数/盈亏/bb100/
   VPIP/PFR/3Bet/AF/CBet/WTSD/W$SD/当日形象(`player_day_stats`)。

使用前先启动分析服务(见上)。图表为内置 SVG 渲染(校验配色、
十字线 tooltip、明暗双主题、可直接导出),无外部 CDN 依赖。

**Material Design 3 风格 + 明暗主题**:看板 UI 为 Material You 视觉语言
(纯 CSS 实现,与 MUI 同款设计体系,零外部依赖):顶栏海拔阴影、
胶囊按钮 + 涟漪动效、主色页签指示条、色调容器徽章/状态胶囊、M3 对话框与
输入框。顶栏 🌙/☀️ 按钮**一键切换深色/浅色主题**,偏好存 localStorage,
未手动选择时跟随系统;切换后图表(含导出 PNG)自动同步配色并重绘。

**移动端适配**:看板已适配手机浏览器(微信内打开公众号发的链接即可用)——
**服务状态胶囊单独一行**(长文本自动换行,不再溢出容器)、窄屏用短标题并
隐藏冗余 gid 徽标、操作按钮自动换行拉伸、页签横向滑动、指标块一行三个、
表格与 Markdown 复盘横向滑动浏览、图表按屏宽 1:1 渲染(文字不缩小)并支持
**触摸查看数值**(抬手 2 秒后自动收起)、窄屏图例自动排到图表下方
(不遮挡曲线)、旋转/分屏自动重绘、输入控件 16px 防 iOS 聚焦缩放。

**序数日期轴(category)**:「全局收益变化图」与玩家档案的「逐场 HUD」图
只以**真实对局日期**作刻度并等距排列,中间没有对局的空窗期直接跳过
(不再出现大段中空),刻度与 tooltip 仍显示真实日期;导出 PNG 同样生效。

## 依赖

`requests`、`matplotlib`、`pandas`(旧脚本 xlsx 输出)、`flask`(服务)、
中文字体 WenQuanYi Zen Hei。
