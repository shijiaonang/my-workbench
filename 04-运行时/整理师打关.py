#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师打关.py —— 第2关完整流程（2026-12-09 最终版）

★★ 已确认的全部机制：
   · 点**对**物品 → 订单 +1，暂存格**不占**（被订单吃掉）
   · 点**错**物品 → 暂存格 +1，永不释放
   · 判据：点后等 1.6s，比三段订单数字条，恰好一条变化 8~45 = 命中
   · 相机 centerX/centerY 必须 ≈0.5，否则所有坐标错位（会自动复位）
   · 「装满」每关 2 次，且不一定补满
   · 设置→「重新开始」是唯一能清格的操作

打法（第2关共 5 单：帽子6 高跟鞋5 衣架6 包包5 洋装5）：
   第一轮（帽子+高跟鞋）：坐标齐全，全部手动收
   第二轮（衣架+包包）：衣架手动收 + 包包用「装满」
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

# 实测确认的坐标
PTS = {
    "帽子": [(248, 578), (367, 552), (322, 555), (254, 595),
             (250, 580), (291, 597), (289, 249), (178, 232)],
    "高跟鞋": [(315, 265), (313, 340), (322, 445), (127, 513),
               (320, 338), (96, 316), (204, 492), (316, 440),
               (319, 356), (122, 228)],
    "衣架": [(407, 401), (400, 398), (410, 405), (431, 394),
             (395, 398), (415, 400), (410, 365)],
    "包包": [(411, 304), (409, 310), (361, 279), (386, 286),
             (418, 309), (281, 571), (404, 407)],
}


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


def current_orders():
    import importlib
    N = importlib.import_module("整理师订单名")
    return [n for n in N.read_names(strict=0.06) if n and n != "广告解锁"]


def collect(order_name, verbose=True):
    """收某个订单的物品，返回命中数"""
    import importlib
    U = importlib.import_module("整理师工具")
    hit = 0
    tried = set()
    for _ in range(len(PTS.get(order_name, [])) + 2):
        orders = current_orders()
        if order_name not in orders:
            if verbose:
                print("  %s 订单已完成" % order_name)
            break
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            if verbose:
                print("  格子将满")
            break
        pt = None
        for p in PTS.get(order_name, []):
            if p not in tried:
                pt = p
                break
        if pt is None:
            break
        tried.add(pt)
        k, idx = judge(pt[0], pt[1])
        if k == "hit":
            hit += 1
            if verbose:
                print("    ✓ %s %s" % (order_name, pt), flush=True)
        elif k == "trash":
            if verbose:
                print("    ✗ %s %s 杂物" % (order_name, pt), flush=True)
        elif k == "dialog":
            if verbose:
                print("    失败弹窗")
            break
    return hit


def fill(idx, verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    T.click(FILL_X[idx], 120)
    time.sleep(4)


def play(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return False

    # 扩格
    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
    print("slots =", (U.save_data() or {}).get("bufferSlots"))

    for rnd in range(10):
        orders = current_orders()
        print("轮次%d 订单=%s 占格=%d" % (rnd + 1, orders, U.occ(U.snap())))
        if not orders:
            print("订单识别失败")
            return False

        acted = False
        for name in orders:
            if name in PTS:
                collect(name)
                acted = True
        # 没有坐标的订单用装满
        fills = (U.save_data() or {}).get("orderFillUses", 0)
        if fills < 2:
            for i, name in enumerate(orders):
                if name not in PTS:
                    print("  装满 %s（box%d）" % (name, i))
                    fill(i)
                    acted = True
                    break
        if not acted:
            # 全部都是有坐标的，但也可能收不到，用装满兜底
            fills = (U.save_data() or {}).get("orderFillUses", 0)
            if fills < 2:
                names_now = current_orders()
                if names_now:
                    print("  兜底装满 %s（box0）" % names_now[0])
                    fill(0)
                    acted = True
        if not acted:
            print("  无可执行动作")
            return False
        time.sleep(1)
    return False


if __name__ == "__main__":
    play()
