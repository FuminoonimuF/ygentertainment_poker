---
name: ygepn-efficient-dev
description: YGEPN 项目省 token 开发技能。用于本仓库(游戏/Beta 牌桌/管道/看板)的日常改动:先最小上下文再动手、分级验证、只读 report.json 不例行看图、资源与 GIF 检查边界、精简输出、新分支、不随意 push。
---

# YGEPN 省 token 开发技能

## 1. 最小上下文

- 只读需要的文件与片段:`read` 带 `offset/limit`,用 `grep` 定位符号后精读。
- 优先相信已有文档:`game/README.md`(协议/行为)、`game/web/js/README.md`(前端依赖规则)、
  `docs/`(架构/托管)、`.claude/skills/ygepn-release/SKILL.md`(发版)。
- 不整文件重写;用精确补丁。改前端前先确认 CSS 级联顺序(`style.css` 的 `@import` 顺序)。

## 2. 验证分级

按改动风险从小到大:

1. 语法: `python -m py_compile <files>` / `node --check <files>`;
2. 单元: `python -m unittest game.tests.<module> -v`(只跑相关模块);
3. 集成: 起 8001(uvicorn)+ 8787(Flask),用 WS 脚本跑一手(创建/入座/动作/结算);
4. 可视化: `cd game/tests/visual && pnpm test`(只跑受影响场景)。

- 不要每次都跑全量;先跑最可能暴露问题的那一级。
- 报告里写清楚"跑了什么、结果、没跑什么及原因"。

## 3. 可视化与资源

- 只读 `out/report.json` 的 `ok`/失败步骤;不例行逐张看截图。
- 仅在以下情况看图:新增/修改动画、布局明显异常、断言都过但肉眼可疑。
- GIF 是产物,不入库;需要时本地重新生成。
- 音效/图片遵循"原创或合成":本仓库现有 `throw/*.svg`、`rocket/*.svg`、`sfx/throw-*.wav`
  都是脚本生成的原创资源(`tools/gen_*`),不要引入来源不明的素材。

## 4. 输出

- 回话精简:结论 + 关键数据(通过条数、耗时、产物路径)+ 风险,不贴大段日志。
- 代码注释只写"为什么",不写"是什么"。

## 5. Git

- 新改动一律开新分支(`feat/…`、`fix/…`),不直接改 `master`。
- 不随意 `push`;推送/发版需要明确授权。
- 提交信息用 Conventional Commits;一次提交只做一件事。

## 6. 环境备忘(本机)

- Python 运行时: DSH 自带,已装 fastapi/uvicorn/websockets/httpx/requests/flask/matplotlib。
- Node: DSH 自带 node 24;包管理器用 pnpm(npm 未安装)。
- Playwright: 用 `playwright-core` + 本机 Edge(`channel: "msedge"`),无需下载浏览器。
- 录屏 GIF: 需要 Playwright 的 ffmpeg 与系统 ffmpeg(`FFMPEG_PATH`)。
- Android: JDK17 + Android SDK(build-tools 34 / platform 34)在 `D:\poker\_tools`。
