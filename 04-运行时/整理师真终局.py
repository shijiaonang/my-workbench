#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师真终局.py —— 第2关最终打法（2026-12-09 第 3 版，解决"换单误判"）

★★ 关键洞察：
   订单完成的**瞬间**，订单盒会被新订单替换，此刻读订单名会错位，
   导致判定"命中但属于错误订单"，进而把正确坐标误标成杂物。

解决：命中后**再等 0.8 秒重读一次订单名**；若名字变了，说明刚完成一单，
      该次点击记为"订单完成"，不给该坐标打杂物标记。

★ 数据基础：坐标库 coord_lib.json
   帽子 7 / 高跟鞋 10 / 衣架 5 / 包包 7 —— 四类都够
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
FILL_X = [175, 255, 335]


def lib_load():
    if os.path.exists(LIB):
        try:
            return json.load(open(LIB, encoding="utf-8"))
        except Exception:
            pass
    return {}


def lib_save(m):
    json.dump(m, open(LIB, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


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


def restart_clean(U, T, I):
    """设置菜单重开 —— 唯一真正清格的方式"""
    for _ in range(8):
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
    T.click(35, 36)
    time.sleep(2)
    T.click(300, 347)
    time.sleep(6)
    for _ in range(4):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break
    return I.state() == "level"


def run(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not restart_clean(U, T, I):
        print("进不去关卡")
        return False
    if not U.camera_ok():
        print("相机偏移")
        return False

    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
    print("slots =", (U.save_data() or {}).get("bufferSlots"),
          "fills =", (U.save_data() or {}).get("orderFillUses"))

    lib = lib_load()
    dead = set()
    fills = 0
    done = set()

    for step in range(160):
        if I.state() != "level":
            print("离开关卡（%s）" % I.state())
            return True

        im = U.snap()
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        used = U.occ(im)
        if used >= cap - 1:
            print("格子将满（%d/%d）" % (used, cap))
            return False

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            print("订单名识别失败")
            return False

        cand = None
        for n in valid:
            for k, v in lib.items():
                if v == n and k not in dead:
                    cand = (k, n)
                    break
            if cand:
                break

        if cand:
            k, n = cand
            x, y = (int(t) for t in k.split(","))
            kind, idx = judge(x, y, U, T)
            if kind == "dialog":
                print("失败弹窗")
                return False
            if kind == "hit":
                dead.add(k)
                # 等一下再读订单名，判断是否刚刚完成了一单（换单）
                time.sleep(0.9)
                after = N.read_names()
                if after != names:
                    if verbose:
                        print("  ✓ %s → %s 【完成一单，换新单 %s】" % (k, n, after), flush=True)
                else:
                    real = names[idx] if idx is not None and idx < len(names) else n
                    if real != n:
                        lib[k] = real
                        lib_save(lib)
                    if verbose:
                        print("  ✓ %s → %s" % (k, n), flush=True)
            elif kind == "trash":
                lib[k] = "杂物"
                lib_save(lib)
                dead.add(k)
                if verbose:
                    print("  ✗ %s 杂物" % k, flush=True)
            else:
                dead.add(k)
            continue

        need = [n for n in valid if n not in done]
        if need and fills < 2:
            n = need[0]
            idx = names.index(n)
            print("  装满 %s（box%d）" % (n, idx))
            T.click(FILL_X[idx], 120)
            time.sleep(4)
            fills += 1
            done.add(n)
            continue

        print("  无可用手段（订单=%s）" % valid)
        return False

    return False


if __name__ == "__main__":
    run()
