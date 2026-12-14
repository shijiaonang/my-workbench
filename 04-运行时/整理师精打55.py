#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师精打55.py —— 严控误收：只在"高置信"位置点击（2026-12-10 第55轮）

★★ 核心改进（针对第53/54轮误收率37%的问题）：
   1. **同一位置本局只点一次**（无论命中/miss/trash），避免重复浪费
   2. **连续 2 次 trash 就停止本类**（误收比 miss 更致命）
   3. **装满只在格子≥capacity-2 时才用**（作为"最后手段"）
   4. 相机先校验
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
    print("  相机漂移 → 复位")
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
    print("   [装满] %s (box%d)" % (target, i))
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
    print("   fills %d → %d，订单 %s" % (b, a, valid()))
    return a > b


def main(max_rounds=14):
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

    touched = set()      # 本局点过的 item id（不重复）
    stats = {"hit": 0, "trash": 0, "miss": 0}

    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d 累计 h/t/m=%d/%d/%d"
              % (rnd + 1, cur, occ(), cap(), fills(),
                 stats["hit"], stats["trash"], stats["miss"]))
        if not cur:
            print("  订单读取失败")
            return
        if I.state() != "level":
            print("  离开关卡:", I.state())
            return

        # 1) 优先点"已知类型属于当前订单"且本局没点过的
        acted = False
        prev_trash = 0
        for it in U.items(only_live=False):
            cur = valid()
            if not cur:
                break
            t = amap.get(it["aid"])
            if t not in cur:
                continue
            if it["id"] in touched:
                continue
            if occ() >= cap() - 1:
                break
            touched.add(it["id"])
            got = None
            for dx, dy in JITTER:
                d0 = U.save_data() or {}
                if U.occ(U.snap()) >= ((d0.get("bufferSlots") or 5) - 1):
                    break
                cur2 = valid()
                if t not in cur2:
                    break
                k, idx, n0, n1 = probe(it["x"] + dx, it["y"] + dy)
                if k == "dialog":
                    got = "dialog"
                    break
                if k in ("hit", "hit_dirty"):
                    nm = cur2[idx] if idx is not None and idx < len(cur2) else None
                    if nm:
                        amap[it["aid"]] = nm
                        save(amap)
                    stats["hit"] += 1
                    got = "hit"
                    acted = True
                    print("   OK %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (it["id"], it["x"] + dx, it["y"] + dy, dx, dy, nm), flush=True)
                    break
                if k == "trash":
                    stats["trash"] += 1
                    got = "trash"
                    prev_trash += 1
                    print("   X  %s (%d,%d)" % (it["id"], it["x"] + dx, it["y"] + dy), flush=True)
                    break
            if got is None:
                stats["miss"] += 1
            if got == "dialog":
                return
            # 连续2次trash → 本轮停手
            if prev_trash >= 2:
                print("   [连续2次误收，本轮停止]")
                break

        # 2) 装满：仅当格子将满时才用
        cur = valid()
        if fills() < 2 and cur and occ() >= cap() - 2:
            target = cur[0]
            # 优先补需求量大的（不知道具体需求，就按当前列表第一个）
            fill_by_name(target)
            acted = True

        if not acted:
            print("  本轮无动作，结束")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
