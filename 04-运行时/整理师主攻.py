#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师主攻.py —— 用 coord_lib 全坐标 + 20px 抖动，专打当前订单（2026-12-10）

★★ 设计：
   1. coord_lib 里有 122 条「坐标→类型」，覆盖远好于 amap（18 条）
   2. 每个坐标配 ±20px / 10px 步进的 25 点抖动（锚点偏移实测可达 20px）
   3. 只点**当前订单**需要的类型
   4. 「装满」留给 包包/洋装；若全是固定类且已收尽，则用来打掉一单换新单
   5. `used` 按坐标去重，`dead` 跨轮保留，避免原地打转
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
COORD = os.path.join(OUT, "coord_lib.json")
AMAP = os.path.join(OUT, "amap2.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
FILL_X = [175, 255, 335]

JITTER = []
for _r in (0, 10, 20):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda p: abs(p[0]) + abs(p[1]))

RANDOM = ("包包", "洋装")


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def loadc():
    try:
        return json.load(open(COORD, encoding="utf-8"))
    except Exception:
        return {}


def savec(c):
    json.dump(c, open(COORD, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def loadm():
    try:
        return json.load(open(AMAP, encoding="utf-8"))
    except Exception:
        return {}


def savem(m):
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
        return "dialog", None, 0
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ("hit" if n1 == n0 else "hit_dirty"), ok[0], n1 - n0
    if n1 > n0:
        return "trash", None, n1 - n0
    return "miss", None, 0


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


def fill_by_name(target):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    before = fills()
    print("   装满 %s（box%d）" % (target, i))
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
    after = fills()
    print("   fills %d → %d" % (before, after))
    return after > before


def attack(name, coord, dead, verbose=True):
    """对 coord_lib 里属于 name 的所有坐标做抖动点击"""
    hit = 0
    pts = [tuple(int(t) for t in k.split(",")) for k, v in coord.items() if v == name]
    for base in pts:
        if base in dead:
            continue
        cur = valid()
        if name not in cur:
            break
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        done = False
        for dx, dy in JITTER:
            x, y = base[0] + dx, base[1] + dy
            if (x, y) in dead:
                continue
            cur = valid()
            if name not in cur:
                done = True
                break
            if occ() >= cap() - 1:
                return hit
            k, idx, dsl = judge2(x, y)
            if k == "hit":
                hit += 1
                done = True
                if verbose:
                    print("   OK %s (%d,%d) 偏移(%+d,%+d)" % (name, x, y, dx, dy), flush=True)
                break
            if k == "hit_dirty":
                hit += 1
                done = True
                if verbose:
                    print("   ~  %s (%d,%d) 格子+%d" % (name, x, y, dsl), flush=True)
                break
            if k == "trash":
                dead.add((x, y))
                if verbose:
                    print("   x  %s (%d,%d)" % (name, x, y), flush=True)
                break
            if k == "dialog":
                return hit
        if not done:
            dead.add(base)
    return hit


def main(max_rounds=10):
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    clear_dialogs()
    if (U.save_data() or {}).get("orderBoxes", 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
    for _ in range(3):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()

    coord = loadc()
    print("boxes=%s slots=%s 坐标库=%d 条"
          % ((U.save_data() or {}).get("orderBoxes"), cap(), len(coord)))

    dead = set()
    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d" % (rnd + 1, cur, occ(), cap(), fills()))
        if not cur:
            print("  订单名读取失败")
            return
        if I.state() != "level":
            print("  离开关卡：", I.state())
            return

        acted = False
        for nm in list(cur):
            h = attack(nm, coord, dead)
            if h > 0:
                acted = True
            if occ() >= cap() - 1:
                break

        if fills() < 2:
            target = None
            for nm in list(cur):
                if nm in RANDOM:
                    target = nm
                    break
            if target is None and not acted:
                target = cur[0]
            if target is not None:
                fill_by_name(target)
                acted = True
                dead.clear()
        if not acted:
            print("  本局无可执行动作")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
