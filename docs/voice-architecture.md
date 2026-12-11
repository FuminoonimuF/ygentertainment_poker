# 多人语音架构图(移动端 YGEPN ⇄ PC 端 YGEPN-PC)

控制面走自建服务器、媒体面走 Agora 云;两端同房互通。2026-12-10。

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        Agora 云(SD-RTN 边缘节点)                           │
│          媒体面:opus 音频 发布/订阅/转发 —— 完全不经过自建服务器              │
└──────────────▲──────────────────────────────────────────▲──────────────────┘
               │ join / publish / subscribe(Token007 鉴权) │ join / publish / subscribe(同 token 体系)
               │ 音量指示量程 0~255 · 300ms                 │ 音量指示量程 0~100 · 200ms 轮询 getVolumeLevel
┌──────────────┴──────────────────┐          ┌────────────┴──────────────────────┐
│  移动端 YGEPN(Android 壳)        │          │  PC 端 YGEPN-PC(Electron/Chromium) │
│  VoiceClient = Agora 原生 SDK 4.6│          │  voice.bundle = Agora Web SDK ng   │
│  uid = hash(用户名)              │          │  uid = hash(用户名+":pc") ← 同账号双端不冲突 │
│  房号 = pn-<gid>                 │          │  房号 = pn-<gid>  ← 同局=同房(互通关键)   │
│   ·WebView URL 监听(SPA 钩子+轮询)│          │   ·webview 路由监听(did-navigate-in-page)│
│  声波=麦按钮 Drawable · 扬声器路由 │          │  声波=麦按钮 canvas · 自动播放策略绕过+播放重试 │
│  前台服务(microphone)保活         │          │  主进程 IPC 代理请求(无 CORS 问题)         │
└──────────────┬──────────────────┘          └────────────────┬─────────────────┘
               │ HTTPS 控制面                                  │ HTTPS 控制面
               ▼                                              ▼
┌────────────────────────────────────────────────────────────────────────────┐
│              自建服务器 Flask · 101.34.67.45:8787(控制面/发版)               │
│  /api/voice/token       Token007 签发(service/voice.env 存 AppID+证书,证书不出服务端) │
│  /api/voice/heartbeat   在房每 10s 登记 uid→用户名+看板头像(25s 无心跳剔除)     │
│  /api/voice/room        花名册查询(双端拉同一份跨设备成员列表)                  │
│  /ui/avatars/*          看板头像(花名册圆形头像源;无头像=首字母默认圆)           │
│  /api/app|pc/manifest、/api/app|pc/download    双端自动升级发版(读磁盘免重启)    │
└────────────────────────────────────────────────────────────────────────────┘
```

## 入房时序(双端同构)

```
进同一局游戏 ──► 解析 gid ──► 点麦
   ① GET  /api/voice/token?channel=pn-<gid>      (服务端用证书签 Token007,wildcard uid)
   ② join(channel=pn-<gid>, token, uid=hash(用户名[+设备后缀]))  → Agora 边缘节点
   ③ publish 本地麦流 / subscribe 远端音频流并播放(PC 有播放重试队列)
   ④ 每 10s POST /api/voice/heartbeat;每 2.5s GET /api/voice/room → 花名册(头像+「说话中」)
   ⑤ 音量指示 → 麦按钮声波 + 花名册绿环(mobile 300ms / PC 200ms 轮询)
   ⑥ 离房:leave + 停心跳;服务端 25s 后自动剔除名册
```

## 互通的三个约定(缺一不可)

| 约定 | 取值 | 作用 |
| --- | --- | --- |
| AppID | 同一个 Agora 项目 | 双端在同一 RTC 网络 |
| 房号 | `pn-<游戏gid>` | 进同一局游戏即同一语音房,与设备无关 |
| uid | 移动 `hash(名)`、PC `hash(名+":pc")` | 同账号手机+PC 可同时在房,花名册按 uid 对号「谁在说话」 |

## 故障定位入口

- PC:语音房面板诊断行(`接收:远端 N 路 · 播放中 M · 待重试 K`、麦克风权限、连接状态);
- 移动:菜单→语音房详情(连接状态/最近错误码/人数/发言者/路由/麦克风权限);
- 媒体不通 → 查 Agora 侧(房号一致性/网络);名册头像不通 → 查自建服务器 `/api/voice/*` 三接口;
- PC 听不到声音的历史根因存档:Chromium 自动播放策略拦截远端 `play()`(v1.0.6 以
  `autoplay-policy=no-user-gesture-required` + 重试队列修复);Web SDK 音量 API 名为
  `enableAudioVolumeIndicator`(非原生 SDK 的 enableAudioVolumeIndication)。
