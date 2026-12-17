# 前端模块结构

零构建、浏览器原生 ES 模块。两个入口:

- `main.js` — 牌桌主界面(`<script type="module">`)
- `replayer-main.js` — 手牌复局器

`i18n.js` 仍是经典脚本,先行加载并暴露 `window.I18N`;模块内统一通过 `core/i18n.js` 访问。

## 依赖规则(禁止循环)

```
core/* + common/* → state → features/* → features/render → ui/bind → main
net/ws 只通过 main 注入的回调触达 features,不反向 import
```

- `core/*`(主界面与复局器共享的基础工具)不 import 任何 feature。
- `state/rt.js` 不 import 任何东西;跨组件可变状态放这里,组件通过 `rt.*` 读写。
- `net/ws.js` 提供 `initWs(hooks)`;入口把 `render`/`showTable` 等接到回调上。
- `features/table/board.js` 提供 `initBoard(onUpdate)`,用于跑马结束时回调 `render()`,断开 board ↔ render 循环。
- 组件私有状态留在各自模块,通过访问器导出共享(`getRaiseLimits`、`getShowChoices`、`showClockState`、`chipAmounts` 等)。

## 状态归属

| 模块 | 状态 |
|---|---|
| `state/rt.js` | ws、STATE、LOBBY、ME、NAME、currentTable、pendingTable、inTable |
| `features/table/board.js` | boardView、ritCommonLen |
| `features/table/seats.js` | seatEls、emptyEls、showChoices、showClock |
| `features/table/actions.js` | raiseLimits、preAction、preHand、actionLockUntil、allInBypass、allInConfirm |
| `features/table/timers.js` | turnClock、timerTick |
| `features/appearance.js` | cloth、cardFace、cardBack |
| `features/table/history.js` | histTab |
| `replayer/state.js` | 复局器全部运行时状态(帧、播放进度、手牌列表等) |

## CSS

`style.css` / `replayer.css` 只保留按原声明顺序排列的 `@import`,各组件样式在 `css/` 下。拆分只做连续区间切割,未合并或重排覆盖规则;调整样式时先确认级联顺序。