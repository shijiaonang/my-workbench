#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师全标62.py —— 跨局累积标定（2026-12-10 第62轮）

★★★ 核心依据（第61轮验证）：
   item 编号跨局 100% 稳定（62 个全部相同，0 个不同）。
   → 可以把「item_id → 类型」的知识跨局累积，最终铺满全图。

★ 策略：
   每局：进关 → 解锁第3盒+扩格 → 逐个测「未学」的 item → 格子满 → 重开
   优先测「被测次数最少」的 item，保证覆盖均匀
   进度实时写入 data/amap_by_id.json（item_id → 类型）

用法：
   python 整理师全标62.py 10      # 跑 10 局
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")     # item_id → 类型（跨局累积）
STAT = os.path.join(OUT, "calib_stat.json")     # item_id → 已试次数

SMALL_JIT = [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0),
             (-10, -10), (10, -10), (-10, 10), (10, 10)]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def jload(p, default):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return default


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


def one_round(byid, stat, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, "no-level"
    clear_dialogs()
    ensure_camera()
    unlock3()

    learned = 0
    if verbose:
        print("   订单:", nums(), " 占格", occ(), "/", cap(), flush=True)

    tried = set()
    for _ in range(80):
        if occ() >= cap() - 1:
            break
        its = U.items(only_live=False)
        cand = [i for i in its if i["id"] not in byid and i["id"] not in tried]
        if not cand:
            break
        # 优先测次数最少的
        cand.sort(key=lambda i: (stat.get(i["id"], 0), i["id"]))
        it = cand[0]
        tried.add(it["id"])
        stat[it["id"]] = stat.get(it["id"], 0) + 1

        for dx, dy in SMALL_JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["x"] + dx, it["y"] + dy)
            if k == "reset":
                return learned, "reset"
            if k == "hit" and nm:
                byid[it["id"]] = nm
                jsave(BYID, byid)
                jsave(STAT, stat)
                learned += 1
                tag = "★★" if nm in ("包包", "洋装") else "★"
                print("   %s %s → %s  (共 %d/%d)"
                      % (tag, it["id"], nm, len(byid), len(its)), flush=True)
                break
            if k == "trash":
                if verbose:
                    print("   -  %s 占格" % it["id"], flush=True)
                break
        jsave(STAT, stat)
    return learned, "ok"


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        try:
            C.restart_clean()
        except Exception:
            pass


def main(rounds=10):
    byid = jload(BYID, {})
    stat = jload(STAT, {})
    import collections
    print("起始已知 %d 个：%s" % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d（已知 %d）===" % (r + 1, len(byid)), flush=True)
        n, why = one_round(byid, stat)
        print("  +%d → %d   状态=%s" % (n, len(byid), why), flush=True)
        if why == "no-level":
            print("  进不去关卡，停")
            break
        restart()
    print("\n最终 %d 个：%s" % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
