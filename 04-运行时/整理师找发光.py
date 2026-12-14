#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师找发光.py —— 检测场景里带「黄色发光」的物品（2026-12-10 第38轮发现）

★★★ 重大线索：
   绿色包（约 420,300）周围有一圈**亮黄色发光**，而其他物品都没有。
   该位置的包正是「包包」订单需要的 → 猜测：**发光 = 订单需要的物品**。

   如果能确认这一点，就等于找到了「游戏自己告诉你该点哪里」的信号，
   误收率可以降到接近 0。

做法：扫描全图，找符合发光色的像素团，输出它们的中心坐标。
"""
import sys
import os
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")


def find_glow(im, verbose=True):
    """返回发光像素团的包围盒列表 [(cx, cy, w, h, count)]"""
    a = np.array(im.convert("RGB")).astype(int)
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    # 发光色：很亮的黄 —— R、G 都高，B 明显低
    mask = (r > 200) & (g > 190) & (b < 110) & ((r - b) > 110) & ((g - b) > 100)
    # 排除顶部 UI 区（y<200）和订单盒
    mask[:200, :] = False

    ys, xs = np.where(mask)
    if len(xs) == 0:
        return []

    # 简单连通：按网格聚类（每 20px 一格）
    grid = {}
    for x, y in zip(xs, ys):
        k = (x // 20, y // 20)
        grid.setdefault(k, []).append((x, y))

    # 合并相邻格
    keys = set(grid.keys())
    seen = set()
    blobs = []
    for k in keys:
        if k in seen:
            continue
        stack = [k]
        seen.add(k)
        comp = []
        while stack:
            cur = stack.pop()
            comp.extend(grid[cur])
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    nb = (cur[0] + dx, cur[1] + dy)
                    if nb in keys and nb not in seen:
                        seen.add(nb)
                        stack.append(nb)
        if len(comp) < 60:      # 太小的忽略
            continue
        cxs = [p[0] for p in comp]
        cys = [p[1] for p in comp]
        blobs.append((int(np.mean(cxs)), int(np.mean(cys)),
                      max(cxs) - min(cxs), max(cys) - min(cys), len(comp)))
    blobs.sort(key=lambda t: -t[4])
    return blobs


def main():
    import importlib
    U = importlib.import_module("整理师工具")
    im = U.snap()
    blobs = find_glow(im)
    print("检测到 %d 个发光团：" % len(blobs))
    for cx, cy, w, h, n in blobs:
        print("   中心 (%3d,%3d)  尺寸 %dx%d  像素 %d" % (cx, cy, w, h, n))

    # 存一张标注图
    draw = im.copy()
    from PIL import ImageDraw
    d = ImageDraw.Draw(draw)
    for cx, cy, w, h, n in blobs:
        d.rectangle([cx - w // 2 - 4, cy - h // 2 - 4,
                     cx + w // 2 + 4, cy + h // 2 + 4], outline=(255, 0, 255), width=2)
    draw.save(os.path.join(OUT, "glow_marked.png"))
    json.dump([{"cx": int(c[0]), "cy": int(c[1]), "w": int(c[2]), "h": int(c[3]), "n": int(c[4])} for c in blobs],
              open(os.path.join(OUT, "glow.json"), "w"), ensure_ascii=False, indent=1)
    print("已存 glow_marked.png")


if __name__ == "__main__":
    main()
