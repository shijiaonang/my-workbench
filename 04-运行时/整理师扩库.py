#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师扩库.py —— 用「点了看结果」的方式，把未知 assetId 标定出来

★ 每点一个未知 item：
   · 订单 +1 且格子不变  → 命中该订单，学到 类型名
   · 格子 +1             → 杂物
   · 三条都不变          → 该点位被遮挡，换抖动偏移再试
★ 一局只能测到格子满为止，然后重开继续（消耗爱心）。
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
JITTER = [(0, 0), (0, -6), (0, 6), (-6, 0), (6, 0), (0, -11), (0, 11)]


def load():
    if os.path.exists(AMAP):
        try:
            return json.load(open(AMAP, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def names():
    import importlib
    N = importlib.import_module("整理师订单名")
    return N.read_names(strict=0.06)


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def judge2(x, y):
    U = ud()
    import importlib
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.7)
    im2 = U.snap()
    s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
    if any(v > 50 for v in d):
        return "dialog", None, 0
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ("hit" if n1 == n0 else "hit_dirty"), ok[0], n1 - n0
    if n1 > n0:
        return "trash", None, n1 - n0
    return "miss", None, 0


def clear_dialogs(max_try=8):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(max_try):
        st = I.state()
        if st == "level":
            return True
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
            continue
        T.click(245, 420)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    return I.state() == "level"


def learn_one_round(m, budget=4, verbose=True):
    """一局内尽可能多测；返回学到的条数"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0
    clear_dialogs()

    learned = 0
    tried = set()
    for _ in range(budget + 12):
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满，本轮结束")
            break
        cur = names()
        valid = [n for n in cur if n and n != "广告解锁"]
        if not valid:
            break
        todo = [i for i in U.items() if i["aid"] and i["aid"] not in m and i["id"] not in tried]
        if not todo:
            if verbose:
                print("   场上无未学道具")
            break
        it = todo[0]
        tried.add(it["id"])
        got = False
        for dx, dy in JITTER:
            x, y = it["x"] + dx, it["y"] + dy
            k, idx, dsl = judge2(x, y)
            if k == "dialog":
                if verbose:
                    print("   失败弹窗")
                return learned
            if k in ("hit", "hit_dirty"):
                # 用「点击前」读到的名字判断
                nm = cur[idx] if idx is not None and idx < len(cur) else None
                if nm and nm != "广告解锁":
                    m[it["aid"]] = nm
                    save(m)
                    learned += 1
                    got = True
                    if verbose:
                        print("   OK %s (%d,%d) → %s" % (it["aid"][-10:], x, y, nm), flush=True)
                break
            if k == "trash":
                m[it["aid"]] = "杂物"
                save(m)
                learned += 1
                got = True
                if verbose:
                    print("   X  %s (%d,%d) → 杂物" % (it["aid"][-10:], x, y), flush=True)
                break
        if not got and verbose:
            print("   ?  %s 各种偏移都点不中" % it["id"])
    return learned


def restart():
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    clear_dialogs()
    if I.state() == "level":
        T.click(35, 36)
        time.sleep(2.5)
        T.click(305, 347)
        time.sleep(6)
        clear_dialogs()


def main(rounds=6, budget=4):
    m = load()
    print("起始 %d 条" % len(m))
    for r in range(rounds):
        print("=== 轮 %d（已知 %d）===" % (r + 1, len(m)))
        n = learn_one_round(m, budget)
        print("  +%d → %d" % (n, len(m)))
        restart()
        import importlib as _i
        I = _i.import_module("整理师进关")
        if I.state() != "level":
            print("  重开后不在关卡，停止")
            break
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6,
         int(sys.argv[2]) if len(sys.argv) > 2 else 4)
