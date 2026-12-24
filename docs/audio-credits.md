# 音频素材与授权

## 火箭发射（`game/web/sfx/rocket-launch.wav`）

- 来源:[Mixkit · Rocket sound effects](https://mixkit.co/free-sound-effects/rocket/)
- 原始素材:`Rocket ignition flames`(Mixkit 编号 1725)
- 处理:截取前 5.0 秒,尾部 0.45 秒淡出,开头 8ms 淡入,峰值归一到 0.92,转 44.1kHz 单声道
- 授权:[Mixkit Free License](https://mixkit.co/license/) — 可免费用于商业/非商业项目,
  无需署名,禁止把音频单独转售或再分发

## 其他音效

`card-place.mp3`、`chips.mp3`、`winner.mp3` 等为历史素材;`streak.wav`、`badbeat.wav`、
`throw-*.wav` 与 `tools/gen_rocket_sfx.py` 为脚本合成(原创)。

## 换音效时注意

`game/web/js/core/sfx.js` 里的 `SFX_VER` 是音频缓存版本号,
替换任何 wav/mp3 后要把它 +1,否则 WebView 可能继续播放旧文件。
