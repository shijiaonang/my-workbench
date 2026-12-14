#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师决胜.py —— 第2关决胜方案（2026-12-09）

★★ 核心事实（全部实测确认）：
   · 点**对**物品 → 订单数字 +1，暂存格**不占**（被订单吃掉）
   · 点**错**物品 → 订单不变，暂存格 **+1**，永不释放
   · 判据：点后 1.5s，比较三段订单数字条；恰好一条变化(8~45) = 命中
   · 同一关重启后所有道具坐标完全不变 → 坐标可以直接跨局复用

★ 已有坐标（全部来自实测命中）：
   帽子 9 个、高跟鞋 10 个、包包 6 个 → 足够完成第一轮(帽子6+高跟鞋5)
   第二轮 包包5 可用已测坐标；衣架 6 用「装满」

打法：
   1. 进关，扩格到 6-7
   2. 读当前订单名
   3. 只点「名字匹配且尚未试过」的坐标
   4. 每次点击严格判定，出现杂物立即跳过该坐标
   5. 订单完成自动换新单，继续；必要时用「装满」
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
LEARN = os.path.join(OUT, "coord_learn.json")
FILL_X = [175, 255, 335]

SEED = {
    "帽子": [(254, 595), (365, 548), (327, 555), (250, 580), (299, 540),
             (263, 585), (308, 584), (291, 597), (340, 555)],
    "高跟鞋": [(315, 265), (313, 340), (320, 440), (144, 517), (355, 335),
               (300, 340), (135, 505), (120, 510), (305, 435), (300, 430)],
    "包包": [(400, 295), (345, 262), (380, 290), (427, 307), (355, 280), (385, 290)],
}


def load_learn():
    if os.path.exists(LEARN):
        try:
            return json.load(open(LEARN, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_learn(m):
    json.dump(m, open(LEARN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def pts_for(name, learn):
    pts = list(SEED.get(name, []))
    for k, v in learn.items():
        if v == name:
            pt = tuple(int(t) for t in k.split(","))
            if pt not in pts:
                pts.append(pt)
    return pts


def click_judge(pt, U, T):
    """返回 'hit'/'trash'/'miss'/'dialog'，并给出 diff"""
    x, y = pt
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.6)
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


def play(verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return False
    if not U.camera_ok():
        print("相机偏移")
        return False

    d = U.save_data() or {}
    if (d.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    learn = load_learn()
    dead = set()
    done_names = set()
    fills_used = 0

    for step in range(120):
        st = I.state()
        if st != "level":
            print("离开关卡（%s）" % st)
            return True

        im = U.snap()
        if U.occ(im) >= 6:
            print("格子满")
            return False

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            print("订单名识别失败")
            return False
        if verbose:
            print("[%d] 订单=%s 占格=%d" % (step, names, U.occ(im)))

        # 找可用坐标
        cand = None
        for n in valid:
            for pt in pts_for(n, learn):
                key = "%d,%d" % pt
                if key in dead:
                    continue
                cand = (pt, n)
                break
            if cand:
                break

        if cand is None:
            # 没有坐标可用 → 尝试装满
            need = [n for n in valid if n not in done_names]
            if need and fills_used < 2:
                n = need[0]
                idx = names.index(n)
                print("  装满 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(4)
                fills_used += 1
                done_names.add(n)
                continue
            print("  无可用坐标且装满已用完")
            return False

        pt, n = cand
        kind, diff = click_judge(pt, U, T)
        if kind == "dialog":
            print("  失败弹窗")
            return False
        if kind == "hit":
            learn["%d,%d" % pt] = n
            save_learn(learn)
            dead.add("%d,%d" % pt)   # 命中后该物品已被吃掉，绝不能再点
            if verbose:
                print("  ✓ %s %s" % (n, pt), flush=True)
        elif kind == "trash":
            dead.add("%d,%d" % pt)
            learn["%d,%d" % pt] = "杂物"
            save_learn(learn)
            if verbose:
                print("  ✗ %s %s 杂物（格满风险）" % (n, pt), flush=True)
        else:
            dead.add("%d,%d" % pt)
            if verbose:
                print("  · %s %s 无变化" % (n, pt), flush=True)

    return False


if __name__ == "__main__":
    play()
