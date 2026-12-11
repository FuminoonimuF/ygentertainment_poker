---
name: ygepn-release
description: YGEPN 项目总览与发布手册。涉及构建/发版/升级/托管/语音/看板的任务时先读本技能。覆盖:组件架构、服务端接口、安卓壳与 PC(Electron)构建、Gitee Releases 自动上传、两段式灰度升级、清单(manifest)机制、兼容闸门、回滚与历史踩坑。
---

# YGEPN 架构与升级发布手册

> 状态基线:2026-12-11。安卓 `1.7.3(code 14)` 走 Gitee;PC `1.2.2(code 14)` 走 Gitee;
> 清单(manifest)由自建服务器 `http://101.34.67.45:8787` 透传。敏感文件不入库
> (见根目录 `.gitignore`)。

## 1. 组件与目录

| 组件 | 目录 | 说明 |
| --- | --- | --- |
| 数据管线 | `pipeline/` + `run_pipeline.py` | ledger CSV / Full Log → SQLite;手牌解析、画像、PNPP、图表、复盘 |
| 服务端 | `service/app.py`(Flask:8787) | `/ui/` 看板、数据 API、语音 token/心跳/花名册、两端升级清单;`./service/run.sh 8787` 启动;日志 `logs/service.log`;**清单每次请求读磁盘,发版零重启** |
| Web 看板 | `webui/` | 本局/玩家档案/PNPP/GTO/趋势/AI 复盘/Changelog/帮助;改静态文件只需提升 `index.html` 的 `?v=` |
| 安卓壳 | `apk/` | WebView 壳 + Agora 原生语音 + 自动升级;手工构建(aapt2→javac→d8→zipalign→apksigner) |
| PC 端 | `pc/` | Electron 31 + Agora Web SDK(esbuild 打包);工具栏/语音/设置外放 |
| 扩展/文档 | `extension/`、`docs/` | `docs/voice-architecture.md`(语音架构)、`docs/release-hosting-plan.md`(托管与迁移方案) |

关键凭证/私密文件(均已 .gitignore):
`service/voice.env`(Agora AppID+证书)、`service/ai.env`、`service/admin.json`、
`service/.secret`、`apk/keystore/pokernow.keystore`(密码 pokernow123)、`*.db`、玩家头像。

## 2. 服务端接口速查

- 账号:`POST /api/login`(Cookie `pn_admin`,7 天)、`POST /api/logout`、`GET /api/me`、
  `POST /api/change_password`(验旧密码;**登录失败熔断已移除**)
- 语音:`GET /api/voice/token?channel=pn-<gid>`(Token007,证书只在服务端)、
  `POST /api/voice/heartbeat`(10s/次,25s 过期剔除)、`GET /api/voice/room`(花名册:uid/用户名/看板头像)
- 升级清单:`GET /api/app/manifest`(安卓)、`GET /api/pc/manifest`(PC)→ 透传
  `apk/dist/version.json` / `pc/dist/version.json`;
  兜底下载:`GET /api/app/download`、`GET /api/pc/download`(始终可用)

清单字段:`version_code`(单调递增整数)、`version_name`、`file`、`sha256`、`size`、
`url`(相对=走服务器;`http(s)` 绝对=外部托管)、`notes`。
客户端下载后必做 sha256 校验。

## 3. 安卓发版

依赖:JDK17、Android SDK `platforms;android-34` + `build-tools;34.0.0`、
`apk/libs/agora-voice.aar`(72MB,不在仓库;`apk/tools/fetch-sdk.sh` 下载)。

```bash
cd apk
# A. 走自建服务器(默认)
VER_NAME=x.y.z VER_CODE=n VER_NOTES="说明" ./build.sh
# B. 自动传 Gitee 并把清单 url 指向 Gitee(tag 默认 apk-v<VER>)
GITEE_REPO=fumino/ygentertainment_pokernow GITEE_TOKEN=<token> \
  VER_NAME=x.y.z VER_CODE=n VER_NOTES="说明" ./build.sh
# C. 用已构建的历史 APK 仅重发清单(不重编译)
NOTES="..." ./tools/switch_release.sh dist/YGEPN-vX.Y.Z.apk X.Y.Z <code> [gitee_tag]
```

- 产物:`dist/YGEPN.apk` + `dist/version.json`;版本化归档 `dist/YGEPN-v<ver>.apk`;
- `LOCAL=1` 只出 `dist/local/` 本地产物、不动发布;
- 体积优化已内置:裁剪 Agora 7 个语音无关扩展库(约省 43MB,25MB 全功能包);
  极限瘦身可做「无语音过渡壳」(见 §7)。

## 4. PC 发版

```bash
cd pc
# 全自动:编译→建/复用 Gitee 发行版→上传→HEAD 校验→写清单
GITEE_REPO=fumino/ygentertainment_pokernow GITEE_TOKEN=<token> \
  VER=x.y.z CODE=n NOTES="说明" ./tools/build.sh
```

