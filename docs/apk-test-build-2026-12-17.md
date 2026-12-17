# 测试 APK(改名包)构建记录 — 2026-12-17

目标:做一个与正式包可共存的手机测试包,验证「道具互动 / 底池火箭」。

## 产物

| 项 | 值 |
|---|---|
| 文件 | `D:\poker\YGEPN-互动测试-2.0.0-throwtest.apk` |
| 包名 | `com.yg.ygepntest` |
| 应用名 | YGEPN 互动测试 |
| 版本 | versionName `2.0.0-throwtest` / versionCode `101` |
| 大小 | ≈140 KB(未集成 Agora) |
| 签名 | 自建 keystore(v1/v2/v3 均通过) |
| 服务器 | `http://192.168.3.154:8787` |

## 构建方式(不改仓库里的 apk/)

1. 复制 `apk/` 到临时目录(例:`D:\poker\apk-test\apk`),**不要提交**。
2. 替换包名:`com.yg.pokernow` → `com.yg.ygepntest`(java/xml/build.sh),
   源码目录 `app/src/main/java/com/yg/pokernow` → `.../ygepntest`。
3. `res/values/strings.xml` 的 `app_name` → `YGEPN 互动测试`。
4. `MainActivity.java` 的 `SERVER` / `TABLE_URL` → `http://192.168.3.154:8787`。
5. 无 Agora AAR 时补 3 个编译桩:`io/agora/rtc2/{Constants,IRtcEngineEventHandler,RtcEngine}.java`,
   并把 `apk/agora.properties` 的 AppID 清空(语音入口自动隐藏)。
6. `build.sh` 在 Windows 下的三处必要修改:
   - `mkdir/cat` 的 `build/gen/com/yg/...` 路径跟着包名改;
   - `sources.txt` / `classes.txt` 用 `cygpath -w` 写 **Windows 路径**(javac/d8 不认 MSYS 路径);
   - `-classpath` / `--lib` 的 android.jar 也转成 Windows 路径。
7. 构建:

```bash
# git-bash,JDK17 + Android SDK(build-tools 34.0.0 / platforms/android-34)
LOCAL=1 VER_NAME=2.0.0-throwtest VER_CODE=101 ./build.sh
```

产物:`dist/local/YGEPN-TEST_2.0.0-throwtest.apk`。

## 本机工具链(都不在仓库里)

- JDK:Temurin 17.0.21.1(`D:\poker\_tools\jdk`)
- Android SDK:`D:\poker\_tools\android-sdk`
  - `build-tools/34.0.0`(官方 zip 解压后目录名是 `android-14`,需改名)
  - `platforms/android-34`(`platform-34-ext7_r03.zip`)
- build-tools 的 `d8` / `apksigner` 在 Windows 上只有 `.bat`,
  需在 build-tools 目录补无扩展名的 sh shim(`exec cmd //c ...`)才能被 `build.sh` 的 `-x` 检查通过。
- 下载源:JDK 用清华 Adoptium 镜像,Android 用 `dl.google.com`(本机可达)。

## 手机侧注意事项

- 手机与电脑需同一 Wi-Fi;Windows 防火墙放行 8787。
- 游戏服务 8001 必须同时运行(Flask 会转发 `/game/` 和 WS)。
- 登录账号:启动 Flask 时用 `POKER_ADMIN_USER` / `POKER_ADMIN_PASS` 固定一个,
  例如 `admin` / `poker-test-2026`。
- 测试包不带自动升级,不会去线上清单拉包。
