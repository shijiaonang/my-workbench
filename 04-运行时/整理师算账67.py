#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师算账67.py —— 先算清楚「够不够」，再决定怎么打（2026-12-10 第67轮）

★★★ 本轮的核心思考：
   不要再盲目打了，先把资源账算清楚：
   每个订单需要 N 件，我有 M 个「已知位置」，装满有 2 次。

   若 M < N → 必须靠装满补差额
   若 Σ(需求-已知) > 装满能补的量 → 本关打不过（除非继续补映射）

★ 这能避免"打到一半才发现格子不够"的浪费。
"""
import sys
import os
import json
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
RECTS = os.path.join(OUT, "rects.json")

NEED = {"帽子": 6, "高跟鞋": 5, "衣架": 6, "包包": 5, "洋装": 5}


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


def analyze():
    import importlib
    U = importlib.import_module("整理师工具")
    byid = jload(BYID, {})
    R = jload(RECTS, [])
    live = {i["id"]: i for i in U.items(only_live=False)}

    # 统计每类「在场可点的已知位置」数量
    avail = collections.Counter()
    for it in R:
        iid = it["id"]
        t = byid.get(iid)
        if not t:
            continue
        p = live.get(iid)
        if p:      # 在场
            avail[t] += 1

    print("★ 资源账（本局）")
    print("%-8s %-6s %-8s %-8s %s" % ("类型", "需求", "已知位置", "差额", "结论"))
    total_gap = 0
    for t, n in NEED.items():
        m = avail.get(t, 0)
        gap = max(0, n - m)
        total_gap += gap
        mark = "OK" if gap == 0 else "需装满/补映射"
        print("%-8s %-6d %-8d %-8d %s" % (t, n, m, gap, mark))
    print("\n总差额: %d 件" % total_gap)
    print("装满次数: 2 次（每次补若干，不保证填满）")
    print("可用格子: %d 格（扩格+额外槽位后最多 8）"
          % ((U.save_data() or {}).get("bufferSlots") or 5))

    print("\n★ 结论")
    if total_gap == 0:
        print("  位置足够，理论上可零装满通关")
    elif total_gap <= 4:
        print("  差额 %d 件，用 2 次装满有机会" % total_gap)
    else:
        print("  差额 %d 件，2 次装满不够 —— 必须先补映射" % total_gap)


if __name__ == "__main__":
    analyze()
