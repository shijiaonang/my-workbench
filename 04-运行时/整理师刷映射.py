#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师刷映射.py —— 不用爱心，靠"填满→失败→重开"循环刷映射

★ 核心思路（节省爱心）：
   每局有 5~7 个暂存格。点中订单物品不占格，点错占 1 格。
   所以一局能试的"未知物品" = 空格数。
   填满后游戏失败 → 从**失败弹窗**点「重新开始」（不消耗爱心）。

★ 但失败重开不清格 —— 需要实测确认。
   如果确实不清，就改用「装满」或等待。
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


def load():
    if os.path.exists(AMAP):
        try:
            return json.load(open(AMAP, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def test_fail_restart():
    """实测：失败弹窗的「重新开始」是否重置暂存格"""
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    before = U.occ(U.snap())
    print("测试前占格:", before, "界面:", I.state())

    # 强行填满
    for _ in range(20):
        if I.state() != "level":
            break
        cap = (U.saveData() if False else (U.save_data() or {})).get("bufferSlots") or 5
        if U.occ(U.snap()) >= cap:
            break
        todo = U.items()
        if not todo:
            break
        it = todo[0]
        T.click(it["x"], it["y"])
        time.sleep(1.4)

    st = I.state()
    print("填满后界面:", st, "占格:", U.occ(U.snap()))
    if st == "fail":
        T.click(340, 463)
        time.sleep(4.5)
        if I.state() == "dialog":
            T.click(250, 420)
            time.sleep(5)
        after = U.occ(U.snap())
        print("失败重开后 占格:", after, "界面:", I.state())
        return before, after
    return before, None


if __name__ == "__main__":
    test_fail_restart()
