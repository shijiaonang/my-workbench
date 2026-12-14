#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师认图65.py —— 用「肉眼看图 + rect 分组」零成本标注（2026-12-10 第65轮）

★★★ 为什么这比点击标定强得多：
   点击标定：每局只能试 5-6 个（格子会满），且要付出误收代价。
   **看图标注：0 成本、0 风险、一次能看 60 个！**

★ 原理：
   ① item 的 sprite rect 相同的，一定是同一种物品（已用 13 个已知验证）
   ② 把每个 rect 组取一张代表图，拼成联络表
   ③ 我看图判断它属于 帽子/高跟鞋/衣架/包包/洋装 还是 杂物
   ④ 分组结果一次性写入 byid（同 rect 组内所有 item 一起写）

用法：
   python 整理师认图65.py          # 生成联络表 + 打印已标注/待标注分组
"""
import sys
import os
import json
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
RECTS = os.path.join(OUT, "rects.json")

CELL = 110
PAD = 6
COLS = 8
LAB_H = 30


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


def jsave(p, o):
    json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def build():
    import importlib
    U = importlib.import_module("整理师工具")
    R = jload(RECTS, [])
    byid = jload(BYID, {})

    im = U.snap()
    live = {i["id"]: i for i in U.items(only_live=False)}

    # 按 rect 分组
    groups = collections.OrderedDict()
    for it in R:
        r = tuple(it.get("rect") or ())
        if not r:
            continue
        groups.setdefault(r, []).append(it)

    rows = (len(groups) + COLS - 1) // COLS
    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + LAB_H + PAD) + PAD
    sheet = Image.new("RGB", (W, H), (24, 24, 28))
    dr = ImageDraw.Draw(sheet)

    meta = []
    for idx, (r, items) in enumerate(groups.items()):
        # 选一个"在场且坐标有效"的代表
        rep = None
        for cand in items:
            pos = live.get(cand["id"])
            if pos and pos["x"] > 20 and pos["y"] > 100:
                rep = cand
                break
        if rep is None:
            rep = items[0]
        cid = rep["id"]
        pos = live.get(cid) or {"x": rep.get("cx", 0), "y": rep.get("cy", 0)}
        cx, cy = pos["x"], pos["y"]
        if cx <= 20 or cy <= 100:
            continue
        box = (max(0, cx - 32), max(0, cy - 32), min(im.width, cx + 32), min(im.height, cy + 32))
        tile = im.crop(box).resize((CELL, CELL), Image.LANCZOS)

        row, col = divmod(idx, COLS)
        px = PAD + col * (CELL + PAD)
        py = PAD + row * (CELL + LAB_H + PAD)
        sheet.paste(tile, (px, py))

        known = [byid.get(i["id"]) for i in items if byid.get(i["id"])]
        lab = "#%d %s" % (idx + 1, known[0] if known else "?")
        color = (120, 255, 120) if known else (255, 220, 90)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=color)
        dr.text((px + 3, py + CELL + 5), lab, fill=color)

        meta.append({
            "idx": idx + 1,
            "rect": list(r),
            "items": [i["id"] for i in items],
            "known": known[0] if known else None,
            "rep": cid,
            "x": cx, "y": cy,
        })

    p = os.path.join(OUT, "rect_sheet.png")
    sheet.save(p)
    jsave(os.path.join(OUT, "rect_sheet_meta.json"), meta)

    unk = [m for m in meta if not m["known"]]
    print("联络表: %s (%dx%d)" % (p, W, H))
    print("共 %d 个 rect 组，已标注 %d，待标注 %d"
          % (len(meta), len(meta) - len(unk), len(unk)))
    print("\n待标注分组（看图后告诉我类型）：")
    for m in unk:
        print("  #%-3d (%3d,%3d)  %d个item  %s"
              % (m["idx"], m["x"], m["y"], len(m["items"]), ",".join(i[-4:] for i in m["items"][:4])))


def apply_labels(labels):
    """labels: {rect_idx(int): 类型}  index 是联络表里的 #N"""
    meta = jload(os.path.join(OUT, "rect_sheet_meta.json"), [])
    byid = jload(BYID, {})
    n = 0
    for m in meta:
        t = labels.get(m["idx"])
        if not t:
            continue
        for iid in m["items"]:
            byid[iid] = t
            n += 1
    jsave(BYID, byid)
    print("已写入 %d 个 item 的类型" % n)
    print("byid 现有 %d 个：%s" % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    build()
