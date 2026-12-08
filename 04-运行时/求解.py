#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
求解.py —— 贪吃小萌物：给当前棋盘找「凑出纯 4」的最短步骤

规则（用户确认版）：
  · 只能拿某架「顶部连续同款」那一段（k 颗）
  · 放到目标架的条件：目标 < 4 颗 且（目标为空 或 目标顶部同款）且 目标+k <= 4
  · 凑满 4 颗纯同款 → 出餐，该架消失
玩法目标：完成订单要求的种类（这里传入目标种类集合）

用法：python 求解.py
输出：最短步骤序列（拿 架A -> 放 架B）
"""
import sys
from collections import deque
import io
_OUT = open(r'D:\\WorkSpaces\\my-workbench\\07-网页外壳\\data\\solve_out.txt', 'w', encoding='utf-8')
def emit(*a):
    line=' '.join(str(x) for x in a)
    _OUT.write(line+'\n'); _OUT.flush()
    print(line)

# 当前棋盘：键=架子名，值=从上到下的种类列表（2026-12-04 21:xx 精读修正）
BOARD = {
    "x95R1":  ["浅粉","玫粉","玫粉","橙猫"],
    "x154R1": ["绿","棕","浅粉","浅粉"],
    "x213R1": ["黄","浅粉"],
    "x272R1": ["黄","黄","黄","棕"],
    "x331R1": ["橙猫","浅粉","浅粉","棕"],
    "x36R2":  ["棕","棕","浅粉","橙猫"],
    "x95R2":  ["黄","玫粉","棕","绿"],
    "x154R2": ["棕","浅粉","棕","黄"],
    "x213R2": ["绿","橙猫","浅粉","绿"],
    "x272R2": ["棕","浅粉","浅粉","绿"],
    "x331R2": ["玫粉","绿","白","玫粉"],
    "x36R3":  ["浅粉","玫粉","棕"],
    "x95R3":  ["橙猫","橙猫","橙猫","浅粉"],
    "x213R3": ["浅绿","黄","玫粉"],
    "x272R3": ["白","黄"],
    "x331R3": ["棕","浅绿"],
    "x390R3": ["玫粉","浅粉","棕","橙猫"],
}
TARGETS = {"浅粉","浅绿"}
TARGETS = {"浅粉","浅绿"}
TARGETS = {"浅粉","浅绿"}


def top_run(rack):
    """顶部连续同款的长度与种类"""
    if not rack:
        return 0, None
    k = rack[0]
    n = 0
    for c in rack:
        if c == k:
            n += 1
        else:
            break
    return n, k


def key(state):
    return tuple(sorted((k, tuple(v)) for k, v in state.items()))


def moves(state):
    out = []
    for a, ra in state.items():
        n, k = top_run(ra)
        if n == 0:
            continue
        for b, rb in state.items():
            if a == b:
                continue
            if len(rb) >= 4:
                continue
            if len(rb) + n > 4:
                continue
            if rb and rb[0] != k:
                continue
            out.append((a, b, n, k))
    return out


def apply(state, a, b, n):
    s = {k: list(v) for k, v in state.items()}
    moved = s[a][:n]
    s[a] = s[a][n:]
    s[b] = moved + s[b]
    return s


def is_win(state):
    """任一架子变成纯 4 且属于目标种类"""
    for r in state.values():
        if len(r) == 4 and len(set(r)) == 1 and r[0] in TARGETS:
            return True
    return False


def solve(state, max_depth=8):
    q = deque([(state, [])])
    seen = {key(state)}
    while q:
        st, path = q.popleft()
        if len(path) >= max_depth:
            continue
        for a, b, n, k in moves(st):
            ns = apply(st, a, b, n)
            kk = key(ns)
            if kk in seen:
                continue
            seen.add(kk)
            np_ = path + [(a, b, n, k)]
            if is_win(ns):
                return np_, ns
            q.append((ns, np_))
    return None, None


if __name__ == "__main__":
    # 先报告当前能凑纯4的距离
    plan, final = solve(BOARD, 8)
    if plan is None:
        emit("★ 8 步内无解（凑不出纯 4）")
        plan2, final2 = solve(BOARD, 12)
        if plan2 is None:
            emit("★ 12 步内仍然无解 → 建议重开")
        else:
            emit("12 步解：")
            for i, (a, b, n, k) in enumerate(plan2, 1):
                emit("  %d) %s(%s x%d) -> %s" % (i, a, k, n, b))
    else:
        emit("最短 %d 步可凑出纯 4：" % len(plan))
        for i, (a, b, n, k) in enumerate(plan, 1):
            emit("  %d) %s 的 %s x%d  ->  %s" % (i, a, k, n, b))
        emit("\n结果盘面（纯4已出现）：")
        for k2, v in sorted(final.items()):
            emit("  %-7s %s" % (k2, "/".join(v) if v else "空"))
