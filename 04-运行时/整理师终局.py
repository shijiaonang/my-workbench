#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师终局.py —— 用「视觉中心」精确点击的完整打法（2026-12-10 定稿）

★★★★★ 根因已定位：
   item 子节点 Image 的 anchorPoint = [0, 1]
   → node 位置 = 精灵**左上角**，不是中心
   → 之前直接点 node 位置 = 点在物品左上角外侧 → miss
   → 现在用 anchor+size 算出**视觉中心**，直接点就中

   实测：不抖动直接点视觉中心，3/5 命中（之前 0/5）。

★ 坐标公式：
   dx = (0.5 - ax) * w      # 节点局部坐标
   dy = (0.5 - ay) * h
   cx = sx + dx
   cy = 629 - (sy + dy)

★ 打法：
   ① 视觉中心直点（快、准）
   ② miss 才小范围抖动（±16 四方向）
   ③ 命中即写入 aid→类型
   ④ 只学不删（除非原点直点就占格）
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
BEST = os.path.join(OUT, "best.json")
FILL = [175, 255, 335]
JIT = [(0, -16), (0, 16), (-16, 0), (16, 0)]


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
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def cd(mt=12):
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
        if st == "dialog":
            T.click(250, 432)
            time.sleep(6)
            continue
        T.click(250, 432)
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


def try_click(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.45)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def grab(a2t, need, exclude, limit=6):
    """用视觉中心点一批已知目标，返回命中数"""
    U = ud()
    _, _, its = cx().get_centers()
    cands = [i for i in its if i["onscreen"]
             and a2t.get(i["aid"]) in need and i["id"] not in exclude]
    if not cands:
        return 0
    cands.sort(key=lambda i: need.index(a2t[i["aid"]]))
    hits = 0
    for it in cands[:limit]:
        if occ() >= cap() - 1:
            break
        k, t = try_click(it["cx"], it["cy"])
        if k == "hit":
            hits += 1
            exclude.add(it["id"])
            if a2t.get(it["aid"]) != t:
                a2t[it["aid"]] = t
                jsave(A2T, a2t)
            print("   OK %s→%s %s" % (it["id"], t, nums()), flush=True)
            continue
        # miss → 小抖动
        got = None
        for dx, dy in JIT:
            if occ() >= cap() - 1:
                break
            k2, t2 = try_click(it["cx"] + dx, it["cy"] + dy)
            if k2 == "hit":
                got = t2
                break
            if k2 == "trash":
                break
        exclude.add(it["id"])
        if got:
            hits += 1
            if a2t.get(it["aid"]) != got:
                a2t[it["aid"]] = got
                jsave(A2T, a2t)
            print("   OK(抖动) %s→%s %s" % (it["id"], got, nums()), flush=True)
    return hits


def play(a2t, verbose=True):
    import importlib
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}
    cd()
    unlock()
    cd()

    exclude = set()
    for _ in range(120):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", cur
        if I.state() != "level":
            return "left", cur
        if occ() >= cap() - 1:
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    exclude.clear()
                    continue
            return "full", cur

        n = grab(a2t, need, exclude)
        if n == 0:
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    exclude.clear()
                    continue
            return "nothing", cur
    return "end", nums()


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
    a2t = jload(A2T, {})
    best = jload(BEST, None)
    print("a2t %d：%s" % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, cur = play(a2t)
        done = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
        near = sum(1 for t, (a, b) in cur.items() if 0 < b - a <= 1) if cur else 0
        print("  [%s] %s | 完成%d 差1的%d | 占格%d/%d fills=%d | %.0fs"
              % (why, cur, done, near, occ(), cap(), fills(),
                 time.time() - t0), flush=True)
        key = [done, near]
        if best is None or key > best.get("key", [-1, -1]):
            best = {"key": key, "cur": {k: list(v) for k, v in cur.items()}}
            jsave(BEST, best)
            print("  ★ 新最好 %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
        if why == "no-level":
            break
        restart()
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))
    print("最好: %s" % (best,))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