- 产物 `dist/YGEPN-PC-win32-x64-v<ver>.tar.xz`(约 75MB;裁剪 55 套 locale 至中/英/繁 +
  去 Chromium 许可 HTML + tar.xz 压缩);
- **版本号必须在打包前写入 package.json**——`--app-version` 只改 exe 资源、不改 asar 内版本,
  否则 `app.getVersion()` 永远 1.0.0(build.sh 已内置注入/还原);
- 客户端自更新:流式下载+进度 IPC → sha256 → `update.bat`(Windows `tar` 按 magic 识别 xz)
  等待退出→解压覆盖→重启;要求 Win10 1803+;
- 更新包落位:`<解压目录>/YGEPN-PC-update.zip` 与 `update.bat`(exe 上一级目录)。

## 5. 托管与地址机制(迁移友好)

- 二进制托管:**Gitee Releases**(实测 2.1MB/s;仓库须公开,匿名直链
  `https://gitee.com/fumino/ygentertainment_pokernow/releases/download/<tag>/<file>`);
  tag 约定:`pc-v<ver>` / `apk-v<ver>`;单附件 ≤100MB;
- `BIN_BASE` 环境变量:发版时指定即把清单 url 写为该基址+文件名;
- **兼容闸门**:PC ≤1.0.9 只认相对地址(必须 ≥1.1.0 才能切外部);
  安卓 ≤1.7.1 忽略清单 url、固定打服务器端点(切换后仍可从服务器兜底升级,不会失败),
  ≥1.7.2 支持绝对地址;
- 换平台/回滚:改 `BIN_BASE` 重发清单即可,客户端零改动;服务器 `/api/*/download`
  与 `dist/` 归档永续兜底。

## 6. 灰度升级模板(移动端两段式)

1. 先发「小体积过渡版」走服务器(如 1.7.2-lite,108KB),把「支持外部地址的新更新逻辑」铺到设备;
2. 覆盖足够后切全功能版走 Gitee:
   `./tools/switch_release.sh dist/YGEPN-v<ver>.apk <ver> <code> apk-v<ver>`;
3. 漏升过渡版的旧设备也能从服务器直接升级(见 §5 兼容闸门)。

## 7. 无语音过渡壳(极简包)做法

- 复制 `apk/` 到临时目录(**不要提交**),放入 3 个 Agora 编译桩
  (`io.agora.rtc2.{Constants,IRtcEngineEventHandler,RtcEngine}`),不放 `libs/*.aar`、
  `agora.properties` 留空 → `BuildConfig.AGORA_APP_ID=""` 时语音入口自动隐藏;
- **必须拷贝原 `keystore/`**,否则会生成新密钥导致无法覆盖安装;
- `LOCAL=1 VER_NAME=… VER_CODE=… ./build.sh` → 约 108KB;再用 `switch_release.sh` 发布。

## 8. 提交与文档约定

- 提交信息:Conventional Commits(`fix(pc): …`、`feat(apk): …`、`docs(skill): …`);
- 更新日志三处同步:看板 `webui/lib/changelog.js`、PC `pc/src/renderer/app.js` 的 `CHANGELOG`、
  发布清单 `notes`;改 webui 静态文件后提升 `index.html` 的 `?v=`;
- 文档:架构变更同步 `docs/`;发版/托管变化同步 `docs/release-hosting-plan.md`。

## 9. 历史踩坑(避免重复)

- Agora 原生与 Web SDK API 不同:Web `enableAudioVolumeIndicator()`/`setVolume()`/音量 0~100;
  原生 `enableAudioVolumeIndication(300,3,true)`/`setPlaybackVolume`/0~255;`joinChannel` 四参;
- Electron 必须 `autoplay-policy=no-user-gesture-required`,否则远端音轨静默不播;
- Electron 渲染层(file://)直连 http 服务有 CORS 类静默失败 → 全部服务端请求走主进程 IPC;
- 安卓 SPA 换址(pokernow 建局用 pushState)不触发 onPageStarted → JS 桥劫持 history + URL 轮询;
- 看板 `md()` 按行解析:Markdown 段落/列表必须单行,硬换行会被拆成多个 `<p>`;
- 安卓 `aapt2 link` 的 `--version-code/--version-name` 不覆盖 manifest 属性,需两处同步;
- 升级下载路径计算:exe 在 `<解压目录>/YGEPN-PC-win32-x64/`,更新包应落在 `<解压目录>`;
- Gitee 上传:同名附件同 tag 重复上传会失败(换 tag 或删旧附件);`gitee_release.sh`
  会自动查找同 tag 发行版并复用。

## 10. 常用校验命令

```bash
curl -s http://101.34.67.45:8787/api/app/manifest      # 安卓清单
curl -s http://101.34.67.45:8787/api/pc/manifest       # PC 清单
curl -sIL -A "Mozilla/5.0" "<清单里的绝对地址>" | grep -iE "HTTP/|content-length"
sha256sum <本地包>                                     # 与清单 sha256 对照
~/android-sdk/build-tools/34.0.0/apksigner verify <apk>  # 签名
git -C /home/ubuntu/wechat_pokernow log --oneline -5   # 提交历史
```