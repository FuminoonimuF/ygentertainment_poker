# YGEPN —— PokerNow 安卓壳 APK

把 <https://www.pokernow.com/start-game> 套一个安卓 APP 壳:启动即**沉浸式全屏**
WebView 直达开局页。图标使用**dark 版 YG monogram**(`art/yg-logo-dark.png`,
源自 `webui/img/yg-logo-dark.png`)配深色底;应用名 **YGEPN**。

## 产物

- `dist/YGEPN.apk`(留档副本 `dist/YGEPN-v<版本>.apk`)—— 已 zipalign +
  apksigner(v1+v2+v3)签名,可直接安装
- 包名 `com.yg.pokernow`,minSdk 21(Android 5.0+),targetSdk 34;当前 v1.1.0(versionCode 2)

安装:`adb install -r dist/YGEPN.apk`(或把 apk 传到手机点击安装,
需允许「安装未知应用」)。

## 壳内行为

- 启动加载 `https://www.pokernow.com/start-game`;JS / DOM Storage 已开启
  (pokernow 必需);
- **全屏**:无状态栏、无导航栏(主题 `windowFullscreen` + 沉浸式 sticky,
  下拉系统栏收回后自动复原),顶部不显示任何系统内容;
- **顶部加载进度条**:页面加载时顶缘 3dp 细条按 WebChrome 进度推进,加载完成自动隐去;
- **自定义菜单**:半透明悬浮「⋮」按钮(**可拖动**,松手记忆位置,下次启动复原;
  轻点=唤出菜单,位移超过 touchSlop 才判定为拖动)→ 弹出菜单:
  **新游戏**(回到 start-game 开局页)/ **刷新**(webview reload)/
  **打开看板**(载入 `MainActivity.DASHBOARD_URL`,默认
  `http://101.34.67.45:8787/ui/`,换服务器改该常量重编)/ **退出**(finish);
- **剪贴板检测**:进入应用(onResume + 窗口获焦后补检,兼容国产 ROM 剪贴板服务
  就绪慢)时若系统剪贴板含 `pokernow.com/games/<gid>` 链接(文本或 URI 载体都认),
  弹窗询问「是否直接打开本局」;同一条剪贴板内容只询问一次;(Android 12+ 系统会
  同时显示「已粘贴」提示,属系统行为)
- **加入游戏(菜单)**:剪贴板没识别到时的兜底——手动粘贴完整链接、`games/<gid>`
  片段或裸 gid 均可,自动补全后打开;
- **返回游戏**:打开看板后左下角出现「返回游戏」悬浮胶囊,一键回到进看板前
  最后停留的 pokernow 页面(离开看板页自动隐藏);
- **桌内语音(Agora, v1.6.0 起)**:游戏页右上角悬浮麦按钮——轻点=加入本局语音房
  (房号 = `pn-<gid>`,同局玩家自动同房)/静音切换,长按=离开语音;通话期间前台
  服务保活,切后台不断麦。**未配置 AppID 时按钮自动隐藏**,其余功能不受影响;
- **自动升级**:启动时静默拉取 `SERVER + /api/app/manifest` 比对 versionCode,
  有新版本弹窗(显示更新说明)→ 下载(顶部进度对话框)→ **sha256 校验** →
  调起系统安装器(自实现只读 ContentProvider 供包安装器读包,免 androidx);
  Android 8+ 首次会引导授权「安装未知应用」。菜单「检查更新」可手动触发;
- 返回键 = 网页后退,不能后退时才退出 Activity;
- http(s) 链接一律留在壳内;`mailto:` 等非 http scheme 交系统处理;
- 站点若 `window.open` 弹新窗,目标 URL 收回主 WebView,开局流程不断;
- 断网/加载失败显示深色错误页,带「重试」按钮;
- 窗口/状态栏/导航栏/图标统一深色 `#17191D`,与看板深色主题同系;
- 屏幕旋转等配置变化不重建 WebView(`configChanges`),页面不重载。

## 目录结构

