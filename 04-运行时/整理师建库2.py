#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师建库2.py —— 用 assetId 重建「物品→订单名」映射（第 2 版，解决换单误判）

★★ 上一版的致命缺陷：
   订单完成的**瞬间**订单盒会被替换，此刻读订单名会错位，
   导致正确坐标被误标成「杂物」。

本版修正：
   命中后**立刻再读一次订单名**（间隔 0.9s）。
   若名字变了 → 说明刚刚完成一单，这次命中记为「该订单已完成」，
   不给这个 assetId 打任何标签（保持干净）。
   若名字没变 → 正常记为该订单名。

★ 重启方式：设置菜单 →「重新开始 ❤️1」—— 唯一能真正清空暂存格的操作。

用法：python 整理师建库2.py [轮数]
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "amap2.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def restart_clean(U, T, I):
    """设置 → 重新开始（真正清格）"""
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


def one_round(m, budget=5, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not restart_clean(U, T, I):
        if verbose:
            print("  进不去关卡")
        return 0
    if not U.camera_ok():
        if verbose:
            print("  相机偏移")
        return 0

    names0 = N.read_names()
    if all(n is None for n in names0):
        if verbose:
            print("  订单名识别失败")
        return 0
    if verbose:
        print("  订单:", names0)

    learned = 0
    tried = set()
    for _ in range(budget + 6):
        if I.state() != "level":
            break
        im = U.snap()
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(im) >= cap - 1:
            if verbose:
                print("    格子将满（%d/%d）" % (U.occ(im), cap))
            break

        todo = [(i, "%s" % i["aid"]) for i in U.items()
                if i["aid"] and i["aid"] not in m and i["id"] not in tried]
        if not todo:
            break
        it, key = todo[0]
        tried.add(it["id"])

        names = N.read_names()
        s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
        n0 = U.occ(im)
        T.click(it["x"], it["y"])
        time.sleep(1.6)
        im2 = U.snap()
        d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, [np.array(im2.crop(b)).astype(np.int16) for b in BOX])]
        n1 = U.occ(im2)

        if any(v > 50 for v in d):
            if verbose:
                print("    失败弹窗")
            break

        ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
        if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
            # 命中！先等一下再读订单名，检测换单
            time.sleep(0.9)
            names_after = N.read_names()
            if names_after != names:
                if verbose:
                    print("    ✓ (%d,%d) 完成一单【换单】" % (it["x"], it["y"]), flush=True)
                continue
            nm = names[ok[0]] if ok[0] < len(names) else None
            if nm:
                m[key] = nm
                save(m)
                learned += 1
                if verbose:
                    print("    ✓ %s (%d,%d) → %s" % (key[-10:], it["x"], it["y"], nm), flush=True)
        elif n1 > n0:
            m[key] = "杂物"
            save(m)
            learned += 1
            if verbose:
                print("    ✗ %s (%d,%d) → 杂物" % (key[-10:], it["x"], it["y"]), flush=True)
    return learned


def main(rounds=20):
    m = load()
    print("已有 %d 条" % len(m))
    for r in range(rounds):
        print("=== 第 %d 轮（已知 %d）===" % (r + 1, len(m)))
        n = one_round(m)
        print("  +%d，累计 %d" % (n, len(m)))
        if n == 0:
            n2 = one_round(m)
            if n2 == 0:
                print("连续两轮无收获，结束")
                break
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
