#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师分区打.py —— 带「区域连败即换区」的精准收物（2026-12-10 第40轮）

★★ 两条核心规则（来自第37/39轮的实证）：
   ① 误收率才是真瓶颈（点对不占格，点错才占1格）
   ② **同一区域连续 2 次 miss/trash → 立刻换区域**，不要在同处反复试

区域划分按 y 坐标粗分：
   顶部(架子上层) / 中部(架子下层/沙发) / 底部(茶几/地面)
   每个区域内再按 x 分左中右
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

# 联络表读出的确定坐标（第40轮这次局面）
HEELS = [(315, 256), (321, 258), (315, 265),
         (320, 338), (313, 340), (319, 356),
         (127, 513), (144, 517)]
HANGERS = [(401, 395), (393, 400), (399, 400), (414, 403),
           (399, 404), (397, 407), (404, 407)]
HATS = [(250, 580), (308, 584), (312, 588), (290, 591),
        (254, 595), (291, 597)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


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


def region_of(x, y):
    """粗分区域，用于「连败换区」判定"""
    ry = 0 if y < 300 else (1 if y < 450 else 2)
    rx = 0 if x < 170 else (1 if x < 340 else 2)
    return (rx, ry)


def play(name, pts, maxbad=3, verbose=True):
    """按区域连败换区的方式收某一类"""
    good = 0
    bad = 0
    fail_in_region = {}
    skipped = set()
    for pt in pts:
        cur = valid()
        if name not in cur:
            if verbose:
                print("  [%s 完成]" % name)
            break
        if occ() >= cap() - 1:
            if verbose:
                print("  [格将满]")
            break
        reg = region_of(pt[0], pt[1])
        if reg in skipped:
            continue
        k, idx, n0, n1 = probe(pt[0], pt[1])
        if k == "hit":
            good += 1
            fail_in_region[reg] = 0
            if verbose:
                print("  OK %s (%d,%d)" % (name, pt[0], pt[1]), flush=True)
        elif k == "trash":
            bad += 1
            fail_in_region[reg] = fail_in_region.get(reg, 0) + 1
            if verbose:
                print("  X  %s (%d,%d) %d→%d" % (name, pt[0], pt[1], n0, n1), flush=True)
            if bad >= maxbad:
                if verbose:
                    print("  [总误收 %d 次，停]" % bad)
                break
        elif k == "dialog":
            if verbose:
                print("  [弹窗]")
            break
        else:
            fail_in_region[reg] = fail_in_region.get(reg, 0) + 1
            if verbose:
                print("  .  %s (%d,%d) miss" % (name, pt[0], pt[1]), flush=True)
        # ★ 区域连败 2 次 → 跳过该区
        if fail_in_region.get(reg, 0) >= 2:
            skipped.add(reg)
            if verbose:
                print("  [区域 %s 连败2次，换区]" % (reg,))
    return good, bad


def main():
    import importlib
    U = ud()
    print("订单", valid(), "占格", occ(), "/", cap(), "fills", fills())
    total_g = total_b = 0
    for nm, pts in (("高跟鞋", HEELS), ("衣架", HANGERS), ("帽子", HATS)):
        g, b = play(nm, pts)
        total_g += g
        total_b += b
        print("--- %s: %d 命中 / %d 误收" % (nm, g, b))
        print("    当前 订单=%s 占格=%d/%d" % (valid(), occ(), cap()))
        import importlib as _i
        I = _i.import_module("整理师进关")
        if I.state() != "level":
            break
    print("=== 合计 %d 命中 / %d 误收 ===" % (total_g, total_b))
    print("最终 订单=%s 占格=%d/%d fills=%d" % (valid(), occ(), cap(), fills()))


if __name__ == "__main__":
    main()
