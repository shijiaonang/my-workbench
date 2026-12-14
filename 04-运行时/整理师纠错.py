#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师纠错.py —— 修正「杂物」误标（2026-12-10 第51轮的关键发现）

★★★ 发现的严重问题：
   之前的标定脚本，如果当时订单里**没有「包包」**，
   那么点中一个包包物品时，它不会被订单吃掉，而是**进暂存格** →
   被脚本判成「杂物」！**映射被系统性污染。**

   实测：amap2 里 32 条标为「杂物」，其中很可能混着真正的包包/洋装物品。

★ 修正方法：
   1. 先看当前订单有没有 包包 / 洋装
   2. **只有当订单里确实有 包包/洋装 时**，才去测试那些标为「杂物」的 item
   3. 如果能命中 → 说明之前误标了，改正它
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
AMAP = os.path.join(OUT, "amap2.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]

JITTER = []
for _r in (0, 10, 20, 30):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda p: abs(p[0]) + abs(p[1]))


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def load():
    try:
        return json.load(open(AMAP, encoding="utf-8"))
    except Exception:
        return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def names():
    import importlib
    N = importlib.import_module("整理师订单名")
    return N.read_names(strict=0.06)


def valid():
    return [n for n in names() if n and n != "广告解锁"]


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def probe(x, y):
    U = ud()
    import importlib
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.7)
    im2 = U.snap()
    s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
    if any(v > 50 for v in d):
        return "dialog", None, n0, n1
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ("hit" if n1 == n0 else "hit_dirty"), ok[0], n0, n1
    if n1 > n0:
        return "trash", None, n0, n1
    return "miss", None, n0, n1


def clear_dialogs(max_try=8):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(max_try):
        st = I.state()
        if st == "level":
            return True
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
            continue
        T.click(245, 420)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    return I.state() == "level"


def ensure_camera():
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    print("   相机漂移，复位中…")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=True)


def try_fix(amap, verbose=True):
    """★ 只在订单含 包包/洋装 时，重测那些标为杂物的 item"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0
    clear_dialogs()
    ensure_camera()

    T = importlib.import_module("整理师")
    d0 = U.save_data() or {}
    if (d0.get("orderBoxes") or 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
        ensure_camera()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()
        ensure_camera()

    cur = valid()
    targets = [t for t in ("包包", "洋装") if t in cur]
    if not targets:
        if verbose:
            print("   当前订单 %s 没有 包包/洋装，跳过" % cur)
        return 0

    if verbose:
        print("   当前订单含 %s，开始重测「杂物」标记的 item" % targets)

    fixed = 0
    # 找出标为杂物、但仍在场上的 item
    its = U.items(only_live=False)
    cands = [i for i in its if amap.get(i["aid"]) == "杂物"]
    if verbose:
        print("   候选 %d 个" % len(cands))

    for it in cands:
        if occ() >= cap() - 1:
            break
        cur = valid()
        if not any(t in cur for t in targets):
            break
        for dx, dy in JITTER:
            if occ() >= cap() - 1:
                break
            k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
            if k == "dialog":
                return fixed
            if k in ("hit", "hit_dirty"):
                nm = cur[idx] if idx is not None and idx < len(cur) else None
                if nm and nm in targets:
                    print("   ★★ 纠正！%s (%d,%d) 偏移(%+d,%+d) 原标杂物 → %s"
                          % (it["id"], it["x"], it["y"], dx, dy, nm), flush=True)
                    amap[it["aid"]] = nm
                    save(amap)
                    fixed += 1
                break
            if k == "trash":
                break
    return fixed


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        C.restart_clean()


def main(rounds=10):
    amap = load()
    import collections
    print("起始 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))
    for r in range(rounds):
        print("=== 轮 %d ===" % (r + 1))
        n = try_fix(amap)
        print("  修正 %d 条 → 现有 %d" % (n, len(amap)))
        restart()
    print("最终 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
