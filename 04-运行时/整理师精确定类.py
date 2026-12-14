#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师精确定类.py —— 用引擎节点精确坐标逐个测试，建立 assetId → 订单名 映射

★ 为什么必须用引擎坐标：
   场景里 ~62 个物品挤在一起，我手估的坐标经常点到旁边的东西 →
   表现为"明明是帽子却判成杂物"。引擎给的是**每个 item 节点的精确屏幕中心**，
   点它一定能点中那一个。

★ 判据（已验证）：
   点后等 1.6s，比三段订单数字条：
     恰好一条变化 8~45 = 命中该订单盒
     三条都≈0 且暂存格 +1 = 杂物
     三条全>50 = 失败弹窗

★ assetId 跨局稳定 → 学到就是永久有效

用法：python 整理师精确定类.py [轮数] [每轮测几个]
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


def items_exact():
    """引擎返回的精确节点坐标 + assetId（排除暂存格栏区域的假节点）"""
    import importlib
    U = importlib.import_module("整理师工具")
    return U.items()


def judge_exact(x, y):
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


def one_round(m, budget=5, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return 0
    if not U.camera_ok():
        return 0

    for _ in range(2):
        if (U.save_data() or {}).get("bufferSlots", 5) >= 7:
            break
        import importlib as _i
        T = _i.import_module("整理师")
        T.click(352, 222)
        time.sleep(3)

    names0 = N.read_names(strict=0.06)
    valid = [n for n in names0 if n and n != "广告解锁"]
    if not valid:
        if verbose:
            print("  订单名失败")
        return 0
    if verbose:
        print("  订单:", names0)

    learned = 0
    tried = set()
    for _ in range(budget + 8):
        cur = [n for n in N.read_names(strict=0.06) if n and n != "广告解锁"]
        if not cur:
            break
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap - 1:
            if verbose:
                print("    格子将满")
            break
        todo = [i for i in items_exact()
                if i["aid"] and i["aid"] not in m and i["id"] not in tried]
        if not todo:
            if verbose:
                print("    场上没有未学道具")
            break
        it = todo[0]
        tried.add(it["id"])
        k, idx = judge_exact(it["x"], it["y"])
        if k == "dialog":
            if verbose:
                print("    失败弹窗")
            break
        if k == "hit":
            nm = cur[idx] if idx is not None and idx < len(cur) else None
            if nm:
                m[it["aid"]] = nm
                save(m)
                learned += 1
                if verbose:
                    print("    OK %s (%d,%d) → %s" % (it["aid"][-10:], it["x"], it["y"], nm), flush=True)
        elif k == "trash":
            m[it["aid"]] = "杂物"
            save(m)
            learned += 1
            if verbose:
                print("    X  %s (%d,%d) → 杂物" % (it["aid"][-10:], it["x"], it["y"]), flush=True)
    return learned


def main(rounds=12, budget=5):
    import importlib
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    m = load()
    print("起始映射 %d 条" % len(m))
    for r in range(rounds):
        print("=== 第 %d 轮（已知 %d）===" % (r + 1, len(m)))
        n = one_round(m, budget)
        print("  +%d，累计 %d" % (n, len(m)))
        # 重开清格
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
        if I.state() == "level":
            T.click(35, 36)
            time.sleep(2.5)
            T.click(290, 347)
            time.sleep(6)
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    a = int(sys.argv[1]) if len(sys.argv) > 1 else 12
    b = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    main(a, b)
