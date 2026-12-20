# 可视化测试(道具互动 / 底池火箭)

不依赖真实服务、账号或生产数据:静态托管真实 `game/web`,用本地 mock 接口和假 WebSocket 驱动,
Playwright 录屏,ffmpeg 的 palettegen/paletteuse 编码 GIF,并写出 `report.json`。

## 首次准备

```bash
cd game/tests/visual
pnpm install          # 或 npm install
```

- 浏览器:优先用本机 Edge(`channel: "msedge"`),没有则退回 `playwright-core` 自带 Chromium;
  可用 `BROWSER_CHANNEL=chrome` 指定。
- 录屏(GIF)需要两个 ffmpeg:
  1. Playwright 自带 ffmpeg(仅用于录屏):`npx playwright install ffmpeg`;
  2. 系统 ffmpeg(用于 GIF 编码),通过 `FFMPEG_PATH` 指定,或放进 PATH。

## 命令

```bash
pnpm test             # throw + rocket 全部场景
pnpm preview:throw    # 只录道具互动
pnpm preview:rocket   # 只录火箭
```

产物在 `out/<scenario>/`:

- `<scenario>.gif` — 录屏转成的 GIF(640 宽,12fps,无声音)
- `NN-*.png` — 关键步骤截图
- `video/*.webm` — Playwright 原始录屏
- `../report.json` — 每个场景的 `ok`、步骤断言、console/page error

`node_modules/` 与 `out/` 由目录级 `.gitignore` 忽略,不入库。

## 场景

| 场景 | 覆盖点 |
|---|---|
| `scenarios/throw.js` | 选择栏默认收起、底部紧凑栏(不遮挡公共牌)、3 个道具、图标 28px、可投掷座位高亮、选道具后点头像投掷并发出 `{t:"throw"}`、远端事件动画与飞溅、目标座位抖动、Esc/× 收起、资料卡「互动」入口 |
| `scenarios/rocket.js` | 初始不显示、`{t:"rocket"}` 后显示火箭/尾焰/烟雾、文案「底池突破 10,000!」、特效层不挡点击、同一 `hand_id` 不重复播放、特效结束后隐藏 |

## mock 说明

`mock_server.js` 以 `/game/` 前缀托管页面与素材(与线上 Flask 路径一致),并注入:

- `/api/me`、`/api/login`、`/api/player/*`、`/api/rank/*` 的假响应;
- 页面内 `FakeWS`:连上后自动从 `/game/__mock/state` 拉一次牌桌状态并推送;
- `window.__mockEmit(obj)` 模拟服务端推送(如 `throw` / `rocket`);
- `window.__mock.sent` 记录页面发出的所有 WS 消息,供断言。

单独预览: `node mock_server.js`,然后浏览器打开输出的地址。
