# 周排行榜与周称号

## 数据

所有统计落在 SQLite 的 `ygepn_*` 表里,不影响服务器上原有的 `games/hands/users` 等表。

| 表 | 用途 |
|---|---|
| `ygepn_weekly` | 每人每周:手数、胜场、盈亏、最大底池、河杀/被河杀、全下、最长连胜 |
| `ygepn_hand_log` | 已记账的 hand_id,防止重连重放重复计数 |
| `ygepn_titles` | 每周结算出的称号(幂等,可重算) |

库文件位置:

- 默认:`game/data/<mode>/weekly.db`
- 服务器:`YGEPN_WEEKLY_DB=/home/ubuntu/wechat_pokernow/poker_ledger.db`
- 本地开发:`D:\poker\data\poker_ledger.db`(服务器快照)

## 称号

每周结束后按当周数据结算,在**下一周**展示;并列时手数多者优先,再比盈亏。

| 称号 | 条件 | 统计列 |
|---|---|---|
| 赌神 | 周盈利第一 | net (max, >0) |
| 河神 | 河牌反杀次数最多 | river_wins |
| 卷王 | 手数最多 | hands |
| 梭哈狂魔 | 全下次数最多 | allins |
| 大冤种 | 被河牌反杀最多 | river_losses |
| 散财童子 | 周亏损第一 | net (min, <0) |
| 锦鲤 | 最长连胜 | best_streak |

「河牌反杀」判定:公共牌发满 5 张、摊牌、turn 时的领先者最终没赢,
且 turn 领先者至少有一对(避免高牌互啄误判)。

## 接口

`GET /game/api/weekly?week=cur|last|YYYY-Www&limit=20`(需登录)

```json
{
  "week": "2026-W52", "current": true,
  "rows": [{"rank":1,"name":"Mia","hands":36,"wins":12,"net":4855,"best_pot":2400}],
  "titles": [{"key":"god","title":"赌神","name":"Mia","value":5208,"detail":"本周盈利 +5,208"}],
  "titles_week": "2026-W51"
}
```

- 查看本周时:`titles` 是上周称号,`rows[].titles` 不返回
- 查看历史周时:`rows[].titles` 带上该周称号

## 界面

顶栏「周榜」→ 弹窗;称号区展示 7 个称号,历史周的榜单行内带称号徽章。
## 称号展示开关

玩家可以自己决定是否把称号挂在牌桌名牌上:

- 周榜弹窗底部勾选「在牌桌上展示我的称号」(默认开启)
- 关闭后,服务端下发的座位数据里 `titles` 为空,名牌不再显示徽章
- 偏好存在 `ygepn_prefs(name, show_title)`,服务端缓存 5 秒生效
- 其他玩家看到的始终是"本人是否愿意展示"的结果
## 入口

- 周榜入口放在**设置**里(「排行榜 → 查看周榜」),顶栏不再单独占按钮
- 手机 App(WebView)/独立窗口启动时**自动弹出设置**,浏览器调试不弹(可用 `?settings=1` 强制)
- 「战绩」按钮暂时下线,分享弹窗代码保留但入口隐藏