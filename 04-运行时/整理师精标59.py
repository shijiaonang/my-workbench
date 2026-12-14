#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师精标59.py —— 用引擎数字精确判定（2026-12-10 第59轮）

★★★ 核心改进：
   以前判断"点中哪个订单"靠**像素差**（模板匹配 + 截图比对），易错。
   现在订单的 num 字段是精确字符串（"3/5"），点完直接读数字，
   **哪个订单 +1 就是哪个类型，零误差。**

★ 这同时解决了「杂物」误标问题：
   点完三个 num 都没变 → 确实是当前订单不需要的，但**不记为杂物**，只跳过。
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

SMALL_JIT = [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def load():
    try:
        return json.load(open(AMAP, encoding="utf-8"))
    except Exception:
        return {}


def save(m):
    json.dump(m, open(AMAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def nummap():
    """{'帽子': (0,6), ...}"""
    out = {}
    for t, s in ro().progress().items():
        try:
            a, b = s.split("/")
            out[t] = (int(a), int(b))
        except Exception:
            pass
    return out


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def clear_dialogs(max_try=8):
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
        T.click(245, 420)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    return I.state() == "level"


def ensure_camera():
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    print("   相机漂移 → 复位")
    C = importlib.import_module("整理师相机")
    return C.fix(verbose=False)


def click_probe(x, y):
    """点一下，读前后 num 差值（精确！）
    返回 (结果, 变化的订单名, 占格前, 占格后)
    结果: 'hit' / 'trash' / 'miss' / 'dialog'
    """
    import importlib
    T = importlib.import_module("整理师")
    before = nummap()
    n0 = occ()
    T.click(x, y)
    time.sleep(1.7)
    after = nummap()
    n1 = occ()
    if n1 < n0:
        return "reset", None, n0, n1
    changed = [t for t in after if before.get(t) and after[t][0] > before[t][0]]
    if len(changed) == 1:
        return "hit", changed[0], n0, n1
    if n1 > n0:
        return "trash", None, n0, n1
    return "miss", None, n0, n1


def one_round(amap, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0
    clear_dialogs()
    ensure_camera()

    learned = 0
    tried = set()
    for _ in range(300):
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        its = U.items(only_live=False)
        todo = [i for i in its if i["aid"] not in amap and i["id"] not in tried]
        if not todo:
            if verbose:
                print("   无未学道具")
            break
        it = todo[0]
        tried.add(it["id"])
        for dx, dy in SMALL_JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_probe(it["x"] + dx, it["y"] + dy)
            if k == "reset":
                return learned
            if k == "hit" and nm:
                amap[it["aid"]] = nm
                save(amap)
                learned += 1
                tag = "★★" if nm in ("包包", "洋装") else "★"
                print("   %s %s (%d,%d) 偏移(%+d,%+d) → %s [num精确]"
                      % (tag, it["id"], it["x"], it["y"], dx, dy, nm), flush=True)
                break
            if k == "trash":
                if verbose:
                    print("   - %s 占格（不记录）" % it["id"], flush=True)
                break
    return learned


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        C.restart_clean()


def unlock3():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    d = U.save_data() or {}
    if (d.get("orderBoxes") or 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        clear_dialogs()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        clear_dialogs()


def main(rounds=10):
    amap = load()
    import collections
    print("起始 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))
    for r in range(rounds):
        print("=== 轮 %d ===" % (r + 1))
        unlock3()
        print("   订单:", ro().progress())
        n = one_round(amap)
        print("  +%d → %d" % (n, len(amap)))
        restart()
    print("最终 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
