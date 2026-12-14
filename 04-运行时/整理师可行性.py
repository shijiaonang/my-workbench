#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师可行性.py —— 回答一个关键问题：一局能点中的道具够不够 27 件？

★ 做法：
   对场上每一个 item 节点（用引擎精确坐标），逐个用抖动点击试一次，
   统计 hit / trash / miss / hit_dirty 的比例。
   如果「能点中的总数」< 27，说明方法有根本问题，需要换思路。

★ 注意：点到格子快满就停（否则会失败），并记录已测数量。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
JITTER = [(0, 0), (0, -6), (0, 6), (-6, 0), (6, 0)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def judge2(x, y):
    U = ud()
    import importlib
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.65)
    im2 = U.snap()
    s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
    if any(v > 50 for v in d):
        return "dialog", None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ("hit" if n1 == n0 else "hit_dirty"), ok[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def main():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    N = importlib.import_module("整理师订单名")

    if not I.ensure_level():
        print("进不去关卡")
        return

    its = U.items(only_live=False)
    print("场景 item 节点总数: %d" % len(its))
    live = U.items(only_live=True)
    print("其中未被收走: %d" % len(live))

    stat = {"hit": 0, "hit_dirty": 0, "trash": 0, "miss": 0, "dialog": 0}
    tested = 0
    for it in live:
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            print(">> 格子将满，测试停止")
            break
        names = [n for n in N.read_names(strict=0.06) if n and n != "广告解锁"]
        got = None
        for dx, dy in JITTER:
            k, idx = judge2(it["x"] + dx, it["y"] + dy)
            if k == "dialog":
                stat["dialog"] += 1
                got = "dialog"
                break
            if k in ("hit", "hit_dirty", "trash"):
                stat[k] += 1
                got = k
                break
        if got is None:
            stat["miss"] += 1
        tested += 1
        print("[%2d] %s (%3d,%3d) → %s" % (tested, it["id"], it["x"], it["y"], got or "miss"), flush=True)

    print("\n=== 统计 ===")
    print("已测: %d" % tested)
    for k, v in stat.items():
        print("  %-10s %d" % (k, v))
    clickable = stat["hit"] + stat["hit_dirty"] + stat["trash"]
    print("能点中(含杂物): %d / 已测 %d = %.0f%%" % (clickable, tested, 100.0 * clickable / max(tested, 1)))
    print("纯命中(订单吃掉的): %d" % stat["hit"])
    json.dump({"stat": stat, "tested": tested, "total_nodes": len(its), "live": len(live)},
              open(os.path.join(OUT, "feasibility.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
