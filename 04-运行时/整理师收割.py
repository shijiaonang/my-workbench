#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师收割.py —— 一局内把坐标库里同类物品全收掉

★ 依据（全部实测）：
   · 设置 → 「重新开始」会彻底重置关卡与暂存格（占格归 0）
   · 点中物品 → 订单 +1、暂存格不变（被订单吃掉）
   · 点错物品 → 暂存格 +1，永不释放
   · 同一关重启后布局不变，坐标可复用

用法：python 整理师收割.py 帽子 高跟鞋
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
LIB = os.path.join(OUT, "coord_lib.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def lib_load():
    if os.path.exists(LIB):
        try:
            return json.load(open(LIB, encoding="utf-8"))
        except Exception:
            pass
    return {}


def lib_save(m):
    json.dump(m, open(LIB, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def restart_level(U, T, I):
    """用设置菜单的重开彻底重置"""
    for _ in range(6):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break
    if I.state() != "level":
        return False
    T.click(35, 36)          # 设置齿轮
    time.sleep(2)
    T.click(300, 347)        # 「重新开始 ❤️1」
    time.sleep(5)
    return I.state() == "level"


def judge(x, y, U, T):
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


def harvest(names, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not restart_level(U, T, I):
        print("进不去关卡")
        return
    # 扩格
    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
    print("slots =", (U.save_data() or {}).get("bufferSlots"))

    lib = lib_load()
    todo = [k for k, v in lib.items() if v in names]
    print("待收 %d 个坐标" % len(todo))

    hits = 0
    for k in todo:
        if I.state() != "level":
            print("离开关卡（%s）" % I.state())
            break
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        used = U.occ(U.snap())
        if used >= cap - 1:
            print("格子将满（%d/%d）" % (used, cap))
            break
        x, y = (int(t) for t in k.split(","))
        kind, idx = judge(x, y, U, T)
        if kind == "dialog":
            print("失败弹窗")
            break
        if kind == "hit":
            hits += 1
            cur = N.read_names()
            nm = cur[idx] if idx is not None and idx < len(cur) else lib.get(k)
            if verbose:
                print("  ✓ %s → %s" % (k, nm), flush=True)
        elif kind == "trash":
            lib[k] = "杂物"
            lib_save(lib)
            print("  ✗ %s 杂物（修正库）" % k, flush=True)
        else:
            if verbose:
                print("  · %s 已空" % k, flush=True)
    print("命中 %d" % hits)


if __name__ == "__main__":
    names = sys.argv[1:] or ["帽子", "高跟鞋"]
    harvest(names)
