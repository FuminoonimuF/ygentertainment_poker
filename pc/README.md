# YGEPN-PC(Windows 客户端)

把移动端 YGEPN 的全部能力复刻到 Windows PC,UI 同系 Material 深色;
PC 宽屏把工具栏、语音房面板、设置面板**全部外放**(移动端因屏小收进悬浮菜单)。

技术栈:**Electron 31**(Chromium,网页兼容性与移动端 WebView 对齐)+
**Agora Web SDK 4**(语音,esbuild 打包进渲染层,免原生模块)+
**@electron/packager** 交叉出 win32-x64 包。与移动端**同一房间号、同一 uid 哈希**,
手机与 PC 同局互通。

## 功能清单(与移动端对齐)

| 能力 | PC 形态 |
| --- | --- |
| 对局壳 | 主区 webview 直达 `pokernow.com/start-game`,JS/DOM Storage 全开 |
| 首屏 | 同风格 Material 深色动画(YG monogram + YGEntertainment PokerNow + 绿色竞技) |
| 账号 | 看板同一套登录(`pn_admin` Cookie 7 天,记住用户);Cookie 同步进 webview 会话,壳内看板即登录态 |
| 工具栏 | 新游戏 / 加入游戏(链接或 gid)/ 刷新 / 看板 / 返回游戏(看板页出现)/ 麦按钮 / 语音房 / 设置 |
| 桌内语音 | 麦按钮(声波+三态底色)加入/静音;语音房面板:加入/退出/静音麦/静音播放/花名册(圆形看板头像+「说话中」标记);与服务端 token/heartbeat/room 接口同源 |
| 游戏保活 | 拦截站点自重定向回 start-game;`did-navigate-in-page` 监听 SPA 换址;回焦点自愈;游戏页持久化 |
| 剪贴板 | 启动/回焦点检测 pokernow 游戏链接,弹窗一键打开本局 |
| 昵称代填 | start-game 页自动填入登录名(受控组件兼容) |
| 设置 | 修改密码(验旧)/ 登出 / 检查更新 / 更新日志 |
| 自动升级 | 设置或启动时比对 `/api/pc/manifest`;下载 zip(sha256 校验)→「重启并更新」→ `update.bat` 等退出后 tar 解压覆盖并重启应用 |
| 加载进度 | 工具栏下细条 indeterminate |

## 目录

```
pc/
├── package.json / .npmrc(npmmirror + electron 镜像)
├── src/
│   ├── main.js        主进程:窗口/会话/剪贴板/PC 升级(下载+bat 自替换)
│   ├── preload.js     contextBridge 受控 API
│   └── renderer/      index.html / styles.css / app.js / config.js
│       ├── voice-src.js      Agora Web SDK 封装(esbuild 入口)
│       └── voice.bundle.js   构建产物(勿手改)
├── assets/            icon.png / icon.ico(dark 版 YG monogram)
├── tools/build.sh     一键构建+发版
└── dist/              YGEPN-PC-win32-x64-vX.Y.Z.zip + version.json(发布清单)
```

## 构建与发版

依赖:Node 18+;首次 `npm install`(走 .npmrc 镜像)。

```bash
NOTES="更新说明" VER=1.1.0 CODE=2 ./tools/build.sh
```

流程:esbuild 语音包 → electron-packager(win32-x64, asar)→ 裁剪语言包/许可 →
tar.xz 打包 → `dist/version.json`(version_code/version_name/sha256/size/notes)。
服务端 `/api/pc/manifest`、`/api/pc/download` 每次请求读磁盘,**发版零重启**;
客户端下次启动或「检查更新」即收到推送。

## Windows 安装

发布包为 **`YGEPN-PC-win32-x64-vX.Y.Z.tar.xz`(约 75MB)**:
- **命令行解压**(Win10 1803+ 自带 tar):`tar -xf YGEPN-PC-win32-x64-vX.Y.Z.tar.xz`
- 或使用 **7-Zip / WinRAR** 右键解压;
- 解压到任意目录(如 `D:\YGEPN\`)→ 运行 `YGEPN-PC-win32-x64\YGEPN-PC.exe`。

> 包内已裁剪至中/英/繁三套语言包(体积 107MB→75MB,适配 Gitee 100MB 限制);
> 自动更新下载的同一格式由 `update.bat` 里的 Windows `tar` 自动识别 xz,无需手动操作。

首次安装也可直接从 Gitee Releases 下载该 tar.xz 解压。

## 与移动端共用的服务端接口

- `POST /api/login`、`/api/logout`、`/api/change_password`、`GET /api/me`(账号)
- `GET /api/voice/token`、`POST /api/voice/heartbeat`、`GET /api/voice/room`(语音)
- `GET /api/app/manifest|download`(安卓升级)、`GET /api/pc/manifest|download`(PC 升级)

## 已知限制

- 构建/打包在 Linux 交叉完成,Windows 真机未实测(本机无 Windows 环境);
  若个别站点行为差异,优先检查 `renderer/app.js` 的导航拦截与代填时机;
- 「静音播放」为 Web SDK 的播放音量开关(PC 无听筒概念,对应移动端扬声器开关位);
- 语音需麦克风权限,Windows 首次使用会弹系统授权。
