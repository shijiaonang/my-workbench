#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师正解法.py —— 视觉中心精确点击 + 边打边学（2026-12-10 定型）

★★★★★ 关键认知（第 84 轮确认）：
   item 的子节点 Image 的 anchorPoint = [0,1]
   → node 位置是精灵**左上角**，不是中心
   → 必须用 (0.5-ax)*w, (0.5-ay)*h 算视觉中心

★ 打法：
   1. 视觉中心**直点**（不抖动）—— 准，且不会点到邻物
   2. 只点"aid 已知属于当前订单"的物品
   3. 命中 → 记录/纠正 aid→类型
   4. 直点占格 → 说明 aid 标错了，删掉
   5. 无已知可用 → 用装满；再无 → 从最小的 loss 里挑

用法：
   python 整理师正解法.py 15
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


def click_center(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.5)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def one_game(a2t):
    """打一局：视觉中心直点"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}
    cd()
    unlock()
    cd()

    tried = set()
    for _ in range(200):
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
                    tried.clear()
                    continue
            return "full", cur

        _, _, its = cx().get_centers()
        cands = [i for i in its
                 if i["onscreen"] and a2t.get(i["aid"]) in need
                 and i["id"] not in tried]
        if not cands:
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    continue
            return "nothing", cur

        cands.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
        it = cands[0]
        tried.add(it["id"])
        # ★ 点击前立即刷新坐标（收一件后场景会微移）
        _, _, fresh = cx().get_centers()
        f = next((x for x in fresh if x["id"] == it["id"] and x["onscreen"]), None)
        if f is None:
            continue
        it = f
        k, t = click_center(it["cx"], it["cy"])
        if k == "hit":
            if a2t.get(it["aid"]) != t:
                a2t[it["aid"]] = t
                jsave(A2T, a2t)
            print("   OK %s→%s %s" % (it["id"], t, nums()), flush=True)
        elif k == "trash":
            # 占格：不动已有映射（可能只是这一局位置被别的物品挡住）
            print("   X  %s 占格" % it["id"], flush=True)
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


def main(rounds=15):
    import collections
    a2t = jload(A2T, {})
    best = jload(BEST, None)
    print("a2t %d：%s" % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, cur = one_game(a2t)
        done = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
        near = sum(1 for t, (a, b) in cur.items() if 0 < b - a <= 1) if cur else 0
        print("  [%s] %s | 完成%d 差1的%d | 占格%d/%d | %.0fs"
              % (why, cur, done, near, occ(), cap(), time.time() - t0), flush=True)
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
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 15)
