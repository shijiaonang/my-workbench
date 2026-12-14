#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师穷举测.py —— 自动多局穷举测定物品类型（2026-12-10）

★★★ 核心逻辑：
   布局固定（第79轮验证：同一会话内 id→assetId 完全不变）。
   每局清格后有 5-8 格可用来"试"。
   试一个未知物品：
     · 命中 → 立刻知道它的类型（当前订单就是）
     · 占格 → 这次订单不含它，但下次换个订单可能就中了
   → 反复重开，直到把 60+ 个物品都测出来。

★ 记录：data/probe_db.json
   { item_id: {"hits": {订单名: 次数}, "trash": {订单名: 次数}} }
   命中过的订单名 = 确定类型。

用法：
   python 整理师穷举测.py 12      # 跑 12 局
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
DB = os.path.join(OUT, "probe_db.json")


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


def clear_dialogs(mt=8):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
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


def ensure_cam():
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    C = importlib.import_module("整理师相机")
    try:
        C.fix(verbose=False)
    except Exception:
        pass
    return True


def unlock():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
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


def one_game(db, byid, max_probe=40):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, 0
    clear_dialogs()
    ensure_cam()
    unlock()

    hits = trash = 0
    tried = set()
    for _ in range(max_probe):
        if occ() >= cap() - 1:
            break
        cur = nums()
        if not cur:
            break
        # 选一个"还没确定类型"的未知物品
        its = U.items(only_live=False)
        todo = []
        for i in its:
            if byid.get(i["id"]):
                continue
            if i["id"] in tried:
                continue
            rec = db.get(i["id"], {})
            # 按已试次数排序，优先测少的（不再因为 trash 就永久跳过）
            n_try = sum(rec.get("trash", {}).values())
            todo.append((n_try, i))
        if not todo:
            break
        todo.sort(key=lambda z: z[0])
        it = todo[0][1]
        tried.add(it["id"])

        cur_nums = nums()
        n0 = occ()
        T = importlib.import_module("整理师")
        T.click(it["x"], it["y"])
        time.sleep(1.6)
        a = nums()
        n1 = occ()
        ch = [k for k in a if cur_nums.get(k) and a[k][0] > cur_nums[k][0]]

        rec = db.setdefault(it["id"], {})
        if len(ch) == 1:
            nm = ch[0]
            rec.setdefault("hits", {})
            rec["hits"][nm] = rec["hits"].get(nm, 0) + 1
            byid[it["id"]] = nm
            hits += 1
            print("   ★ %s → %s" % (it["id"], nm), flush=True)
        elif n1 > n0:
            trash += 1
            rec.setdefault("trash", {})
            for k in cur_nums:
                rec["trash"][k] = rec["trash"].get(k, 0) + 1
        jsave(DB, db)
        jsave(os.path.join(OUT, "amap_by_id.json"), byid)
    return hits, trash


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


def main(rounds=12):
    db = jload(DB, {})
    byid = jload(os.path.join(OUT, "amap_by_id.json"), {})
    print("起始: 已确定 %d 个物品类型" % len(byid), flush=True)
    for r in range(rounds):
        print("=== 局 %d（已确定 %d）===" % (r + 1, len(byid)), flush=True)
        h, t = one_game(db, byid)
        print("  本局 命中%d 占格%d → 累计确定 %d" % (h, t, len(byid)), flush=True)
        restart()
    print("\n最终确定 %d 个物品" % len(byid))
    import collections
    print(dict(collections.Counter(byid.values())))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 12)
