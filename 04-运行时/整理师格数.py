#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师格数.py —— 从画面数出暂存格实际占用（关键修正 2026-12-09）

★ 血泪教训：
  `localStorage.picked` 是**历史累计**（本次关卡一共拿过多少件），
  不是当前暂存格占用数！之前把它当占用数，导致逻辑一上来就以为"格子满"。

真正的占用数只能从画面数：
  暂存格栏 y≈200-245，6~7 个格子，起点 x≈97，每格宽约 57px
  格子被"填满"时里面是彩色物品图标（饱和度高），空格是米黄底
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")

# 暂存格：从放大图量得，第一格 x 97-152，之后每格 +57
SLOT_X0 = 97
SLOT_W = 57
SLOT_Y0, SLOT_Y1 = 205, 245
SLOTS = 6


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def occupancy(img=None):
    """返回 (已占格数, 每格是否占用列表)"""
    img = img or snap()
    a = np.array(img).astype(int)
    used = []
    for i in range(SLOTS):
        x1 = SLOT_X0 + i * SLOT_W + 4
        x2 = x1 + SLOT_W - 8
        patch = a[SLOT_Y0:SLOT_Y1, x1:x2]
        if patch.size == 0:
            used.append(False)
            continue
        r, g, b = patch[:, :, 0], patch[:, :, 1], patch[:, :, 2]
        sat = patch.max(axis=2) - patch.min(axis=2)
        # 空格是米黄底（饱和度低、亮度高）；物品图标颜色饱和或有明显深色
        colorful = (sat > 60).mean()
        dark = ((r < 150) & (g < 150)).mean()
        used.append(bool(colorful > 0.18 or dark > 0.10))
    return sum(used), used


if __name__ == "__main__":
    n, used = occupancy()
    print("占用 %d/%d" % (n, SLOTS))
    print(used)
