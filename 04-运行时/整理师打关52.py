#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师打关52.py —— 正确顺序：先打满已知订单 → 轮换出包包/洋装 → 那时再标定

★ 关键（第51轮发现）：
   开局前三个订单永远是 帽子/高跟鞋/衣架。
   必须先收满这几单，才能让 包包/洋装 轮换出现。

★ 抖动半径 ±30px（第50轮验证）
★ 相机必须先校验（第50轮验证）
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
FILL_X = [175, 255, 335]

JITTER = []
for _r in (0, 10, 20, 30):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda p: abs(p[0]) + abs(p[1]))
RANDOM = ("包包", "洋装")


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def load():
    try:
        return json.load(open(AMAP, encoding="utf-8"))
    except Exception:
        return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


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


def probe(x, y):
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
        return "dialog", None, n0, n1
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ("hit" if n1 == n0 else "hit_dirty"), ok[0], n0, n1
    if n1 > n0:
        return "trash", None, n0, n1
    return "miss", None, n0, n1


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


def ensure_camera():
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    print("   相机漂移 → 复位")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=False)


def fill_by_name(target):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    b = fills()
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
    a = fills()
    print("   fills %d → %d" % (b, a))
    return a > b


def hit_once(it, amap, verbose=True):
    """对一个 item 抖动点击，命中即返回类型名"""
    for dx, dy in JITTER:
        if occ() >= cap() - 1:
            return None
        cur = valid()
        if not cur:
            return None
        k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
        if k == "dialog":
            return None
        if k in ("hit", "hit_dirty"):
            nm = cur[idx] if idx is not None and idx < len(cur) else None
            if nm and nm != "广告解锁":
                amap[it["aid"]] = nm
                save(amap)
                if verbose:
                    print("   OK %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (it["id"], it["x"] + dx, it["y"] + dy, dx, dy, nm), flush=True)
                return nm
            return None
        if k == "trash":
            amap[it["aid"]] = "杂物"
            save(amap)
            if verbose:
                print("   x  %s → 杂物" % it["id"], flush=True)
            return "杂物"
    return None


def main(max_rounds=12):
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    clear_dialogs()
    ensure_camera()
    amap = load()

    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d"
              % (rnd + 1, cur, occ(), cap(), fills()))
        if not cur:
            print("  订单读取失败")
            return
        if I.state() != "level":
            print("  离开关卡:", I.state())
            return

        acted = False
        # 打当前订单里"已知类型"的
        for it in U.items(only_live=False):
            cur = valid()
            if not cur:
                break
            t = amap.get(it["aid"])
            if t not in cur:
                continue
            if occ() >= cap() - 1:
                break
            r = hit_once(it, amap)
            if r and r != "杂物":
                acted = True

        # 装满留给 包包/洋装；若都是已知类且没进展，兜底
        cur = valid()
        if fills() < 2 and cur:
            target = None
            for nm in cur:
                if nm in RANDOM:
                    target = nm
                    break
            if target is None and not acted:
                target = cur[0]
            if target:
                fill_by_name(target)
                acted = True

        if not acted:
            print("  本轮无可执行动作")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