```
apk/
├── build.sh                 # 一键构建(无 Gradle:aapt2→javac→d8→zipalign→apksigner)
├── keystore/pokernow.keystore  # 签名库(首次构建自动生成,密码 pokernow123)
├── dist/                    # 构建产物
├── art/yg-logo-dark.png     # 图标源图(dark 版 monogram)
├── tools/
│   ├── make_icons.py        # 源图 → 各密度 mipmap + 自适应前景(PIL)
│   └── add_dex.py           # classes.dex 注入未签名 APK
└── app/src/main/
    ├── AndroidManifest.xml
    ├── java/com/yg/pokernow/MainActivity.java   # 唯一 Activity:WebView 壳
    └── res/                 # values(名称/颜色/深色主题)、mipmap 图标、
                             # mipmap-anydpi-v26 自适应图标、drawable-nodpi 前景
```

## 重新构建

依赖:JDK 17+、python3(PIL)、Android SDK 的 `platforms;android-34` 与
`build-tools;34.0.0`(默认取 `$ANDROID_HOME` 或 `~/android-sdk`)。

```bash
./build.sh                     # 产物 dist/PokerNow-v<VER_NAME>.apk
VER_NAME=1.1.0 VER_CODE=2 ./build.sh    # 升版本
python3 tools/make_icons.py art/yg-logo-dark.png app/src/main/res  # 换图标后重生成
```

构建管线(刻意不用 Gradle,零 androidx 依赖,产物仅 ~50KB):
`aapt2 compile/link → javac(against android.jar)→ d8 → 注入 dex → zipalign → apksigner`。

## 签名说明

`keystore/pokernow.keystore` 为自签(RSA 2048,有效期 10000 天,密码
`pokernow123`),仅供内部分发。**升级安装要求签名一致**:后续版本必须用同一
keystore;若正式对外分发,请自行换新库(换库后旧包无法覆盖安装,需卸载重装)。

## 验证情况

- `apksigner verify`:v1/v2/v3 签名全部通过;
- `aapt2 dump badging`:包名/权限/launchable-activity/minSdk/targetSdk 正确;
- dex 含 `MainActivity` 及内部类,资源含全密度图标与自适应图标;
- 本机构建环境无 KVM/内存不足,未跑模拟器真机验证;安装后如有站点兼容问题
  (如 UA 嗅探),优先调整 `MainActivity` 的 `setUserAgentString`。

## 语音(Agora)配置与本地测试

1. <https://console.agora.io> 创建项目(场景选**语音**),复制 App ID;
2. 填入 `apk/agora.properties`:`AGORA_APP_ID=你的AppID`(留空=不启用语音);
3. 本地测试包(不影响线上发布):`LOCAL=1 ./build.sh` →
   `dist/local/YGEPN-v<ver>-local.apk`,`adb install -r` 安装;
4. 两台手机进同一局游戏(`/games/<gid>` 相同)→ 点麦按钮授权麦克风 → 互通;
5. 测完满意后 `./build.sh` 正式发版(走自动升级链路)。

集成方式(无 Gradle):`libs/agora-voice.aar`(Maven `io.agora.rtc:agora-special-voice`
4.6.3.1,纯语音特化包)构建时解包——Java API(`libs/agora-rtc-sdk.jar`)进 dex,
native `.so` 仅保留 `arm64-v8a / armeabi-v7a` 以 STORED+页对齐方式入包;
媒体流走 Agora 边缘节点,**不经过自建服务器**。

## 自动升级与发版流程

服务端(`service/app.py`)两个公开接口,均**每次请求读磁盘**:

- `GET /api/app/manifest` → 透传 `apk/dist/version.json`
  (version_code / version_name / sha256 / size / 下载路径 / 更新说明);
- `GET /api/app/download` → 下发 `apk/dist/YGEPN.apk`。

**发版 = 跑一次构建**,无需重启服务、无需其他操作:

```bash
cd apk
VER_NAME=1.4.0 VER_CODE=5 VER_NOTES="本次更新说明" ./build.sh
```

构建会同时产出 `dist/YGEPN.apk`、留档副本与 `dist/version.json`;客户端下次
启动(或菜单「检查更新」)即发现新版本并一键安装。

