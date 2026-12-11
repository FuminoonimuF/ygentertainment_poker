#!/usr/bin/env python3
"""从 dark 版 YG logo 生成安卓启动图标。

- 裁掉底部 "YG Entertainment" tagline,只保留 YG monogram;
- 传统图标(mipmap-*/ic_launcher.png):深色实底 #17191D + 居中 monogram;
- 自适应图标前景(drawable-nodpi/ic_foreground.png):432×432 透明底,
  monogram 占 55%(< 66% 安全区),背景色由 ic_launcher.xml 的 icon_bg 提供。

用法: make_icons.py <logo.png> <res目录>
"""
import sys
from PIL import Image

BG = (23, 25, 29, 255)          # #17191D
DENSITIES = [("mdpi", 48), ("hdpi", 72), ("xhdpi", 96),
             ("xxhdpi", 144), ("xxxhdpi", 192)]


def crop_monogram(img: Image.Image) -> Image.Image:
    """按 alpha 行投影找空白间隔,取第一段(monogram),再裁紧边界。"""
    alpha = img.split()[3]
    w, h = img.size
    rows_on = [alpha.crop((0, y, w, y + 1)).getextrema()[1] > 8 for y in range(h)]
    segs, start = [], None
    for y, on in enumerate(rows_on):
        if on and start is None:
            start = y
        elif not on and start is not None:
            segs.append((start, y))
            start = None
    if start is not None:
        segs.append((start, h))
    segs = [(a, b) for a, b in segs if b - a > 4]      # 去噪
    if len(segs) >= 2:
        # 取最高的一段(monogram);tagline 通常更矮且靠下
        segs.sort(key=lambda s: s[1] - s[0], reverse=True)
        top, bot = segs[0]
    elif segs:
        top, bot = segs[0]
    else:
        top, bot = 0, h
    mono = img.crop((0, top, w, bot))
    bbox = mono.split()[3].getbbox()
    if bbox:
        mono = mono.crop(bbox)
    return mono


def compose(mono: Image.Image, size: int, frac: float, solid_bg: bool) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), BG if solid_bg else (0, 0, 0, 0))
    lw = int(size * frac)
    ratio = mono.height / mono.width
    lh = min(int(lw * ratio), int(size * frac))
    lw = int(lh / ratio)
    lg = mono.resize((lw, lh), Image.LANCZOS)
    canvas.alpha_composite(lg, ((size - lw) // 2, (size - lh) // 2))
    return canvas


def main():
    src, res = sys.argv[1], sys.argv[2]
    mono = crop_monogram(Image.open(src).convert("RGBA"))
    print("monogram cropped:", mono.size)
    for name, px in DENSITIES:
        out = f"{res}/mipmap-{name}"
        import os
        os.makedirs(out, exist_ok=True)
        compose(mono, px, 0.66, True).convert("RGB").save(f"{out}/ic_launcher.png")
        print("wrote", f"{out}/ic_launcher.png")
    import os
    os.makedirs(f"{res}/drawable-nodpi", exist_ok=True)
    compose(mono, 432, 0.55, False).save(f"{res}/drawable-nodpi/ic_foreground.png")
    print("wrote", f"{res}/drawable-nodpi/ic_foreground.png")


if __name__ == "__main__":
    main()
