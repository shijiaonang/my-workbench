#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师正式.py —— 用坐标库打第2关（最终执行版）

策略（按实测最优）：
  1. 进关，扩格到 6
  2. 读当前两个订单名
  3. 若订单名在坐标库里 → 按坐标逐个点（命中率高，且点中不占格）
  4. 「装满」留到最后：当某个订单还差很多、且坐标库没有对应物品时用
  5. 订单完成会自动换新单，继续
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
FILL_X = [175, 255, 335]


def trial(pt, U, T, verbose=True):
    x, y = pt
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.5)
    im2 = U.snap()
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return "dialog", n1
    if U.hit(d) is not None:
        if verbose:
            print("    + (%d,%d)" % (x, y), flush=True)
        return "hit", n1
    if n1 > n0:
        if verbose:
            print("    - (%d,%d) 杂物（格 %d→%d）" % (x, y, n0, n1), flush=True)
        return "trash", n1
    return "miss", n1


def play(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")
    C = importlib.import_module("整理师坐标库")

    if not I.ensure_level():
        print("进不去关卡")
        return False
    if not U.camera_ok():
        print("相机偏移")
        return False

    d = U.save_data() or {}
    if (d.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    cmap = C.load()
    trash_budget = 2
    tried = set()
    for step in range(90):
        st = I.state()
        if st != "level":
            print("离开关卡（%s）" % st)
            return True

        im = U.snap()
        if U.occ(im) >= 6:
            print("格子满")
            return False

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            print("订单名识别失败")
            return False

        # 挑一个「属于当前订单」且还没试过的坐标
        targets = []
        for n in valid:
            for pt in C.pts_for(n, cmap):
                if pt not in tried:
                    targets.append((pt, n))
        if not targets:
            print("  可试坐标用完了")
            return False

        pt, n = targets[0]
        tried.add(pt)
        kind, used = trial(pt, U, T)
        if kind == "dialog":
            print("失败弹窗")
            return False
        if kind == "trash":
            trash_budget -= 1
            cmap["%d,%d" % pt] = "杂物"
            C.add(pt[0], pt[1], "杂物")
            if trash_budget <= 0:
                print("  杂物太多，停止")
                return False
        # 命中或已收走都继续下一个
    return False


if __name__ == "__main__":
    play()
