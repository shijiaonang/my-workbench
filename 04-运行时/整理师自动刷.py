#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师自动刷.py —— 长时间自动刷（2026-12-10 修正版）

★ 每局流程：
   1. 清格 → 解锁第3盒 + 扩格
   2. 阶段A：用已知映射收（零误收），差几个用「装满」
   3. 阶段B：若订单含 包包/洋装，用空位探测未知物品
   4. 格子满 → 重开下一局

★ 所有数据落到 data/amap_by_id.json，跨局累积。

用法：
   python 整理师自动刷.py 20     # 刷 20 局
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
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


def cd(mt=8):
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
    try:
        T.click(x, y)
    except Exception:
        return "ERR", n0, n0
    time.sleep(1.55)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return ch[0], n0, n1
    if n1 > n0:
        return "TRASH", n0, n1
    return None, n0, n1


def play(byid, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", 0
    cd()
    unlock()

    hits = trash = learned = 0
    done = set()

    for _ in range(260):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", learned
        if I.state() != "level":
            return "left", learned
        if occ() >= cap() - 1:
            break

        its = U.items(only_live=True)
        known = [i for i in its if byid.get(i["id"]) in need and i["id"] not in done]
        unk = [i for i in its if not byid.get(i["id"]) and i["id"] not in done]

        it = None
        if known:
            known.sort(key=lambda i: cur[byid[i["id"]]][1] - cur[byid[i["id"]]][0])
            it = known[0]
        elif any(t in need for t in ("包包", "洋装")) and unk:
            it = unk[0]

        if it is None:
            if fills() < 2 and need:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    done.clear()
                    continue
                return "fill-x", learned
            return "nothing", learned

        done.add(it["id"])
        r, n0, n1 = click1(it["x"], it["y"])
        if r == "ERR":
            return "err", learned
        if r and r != "TRASH":
            hits += 1
            if byid.get(it["id"]) != r:
                byid[it["id"]] = r
                jsave(BYID, byid)
                learned += 1
            if verbose:
                print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
        elif r == "TRASH":
            trash += 1
            if byid.get(it["id"]):
                byid.pop(it["id"], None)
                jsave(BYID, byid)
    return "full", learned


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


def main(rounds=20):
    import collections
    byid = jload(BYID, {})
    print("起始 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    best = None
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, n = play(byid)
        cur = nums()
        print("  [%s] +%d → byid %d | %s | 占格%d/%d fills=%d"
              % (why, n, len(byid), cur, occ(), cap(), fills()), flush=True)
        # 记录最好局面
        done_n = sum(1 for t, (a, b) in cur.items() if a >= b)
        near = sum(1 for t, (a, b) in cur.items() if b - a <= 1)
        score = (done_n, near)
        if best is None or score > best[0]:
            best = (score, dict(cur))
            print("  ★ 新最好: %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 全部订单完成！", flush=True)
            return True
        if why == "no-level":
            break
        restart()
    print("\n最终 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))))
    print("最好局面: %s" % (best,))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
