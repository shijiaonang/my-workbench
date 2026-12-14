#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师精准打法.py —— 用 assetId 映射精准定位，杜绝误收杂物（2026-12-10）

★★★ 核心思路（第 20 轮的关键合成）：
   前 19 轮一直在"猜坐标 → 点了看结果"，误收率极高。
   但 `node['$gobj'].data.assetId` 是**稳定的类型键**（多轮验证过）。

   所以正确做法是：
     1. 读当前三个订单
     2. 在场上道具里筛出 **assetId 已知且属于当前订单** 的那些
     3. 只对这些位置做抖动点击
     4. 其他一律不碰 → 理论上零误收

   同时顺带把"点了但 assetId 未知"的情况记下来继续扩库。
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
# ★★★ 第21轮实测：引擎节点坐标与实际点击热区能差 20px（锚点不在模型中心）
# 抖动半径必须到 ±20、步进 10，按「离中心近的先试」排序
JITTER = []
for _r in (0, 10, 20):
    for _dx in range(-_r, _r + 1, 10):
        for _dy in range(-_r, _r + 1, 10):
            if max(abs(_dx), abs(_dy)) == _r:
                JITTER.append((_dx, _dy))
JITTER.sort(key=lambda pp: abs(pp[0]) + abs(pp[1]))
RANDOM = ("包包", "洋装")


def load_amap():
    if os.path.exists(AMAP):
        try:
            return json.load(open(AMAP, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_amap(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def ud():
    import importlib
    return importlib.import_module("整理师工具")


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
    """增强判据：返回 (kind, order_idx, slot_delta)

    kind: hit / trash / miss / dialog
    ★ 真命中必须：一条订单条变化 8~45，其余<4，**并且暂存格不增加**
    """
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
        if n1 > n0:
            # 订单涨了但格子也涨了 —— 收进了暂存格，不是纯命中
            return "hit_dirty", ok[0], n1 - n0
        return "hit", ok[0], 0
    if n1 > n0:
        return "trash", None, n1 - n0
    return "miss", None, 0


def clear_dialogs(max_try=8, verbose=False):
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


def fill_by_name(target, verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    before = fills()
    if verbose:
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
    if verbose:
        print("   fills %d → %d" % (before, after))
    return after > before


def find_targets(amap, wanted):
    """返回 [(x, y, assetId, 订单名)] —— 只包含 assetId 已知且属于 wanted 的道具"""
    U = ud()
    out = []
    for it in U.items():
        t = amap.get(it["aid"])
        if t in wanted:
            out.append((it["x"], it["y"], it["aid"], t))
    return out


def hunt(name, amap, dead, verbose=True):
    """只抖动点击 assetId 映射为 name 的位置"""
    U = ud()
    hit = 0
    used = set()          # ★ 已处理过的 item id，防止同一物品被反复点
    for _ in range(12):
        cur = valid()
        if name not in cur:
            if verbose:
                print("   %s 完成" % name)
            break
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        U2 = ud()
        cands = [(i["x"], i["y"], i["aid"], amap[i["aid"]], i["id"])
                 for i in U2.items()
                 if amap.get(i["aid"]) == name and i["id"] not in used]
        cands = [c for c in cands if (c[0], c[1]) not in dead]
        if not cands:
            if verbose:
                print("   无已知 %s 道具在场" % name)
            break
        x0, y0, aid, _, iid = cands[0]
        used.add(iid)
        got = False
        for dx, dy in JITTER:
            x, y = x0 + dx, y0 + dy
            if (x, y) in dead:
                continue
            cur = valid()
            if name not in cur:
                got = True
                break
            k, idx, dsl = judge2(x, y)
            dead.add((x, y))
            if k == "hit":
                hit += 1
                got = True
                if verbose:
                    print("   OK %s (%d,%d) 偏移(%+d,%+d)" % (name, x, y, dx, dy), flush=True)
                break
            if k == "hit_dirty":
                hit += 1
                got = True
                if verbose:
                    print("   ~  %s (%d,%d) 订单+1但格子+%d" % (name, x, y, dsl), flush=True)
                break
            if k == "trash":
                # 这个 assetId 映射可能错了，标记但不动
                if verbose:
                    print("   !  %s (%d,%d) 判为杂物，映射可能有误" % (name, x, y), flush=True)
                break
            if k == "dialog":
                if verbose:
                    print("   失败弹窗")
                return hit
        if not got:
            dead.add((x0, y0))
    return hit


def main(max_rounds=10):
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

    amap = load_amap()
    known_types = set(amap.values())
    print("boxes=%s slots=%s 已知assetId=%d 类型=%s"
          % ((U.save_data() or {}).get("orderBoxes"), cap(), len(amap), sorted(known_types)))

    dead = set()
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
        for nm in list(cur):
            if nm in known_types:
                h = hunt(nm, amap, dead)
                if h > 0:
                    acted = True
                if occ() >= cap() - 1:
                    break

        if fills() < 2:
            target = None
            for nm in list(cur):
                if nm in RANDOM:
                    target = nm
                    break
            if target is None and not acted:
                target = cur[0]
            if target is not None:
                fill_by_name(target)
                acted = True
                dead.clear()

        if not acted:
            print("  本局无可执行动作，结束")
            return
        time.sleep(1)


if __name__ == "__main__":
    main()
