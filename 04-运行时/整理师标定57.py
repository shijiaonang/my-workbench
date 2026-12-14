#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师标定57.py —— 正确的标定方式（2026-12-10 第57轮）

★★★ 核心修正（第56轮的重大发现）：
   「点了没被订单吃掉」≠「杂物」！只说明当前订单不需要它。

   所以：
   · 只记录**正向命中**（点中→被订单吃掉→学到真实类型）
   · **绝不记录「杂物」**（未知的就是未知，等下次订单轮换再测）
   · 当前订单含什么，就优先标定什么

★ 当订单里出现「包包」时，是标定包包的唯一机会。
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

# 只到 ±10px，减少扫到旁边物品（第55轮对照实验）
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
    print("   相机漂移 → 复位")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=False)


def one_round(amap, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    if not I.ensure_level():
        return 0
    clear_dialogs()
    ensure_camera()

    learned = 0
    tried = set()
    cur = valid()
    if verbose:
        print("   订单:", cur, " 占格", occ(), "/", cap())

    # 无限循环，直到格子满或无候选
    for _ in range(200):
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        cur = valid()
        if not cur:
            break
        its = U.items(only_live=False)
        todo = [i for i in its if i["aid"] not in amap and i["id"] not in tried]
        if not todo:
            if verbose:
                print("   无未学道具")
            break
        it = todo[0]
        tried.add(it["id"])
        for dx, dy in SMALL_JIT:
            if occ() >= cap() - 1:
                break
            k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
            if k == "dialog":
                return learned
            if k in ("hit", "hit_dirty"):
                nm = cur[idx] if idx is not None and idx < len(cur) else None
                if nm and nm != "广告解锁":
                    amap[it["aid"]] = nm
                    save(amap)
                    learned += 1
                    tag = "★★" if nm in ("包包", "洋装") else "★"
                    print("   %s %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (tag, it["id"], it["x"], it["y"], dx, dy, nm), flush=True)
                break
            if k == "trash":
                # ★ 不记录杂物！只跳过
                if verbose:
                    print("   - %s 占格（不记录）" % it["id"], flush=True)
                break
    return learned


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        C.restart_clean()


def unlock3():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    d = U.save_data() or {}
    if (d.get("orderBoxes") or 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()


def main(rounds=8):
    amap = load()
    import collections
    print("起始 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))
    for r in range(rounds):
        print("=== 轮 %d ===" % (r + 1))
        unlock3()
        n = one_round(amap)
        print("  +%d → %d" % (n, len(amap)))
        restart()
    print("最终 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
