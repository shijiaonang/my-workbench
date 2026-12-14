#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师长刷.py —— 长时间自动刷 + 体力处理 + 进度追踪（2026-12-10）

★ 处理完整的游戏生命周期：
   清格 → 解锁 → 打（已知优先，差几个装满）→ 探测新物品 → 格子满 → 重开
   + 体力不足弹窗自动处理

★ 每次重开都会：
   · 把新学到的类型写入 byid
   · 记录本局最好进度
   · 长时间跑，跨局累积

用法：
   python 整理师长刷.py 30
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
LOG = os.path.join(OUT, "longrun.json")
FILL = [175, 255, 335]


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


def cd(mt=10):
    """清理一切弹窗，回到关卡。★ 含体力弹窗"""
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
        # dialog / unknown：先试「一键获得」
        T.click(250, 432)
        time.sleep(6)
        if I.state() == "level":
            continue
        T.click(245, 420)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(3)
    return I.state() == "level"


def unlock():
    import importlib
    U = ud()
    T = importlib.import_module("整理师")
    d = U.save_data() or {}
    if (d.get("orderBoxes") or 2) < 3:
        T.click(400, 120)
        time.sleep(9)
        cd()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        cd()


def use_fill(t):
    import importlib
    T = importlib.import_module("整理师")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    b = fills()
    T.click(FILL[ns.index(t)], 120)
    time.sleep(3)
    cd()
    return fills() > b


def click1(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    T.click(x, y)
    time.sleep(1.55)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return ch[0], n0, n1
    if n1 > n0:
        return "TRASH", n0, n1
    return None, n0, n1


def play(byid):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", 0
    cd()
    unlock()

    learned = 0
    done = set()
    best = {}

    for _ in range(280):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        best = dict(cur)
        if not need:
            return "ALL-DONE", learned
        if I.state() != "level":
            return "left", learned
        if occ() >= cap() - 1:
            break

        its = U.items(only_live=True)
        known = [i for i in its if byid.get(i["id"]) in need and i["id"] not in done]

        it = None
        if known:
            known.sort(key=lambda i: cur[byid[i["id"]]][1] - cur[byid[i["id"]]][0])
            it = known[0]
        else:
            if fills() < 2 and need:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    done.clear()
                    continue
            break

        done.add(it["id"])
        r, n0, n1 = click1(it["x"], it["y"])
        if r and r != "TRASH":
            if byid.get(it["id"]) != r:
                byid[it["id"]] = r
                jsave(BYID, byid)
                learned += 1
            print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
        elif r == "TRASH":
            if byid.get(it["id"]):
                byid.pop(it["id"], None)
                jsave(BYID, byid)
    return "full", learned, best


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


def main(rounds=30):
    import collections
    byid = jload(BYID, {})
    hist = jload(LOG, {"rounds": [], "best": None})
    print("起始 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        res = play(byid)
        why = res[0]
        n = res[1] if len(res) > 1 else 0
        cur = nums()
        done_n = sum(1 for t, (a, b) in cur.items() if a >= b)
        near = sum(1 for t, (a, b) in cur.items() if 0 < b - a <= 1)
        print("  [%s] +%d → byid %d | %s | 完成%d单 差1的%d单 | %.0fs"
              % (why, n, len(byid), cur, done_n, near, time.time() - t0), flush=True)
        hist["rounds"].append({"r": r + 1, "why": why, "byid": len(byid),
                               "cur": {k: list(v) for k, v in cur.items()},
                               "done": done_n, "near": near})
        key = (done_n, near)
        if hist["best"] is None or list(key) > hist["best"]["key"]:
            hist["best"] = {"key": list(key), "cur": {k: list(v) for k, v in cur.items()}}
            print("  ★ 新最好: 完成%d单 差1的%d单 %s" % (done_n, near, cur), flush=True)
        jsave(LOG, hist)
        if why == "ALL-DONE":
            print("★★★ 全部订单完成！通关！", flush=True)
            return True
        if why == "no-level":
            print("  进不去关卡，停", flush=True)
            break
        restart()
    print("\n最终 byid %d：%s" % (len(byid), dict(collections.Counter(byid.values()))))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
