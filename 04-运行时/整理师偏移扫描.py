#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""整理师偏移扫描.py —— 对一个引擎节点做邻域扫描，找真正可点中的偏移"""
import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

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
        return "dialog", None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return "hit", ok[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def scan(cx, cy, targets, radius=20, step=8):
    """在 (cx,cy) 周围扫描，返回所有命中记录"""
    import importlib
    U = importlib.import_module("整理师工具")
    N = importlib.import_module("整理师订单名")

    found = []
    offs = []
    for dy in range(-radius, radius + 1, step):
        for dx in range(-radius, radius + 1, step):
            offs.append((dx, dy))
    offs.sort(key=lambda p: abs(p[0]) + abs(p[1]))

    for dx, dy in offs:
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            print("格子将满，停止")
            break
        cur = [n for n in N.read_names(strict=0.06) if n and n != "广告解锁"]
        if not any(t in cur for t in targets):
            print("目标订单已完成")
            break
        x, y = cx + dx, cy + dy
        k, idx = judge(x, y)
        if k == "hit":
            nm = cur[idx] if idx is not None and idx < len(cur) else "?"
            print("  HIT (%d,%d) 偏移(%+d,%+d) → %s" % (x, y, dx, dy, nm), flush=True)
            found.append((x, y, dx, dy, nm))
        elif k == "trash":
            print("  trash (%d,%d) 偏移(%+d,%+d)" % (x, y, dx, dy), flush=True)
        elif k == "dialog":
            print("  弹窗，停止")
            break
    return found


if __name__ == "__main__":
    cx, cy = int(sys.argv[1]), int(sys.argv[2])
    targets = sys.argv[3:] or ["帽子", "高跟鞋", "衣架", "包包", "洋装"]
    print("扫描中心 (%d,%d) 目标 %s" % (cx, cy, targets))
    r = scan(cx, cy, targets)
    print("共命中 %d 处：" % len(r))
    for f in r:
        print("   ", f)
