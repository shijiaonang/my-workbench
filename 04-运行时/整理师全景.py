#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师全景.py —— 滚动拼接整间房 + 按世界坐标裁物品（2026-12-10）

★★★ 为什么需要：
   房间比一屏大。ScrollPane 的容器 x∈[-384,0], y∈[0,1316]，
   而可视只有 500x629（世界 750x944）。
   → 只能看到房间的一部分，必须滚动拼接才能"看全"。

★ 做法：
   1. 沿网格逐格滚动、截图
   2. 用容器位置把每张图贴到一张大画布上
   3. 得到完整房间图
   4. 按世界坐标从大图裁出每个物品 → 生成可辨认的联络表

用法：
   python 整理师全景.py            # 拼接并保存 panorama.png
   python 整理师全景.py --sheet    # 再生成物品联络表
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")

# 容器可滚动范围（实测）
XMIN, XMAX = -384, 0
YMIN, YMAX = 0, 1316
W, H = 500, 629


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def vp():
    import importlib
    return importlib.import_module("整理师视口")


def scroll_to(target_x, target_y, max_iter=20):
    """把容器位置调到目标值（尽量接近）"""
    V = vp()
    for _ in range(max_iter):
        cur = V.cont_pos()
        if cur is None:
            return False
        dx = target_x - cur[0]
        dy = target_y - cur[1]
        if abs(dx) < 12 and abs(dy) < 12:
            return True
        # 拖动方向与容器移动方向相同（拖右=容器右移）
        stepx = max(-260, min(260, dx))
        stepy = max(-260, min(260, -dy))   # 纵向符号相反（实测）
        V.drag_by(stepx, stepy)
    cur = V.cont_pos()
    return cur and abs(cur[0] - target_x) < 30 and abs(cur[1] - target_y) < 30


def build():
    U = ud()
    V = vp()

    # 网格：x 方向 2 列（0, -384），y 方向 3 行（0, 658, 1316）
    xs = [XMIN, XMAX]
    ys = [YMIN, (YMIN + YMAX) // 2, YMAX]

    canvas = Image.new("RGB", (W + (XMAX - XMIN), (YMAX - YMIN) + 560), (0, 0, 0))
    # 画布坐标系：屏幕(0,0) 对应容器位置(-? )
    # 设画布 (0,0) 为容器位置 (XMIN - 0, YMAX + ...)?
    # 简化：容器 pos=(cx,cy) 时，屏幕点(sx,sy) 对应的"画布坐标" = (sx - cx_offset ...)
    # 实测：容器 x 变大 → 内容右移 → 屏幕上物品 x 变大
    # 定义画布坐标 bx = sx + (cx - XMAX),  by = sy + (YMAX - cy)
    def to_canvas(cx, cy, sx, sy):
        # 容器位置 cx 越大 → 内容越右 → 画布坐标 = 屏幕坐标 - cx
        return sx - cx, sy + (YMAX - cy)

    filled = 0
    for cy in ys:
        for cx in xs:
            if not scroll_to(cx, cy):
                print("  滚动到 (%d,%d) 失败，跳过" % (cx, cy))
                continue
            time.sleep(0.5)
            im = U.snap().convert("RGB")
            # 去掉顶部 UI 条（0~135）和底部按钮（>600）
            im = im.crop((0, 135, W, 600))
            cur = V.cont_pos()
            bx, by = to_canvas(cur[0], cur[1], 0, 135)
            canvas.paste(im, (int(bx), int(by)))
            filled += 1
            print("  截 (%d,%d) → 画布 (%d,%d)" % (cur[0], cur[1], bx, by), flush=True)

    p = os.path.join(OUT, "panorama.png")
    canvas.save(p)
    print("全景已保存 %s (%dx%d)，共 %d 格" % (p, canvas.size[0], canvas.size[1], filled))
    json.dump({"XMIN": XMIN, "XMAX": XMAX, "YMIN": YMIN, "YMAX": YMAX,
               "canvas": list(canvas.size), "cells": filled},
              open(os.path.join(OUT, "panorama_meta.json"), "w"), indent=1)
    return canvas


def sheet():
    U = ud()
    V = vp()
    pano = Image.open(os.path.join(OUT, "panorama.png")).convert("RGB")
    byid = {}
    try:
        byid = json.load(open(os.path.join(OUT, "amap_by_id.json"), encoding="utf-8"))
    except Exception:
        pass

    # 需要当前容器位置来把世界坐标映射到全景坐标
    cur = V.cont_pos()
    visW, visH, its = V.items_screen()
    # items_screen 给的是"当前容器位置"下的屏幕坐标
    def to_canvas(sx, sy):
        return sx - cur[0], sy + (YMAX - cur[1])

    CELL = 120
    PAD = 6
    COLS = 8
    n = len(its)
    rows = (n + COLS - 1) // COLS
    CW = COLS * (CELL + PAD) + PAD
    CH = rows * (CELL + 22 + PAD) + PAD
    sh = Image.new("RGB", (CW, CH), (12, 12, 16))
    dr = ImageDraw.Draw(sh)
    meta = []
    for k, it in enumerate(sorted(its, key=lambda z: (z["wy"], z["wx"]))):
        bx, by = to_canvas(it["x"], it["y"])
        r = 45
        box = (int(bx - r), int(by - r), int(bx + r), int(by + r))
        box = (max(0, box[0]), max(0, box[1]),
               min(pano.size[0], box[2]), min(pano.size[1], box[3]))
        if box[2] - box[0] < 10 or box[3] - box[1] < 10:
            continue
        tile = pano.crop(box).resize((CELL, CELL), Image.LANCZOS)
        rr, cc = divmod(k, COLS)
        px = PAD + cc * (CELL + PAD)
        py = PAD + rr * (CELL + 22 + PAD)
        sh.paste(tile, (px, py))
        t = byid.get(it["id"])
        col = (120, 255, 120) if t else (255, 190, 60)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=col)
        dr.text((px + 2, py + CELL + 3),
                "#%d %s %s" % (k, it["id"][-4:], t or "?"), fill=col)
        meta.append({"n": k, "id": it["id"], "aid": it["aid"],
                     "wx": it["wx"], "wy": it["wy"], "known": t})
    p = os.path.join(OUT, "pano_sheet.png")
    sh.save(p)
    json.dump(meta, open(os.path.join(OUT, "pano_sheet_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("联络表已保存 %s (%dx%d)" % (p, CW, CH))


def main():
    if "--sheet" in sys.argv:
        sheet()
    else:
        build()


if __name__ == "__main__":
    main()
