#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师挑局70.py —— 自动挑「好局」通关（2026-12-10 第70轮）

★★★ 核心策略（第69轮发现）：
   每局场景物品是随机抽取的，数量/构成都不同。
   所以正确做法不是"在差局里硬打"，而是：
     · 重开 → 算账 → 差额≤4 才打 → 否则立刻再重开

★ 每局流程：
   1. 重开（清格 + 验证占格=0）
   2. 解锁第3盒 + 扩格
   3. 算账（场上各类型可点数量 vs 订单需求）
   4. 差额 ≤ 阈值 → 打；否则跳过
   5. 打时：优先完成最接近的订单，每点必验 num
"""
import sys
import os
import json
import time
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
FILL_X = [175, 255, 335]
JIT = [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0)]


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


def gap_of(byid):
    """当前局面总差额"""
    import importlib
    U = ud()
    cur = nums()
    its = U.items(only_live=False)
    have = collections.Counter()
    for i in its:
        t = byid.get(i["id"])
        if t:
            have[t] += 1
    total = 0
    detail = {}
    for t, (a, b) in cur.items():
        need = b - a
        got = min(have.get(t, 0), need)
        gap = need - got
        total += gap
        detail[t] = (need, have.get(t, 0), gap)
    return total, detail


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


def fill_by(t):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    i = ns.index(t)
    b = fills()
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(4):
        if I.state() == "level":
            break
        T.click(245, 420)
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    ok = fills() > b
    print("   [装满]%s fills %d→%d %s" % (t, b, fills(), nums()), flush=True)
    return ok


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


def play(byid, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level"
    clear_dialogs()
    ensure_camera()

    hits = trash = 0
    done = set()
    for _ in range(200):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE"
        if I.state() != "level":
            return "left:" + I.state()
        if occ() >= cap() - 1:
            break
        its = [i for i in U.items(only_live=False)
               if byid.get(i["id"]) in need and i["id"] not in done]
        if not its:
            break
        its.sort(key=lambda i: cur[byid[i["id"]]][1] - cur[byid[i["id"]]][0])
        it = its[0]
        done.add(it["id"])
        for dx, dy in JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["x"] + dx, it["y"] + dy)
            if k == "hit":
                hits += 1
                if byid.get(it["id"]) != nm:
                    byid[it["id"]] = nm
                    jsave(BYID, byid)
                print("   OK %-11s→%-5s %s" % (it["id"], nm, nums()), flush=True)
                break
            if k == "trash":
                trash += 1
                if byid.get(it["id"]):
                    byid.pop(it["id"])
                    jsave(BYID, byid)
                break
            if k == "reset":
                return "reset"
    print("   h/t=%d/%d  %s 占格%d/%d" % (hits, trash, nums(), occ(), cap()), flush=True)
    return "ok"


def main(max_tries=25, maxgap=3):
    byid = jload(BYID, {})
    print("起始 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for i in range(max_tries):
        print("=== 尝试 %d ===" % (i + 1), flush=True)
        clear_dialogs()
        ensure_camera()
        unlock3()
        g, det = gap_of(byid)
        print("  订单%s  差额=%d  %s"
              % (list(nums().keys()), g,
                 {k: v for k, v in det.items()}), flush=True)
        if g > maxgap:
            print("  差额过大，换局", flush=True)
            restart()
            continue
        res = play(byid)
        print("  → %s  %s" % (res, nums()), flush=True)
        if res == "ALL-DONE":
            print("★★★ 本关全部订单完成！", flush=True)
            return True
        restart()
    print("达到尝试上限", flush=True)
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 25)
