#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师选手.py —— 用「视觉识别 + 一次点击验证」通关（最终方案）

核心逻辑（全部实测确认）：
  1. 看画面，用视觉挑出一个「长得像当前订单」的物品
  2. 点它，然后检查两件事：
       a. 暂存格数有没有 +1  → 有 = 杂物，浪费了一格
       b. 订单数字条有没有变 → 有 = 正确
  3. 只要「一次成功率高」，就不会塞满格子

因为暂存格只有 5 格且杂物永不释放，容错只有 4 次，
所以必须**高置信度才点**：先用历史上确认过的 assetId 打底。
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_name.json")
FILL_X = [175, 255, 335]


def load_map():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_map(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def step_click(it, U, T):
    """点一次，返回 ('hit', slotdelta, diff) / ('trash', ..) / ('miss', ..) / ('dialog', ..)"""
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(it["x"], it["y"])
    time.sleep(1.5)
    im2 = U.snap()
    n1 = U.occ(im2)
    d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return ("dialog", n1 - n0, d)
    if U.hit(d) is not None:
        return ("hit", n1 - n0, d)
    if n1 > n0:
        return ("trash", n1 - n0, d)
    return ("miss", n1 - n0, d)


def play(max_steps=60, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    if not U.camera_ok():
        print("!! 相机偏移，先复位")
        return

    d = U.save_data() or {}
    if (d.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    m = load_map()
    good = sum(1 for v in m.values() if v != "杂物")
    print("映射 %d 条（有效 %d）" % (len(m), good))

    dead = set()
    filled = set()
    stats = {"hit": 0, "trash": 0, "miss": 0}

    for _ in range(max_steps):
        if I.state() != "level":
            print("离开关卡")
            return
        im = U.snap()
        if U.occ(im) >= 5:
            print("格子满，本局结束")
            return

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            print("订单名识别失败")
            return

        # 只点「已确认属于当前订单」的
        cands = [i for i in U.items()
                 if m.get(i["aid"]) in valid and i["id"] not in dead]
        if cands:
            it = cands[0]
            kind, ds, diff = step_click(it, U, T)
            if kind == "dialog":
                print("失败弹窗")
                return
            if kind == "hit":
                stats["hit"] += 1
                if verbose:
                    print("  + %s (%d,%d)" % (m.get(it["aid"]), it["x"], it["y"]), flush=True)
            elif kind == "trash":
                stats["trash"] += 1
                print("  ! %s 记错了，实为杂物" % it["aid"][-10:])
                m[it["aid"]] = "杂物"
                save_map(m)
            else:
                stats["miss"] += 1
                dead.add(it["id"])
            continue

        # 没有可用道具 → 未映射的订单用「装满」
        unmapped = [n for n in valid if n not in m.values() and n not in filled]
        if unmapped:
            for n in unmapped:
                idx = names.index(n)
                print("  用装满补 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(3.5)
                filled.add(n)
            continue

        print("  场上没有目标类型了")
        return

    print("统计：%s" % stats)


if __name__ == "__main__":
    play(int(sys.argv[1]) if len(sys.argv) > 1 else 60)
