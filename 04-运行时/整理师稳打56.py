#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师稳打56.py —— 先直点、miss 才小抖（2026-12-10 第56轮）

★★ 第55轮对照实验结论：
   大范围抖动会扫到旁边物品 → 误收率飙升（37%）
   直接用映射坐标点（0偏移）→ 误收率 0

★ 本脚本的策略（三步递进）：
   第1步：0 偏移直接点        ← 干净
   第2步：miss 才试 ±10px（8点）← 小幅补偿
   第3步：还 miss 就放弃这个位置（不试 ±20/±30）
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
FILL_X = [175, 255, 335]

# 只到 ±10px，且不含对角（减少扫到邻近物品）
SMALL_JIT = [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0)]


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


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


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
    print("  相机漂移 → 复位")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=False)


def fill_by_name(target):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    b = fills()
    print("   [装满] %s (box%d)" % (target, i))
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(3):
        if I.state() == "level":
            break
        T.click(245, 420)
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    a = fills()
    print("   fills %d → %d 订单 %s" % (b, a, valid()))
    return a > b


def main(max_rounds=20):
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    clear_dialogs()
    ensure_camera()
    amap = load()

    touched = set()
    stats = {"hit": 0, "trash": 0, "miss": 0}

    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d h/t/m=%d/%d/%d"
              % (rnd + 1, cur, occ(), cap(), fills(),
                 stats["hit"], stats["trash"], stats["miss"]), flush=True)
        if not cur:
            print("  订单读取失败")
            return
        if I.state() != "level":
            print("  离开关卡:", I.state())
            return

        acted = False
        consec_trash = 0
        for it in U.items(only_live=False):
            cur = valid()
            if not cur:
                break
            t = amap.get(it["aid"])
            if t not in cur:
                continue
            if it["id"] in touched:
                continue
            if occ() >= cap() - 1:
                break
            touched.add(it["id"])
            hit_this = False
            for dx, dy in SMALL_JIT:
                d0 = U.save_data() or {}
                if U.occ(U.snap()) >= ((d0.get("bufferSlots") or 5) - 1):
                    break
                cur2 = valid()
                if t not in cur2:
                    break
                k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
                if k == "dialog":
                    return
                if k in ("hit", "hit_dirty"):
                    nm = cur2[idx] if idx is not None and idx < len(cur2) else None
                    if nm:
                        amap[it["aid"]] = nm
                        save(amap)
                    stats["hit"] += 1
                    hit_this = True
                    acted = True
                    consec_trash = 0
                    print("   OK %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (it["id"], it["x"] + dx, it["y"] + dy, dx, dy, nm), flush=True)
                    break
                if k == "trash":
                    stats["trash"] += 1
                    hit_this = True
                    consec_trash += 1
                    print("   X  %s (%d,%d)" % (it["id"], it["x"] + dx, it["y"] + dy), flush=True)
                    break
            if not hit_this:
                stats["miss"] += 1
            if consec_trash >= 2:
                print("   [连续2次误收，本轮停]")
                break

        cur = valid()
        if fills() < 2 and cur and occ() >= cap() - 2:
            fill_by_name(cur[0])
            acted = True

        if not acted:
            print("  本轮无动作")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
