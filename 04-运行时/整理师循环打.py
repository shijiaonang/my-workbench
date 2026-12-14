#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师循环打.py —— 反复重开，逐局建立可靠坐标库，一局打穿第2关

★ 关键事实（本轮实测确认）：
   · 从失败弹窗点「重新开始」会**重置暂存格**（回到 0/5，干净）
   · 同一关布局完全不变 → 坐标跨局有效
   · 点**对**物品不占格（被订单吃掉），点**错**才占格
   · 订单数字有 ~1.2s 动画 → 必须等 1.5s
   · 订单名会轮换 → 必须按名字识别

策略：
   每局：只点「坐标库中标记为该订单」且本轮没试过的点
   一旦出现杂物 → 本轮止损，重开（暂存格重置）
   命中就记入坐标库（永久有效）
   → 坐标库越来越准，某局就能实现 0 失误打穿
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
LIB = os.path.join(OUT, "coord_lib.json")
FILL_X = [175, 255, 335]


def load():
    if os.path.exists(LIB):
        try:
            return json.load(open(LIB, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(LIB, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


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


def restart(U, T, I):
    for _ in range(6):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break
    return I.state() == "level"


def one_round(m, verbose=True):
    """打一局。返回 ('win'|'fail'|'skip', 新增映射数)"""
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not restart(U, T, I):
        return "skip", 0
    if not U.camera_ok():
        return "skip", 0

    # 扩格
    for _ in range(2):
        d = U.save_data() or {}
        if (d.get("bufferSlots") or 5) >= 7:
            break
        T.click(352, 222)
        time.sleep(3)

    tried = set()
    gained = 0
    trash_cnt = 0

    for step in range(120):
        if I.state() != "level":
            return "win", gained

        im = U.snap()
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        used = U.occ(im)
        if used >= cap - 1:
            return "fail", gained

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            return "skip", gained

        # 候选：坐标库中属于当前订单，且本轮没试过
        cands = []
        for k, v in m.items():
            if v in valid and k not in tried:
                cands.append(k)
        if not cands:
            # 没有可用坐标，尝试装满满
            for n in valid:
                idx = names.index(n)
                T.click(FILL_X[idx], 120)
                time.sleep(4)
                break
            else:
                pass
            return "fail", gained

        k = cands[0]
        tried.add(k)
        x, y = (int(t) for t in k.split(","))
        kind, idx = judge(x, y, U, T)
        if kind == "dialog":
            return "fail", gained
        if kind == "hit":
            trash_cnt = 0
            real = names[idx] if idx is not None and idx < len(names) else m.get(k)
            if real and real != m.get(k):
                m[k] = real
                save(m)
                gained += 1
            if verbose:
                print("    ✓ %s → %s" % (k, real), flush=True)
        elif kind == "trash":
            trash_cnt += 1
            m[k] = "杂物"
            save(m)
            if verbose:
                print("    ✗ %s 杂物" % k, flush=True)
            if trash_cnt >= 1:
                return "fail", gained
        # miss: 已收走，不算

    return "fail", gained


def main(rounds=30):
    m = load()
    print("坐标库 %d 条" % len(m))
    wins = 0
    for r in range(rounds):
        print("=== 第 %d 局（库 %d）===" % (r + 1, len(m)))
        res, g = one_round(m)
        print("  结果=%s 新增=%d" % (res, g))
        if res == "win":
            wins += 1
            print("  ★★★ 通关！")
            break
        if r % 5 == 4:
            import collections
            print("  库分布:", dict(collections.Counter(m.values())))
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
