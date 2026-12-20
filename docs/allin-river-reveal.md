# 全下河牌慢速揭晓

## 需求

如果在翻最后一张公共牌(河牌)之前有人 all-in,那么河牌翻开时:

1. 翻牌速度放慢;
2. 牌面从**右下角**开始显现(花色所在位置),逐渐向左上角扩展直到完全展现。

## 实现

只改前端,服务端无需改动 —— `state.runout` 已经标记了"全下后一次性补齐剩余公共牌"。

| 文件 | 改动 |
|---|---|
| `game/web/js/features/table/board.js` | 跑马时间轴识别河牌(第 5 张):牌背停留 1.0s → **1.6s**,翻转事件标记 `slow`;该帧给牌加 `iris-reveal` 类;收尾等待 0.4s → **1.6s** |
| `game/web/css/05-cards.css` | 新增 `.card.iris-reveal`:径向遮罩从中心 6% → 190% 扩散(柔边),配合亮度回落与轻微缩放,总时长 1.6s |
| `game/tests/visual/scenarios/allin-river.js` | 新场景:全下补发河牌 → 断言慢速动画/遮罩/张数,并含"非全下普通发牌不应出现 iris"对照组 |

细节:

- 判定条件是"该轮要发的最后一张牌是第 5 张",因此翻前全下、翻牌全下、转牌全下都会触发;
  河牌已经发出后才 all-in 的情况没有新牌要翻,自然不触发。
- 发两次(跑马两轮)时,每轮的河牌都使用同样的慢速揭晓。
- `prefers-reduced-motion` 下动画缩短到 0.2s 并直接显示完整牌面。
- 动画时长 1.6s 仍小于服务端跑马留出的 ≥5s 展示窗口,不会挤压下一手开始时间。

## 验证

```text
node --check game/web/js/features/table/board.js        # 通过
python -m unittest ... (interactions/celebrations/bots)  # 17 tests OK
cd game/tests/visual && node record.js
[ok] allin-river (13.8s)  [ok] recover (7.9s)  [ok] rocket (12s)  [ok] throw (12.5s)
report ok=true total=46.3s
```

遮罩原点为 100% 100%(右下角),向左上展开;数值采样(动画进行中,单位 %):

```text
6 → 6.3 → 38 → 57 → 66 → 70 → 74 → 102 → 164 → 183 → 190(结束移除)
```
