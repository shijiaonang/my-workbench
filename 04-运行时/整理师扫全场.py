#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师扫全场.py —— 滚动扫描整间房 + 直接从截图裁物品（2026-12-10）

★★★ 为什么这样最可靠：
   拼接大图会有偏差（UI 层重复、滚动没到位）。
   **更简单的做法**：滚动到多个位置，每个位置截图，
   然后用「当前容器位置」把物品屏幕坐标算出来，
   直接从那一次截图里裁出这个物品。
   → 不需要拼接，不会有错位。

用法：
   python 整理师扫全场.py            # 扫描并生成 sheet
   python 整理师扫全场.py --dump      # 只看数据
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def vp():
    import importlib
    return importlib.import_module("整理师视口")


def reload_page():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        c.call("Page.reload", {"ignoreCache": False})
    finally:
        try:
            c.close()
        except Exception:
            pass
    time.sleep(14)


def scan():
    """滚动扫描，收集「每个物品在哪张截图里可见」"""
    U = ud()
    V = vp()
    collected = {}   # id -> {aid, x, y, shot}
    shots = []

    # 起始位置：reload 后
    reload_page()

    # 网格滚动：横向 4 档、纵向 3 档（用拖动累积）
    # drag_by 的正 dx 会让容器 x 增大（内容右移）
    positions = []
    # 先向左拖（容器 x 减小）看到右边，再一路向右
    seq = [(0, 0)]  # (相对起始的横向拖动累计, 纵向)
    for gx in (0, -300, -300, 300, 300, 300, 300):
        for gy in (0, -260, -260, 260, 260):
            seq.append((gx, gy))

    done = set()
    for i, (dx, dy) in enumerate(seq):
        if (dx, dy) in done:
            continue
        done.add((dx, dy))
        if dx or dy:
            V.drag_by(dx, dy)
            time.sleep(0.6)
        cur = V.cont_pos()
        visW, visH, its = V.items_screen()
        im = U.snap().convert("RGB")
        shots.append((cur, im))
        n_new = 0
        for it in its:
            if not it["onscreen"]:
                continue
            if it["id"] in collected:
                continue
            collected[it["id"]] = {"aid": it["aid"], "x": it["x"], "y": it["y"],
                                   "shot": len(shots) - 1,
                                   "wx": it["wx"], "wy": it["wy"]}
            n_new += 1
        print("  #%d 容器%s 屏内%d 新增%d 累计%d"
              % (i, cur, len([k for k in its if k["onscreen"]]), n_new, len(collected)),
              flush=True)

    # 裁图
    byid = {}
    try:
        byid = json.load(open(os.path.join(OUT, "amap_by_id.json"), encoding="utf-8"))
    except Exception:
        pass

    CELL = 150
    PAD = 6
    COLS = 7
    items = sorted(collected.items(), key=lambda kv: (kv[1]["wy"], kv[1]["wx"]))
    rows = (len(items) + COLS - 1) // COLS
    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + 24 + PAD) + PAD
    sh = Image.new("RGB", (W, H), (12, 12, 16))
    dr = ImageDraw.Draw(sh)
    meta = []
    for k, (iid, info) in enumerate(items):
        cur, im = shots[info["shot"]]
        cx, cy = info["x"], info["y"]
        r = 46
        box = (max(0, cx - r), max(0, cy - r),
               min(im.width, cx + r), min(im.height, cy + r))
        if box[2] - box[0] < 12 or box[3] - box[1] < 12:
            continue
        tile = im.crop(box).resize((CELL, CELL), Image.LANCZOS)
        rr, cc = divmod(k, COLS)
        px = PAD + cc * (CELL + PAD)
        py = PAD + rr * (CELL + 24 + PAD)
        sh.paste(tile, (px, py))
        t = byid.get(iid)
        col = (120, 255, 120) if t else (255, 180, 60)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=col)
        dr.text((px + 3, py + CELL + 4), "#%d %s %s" % (k, iid[-4:], t or "?"), fill=col)
        meta.append({"n": k, "id": iid, "aid": info["aid"],
                     "wx": info["wx"], "wy": info["wy"], "known": t})

    p = os.path.join(OUT, "all_sheet.png")
    sh.save(p)
    json.dump(meta, open(os.path.join(OUT, "all_sheet_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("\n共收集 %d 个物品，联络表 %s (%dx%d)" % (len(meta), p, W, H))


if __name__ == "__main__":
    scan()
