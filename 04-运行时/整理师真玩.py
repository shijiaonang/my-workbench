#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师真玩.py —— 关键判据修正版

★ 2026-12-09 的决定性发现：
   点对物品（属于当前订单）→ 物品**直接被订单吃掉**，暂存格数**不变**，订单数字 +1
   点错物品              → 物品进暂存格，暂存格数 **+1**，订单数字不变

   之前把「格子数 +1」也当成功，导致一直在收杂物、直到格子满而失败！

判据：
   hit  = 订单数字条恰好一条变化 8~45（其余 <4）
   trash= 订单数字没变 且 暂存格数 +1
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")


def play(max_steps=60, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")

    if not U.camera_ok():
        print("!! 相机偏移，需复位")
        return 0

    names = N.read_names()
    print("本局订单:", names)
    if not names or all(n is None for n in names):
        print("订单名识别失败")
        return 0

    m = {}
    p = os.path.join(OUT, "asset_name.json")
    if os.path.exists(p):
        try:
            m = json.load(open(p, encoding="utf-8"))
        except Exception:
            pass

    stat = {"hit": 0, "trash": 0, "miss": 0}
    tried = set()
    for _ in range(max_steps):
        im = U.snap()
        if U.occ(im) >= 5:
            if verbose:
                print("格子将满，停止")
            break
        cands = [i for i in U.items() if i["id"] not in tried]
        if not cands:
            break
        # 优先点已知属于当前订单的
        pref = [i for i in cands if m.get(i["aid"]) in names]
        it = (pref or cands)[0]
        tried.add(it["id"])

        s0 = U.strips(im)
        o0 = U.occ(im)
        T.click(it["x"], it["y"])
        time.sleep(1.6)
        im2 = U.snap()
        o1 = U.occ(im2)
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]

        if any(v > 50 for v in d):
            if verbose:
                print("!! 失败弹窗")
            break

        h = U.hit(d)
        if h is not None:
            stat["hit"] += 1
            nm = names[h] if h < len(names) else None
            if nm:
                m[it["aid"]] = nm
                json.dump(m, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            if verbose:
                print("+ %s (%d,%d) → 订单%d=%s" % (it["id"], it["x"], it["y"], h, nm), flush=True)
        elif o1 > o0:
            stat["trash"] += 1
            if verbose:
                print("- %s (%d,%d) 杂物（格 %d→%d）" % (it["id"], it["x"], it["y"], o0, o1), flush=True)
        else:
            stat["miss"] += 1
    print("命中 %d，杂物 %d，无效 %d" % (stat["hit"], stat["trash"], stat["miss"]))
    return stat["hit"]


if __name__ == "__main__":
    play(int(sys.argv[1]) if len(sys.argv) > 1 else 60)
