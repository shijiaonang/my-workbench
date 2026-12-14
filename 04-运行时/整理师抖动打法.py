#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师抖动打法.py —— 用「小范围抖动点击」提高命中率（2026-12-10）

★ 为什么需要抖动：
   引擎给的节点坐标落在物品上，但物品**被前景遮挡**时点不中。
   遮挡只覆盖物品的一部分，所以同一个物品换个偏几像素的点位往往就能点到。
   与其找"唯一正确坐标"，不如**在候选点周围抖动多点几次**，用冗余换命中率。

★ 抖动策略：
   对每个候选坐标，按 中心 → 上 → 下 → 左 → 右 → 斜角 的顺序试，
   半径依次 6 / 12 px。一命中就立刻换下一个物品（避免浪费暂存格）。

★ 资源纪律：
   · 「装满」只给 包包 / 洋装
   · 帽子 / 高跟鞋 / 衣架 靠抖动手动收
"""
import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
FILL_X = [175, 255, 335]

BASE = {
    "帽子": [(291, 597), (254, 595), (367, 552), (322, 555), (248, 578),
             (250, 580), (289, 249), (178, 232)],
    "高跟鞋": [(315, 265), (313, 340), (322, 445), (127, 513), (320, 338),
               (96, 316), (204, 492), (319, 356), (122, 228)],
    "衣架": [(407, 401), (400, 398), (410, 365), (431, 394), (395, 398), (415, 400)],
}
RANDOM = ("包包", "洋装")

# 抖动序列：(dx, dy)
JITTER = [(0, 0), (0, -6), (0, 6), (-6, 0), (6, 0),
          (-6, -6), (6, -6), (-6, 6), (6, 6),
          (0, -12), (0, 12), (-12, 0), (12, 0)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def nm_names():
    import importlib
    N = importlib.import_module("整理师订单名")
    return N.read_names(strict=0.06)


def valid():
    return [n for n in nm_names() if n and n != "广告解锁"]


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def judge(x, y):
    U = ud()
    import importlib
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
    """装满 + 看广告（必须两步）"""
    import importlib
    T = importlib.import_module("整理师")
    ns = nm_names()
    if target not in ns:
        return False
    i = ns.index(target)
    before = fills()
    print("   装满 %s（box%d）" % (target, i))
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(3):
        import importlib as _i
        I = _i.import_module("整理师进关")
        if I.state() == "level":
            break
        T.click(245, 420)     # 一键收纳（看广告）
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    after = fills()
    print("   fills %d → %d" % (before, after))
    return after > before


def collect_jitter(name, dead, verbose=True):
    """对某一类的候选点做抖动点击，命中即换下一个物品"""
    hit = 0
    for base in BASE.get(name, []):
        if base in dead:
            continue
        cur = valid()
        if name not in cur:
            if verbose:
                print("   %s 完成" % name)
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
            k, idx = judge(x, y)
            dead.add((x, y))
            if k == "hit":
                hit += 1
                done = True
                if verbose:
                    print("   OK %s (%d,%d) 偏移(%+d,%+d)" % (name, x, y, dx, dy), flush=True)
                break
            if k == "dialog":
                if verbose:
                    print("   失败弹窗")
                return hit, True
        if not done:
            dead.add(base)
    return hit, False


def main(max_rounds=12):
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
    print("boxes=%s slots=%s" % ((U.save_data() or {}).get("orderBoxes"), cap()))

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
            if nm in BASE:
                h, dlg = collect_jitter(nm, dead)
                if h > 0:
                    acted = True
                if dlg:
                    return
                if occ() >= cap() - 1:
                    break

        if fills() < 2:
            target = None
            for nm in list(cur):
                if nm in RANDOM:
                    target = nm
                    break
            if target is not None:
                fill_by_name(target)
                acted = True
            elif not acted:
                # 全是固定类且已收尽 → 装满用来打掉一单，逼它换新单
                fill_by_name(cur[0])
                acted = True
                dead.clear()   # 新订单可能换物品，清空 dead
                continue

        if not acted:
            print("  无可执行动作")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
