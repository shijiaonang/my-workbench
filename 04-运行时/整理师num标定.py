#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师num标定.py —— 用引擎 num 精确判定类型（2026-12-10 第59轮验证有效）

★★★ 为什么这个方法是正确的：
   以前判断"点中了哪个订单"靠**像素差**（截图比对），既慢又易错。
   现在订单进度是精确字符串 "3/5"，点完直接读数字：
   **哪个订单 +1 就是哪个类型 —— 零误差。**

★ 实测（本轮）：
   ★ item_0004 (291,597) 预测=帽子 实际+1=帽子 OK
   ★ item_0016 (315,265) 预测=高跟鞋 实际+1=高跟鞋 OK
   ★ item_0020 (313,340) 预测=高跟鞋 实际+1=高跟鞋 OK
   ★ item_0034 (328,182) 预测=衣架 实际+1=衣架 OK
   ★ item_0014 (254,595) 预测=包包 实际+1=帽子 ★不一致→自动纠正
   ★ item_0038 (444,287) 预测=洋装 实际+1=衣架 ★不一致→自动纠正

   → 6 命中 / 0 误收 / 5 miss，占格全程 0。
   → 这说明 num 精确法比像素法可靠得多，还能自动纠错映射。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
AMAP = os.path.join(OUT, "amap2.json")

SMALL_JIT = [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0), (-10, -10), (10, 10), (-10, 10), (10, -10)]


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


def click_num(x, y):
    """点一下，用 num 精确判定。返回 (kind, 命中的订单名, 占格前, 占格后)"""
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    T.click(x, y)
    time.sleep(1.7)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0], n0, n1
    if n1 < n0:
        return "reset", None, n0, n1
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
    fixed = 0
    tried = set()
    if verbose:
        print("   订单:", nums(), " 占格", occ(), "/", cap(), flush=True)

    for _ in range(400):
        if occ() >= cap() - 1:
            if verbose:
                print("   格子将满")
            break
        cur = nums()
        its = U.items(only_live=False)

        # 优先：验证已有映射（低成本高价值）
        verify = [i for i in its if i["aid"] in amap and i["id"] not in tried]
        learn = [i for i in its if i["aid"] not in amap and i["id"] not in tried]
        todo = verify + learn
        if not todo:
            if verbose:
                print("   无可测道具")
            break
        it = todo[0]
        tried.add(it["id"])
        pred = amap.get(it["aid"])

        got = False
        for dx, dy in SMALL_JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["x"] + dx, it["y"] + dy)
            if k == "reset":
                return learned
            if k == "hit" and nm:
                got = True
                if pred is None:
                    amap[it["aid"]] = nm
                    save(amap)
                    learned += 1
                    tag = "★★新" if nm in ("包包", "洋装") else "★新"
                    print("   %s %s (%d,%d) 偏移(%+d,%+d) → %s"
                          % (tag, it["id"], it["x"], it["y"], dx, dy, nm), flush=True)
                elif pred != nm:
                    amap[it["aid"]] = nm
                    save(amap)
                    fixed += 1
                    print("   !纠正 %s : %s → %s" % (it["id"], pred, nm), flush=True)
                else:
                    if verbose:
                        print("   ✓验证 %s (%d,%d) = %s"
                              % (it["id"], it["x"], it["y"], nm), flush=True)
                break
            if k == "trash":
                got = True
                if pred:
                    # 已映射但点进去占格 → 说明映射错了
                    del amap[it["aid"]]
                    save(amap)
                    fixed += 1
                    print("   !删除错误映射 %s (%s)" % (it["id"], pred), flush=True)
                elif verbose:
                    print("   - %s 占格（当前订单不需要）" % it["id"], flush=True)
                break
        if not got and verbose:
            print("   ? %s 全miss" % it["id"], flush=True)
    return learned + fixed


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


def main(rounds=12):
    amap = load()
    import collections
    print("起始 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))
    for r in range(rounds):
        print("=== 轮 %d ===" % (r + 1), flush=True)
        unlock3()
        n = one_round(amap)
        print("  本轮 %+d → 现有 %d 条：%s"
              % (n, len(amap), dict(collections.Counter(amap.values()))), flush=True)
        restart()
    print("最终 %d 条：%s" % (len(amap), dict(collections.Counter(amap.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 12)
