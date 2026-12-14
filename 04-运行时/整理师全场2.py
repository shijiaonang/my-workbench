#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师全场2.py —— 每次滚动后就地截图+裁图（不做跨截图映射，最可靠）

★★★ 教训：
   局部坐标 getPosition() 稳定，但它到屏幕坐标之间还有层级变换，
   简单线性标定误差可达 240px。**不要跨截图映射。**

★ 正确做法：
   滚动到一个位置 → 立刻截图 → 用【这一次】items_screen() 给的屏幕坐标
   从这张截图裁图。坐标天然对齐，不需要任何标定。

用法：
   python 整理师全场2.py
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


def collect(tries=14):
    """滚动并就地裁图，返回 tiles: [(id, aid, tile_image)]"""
    U = ud()
    V = vp()
    reload_page()

    got = {}    # id -> (aid, tile)
    seq = [(0, 0)]
    for gx in (-280, -280, -280, 280, 280, 280, 280, 280, 280):
        for gy in (0, -300, 0, 300, -300, 0):
            seq.append((gx, gy))

    for i, (dx, dy) in enumerate(seq[:tries]):
        if dx or dy:
            V.drag_by(dx, dy)
            time.sleep(0.55)
        visW, visH, its = V.items_screen()
        im = U.snap().convert("RGB")
        nnew = 0
        for it in its:
            if it["id"] in got:
                continue
            if not it["onscreen"]:
                continue
            if not (108 <= it["y"] <= 592 and 8 <= it["x"] <= 492):
                continue
            r = 44
            box = (max(0, it["x"] - r), max(0, it["y"] - r),
                   min(im.width, it["x"] + r), min(im.height, it["y"] + r))
            if box[2] - box[0] < 20 or box[3] - box[1] < 20:
                continue
            got[it["id"]] = (it["aid"], im.crop(box).copy())
            nnew += 1
        print("  #%d 容器%s 新裁 %d 累计 %d"
              % (i, V.cont_pos(), nnew, len(got)), flush=True)
        if len(got) >= len(its) - 1:
            break
    return got


def make_sheet(got):
    byid = {}
    try:
        byid = json.load(open(os.path.join(OUT, "amap_by_id.json"), encoding="utf-8"))
    except Exception:
        pass

    CELL, PAD, COLS = 150, 6, 7
    items = sorted(got.items(), key=lambda kv: kv[0])
    rows = (len(items) + COLS - 1) // COLS
    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + 24 + PAD) + PAD
    sh = Image.new("RGB", (W, H), (12, 12, 16))
    dr = ImageDraw.Draw(sh)
    meta = []
    for k, (iid, (aid, tile)) in enumerate(items):
        rr, cc = divmod(k, COLS)
        px = PAD + cc * (CELL + PAD)
        py = PAD + rr * (CELL + 24 + PAD)
        sh.paste(tile.resize((CELL, CELL), Image.LANCZOS), (px, py))
        t = byid.get(iid)
        col = (120, 255, 120) if t else (255, 180, 60)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=col, width=2)
        dr.text((px + 3, py + CELL + 4), "#%d %s %s" % (k, iid[-4:], t or "?"), fill=col)
        meta.append({"n": k, "id": iid, "aid": aid, "known": t})

    p = os.path.join(OUT, "full_sheet.png")
    sh.save(p)
    json.dump(meta, open(os.path.join(OUT, "full_sheet_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("\n联络表 %s (%dx%d)，%d 个物品" % (p, W, H, len(meta)))


def main():
    got = collect()
    make_sheet(got)


if __name__ == "__main__":
    main()
