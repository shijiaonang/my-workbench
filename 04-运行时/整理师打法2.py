#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师打法2.py —— 修正后的策略（2026-12-10）

★★ 核心认知修正（第 12 轮发现）：
   坐标绑定的是**位置**，不是物品。
   · 帽子 / 高跟鞋 / 衣架 —— 位置固定，坐标可靠，可手动收
   · 包包 / 洋装          —— 位置随机，坐标库无效，只能靠「装满」

★ 因此正确资源分配：
   「装满」2 次 **全部留给 包包 / 洋装**
   帽子 / 高跟鞋 / 衣架 全程手动收（坐标齐全）

★ 「装满」必须按名字定位 box：
   先读三盒名字 → 找目标所在下标 → 点对应 x (175/255/335)
   订单完成后会轮换位置，所以每次点之前都要重读。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
FILL_X = [175, 255, 335]

# 位置固定的三类（坐标可靠）
FIXED = {
    "帽子": [(291, 597), (308, 584), (254, 595), (248, 578), (367, 552),
             (322, 555), (250, 580), (289, 249), (178, 232)],
    "高跟鞋": [(315, 265), (313, 340), (322, 445), (127, 513), (320, 338),
               (96, 316), (204, 492), (319, 356), (122, 228)],
    "衣架": [(407, 401), (400, 398), (410, 405), (431, 394), (395, 398),
             (415, 400), (410, 365)],
}
# 位置随机、只能靠装满的两类
RANDOM = ("包包", "洋装")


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


def judge(x, y):
    U = ud()
    import importlib
    T = importlib.import_module("整理师")
    im = U.snap()
    s0 = [np.array(im.crop(b)).astype(np.int16) for b in BOX]
    n0 = U.occ(im)
    T.click(x, y)
    time.sleep(1.6)
    im2 = U.snap()
    s1 = [np.array(im2.crop(b)).astype(np.int16) for b in BOX]
    n1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
    if any(v > 50 for v in d):
        return "dialog", None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return "hit", ok[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


DEAD = set()   # 本轮已点过、本局不再点的坐标（跨轮次保留）


def collect_fixed(name, verbose=True):
    """按固定坐标收某一类，返回命中数

    ★ DEAD 必须跨轮次保留，否则每轮都会重复点同一个已失效坐标，
      表现为「第 3 轮开始一直原地打转」。
    """
    hit = 0
    for _ in range(len(FIXED[name]) + 2):
        cur = valid()
        if name not in cur:
            if verbose:
                print("   %s 完成" % name)
            break
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        cand = [p for p in FIXED[name] if p not in DEAD]
        if not cand:
            break
        pt = cand[0]
        DEAD.add(pt)
        k, idx = judge(pt[0], pt[1])
        if k == "hit":
            hit += 1
            if verbose:
                print("   OK %s %s" % (name, pt), flush=True)
        elif k == "trash":
            if verbose:
                print("   x  %s %s" % (name, pt), flush=True)
        elif k == "dialog":
            if verbose:
                print("   失败弹窗")
            break
    return hit


def fill_by_name(target, verbose=True):
    """按名字精确定位「装满」按钮，并**必须点弹窗里的「一键收纳」看广告**才生效

    ★★★ 2026-12-10 找到的根因：
       点「装满」按钮后**不会立刻生效**，会弹出一个广告确认框
       （「补齐缺失的 N 件 XXX」+「一键收纳」绿色按钮）。
       必须再点 (245,420) 看广告，`orderFillUses` 才会 +1。
       之前一直漏了这一步，所以「装满」从来没用上。
    """
    import importlib
    T = importlib.import_module("整理师")
    U = ud()
    I = importlib.import_module("整理师进关")

    ns = names()
    if target not in ns:
        return False
    i = ns.index(target)
    x = FILL_X[i]
    before = fills()
    if verbose:
        print("   装满 %s（box%d, x=%d）" % (target, i, x))
    T.click(x, 120)
    time.sleep(3)

    # ★ 关键：关掉/接受广告确认框
    for _ in range(3):
        if I.state() == "level":
            break
        T.click(245, 420)      # 「一键收纳」绿色按钮
        time.sleep(9)          # 等广告播放/跳过
        if I.state() != "level":
            T.click(245, 497)  # 兜底 X
            time.sleep(2.5)

    after = fills()
    if verbose:
        print("   fills %d → %d" % (before, after))
    return after > before


def clear_dialogs(max_try=8, verbose=True):
    """关掉所有遮挡弹窗（「增加箱子」用 X，其余用按钮）"""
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
        # dialog / unknown：先点 X（增加箱子弹窗的关闭键），再试主按钮
        T.click(245, 497)
        time.sleep(2.5)
        if I.state() != "level":
            T.click(250, 420)
            time.sleep(3)
    ok = I.state() == "level"
    if verbose:
        print("  关弹窗 %s" % ("完成" if ok else "未完成"))
    return ok


def main(max_rounds=14):
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return
    clear_dialogs()
    # 解锁第 3 个订单盒
    if (U.save_data() or {}).get("orderBoxes", 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
    # 扩格
    for _ in range(3):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()
    print("boxes=%s slots=%s" % ((U.save_data() or {}).get("orderBoxes"), cap()))

    idle = 0
    for rnd in range(max_rounds):
        clear_dialogs()
        cur = valid()
        print("[%d] 订单=%s 占格=%d/%d fills=%d"
              % (rnd + 1, cur, occ(), cap(), fills()))
        if not cur:
            print("  订单名读取失败")
            return
        if I.state() != "level":
            print("  离开关卡：", I.state())
            return

        acted = False
        # 1) 固定坐标的三类 → 手动收（绝不用装满浪费在这三类上）
        for nm in list(cur):
            if nm in FIXED:
                h = collect_fixed(nm)
                if h > 0:
                    acted = True
                if occ() >= cap() - 1:
                    break
        # 2) ★ 「装满」优先 包包/洋装；若全是固定类，则用在进度最高那单上
        if fills() < 2:
            target = None
            for nm in list(cur):
                if nm in RANDOM:
                    target = nm
                    break
            if target is None:
                target = cur[0]
            fill_by_name(target)
            acted = True
        if not acted:
            print("  无可执行动作（坐标耗尽且装满已用完）")
            return
        idle = 0
        time.sleep(1)


if __name__ == "__main__":
    main()
