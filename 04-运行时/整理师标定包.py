#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师标定包.py —— 专门标定「包包 / 洋装」（2026-12-10 第51轮）

★★ 目标：把这两个类别的 assetId 映射补齐（当前 包包=0 条，洋装=1 条）

★ 方法：
   1. 进关后确保相机已复位（否则坐标全错）
   2. 遍历场上未学 assetId，用 ±30px 抖动试
   3. 记录命中/杂物/全miss
   4. 格子满就重开（重启清格 + 验证）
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

JITTER = []
for _r in (0, 10, 20, 30):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda p: abs(p[0]) + abs(p[1]))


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
    """★ 必须第一件事：相机复位"""
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    print("   相机漂移，复位中…")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=True)


def one_round(amap, budget=8, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0
    clear_dialogs()
    ensure_camera()

    learned = 0
    tried = set()
    for _ in range(budget + 15):
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        cur = valid()
        if not cur:
            break
        its = U.items(only_live=False)
        todo = [i for i in its if i["aid"] not in amap and i["id"] not in tried]
        if not todo:
            if verbose:
                print("   无未学道具")
            break
        it = todo[0]
        tried.add(it["id"])
        got = False
        for dx, dy in JITTER:
            if occ() >= cap() - 1:
                break
            k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
            if k == "dialog":
                return learned
            if k in ("hit", "hit_dirty"):
                nm = cur[idx] if idx is not None and idx < len(cur) else None
                if nm and nm != "广告解锁":
                    amap[it["aid"]] = nm
                    save(amap)
                    learned += 1
                    if nm in ("包包", "洋装"):
                        print("   ★★ 命中 %s！%s (%d,%d) 偏移(%+d,%+d)"
                              % (nm, it["id"], it["x"], it["y"], dx, dy), flush=True)
                    elif verbose:
                        print("   ★ %s (%d,%d,+%d,+%d) → %s"
                              % (it["id"], it["x"], it["y"], dx, dy, nm), flush=True)
                got = True
                break
            if k == "trash":
                amap[it["aid"]] = "杂物"
                save(amap)
                learned += 1
                got = True
                if verbose:
                    print("   x %s → 杂物" % it["id"], flush=True)
                break
        if not got and verbose:
            print("   ? %s (%d,%d) 全miss" % (it["id"], it["x"], it["y"]), flush=True)
    return learned


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        C.restart_clean()


def main(rounds=8):
    amap = load()
    import collections
    print("起始 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))
    for r in range(rounds):
        print("=== 轮 %d ===" % (r + 1))
        n = one_round(amap)
        print("  +%d → %d" % (n, len(amap)))
        restart()
        import importlib as _i
        I = _i.import_module("整理师进关")
        if I.state() != "level":
            print("  重开失败，停")
            break
    print("最终 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
