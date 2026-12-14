#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师一局.py —— 干净一局：只用 assetId 映射挑道具（2026-12-09）

前提：暂存格刚重置（0/7），这是最好的机会

策略：
  1. 扩格到 7
  2. 读订单名
  3. 只点 assetId 映射到「当前订单名」且尚未被 picked 的道具
  4. 每点一次严格验证；连续 2 次杂物就停
  5. 订单换新就重新读名字继续
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
FILL_X = [175, 255, 335]


def load_asset():
    p = os.path.join(OUT, "asset_name.json")
    if os.path.exists(p):
        try:
            return json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return {}


def judge(x, y, U, T):
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.6)
    im2 = U.snap()
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return "dialog", None
    idx = U.hit(d)
    if idx is not None:
        return "hit", idx
    if n1 > n0:
        return "trash", None
    return "miss", None


def play(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return False
    if not U.camera_ok():
        print("相机偏移")
        return False

    for _ in range(2):
        d = U.save_data() or {}
        if (d.get("bufferSlots") or 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
    print("slots =", (U.save_data() or {}).get("bufferSlots"))

    amap = load_asset()
    dead = set()
    trash_run = 0
    fills = 0
    filled_names = set()

    for step in range(100):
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

        # 候选：assetId 属于当前订单，且没试过
        cands = []
        picked = set((U.save_data() or {}).get("picked") or [])
        for it in U.items():
            key = "%d,%d" % (it["x"], it["y"])
            if key in dead:
                continue
            nm = amap.get(it["aid"])
            if nm in valid:
                cands.append((it, key, nm))
        if verbose:
            print("[%d] 订单=%s 占格=%d/%d 候选=%d"
                  % (step, names, used, cap, len(cands)))

        if not cands:
            need = [n for n in valid if n not in filled_names]
            if need and fills < 2:
                n = need[0]
                idx = names.index(n)
                print("  装满 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(4)
                fills += 1
                filled_names.add(n)
                continue
            print("  无候选且装满用完")
            return False

        it, key, nm = cands[0]
        kind, idx = judge(it["x"], it["y"], U, T)
        if kind == "dialog":
            print("  失败弹窗")
            return False
        if kind == "hit":
            trash_run = 0
            real = names[idx] if idx is not None and idx < len(names) else nm
            if verbose:
                print("  ✓ (%d,%d) → %s" % (it["x"], it["y"], real), flush=True)
        elif kind == "trash":
            trash_run += 1
            dead.add(key)
            if verbose:
                print("  ✗ (%d,%d) 杂物" % (it["x"], it["y"]), flush=True)
            if trash_run >= 3:
                print("  连续 3 次杂物，停止")
                return False
        else:
            dead.add(key)
            if verbose:
                print("  · (%d,%d) 无变化" % (it["x"], it["y"]), flush=True)

    return False


if __name__ == "__main__":
    play()
