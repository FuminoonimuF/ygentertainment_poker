# 娱乐层(2026-12-20)

本轮做 4 个功能;**每周 MVP 榜单暂不做**(需要跨会话持久化,按讨论先搁置)。

## 1. 连胜「火热手感」

- 服务端 `game/entertainment.py`:`update_streaks` 记录每人连续赢手数(分池时每个赢家都 +1),
  **达到 3 之后每赢一手都生成 `streak` 事件**(3、4、5…);其他人清零。
- `state.seats[].streak` 下发连胜数,客户端**常驻**显示「火热手感 ×N」标签;
  继续赢则数字 +1,输一手(state 里归零)标签淡出。
- `Room._finish_hand` 结算时更新,并在状态广播之后通过 `flush_events` 发全桌。
- 前端 `features/entertainment.js`:
  - `syncStreakTags`:按 `state.seats[].streak` 常驻渲染:
    - **火焰环**:canvas 沿名牌四边采样,火舌朝外舔(不向上升),持续燃烧,
      连胜每 +1 触发一次蹿高脉冲(boost 0.9s);断线重连也不丢;
    - **标签**:牌局结束时短暂显示 2.6 秒「火热手感 +N」;竖屏放在名牌内部顶部,
      横屏浮在名牌外侧上角,并会自动换边避开真实的牌面与底池。
      **不常驻**,输一手即随火焰环一起熄灭;座位位移有 0.25s 过渡,标签与火焰环每帧跟随。
    - **火焰强度**:连胜越多烧得越旺——火舌更长/更密/更亮(3 连胜起,约 2 倍封顶),
      并随连胜增加飞出更多火星。
  - `playStreak`:每次连胜触发一次名牌金光脉冲与上扬三连音 `sfx/streak.wav`。

## 2. 结算:底池筹码飞向赢家

- `renderEntertainment` 在 `state.result` 变化时触发 `flyChips`:按每个赢家赢得金额生成
  3–6 枚筹码(金额越大越多),从底池标签位置沿弧线飞向赢家座位,错峰 50ms 出发。
- 纯 CSS 动画(`--dx/--dy/--d`),只改 transform/opacity;1.1s 后自动清理。

## 3. Bad Beat 特效(底池 > 10000)

- 服务端 `entertainment.detect_bad_beat`:摊牌且公共牌 5 张、底池 **严格大于** 10000 时,
  用 turn 的 4 张公共牌算每人最佳牌型,若 turn 领先者最终没赢下底池,且其 turn 牌型 ≥ 两对,
  则生成 `badbeat` 事件(含领先牌型与被反超对象)。
- 前端:全屏压暗 + 大字「**天塌了**」+ 反超说明与底池 + 牌桌轻微震动 + 下坠不和谐音 `sfx/badbeat.wav`,3.6s 后淡出。
- `prefers-reduced-motion` 下关闭震动。

## 4. 战绩分享图

- 顶栏新增「战绩」按钮(有结果时高亮)。
- `buildShareCanvas` 在本机用 canvas 绘制 900×620 @2x 图片:品牌、手牌编号、公共牌、
  底池、赢家与金额、摊牌亮出的底牌。
- 三个出口:
  - **分享**:`navigator.share({files})`(手机浏览器/微信内可调起系统分享面板);
  - **保存图片**:`<a download>` 下载 PNG;
  - 微信 WebView 不支持分享 API 时,提示「长按图片可保存,再发送给好友」。
- 不经过服务器,不上传任何数据。

## 测试

```text
python -m unittest game.tests.test_entertainment -v      # 13 条
python -m unittest game.tests.test_interactions game.tests.test_celebrations \
                   game.tests.test_bots game.tests.test_entertainment \
                   game.tests.test_engine                 # 44 条 OK

cd game/tests/visual && node record.js
[ok] allin-river  [ok] entertainment  [ok] recover  [ok] rocket  [ok] throw
report ok=true total=59.9s
```

新场景 `entertainment` 覆盖:连胜徽章/火焰/座位高亮与自动清理、筹码飞行数量与清理、
Bad Beat 弹层内容与自动消失、分享图 canvas 非空与关闭按钮。

## 竖屏适配(390x844)

- 连胜火焰环/标签、筹码飞行、天塌了、分享弹窗、火箭都在竖屏下验证过:
  标签不越出视口、弹窗不超出宽度、火箭文案不超宽。
- 火箭飞行距离改为按牌桌实际尺寸计算(--rk-tx/--rk-ty),避免竖屏用 h 时飞出画面;
  窄屏火箭放大到 88x120。
- 可视化测试默认**横屏 + 竖屏各跑一遍**(<name> 与 <name>@portrait)。

## 未做

- **每周 MVP 榜单**:需要跨会话持久化(周统计 + 每位玩家"本周是否已看过"),暂缓。
