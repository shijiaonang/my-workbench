#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师批量标定.py —— 一局内尽可能多地标定 assetId→订单名

★ 效率关键：
   不使用「重开」，因为每次重开要消耗爱心且慢。
   改用：一局内点到格子快满为止（约 5-7 个），然后重开继续。
   每次重开用设置菜单（290,347）。

★ 判据必须稳：
   点后等 1.6s；恰好一条订单数字条变化 8~45 = 命中
   三条≈0 且暂存格 +1 = 杂物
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


def load():
    if os.path.exists(AMAP):
        try:
            return json.load(open(AMAP, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def restart():
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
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
    if I.state() == "level":
        T.click(35, 36)
        time.sleep(2.5)
        T.click(290, 347)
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


def one_round(m, budget=6, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return 0
    if not U.camera_ok():
        return 0
    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)

    names0 = N.read_names(strict=0.06)
    if verbose:
        print("  订单:", names0)
    if all(n is None or n == "广告解锁" for n in names0):
        return 0

    learned = 0
    tried = set()
    for _ in range(budget + 10):
        cur = N.read_names(strict=0.06)
        valid = [n for n in cur if n and n != "广告解锁"]
        if not valid:
            break
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            if verbose:
                print("    格子将满")
            break
        todo = [i for i in U.items()
                if i["aid"] and i["aid"] not in m and i["id"] not in tried]
        if not todo:
            break
        it = todo[0]
        tried.add(it["id"])

        im = U.snap()
        s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
        n0 = U.occ(im)
        T.click(it["x"], it["y"])
        time.sleep(1.6)
        im2 = U.snap()
        s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
        n1 = U.occ(im2)
        d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]

        if any(v > 50 for v in d):
            if verbose:
                print("    失败弹窗")
            break
        ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
        if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
            nm = cur[ok[0]] if ok[0] < len(cur) and cur[ok[0]] != "广告解锁" else None
            if nm:
                m[it["aid"]] = nm
                save(m)
                learned += 1
                if verbose:
                    print("    OK %s → %s" % (it["aid"][-10:], nm), flush=True)
        elif n1 > n0:
            m[it["aid"]] = "杂物"
            save(m)
            learned += 1
            if verbose:
                print("    X  %s → 杂物" % it["aid"][-10:], flush=True)
    return learned


def main(rounds=20):
    m = load()
    print("起始 %d 条" % len(m))
    for r in range(rounds):
        print("=== 轮 %d（已知 %d）===" % (r + 1, len(m)))
        n = one_round(m)
        print("  +%d → %d" % (n, len(m)))
        restart()
        if n == 0:
            n2 = one_round(m)
            restart()
            if n2 == 0:
                print("连续两轮无收获")
                break
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
