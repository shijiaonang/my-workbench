#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师通关v3.py —— 第2关最优打法（利用 2 次「装满」）

第 2 关共 4 单：帽子6 / 高跟鞋5 / 衣架6 / 包包5，同时只显示 2 单。

已确认：
  · 「装满」每关可用 **2 次**（orderFillUses 会记到 2）
  · 帽子、高跟鞋有可靠坐标，能手动收满
  · 衣架、包包 识别不出 → 交给「装满」

打法：
  第 1 轮（帽子+高跟鞋）→ 手动收满
  第 2 轮（衣架+包包）  → 两次「装满」直接补满
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
FILL_X = [175, 255, 335]

# 经验证可靠的坐标（全是「命中订单且不占格」的点）
HAT_PTS = [(365, 548), (327, 555), (310, 590), (254, 595), (250, 580), (299, 540),
           (263, 585), (340, 555), (308, 584), (291, 597)]
HEEL_PTS = [(320, 440), (313, 340), (315, 265), (355, 335), (300, 340),
            (135, 505), (120, 510), (144, 517), (305, 435), (300, 430)]


def trial(pt, U, T, verbose=True):
    """点一次；返回 'hit' / 'trash' / 'miss' / 'dialog'"""
    x, y = pt
    im = U.snap()
    s0 = U.strips(im)
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.5)
    im2 = U.snap()
    n1 = U.occ(im2)
    d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        if verbose:
            print("    !! 失败弹窗")
        return "dialog", n1
    if U.hit(d) is not None:
        if verbose:
            print("    + (%d,%d) 命中" % (x, y), flush=True)
        return "hit", n1
    if n1 > n0:
        if verbose:
            print("    - (%d,%d) 杂物" % (x, y), flush=True)
        return "trash", n1
    if verbose:
        print("    ? (%d,%d) 无变化（可能已收走）" % (x, y), flush=True)
    return "miss", n1


def collect_by_pts(pts, U, T, name, max_trash=1):
    """按给定坐标依次尝试，直到连续 max_trash 次收到杂物或格子满"""
    trash = 0
    for pt in pts:
        im = U.snap()
        if U.occ(im) >= 6:
            print("  格子满")
            return "full"
        kind, n = trial(pt, U, T)
        if kind == "dialog":
            return "dialog"
        if kind == "trash":
            trash += 1
            if trash >= max_trash:
                print("  连续收到杂物，停止该类别")
                return "trash"
        elif kind == "hit":
            trash = 0
    return "done"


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
    if (d.get("bufferSlots") or 5) < 7:
        T.click(352, 222)
        time.sleep(3)
        if verbose:
            print("扩格 →", (U.save_data() or {}).get("bufferSlots"))

    for phase in range(6):
        st = I.state()
        if st != "level":
            print("离开关卡（%s）→ 可能通关" % st)
            return True
        names = N.read_names()
        valid = [n for n in names if n]
        print("阶段%d 订单=%s 占格=%d" % (phase + 1, names, U.occ(U.snap())))
        if not valid:
            print("订单名识别失败")
            return False

        # 帽子 / 高跟鞋 → 手动收
        did = False
        if "帽子" in valid:
            r = collect_by_pts(HAT_PTS, U, T, "帽子")
            did = True
            if r in ("dialog", "full"):
                return False
        if "高跟鞋" in valid:
            r = collect_by_pts(HEEL_PTS, U, T, "高跟鞋")
            did = True
            if r in ("dialog", "full"):
                return False

        # 其他（衣架/包包）→ 装满
        for n in valid:
            if n in ("帽子", "高跟鞋"):
                continue
            idx = names.index(n)
            print("  用装满补 %s（box%d）" % (n, idx))
            T.click(FILL_X[idx], 120)
            time.sleep(4)
            did = True

        if not did:
            print("  无可执行动作")
            return False
        time.sleep(1)

    return False


if __name__ == "__main__":
    play()
