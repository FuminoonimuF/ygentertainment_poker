# -*- coding: utf-8 -*-
"""合成火箭发射音效(原创):低频推力 + 上升气流 + 点火爆点 + 高频火花。

输出 game/web/sfx/rocket-launch.wav(单声道 44.1kHz 16bit)。
用法: python tools/gen_rocket_sfx.py [输出路径]
"""
from __future__ import annotations

import os
import sys
import wave

import numpy as np

SR = 44100
DUR = 4.2


def env(points, n):
    """按 (时间, 值) 折线生成包络。"""
    ts = np.array([p[0] for p in points], dtype=np.float64)
    vs = np.array([p[1] for p in points], dtype=np.float64)
    t = np.linspace(0, DUR, n)
    return np.interp(t, ts, vs)


def one_pole_lp(x, cutoff, sr=SR):
    """时变一阶低通(cutoff 可以是标量或逐样本数组)。"""
    n = len(x)
    if np.isscalar(cutoff):
        cutoff = np.full(n, float(cutoff))
    alpha = 1.0 - np.exp(-2.0 * np.pi * cutoff / sr)
    y = np.empty(n, dtype=np.float64)
    acc = 0.0
    for i in range(n):
        acc += alpha[i] * (x[i] - acc)
        y[i] = acc
    return y


def main(out: str) -> None:
    n = int(SR * DUR)
    t = np.linspace(0, DUR, n, endpoint=False)
    rng = np.random.default_rng(20261224)

    # 1) 上升气流:白噪声经过随时间打开的带通(低通 - 高通)
    noise = rng.standard_normal(n)
    cutoff = 260.0 * np.exp(np.log(28.0) * np.clip(t / 1.9, 0, 1))  # 260Hz -> 7.3kHz
    lp = one_pole_lp(noise, cutoff)
    hp = lp - one_pole_lp(lp, 120.0)                 # 去掉低频轰鸣,留"风声"
    air_env = env([(0, 0), (0.12, 0.10), (0.9, 0.42), (2.2, 0.30),
                   (3.4, 0.16), (DUR, 0)], n)
    air = hp * air_env

    # 2) 低频推力:55Hz 缓慢升到 130Hz,叠三次谐波增加"金属感"
    f0 = 55.0 * np.exp(np.log(2.4) * np.clip(t / 2.6, 0, 1))
    phase = 2 * np.pi * np.cumsum(f0) / SR
    thrust = (np.sin(phase) * 0.55 + np.sin(phase * 2) * 0.22
              + np.sin(phase * 3) * 0.12)
    thrust_env = env([(0, 0), (0.18, 0.35), (0.55, 0.62), (1.6, 0.40),
                      (2.8, 0.22), (DUR, 0)], n)
    thrust = thrust * thrust_env * 0.6

    # 3) 点火爆点:0.32s 处一小段高通噪声 + 低频撞击
    burst = np.zeros(n)
    b0, blen = int(0.32 * SR), int(0.22 * SR)
    click = rng.standard_normal(blen) * np.exp(-np.linspace(0, 9, blen))
    click = click - one_pole_lp(click, 900.0)
    burst[b0:b0 + blen] += click * 0.55
    burst[b0:b0 + blen] += (np.sin(2 * np.pi * 70 * np.linspace(0, 0.22, blen))
                            * np.exp(-np.linspace(0, 7, blen)) * 0.5)

    # 4) 充能扫频:0.15-1.4s 锯齿从 220Hz 滑到 1400Hz(带软削波)
    sweep_env = env([(0, 0), (0.15, 0), (0.5, 0.18), (1.1, 0.12),
                     (1.4, 0), (DUR, 0)], n)
    f_sweep = np.interp(t, [0.15, 1.4], [220, 1400])
    ph_s = np.cumsum(f_sweep) * 2 * np.pi / SR
    saw = 0.5 * np.sin(ph_s) + 0.25 * np.sin(ph_s * 2) + 0.15 * np.sin(ph_s * 3)
    saw = np.tanh(saw * 1.6) * sweep_env * 0.5

    # 5) 高频火花:1.2s 之后随机小颗粒,越往后越稀
    sparks = np.zeros(n)
    for _ in range(90):
        pos = rng.uniform(1.05, 3.9)
        idx = int(pos * SR)
        length = int(rng.uniform(0.004, 0.02) * SR)
        if idx + length >= n:
            continue
        f = rng.uniform(3200, 6800)
        seg = np.sin(2 * np.pi * f * np.arange(length) / SR)
        seg *= np.exp(-np.linspace(0, 6, length)) * rng.uniform(0.03, 0.09)
        sparks[idx:idx + length] += seg

    mix = air + thrust + burst + saw + sparks
    mix *= env([(0, 0), (0.03, 1), (DUR - 0.5, 1), (DUR, 0)], n)
    mix = np.tanh(mix * 1.15)
    # 轻度压缩:压掉爆点的尖峰,整体更厚且不炸耳
    mix = np.sign(mix) * np.abs(mix) ** 0.72
    mix /= max(1e-9, np.max(np.abs(mix)))
    # 拉到合适的响度:目标 RMS 0.34,同时保证峰值不削顶
    rms = np.sqrt(np.mean(mix ** 2)) or 1e-9
    gain = min(0.34 / rms, 0.95 / max(1e-9, np.max(np.abs(mix))))
    mix *= gain

    pcm = (mix * 32767).astype("<i2")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print("written", out, len(pcm), "frames", round(len(pcm) / SR, 2), "s")


if __name__ == "__main__":
    dst = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "game", "web", "sfx", "rocket-launch.wav")
    main(dst)
