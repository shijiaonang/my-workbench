#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师过关.py —— 第2关最终打法（基于全部已证实的机制）

机制（全部实测过）：
  ① 点对物品 → 订单 +1，暂存格不变（物品被订单立刻吃掉）
  ② 点错物品 → 暂存格 +1，永远不释放 → 攒满就失败
  ③ 每关有 2 次「装满」，一次补满一个订单
  ④ 订单一完成立刻换成新订单（第2关共 4 单：帽子6 高跟鞋5 衣架6 包包5）
  ⑤ 相机 centerX/centerY 必须 ≈0.5，否则坐标全错

打法：
  · 订单名是我有映射的（帽子/高跟鞋/包包）→ 只点映射命中的道具
  · 订单名是我没映射的（衣架）→ 点「装满」
  · 严格不做任何试探性点击（试探会塞格子）
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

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


def learn_one(it, names, U, T):
    """点一次并判断：返回 ('hit', 名字) / ('trash', None) / ('miss', None)"""
    im = U.snap()
    s0 = U.strips(im)
    o0 = U.occ(im)
    T.click(it["x"], it["y"])
    time.sleep(1.6)
    im2 = U.snap()
    o1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return ("dialog", None, d)
    h = U.hit(d)
    if h is not None:
        nm = names[h] if h < len(names) else None
        return ("hit", nm, d)
    if o1 > o0:
        return ("trash", None, d)
    return ("miss", None, d)


def play(verbose=True, max_learn=0):
    import importlib
    import numpy as np
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    if not U.camera_ok():
        print("!! 相机偏移")
        return

    s = U.save_data() or {}
    if (s.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    m = load_map()
    print("映射 %d 条" % len(m))

    learned = 0
    dead = set()
    for step in range(80):
        st = I.state()
        if st != "level":
            print("离开关卡（界面=%s），可能通关" % st)
            break
        im = U.snap()
        if U.occ(im) >= 5:
            print("格子将满，停止")
            break

        names = N.read_names()
        valid = [n for n in names if n]

        # 1) 优先：有映射且属于当前订单的（跳过试过没反应的）
        cands = [i for i in U.items()
                 if m.get(i["aid"]) in valid and i["id"] not in dead]
        if cands:
            it = cands[0]
            kind, nm, d = learn_one(it, names, U, T)
            if kind == "hit":
                if verbose:
                    print("+ %s (%d,%d) → %s" % (it["id"], it["x"], it["y"], nm), flush=True)
            elif kind == "trash":
                print("! 映射错了：%s 其实是杂物" % it["aid"][-10:])
                m[it["aid"]] = "杂物"
                save_map(m)
            elif kind == "dialog":
                print("失败弹窗")
                break
            else:
                dead.add(it["id"])
                print("? %s (%d,%d) 无变化，跳过" % (it["id"], it["x"], it["y"]), flush=True)
            continue

        # 2) 没有可用道具 → 有没映射的订单就点「装满」
        unmapped = [n for n in valid if n not in ("帽子", "高跟鞋", "包包")]
        if unmapped:
            for n in unmapped:
                idx = names.index(n)
                print("用装满补 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(3)
            continue

        # 3) 还有没学过的道具，且允许学习
        if learned < max_learn:
            todo = [i for i in U.items() if i["aid"] not in m]
            if todo:
                it = todo[0]
                kind, nm, d = learn_one(it, names, U, T)
                learned += 1
                if kind == "hit" and nm:
                    m[it["aid"]] = nm
                    save_map(m)
                    print("学 %s → %s" % (it["aid"][-10:], nm), flush=True)
                elif kind == "trash":
                    m[it["aid"]] = "杂物"
                    save_map(m)
                    print("学 %s → 杂物" % it["aid"][-10:], flush=True)
                elif kind == "dialog":
                    print("失败弹窗")
                    break
                continue

        print("没有可做的了")
        break

    print("映射最终 %d 条" % len(m))


if __name__ == "__main__":
    play(max_learn=int(sys.argv[1]) if len(sys.argv) > 1 else 0)
