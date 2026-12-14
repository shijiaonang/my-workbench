#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师通关计划.py —— 第2关最终方案（2026-12-09）

★★ 关键算账（这决定了能不能通关）：
   第2关 5 单：帽子6 + 高跟鞋5 + 衣架6 + 包包5 + 洋装5 = 27 件
   暂存格最多 7 格，杂物永久占格 → 必须"点中就被吃掉"，不能有杂物
   「装满」每关 2 次，且**不一定补满**

   我有可靠坐标的只有三类：
     帽子 7 个坐标（需 6）
     高跟鞋 15 个坐标（需 5）
     衣架 6 个坐标（需 6）

   → 正确分配：
     「装满」只用在【包包】和【洋装】上（这两类我没有可靠坐标）
     帽子 / 高跟鞋 / 衣架 全部手动收

   ★ 之前的错误：把「装满」浪费在第一轮的帽子/高跟鞋上，
     导致真正难的包包/洋装没有资源可用。

流程：
   轮次1：帽子(手动6) + 高跟鞋(手动5)     → 2 单完成
   轮次2：衣架(手动6) + 包包(装满1次)      → 2 单完成
   轮次3：洋装(装满1次，需先解锁第3盒)     → 通关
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
FILL_X = [175, 255, 335]

PTS = {
    "帽子": [(248, 578), (367, 552), (322, 555), (254, 595),
             (250, 580), (291, 597), (289, 249), (178, 232)],
    "高跟鞋": [(315, 265), (313, 340), (322, 445), (127, 513),
               (320, 338), (96, 316), (204, 492), (316, 440),
               (319, 356), (122, 228)],
    "衣架": [(407, 401), (400, 398), (410, 405), (431, 394),
             (395, 398), (415, 400), (410, 365)],
}
# 只用「装满」处理的订单
FILL_ONLY = ("包包", "洋装")


def snap():
    import importlib
    U = importlib.import_module("整理师工具")
    return U.snap()


def occ():
    import importlib
    U = importlib.import_module("整理师工具")
    return U.occ(U.snap())


def orders():
    import importlib
    N = importlib.import_module("整理师订单名")
    return N.read_names(strict=0.06)


def valid_orders():
    return [n for n in orders() if n and n != "广告解锁"]


def judge(x, y):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    im = snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.6)
    im2 = snap()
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


def collect(name, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    hit = 0
    dead = set()
    for pt in PTS.get(name, []):
        cur = valid_orders()
        if name not in cur:
            if verbose:
                print("  %s 完成" % name)
            break
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if occ() >= cap - 1:
            if verbose:
                print("  格子将满")
            break
        k, idx = judge(pt[0], pt[1])
        if k == "hit":
            hit += 1
            if verbose:
                print("    OK %s %s" % (name, pt), flush=True)
        elif k == "trash":
            dead.add(pt)
            if verbose:
                print("    X  %s %s 杂物" % (name, pt), flush=True)
        elif k == "dialog":
            if verbose:
                print("    失败弹窗")
            return hit, "dialog"
    return hit, "ok"


def fill(box_idx, verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    T.click(FILL_X[box_idx], 120)
    time.sleep(4)
    if verbose:
        print("    装满 box%d" % box_idx)


def play(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return False

    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
    print("slots =", (U.save_data() or {}).get("bufferSlots"))

    for rnd in range(12):
        cur = valid_orders()
        fills = (U.save_data() or {}).get("orderFillUses", 0)
        print("[%d] 订单=%s 占格=%d fills=%d"
              % (rnd + 1, cur, occ(), fills))
        if not cur:
            print("订单识别失败")
            return False
        if I.state() != "level":
            print("离开关卡")
            return True

        acted = False
        # 1) 有坐标的订单 → 手动收
        for name in cur:
            if name in PTS:
                h, st = collect(name)
                if h > 0:
                    acted = True
                if st == "dialog":
                    return False
                if st == "ok":
                    acted = True

        # 2) 没坐标的订单（包包/洋装）→ 装满
        if fills < 2:
            for i, name in enumerate(cur):
                if name in FILL_ONLY:
                    fill(i)
                    acted = True
                    break

        if not acted:
            print("  无可执行动作")
            return False
        time.sleep(1)

    return False


if __name__ == "__main__":
    play()
