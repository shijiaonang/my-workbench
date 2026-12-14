#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师全图.py —— 系统性地把整关每个道具都探一遍，建全量坐标-类型表

为什么这样做：
  · 引擎能列出所有 item_XXXX 节点的屏幕坐标（49~62 个），比网格扫描精确得多
  · 判据可靠：点后 1.5s，订单数字条恰好一条变化(8~45) = 命中；暂存格 +1 = 杂物
  · **点中不占格**，只有杂物占格 → 一局能探 ~5 个杂物，然后重开
  · 同一关重启后布局完全不变 → 学到的坐标永久有效
  · 每轮跳过已知杂物，所以收敛很快

用法：python 整理师全图.py [轮数]
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "coord_full.json")


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def judge_click(x, y, U, T):
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.5)
    im2 = U.snap()
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return "dialog", d
    if U.hit(d) is not None:
        return "hit", d
    if n1 > n0:
        return "trash", d
    return "miss", d


def restart():
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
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


def one_round(m, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return 0
    if not U.camera_ok():
        return 0

    d = U.save_data() or {}
    if (d.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    names = N.read_names()
    if verbose:
        print("  订单:", names)
    if all(n is None for n in names):
        return 0

    learned = 0
    tried = set()
    while True:
        if I.state() != "level":
            break
        im = U.snap()
        cap = (U.save_data() or {}).get("bufferSlots") or 5
        if U.occ(im) >= cap - 1:
            if verbose:
                print("  格子将满（%d/%d）" % (U.occ(im), cap))
            break
        todo = []
        for it in U.items():
            key = "%d,%d" % (it["x"], it["y"])
            if key in tried:
                continue
            if m.get(key) == "杂物":
                continue          # 已知杂物，不再试
            todo.append((it, key))
        if not todo:
            break
        it, key = todo[0]
        tried.add(key)
        kind, diff = judge_click(it["x"], it["y"], U, T)
        if kind == "dialog":
            if verbose:
                print("  失败弹窗")
            break
        if kind == "hit":
            # 订单编号 → 名字
            idx = U.hit(diff)
            nm = names[idx] if idx is not None and idx < len(names) else None
            if nm:
                m[key] = nm
                save(m)
                learned += 1
                if verbose:
                    print("  OK (%d,%d) → %s" % (it["x"], it["y"], nm), flush=True)
        elif kind == "trash":
            m[key] = "杂物"
            save(m)
            learned += 1
            if verbose:
                print("  X  (%d,%d) → 杂物" % (it["x"], it["y"]), flush=True)
        # miss: 该物品已被收走，不记
    return learned


def main(rounds=20):
    m = load()
    print("已有 %d 条" % len(m))
    for r in range(rounds):
        print("=== 第 %d 轮（已知 %d）===" % (r + 1, len(m)))
        n = one_round(m)
        print("  +%d，累计 %d" % (n, len(m)))
        restart()
        if n == 0:
            # 连续无收获，可能全探完了
            n2 = one_round(m)
            restart()
            if n2 == 0:
                print("连续两轮无收获，结束")
                break
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
