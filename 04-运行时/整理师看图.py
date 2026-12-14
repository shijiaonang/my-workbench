#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师看图.py —— ★ 用视觉直接识别每个道具节点是什么（不消耗任何游戏资源！）

★★★ 核心思路（第 24 轮，终于想对的解法）：
   前 23 轮一直在「试探点击 → 看订单变化」来推断物品类型：
     · 每次试探都可能把杂物塞进暂存格
     · 一局只能试 5-7 次，效率极低
     · 还依赖 assetId 映射积累

   但实际上：**引擎给的是准确的节点坐标**（第 23 轮证实：+0 偏移全命中）。
   所以只要把每个节点周围裁一小块图、拼成一张「联络表」，
   我直接用眼睛看就能知道每个位置是什么物品！
   —— 完全不消耗游戏资源，一局内就能标定全部 60 个节点。

用法：
   python 整理师看图.py            # 生成联络表
"""
import sys
import os
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")

CELL = 96          # 每格显示尺寸
PAD = 4
COLS = 8
ZOOM = 3           # 从原图裁多大范围（±）×2


def main():
    import importlib
    U = importlib.import_module("整理师工具")

    im = U.snap()
    its = sorted(U.items(), key=lambda i: (i["y"], i["x"]))
    n = len(its)
    rows = (n + COLS - 1) // COLS

    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + 24 + PAD) + PAD
    sheet = Image.new("RGB", (W, H), (24, 24, 28))
    dr = ImageDraw.Draw(sheet)

    meta = []
    for k, it in enumerate(its):
        cx, cy = it["x"], it["y"]
        half = CELL // 2 // ZOOM
        box = (max(0, cx - half), max(0, cy - half),
               min(im.width, cx + half), min(im.height, cy + half))
        tile = im.crop(box).resize((CELL, CELL), Image.LANCZOS)
        r, c = divmod(k, COLS)
        x0 = PAD + c * (CELL + PAD)
        y0 = PAD + r * (CELL + 24 + PAD)
        sheet.paste(tile, (x0, y0))
        label = "#%d (%d,%d)" % (k + 1, cx, cy)
        dr.text((x0 + 2, y0 + CELL + 4), label, fill=(230, 230, 120))
        meta.append({"idx": k + 1, "x": cx, "y": cy, "id": it["id"], "aid": it["aid"]})

    p = os.path.join(OUT, "contact_sheet.png")
    sheet.save(p)
    json.dump(meta, open(os.path.join(OUT, "contact_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("联络表已生成: %s" % p)
    print("尺寸 %dx%d，共 %d 个节点，%d 列 x %d 行" % (W, H, n, COLS, rows))


if __name__ == "__main__":
    main()
