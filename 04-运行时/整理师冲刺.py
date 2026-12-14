#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师冲刺.py —— 第2关最终打法（只用已确认映射，零试探）

已知（已验证）：
  · 点对 → 订单 +1、暂存格不变
  · 点错 → 暂存格 +1，永久占格
  · 「装满」每关 1 次
  · 56 条映射：帽子13 / 高跟鞋11 / 包包10 / 杂物22

打法：
  第一轮订单（帽子+高跟鞋）：只点映射命中的，收满两单
  第二轮订单（衣架+包包）  ：包包手动收，衣架用「装满」
  全程不点未映射的道具
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_name.json")
FILL_X = [175, 255, 335]
GOOD = ("帽子", "高跟鞋", "包包")


def load_map():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def run(max_actions=80, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        print("进不去关卡")
        return False
    if not U.camera_ok():
        print("!! 相机偏移")
        return False

    s = U.save_data() or {}
    if (s.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)
        if verbose:
            print("扩格 →", (U.save_data() or {}).get("bufferSlots"))

    m = load_map()
    dead = set()
    filled = set()

    for step in range(max_actions):
        st = I.state()
        if st != "level":
            print("离开关卡（%s）" % st)
            return True

        im = U.snap()
        if U.occ(im) >= 6:
            print("格子满，本局结束")
            return False

        names = N.read_names()
        valid = [n for n in names if n]
        if not valid:
            print("订单名识别失败")
            return False

        # 只点已确认属于当前订单的
        cands = [i for i in U.items()
                 if m.get(i["aid"]) in valid and i["id"] not in dead]
        if cands:
            it = cands[0]
            s0 = U.strips(im)
            o0 = U.occ(im)
            T.click(it["x"], it["y"])
            time.sleep(1.5)
            im2 = U.snap()
            o1 = U.occ(im2)
            d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
            if any(v > 50 for v in d):
                print("失败弹窗")
                return False
            if U.hit(d) is not None:
                if verbose:
                    print("  + %s (%d,%d)" % (m.get(it["aid"]), it["x"], it["y"]), flush=True)
            elif o1 > o0:
                print("  ! %s 映射有误，改杂物" % it["aid"][-10:])
                m[it["aid"]] = "杂物"
                json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            else:
                dead.add(it["id"])
            continue

        # 没有可用道具 → 未映射的订单用「装满」
        unmapped = [n for n in valid if n not in GOOD and n not in filled]
        if unmapped:
            for n in unmapped:
                idx = names.index(n)
                print("  用装满补 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(3.5)
                filled.add(n)
            continue

        # 剩下的订单有映射但场上没货
        missing = [n for n in valid if n in GOOD]
        if missing:
            print("  场上没有 %s 的道具了，等下一单" % missing)
            # 尝试用装满补最缺的
            for n in missing:
                if n in filled:
                    continue
                idx = names.index(n)
                print("  用装满补 %s（box%d）" % (n, idx))
                T.click(FILL_X[idx], 120)
                time.sleep(3.5)
                filled.add(n)
                break
            else:
                print("  没有可用手段了")
                return False
            continue

        print("  无可执行动作")
        return False

    return False


if __name__ == "__main__":
    run()
