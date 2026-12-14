#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""整理师探测.py —— 给定坐标列表，逐个点击并判定归属"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def judge(x, y):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.6)
    im2 = U.snap()
    s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
    if any(v > 50 for v in d):
        return "dialog", None, d
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return "hit", ok[0], d
    if n1 > n0:
        return "trash", None, d
    return "miss", None, d


def run(pts, save_name=None, tag=""):
    import importlib
    U = importlib.import_module("整理师工具")
    N = importlib.import_module("整理师订单名")
    libf = os.path.join(OUT, "coord_lib.json")
    lib = {}
    if os.path.exists(libf):
        lib = json.load(open(libf, encoding="utf-8"))
    results = []
    for (x, y) in pts:
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            print("格子将满")
            break
        names = [n for n in N.read_names(strict=0.06) if n and n != "广告解锁"]
        k, idx, d = judge(x, y)
        nm = names[idx] if idx is not None and idx < len(names) else None
        print("%s (%d,%d) → %s %s" % (tag, x, y, k, nm), flush=True)
        results.append((x, y, k, nm))
        if k == "hit" and nm:
            lib["%d,%d" % (x, y)] = nm
        elif k == "trash":
            lib["%d,%d" % (x, y)] = "杂物"
        if k == "dialog":
            break
    json.dump(lib, open(libf, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return results


if __name__ == "__main__":
    pts = [tuple(int(t) for t in a.split(",")) for a in sys.argv[1:]]
    run(pts)
