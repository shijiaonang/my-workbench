#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师单局.py —— 单局稳健打法（2026-12-10 定稿）

★★★ 核心原则：
   1. **只点几何上最近的物品**：抖动点如果更靠近别的物品，跳过（防串位）
   2. 点之前重新读坐标（滚动/动画会让坐标变）
   3. 每点必验 num
   4. 格子≥cap-1 且 fills 有空 → 装满续命
   5. 打完一局打印完整战报

用法：
   python 整理师单局.py
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
FILL = [175, 255, 335]
JIT = [(0, 0), (0, -16), (0, 16), (-16, 0), (16, 0), (0, -8), (0, 8), (-8, 0), (8, 0)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


def nums():
    out = {}
    for t, s in ro().progress().items():
        try:
            a, b = s.split("/")
            out[t] = (int(a), int(b))
        except Exception:
            pass
    return out


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def cd(mt=12):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
            continue
        if st == "dialog":
            T.click(250, 432)
            time.sleep(6)
            continue
        T.click(250, 432)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(3)
    return I.state() == "level"


def unlock():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    d = U.save_data() or {}
    if (d.get("orderBoxes") or 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        cd()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        cd()


def use_fill(t):
    import importlib
    T = importlib.import_module("整理师")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    b = fills()
    T.click(FILL[ns.index(t)], 120)
    time.sleep(3)
    cd()
    return fills() > b


def click_verify(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.45)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def nearest_id(all_its, px, py):
    best, bd = None, 1e18
    for o in all_its:
        d = (o["x"] - px) ** 2 + (o["y"] - py) ** 2
        if d < bd:
            bd, best = d, o["id"]
    return best


def play_once(a2t, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}
    cd()
    unlock()
    cd()

    tried = set()
    hits = trash = 0
    for _ in range(200):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", cur
        if I.state() != "level":
            return "left", cur
        if occ() >= cap() - 1:
            if fills() < 2:
                # ★ 装满补"差最少"的那单（最容易直接完成）
                t = sorted(need, key=lambda x: x[1] - x[0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    continue
            return "full", cur

        # 每次重新读物品（坐标会随滚动/动画微变）
        all_its = U.items(only_live=True)
        cands = [i for i in all_its if a2t.get(i["aid"]) in need and i["id"] not in tried]
        if not cands:
            if fills() < 2:
                t = sorted(need, key=lambda x: x[1] - x[0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    continue
            return "nothing", cur

        # 优先"差最少"的订单
        cands.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
        got = None
        hit_it = None
        for it in cands[:5]:
            for dx, dy in JIT:
                if occ() >= cap() - 1:
                    break
                px, py = it["x"] + dx, it["y"] + dy
                # ★ 几何过滤：这个点更靠近别的物品 → 跳过
                if nearest_id(all_its, px, py) != it["id"]:
                    continue
                k, t = click_verify(px, py)
                if k == "hit":
                    got = t
                    hit_it = it
                    break
                if k == "trash":
                    tried.add(it["id"])
                    break
            if got:
                break
            tried.add(it["id"])
        if got:
            hits += 1
            if verbose:
                print("   OK %s→%s %s" % (hit_it["id"], got, nums()), flush=True)
        else:
            trash += 1
    return "end", nums()


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        return C.restart_verified()
    except Exception:
        try:
            C.restart_clean()
        except Exception:
            return False


def main():
    import collections
    a2t = jload(A2T, {})
    print("a2t %d: %s" % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    why, cur = play_once(a2t)
    done = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
    print("[%s] %s | 完成%d单 | 占格%d/%d fills=%d"
          % (why, cur, done, occ(), cap(), fills()), flush=True)


if __name__ == "__main__":
    main()