> 注意:**v1.3.0 之前的旧包没有升级客户端**,需手动安装一次 YGEPN.apk;
> 自 v1.3.0 起的后续版本均可自动升级。升级要求签名一致(同一 keystore)。

## 账号与个人设置(v1.7.0 起)

- **启动首屏**:Material 深色动画(YG monogram 缩放淡入 + 标题上浮 + 线性进度),
  动画期间后台校验看板会话;
- **登录页**:沿用看板账号体系(`POST /api/login`,Cookie `pn_admin` 7 天);
  记住用户(Cookie+用户名持久化,下次预填用户名);会话同步进 WebView
  CookieManager,壳内打开看板即为登录态;
- **菜单→设置**:个人设置页含**修改密码**(验旧密码,`/api/change_password`)
  与**登出**(`/api/logout` 清本地+WebView Cookie 后回登录页);未登录时显示「去登录」;
- **昵称代填**:start-game 页自动把登录名填入 `placeholder="Your Nickname"` 的
  输入框(原生 value setter + input 事件,兼容受控组件;加载后 0/0.7/1.8s 三次注入)。

## 版本记录

- **v1.7.1(2026-12-09,versionCode 12,未发布/本地测试)**:修复 pushState 建局后
  麦按钮不亮(JS 路由钩子 + URL 轮询双监听,游戏页即时持久化);语音房花名册
  (uid=登录名哈希,服务端 `/api/voice/heartbeat|room` 登记用户名与看板头像,
  详情面板圆形头像 + 「说话中」实时标记,无头像用看板同款首字母默认头像);
  检查更新移入设置页,设置页新增更新日志;首屏文案改 YGEntertainment PokerNow/绿色竞技;
- **v1.7.0(2026-12-09,versionCode 11,未发布/本地测试)**:启动首屏动画;登录页
  (看板账号体系+记住用户);设置页(修改密码/登出);start-game 昵称代填;
- **v1.6.1~v1.6.3(2026-12-09,versionCode 8~10,未发布/本地测试)**:修 Agora 110
  (服务端签 Token007 token,证书仅存 `service/voice.env`);扬声器外放修复「入房
  无声」;麦按钮声波+可拖动;语音房详情面板(加入/退出/听筒开关+实时诊断);
  游戏保活(拦截自重定向回 start-game、回前台自愈、游戏页持久化);
- **v1.6.0(2026-12-09,versionCode 7,未发布/本地测试)**:集成 Agora 桌内语音
  (游戏页悬浮麦按钮:加入/静音/长按离房,房号=对局 gid,前台服务保活);
  构建支持 `LOCAL=1` 只出本地产物不发布;
- **v1.5.0(2026-12-08,versionCode 6)**:悬浮菜单按钮可拖动,松手记忆位置;
- **v1.4.0(2026-12-08,versionCode 5)**:看板页新增「返回游戏」悬浮按钮,
  一键回到进看板前那局游戏;
- **v1.3.0(2026-12-08,versionCode 4)**:自动升级(服务器发版 + sha256 校验 +
  引导安装授权);菜单新增「加入游戏」(手动填链接/gid)与「检查更新」;
  修复看板 http 地址被 cleartext 策略拦截(改为仅对服务器 IP 放行的
  network-security-config);剪贴板检测加固(窗口获焦后补检、遍历全部 clip 项、
  兼容 URI 载体);
- **v1.2.0(2026-12-08,versionCode 3)**:看板地址改为
  `http://101.34.67.45:8787/ui/`;新增顶部加载进度条;菜单新增「新游戏」
  (直达 start-game);
- **v1.1.0(2026-12-08,versionCode 2)**:应用更名 YGEPN(产物 `YGEPN.apk`);
  新增悬浮自定义菜单(刷新/打开看板/退出);沉浸式全屏(隐藏状态栏与导航栏);
  进入应用时检测剪贴板游戏链接并询问是否直接打开本局;
- **v1.0.0(2026-12-08,versionCode 1)**:初版 WebView 壳(dark 版图标、返回键后退、
  错误页重试、弹窗收回主 WebView)。
