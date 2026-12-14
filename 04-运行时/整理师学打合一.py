#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学打合一.py —— 边学边打（2026-12-10 第22轮）

★★ 设计思想：
   前 21 轮把「学映射」和「打关卡」当成两件事，结果两边都慢。
   其实可以合一：每次点击都在同时做两件事 ——
     · 命中 → 学到 assetId 类型 + 推进订单
     · 杂物 → 学到「这个 assetId 是杂物」，以后永久避开
   所以一局下来既推进了订单，又扩了库。

★ 关键参数（第21轮实测）：
   引擎节点锚点不在模型中心，偏移可达 20px → 抖动半径 ±20、步进 10（25 点）
   判据：hit 必须「订单+1 且格子不变」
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
COORD = os.path.join(OUT, "coord_lib.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
FILL_X = [175, 255, 335]

JITTER = []
for _r in (0, 10, 20):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda p: abs(p[0]) + abs(p[1]))


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def loadm():
    for f in (AMAP,):
        if os.path.exists(f):
            try:
                return json.load(open(f, encoding="utf-8"))
            except Exception:
                pass
    return {}


def savem(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def loadc():
    if os.path.exists(COORD):
        try:
            return json.load(open(COORD, encoding="utf-8"))
        except Exception:
            pass
    return {}


def savec(c):
    json.dump(c, open(COORD, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def names():
    import importlib
    N = importlib.import_module("整理师订单名")
    return N.read_names(strict=0.06)


def valid():
    return [n for n in names() if n and n != "广告解锁"]


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def judge2(x, y):
    U = ud()
    import importlib
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.65)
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


def fill_by_name(target):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    before = fills()
    print("   装满 %s（box%d）" % (target, i))
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(3):
        if I.state() == "level":
            break
        T.click(245, 420)
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    after = fills()
    print("   fills %d → %d" % (before, after))
    return after > before


def try_item(it, amap, coord, verbose=True):
    """对单个 item 做抖动点击，返回 (kind, 学到的类型名 or None)"""
    boom = None
    for dx, dy in JITTER:
        cap_ = cap()
        if occ() >= cap_ - 1:
            return "full", None
        cur = valid()
        if not cur:
            return "noorder", None
        k, idx, dsl = judge2(it["x"] + dx, it["y"] + dy)
        if k == "dialog":
            return "dialog", None
        if k == "hit":
            nm = cur[idx] if idx is not None and idx < len(cur) else None
            if nm and nm != "广告解锁":
                amap[it["aid"]] = nm
                savem(amap)
                coord["%d,%d" % (it["x"], it["y"])] = nm
                savec(coord)
                if verbose:
                    print("   OK %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (it["id"], it["x"] + dx, it["y"] + dy, dx, dy, nm), flush=True)
            return "hit", nm
        if k == "hit_dirty":
            # 收进了格子，是杂物
            amap[it["aid"]] = "杂物"
            savem(amap)
            if verbose:
                print("   ~  %s 收进格子 → 杂物" % it["id"], flush=True)
            return "junk", "杂物"
        if k == "trash":
            amap[it["aid"]] = "杂物"
            savem(amap)
            if verbose:
                print("   X  %s (%d,%d) → 杂物" % (it["id"], it["x"] + dx, it["y"] + dy), flush=True)
            return "junk", "杂物"
    return "miss", None


def main(max_rounds=8, budget=6):
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    clear_dialogs()
    if (U.save_data() or {}).get("orderBoxes", 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
    for _ in range(3):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()

    amap = loadm()
    coord = loadc()
    print("boxes=%s slots=%s amap=%d" % ((U.save_data() or {}).get("orderBoxes"), cap(), len(amap)))

    used = set()
    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d" % (rnd + 1, cur, occ(), cap(), fills()))
        if not cur:
            print("  订单名读取失败")
            return
        if I.state() != "level":
            print("  离开关卡：", I.state())
            return

        acted = False
        tested = 0
        for _ in range(budget + 10):
            if occ() >= cap() - 1:
                break
            cur = valid()
            if not cur:
                break
            # 优先：已知属于当前订单的
            cands = [i for i in U.items()
                     if amap.get(i["aid"]) in cur and i["id"] not in used]
            # 其次：完全未知的（顺便学）
            if not cands:
                cands = [i for i in U.items()
                         if i["aid"] not in amap and i["id"] not in used]
            if not cands:
                break
            it = cands[0]
            used.add(it["id"])
            k, nm = try_item(it, amap, coord)
            tested += 1
            if k in ("hit", "junk"):
                acted = True
            if k == "dialog":
                return

        if fills() < 2:
            target = None
            for nm in list(cur):
                if nm in ("包包", "洋装"):
                    target = nm
                    break
            if target is None and not acted:
                target = cur[0]
            if target is not None:
                fill_by_name(target)
                acted = True
                used.clear()

        print("  本轮测 %d 个，acted=%s" % (tested, acted))
        if not acted and tested == 0:
            print("  无事可做，结束")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
