#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师标定.py —— 用真实数据快速标定 assetId→类型（2026-12-10 最终版）

★★★★★ 核心优势（相比之前所有版本）：

   · **真实占格**（引擎 heldItem），不再像素猜
   · **零成本试错**：点错了才吃 1 格，点对了免费
   · 一局 6-8 格 = 能试 6-8 个未知物品
   · 每局结束用「装满」补尾，多榨 2 次

★ 关键：**只学不删**。占格只说明"这局不需要"，不代表映射错。

用法：
   python 整理师标定.py 30
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def cx():
    import importlib
    return importlib.import_module("整理师精确坐标")


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


def jsave(p, o):
    json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def nums():
    out = {}
    for t, s in ro().progress().items():
        try:
            a, b = s.split("/")
            out[t] = (int(a), int(b))
        except Exception:
            pass
    return out


def occ():
    try:
        return ud().occ_real()[0]
    except Exception:
        return -1


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def cd(mt=14):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "menu":
            if I.goto_level():
                return True
            continue
        if st == "fail":
            T.click(340, 463)
            time.sleep(5)
            continue
        if st == "dialog":
            T.click(250, 432)
            time.sleep(6)
            continue
        T.click(250, 570)
        time.sleep(3)
    return I.state() == "level"


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        return C.restart_verified()
    except Exception:
        try:
            C.restart_clean()
        except Exception:
            return False


def one_round(a2t):
    """一局：把所有能试的未知物品都试一遍"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, 0, 0
    if not cd():
        return 0, 0, 0

    got = trash = miss = 0
    tried = set()

    for _ in range(60):
        if occ() >= cap() - 1:
            break
        if I.state() != "level":
            break
        _, _, its = cx().get_centers()
        unk = [i for i in its
               if i["onscreen"] and i["cy"] >= 262
               and i["aid"] and not a2t.get(i["aid"])
               and i["id"] not in tried]
        if not unk:
            break
        # 优先面积大的（好点中）
        unk.sort(key=lambda i: -(i["bw"] * i["bh"]))
        it = unk[0]
        tried.add(it["id"])

        b = nums()
        n0 = occ()
        try:
            T.click(it["cx"], it["cy"])
        except Exception:
            break
        time.sleep(1.45)
        a = nums()
        n1 = occ()

        ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
        if len(ch) == 1:
            a2t[it["aid"]] = ch[0]
            jsave(A2T, a2t)
            got += 1
            print("   ★ %s aid=%s → %s（a2t=%d）"
                  % (it["id"], it["aid"][-10:], ch[0], len(a2t)), flush=True)
        elif n1 > n0:
            trash += 1
        else:
            miss += 1

    return got, trash, miss


def main(rounds=30):
    a2t = jload(A2T, {})
    print("起始 a2t %d" % len(a2t), flush=True)
    for r in range(rounds):
        before = len(a2t)
        g, t, m = one_round(a2t)
        print("=== 局 %d：学到%d 占格%d miss%d | a2t %d → %d ==="
              % (r + 1, g, t, m, before, len(a2t)), flush=True)
        if I_state := None:
            pass
        if len(a2t) != before:
            jsave(A2T, a2t)
        if g == 0 and t == 0 and m == 0:
            print("  本轮无试错，可能已标完", flush=True)
        restart()
    print("\n最终 a2t %d" % len(a2t), flush=True)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
