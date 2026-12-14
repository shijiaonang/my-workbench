#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师找偏移.py —— 联络表升级版：画出「节点坐标」十字线，看物品实际偏离多少

★★ 为什么需要：
   `U.items()` 给的节点坐标是**节点锚点**，不是物品视觉中心。
   实测同一物品需偏移 (10,0)、(20,20) 等不同量才能点中。

   本工具在每个缩略图正中画十字线（= 节点坐标位置），
   物品偏离十字线多少，就是我需要补偿的偏移量。
"""
import sys
import os
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")

CELL = 128      # 每格显示尺寸
PAD = 4
COLS = 6
SRC = 64        # 从原图裁 SRC×SRC 区域（即 ±32 范围）


def main():
    import importlib
    U = importlib.import_module("整理师工具")

    im = U.snap()
    its = sorted(U.items(), key=lambda i: (i["y"], i["x"]))
    n = len(its)
    rows = (n + COLS - 1) // COLS

    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + 26 + PAD) + PAD
    sheet = Image.new("RGB", (W, H), (20, 20, 24))
    dr = ImageDraw.Draw(sheet)

    meta = []
    for k, it in enumerate(its):
        cx, cy = it["x"], it["y"]
        x0 = max(0, cx - SRC // 2)
        y0 = max(0, cy - SRC // 2)
        box = (x0, y0, min(im.width, x0 + SRC), min(im.height, y0 + SRC))
        tile = im.crop(box).resize((CELL, CELL), Image.LANCZOS)
        r, c = divmod(k, COLS)
        px = PAD + c * (CELL + PAD)
        py = PAD + r * (CELL + 26 + PAD)
        sheet.paste(tile, (px, py))

        # 十字线：节点坐标在格内的位置
        # 原图 box 左上角 (x0,y0)，节点在 (cx,cy) → 格内 = (cx-x0, cy-y0) * CELL/SRC
        sc = CELL / float(SRC)
        mx = px + (cx - x0) * sc
        my = py + (cy - y0) * sc
        dr.line([mx - 10, my, mx + 10, my], fill=(0, 255, 0), width=2)
        dr.line([mx, my - 10, mx, my + 10], fill=(0, 255, 0), width=2)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=(70, 70, 80))

        label = "#%d (%d,%d)" % (k + 1, cx, cy)
        dr.text((px + 2, py + CELL + 4), label, fill=(240, 230, 110))
        meta.append({"idx": k + 1, "x": cx, "y": cy, "id": it["id"], "aid": it["aid"]})

    p = os.path.join(OUT, "offset_sheet.png")
    sheet.save(p)
    json.dump(meta, open(os.path.join(OUT, "offset_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("偏移表已生成: %s (%dx%d, %d 个节点)" % (p, W, H, n))
    print("绿十字 = 引擎报的节点坐标；物品偏离十字多远，就是要补偿的偏移")


if __name__ == "__main__":
    main()
