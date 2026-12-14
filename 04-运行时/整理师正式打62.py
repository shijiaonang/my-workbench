#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师正式打62.py —— 用累积的 byid 映射正式冲关（2026-12-10 第62轮）

★ 前提：amap_by_id.json 已有跨局累积的 item_id → 类型 映射
★ 打法：
   1. 只点「映射类型 ∈ 当前订单」的位置（零误收）
   2. 装满留到格子快满时再用
   3. 每点一次都用 num 验证（精确）
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
FILL_X = [175, 255, 335]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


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


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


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
    C = importlib.import_module("整理师相机")
    try:
        C.fix(verbose=False)
    except Exception:
        pass
    return U.camera_ok()


def click_num(x, y):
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


def fill_by_name(t):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    i = ns.index(t)
    b = fills()
    print("   [装满] %s" % t, flush=True)
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(3):
        if I.state() == "level":
            break
        T.click(245, 420)
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    print("   fills %d→%d  %s" % (b, fills(), nums()), flush=True)
    return fills() > b


def play(verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level"
    clear_dialogs()
    ensure_camera()

    byid = jload(BYID, {})
    unlocked = (U.save_data() or {}).get("orderBoxes", 3)
    hits = trash = miss = 0

    for step in range(120):
        cur = nums()
        if not cur:
            return "no-order"
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE"
        if occ() >= cap() - 1:
            break

        its = U.items(only_live=False)
        cand = [i for i in its if byid.get(i["id"]) in need]
        if not cand:
            break
        it = cand[0]
        for dx, dy in [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0)]:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["x"] + dx, it["y"] + dy)
            if k == "hit":
                hits += 1
                print("   OK %s→%s 格%d→%d  %s"
                      % (it["id"], nm, n0, n1, nums()), flush=True)
                break
            if k == "trash":
                trash += 1
                print("   X  %s 格%d→%d（映射可能过期）" % (it["id"], n0, n1), flush=True)
                byid.pop(it["id"], None)
                json.dump(byid, open(BYID, "w", encoding="utf-8"),
                          ensure_ascii=False, indent=1)
                break
            if k == "reset":
                return "reset"
            miss += 1

    # 装满：格子快满 或 只有1单差一点
    cur = nums()
    need = [t for t, (a, b) in cur.items() if a < b]
    if fills() < 2 and need:
        for t in sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True):
            if occ() >= cap() - 2 or len(need) <= 2:
                fill_by_name(t)
                break

    print("  本轮 h/t/m = %d/%d/%d  %s" % (hits, trash, miss, nums()), flush=True)
    return "ok"


def main(rounds=6):
    import importlib
    C = importlib.import_module("整理师清格")
    for r in range(rounds):
        print("=== 冲关 %d ===" % (r + 1), flush=True)
        res = play()
        print("  结果: %s  %s" % (res, nums()), flush=True)
        if res == "ALL-DONE":
            print("★★★ 本关全部订单完成！", flush=True)
            return
        if res in ("no-level",):
            return
        try:
            C.restart_verified()
        except Exception:
            C.restart_clean()


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6)
