#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师分拣.py —— 利用「暂存格分拣」机制的终极打法（2026-12-10）

★★★★★ 第 91 轮发现的**核心玩法**（90 轮一直没发现）：

   暂存格不是惩罚！它是**分拣池**。
   · 收物品时不看类型，全丢进暂存格
   · 然后**点订单盒** → 该订单需要的那类物品被**批量吸走并计数**
   · 暂存格里不需要的会被清掉

   实测：
   ```
   点(140,155) 订单盒 → 帽子 2/6 → 4/6
   点(250,155) 订单盒 → 帽子 4/6 → 6/6 ✔ 完成
   点(140,175) 订单盒 → 衣架 0/6 → 2/6
   ...
   点(250,155) 订单盒 → 暂存格 4 → 0（全清空）
   ```

   **这完全不需要知道每个物品是什么类型！**

★ 打法：
   1. 疯狂收物品（不管类型，全进暂存格）
   2. 暂存格快满 → 轮流点订单盒，把需要的吸走
   3. 循环直到三单全完成

用法：
   python 整理师分拣.py 15
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BEST = os.path.join(OUT, "best.json")

# 订单盒视觉中心（basket anchor=[0,1]，中心 = sx + w*0.6667/2, sy + h*0.6667/2）
BOX_X = [127, 250, 373]
BOX_Y = 135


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
    try:
        return U.occ(U.snap())
    except Exception:
        return -1


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def cd(mt=14):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "menu":
            return I.goto_level()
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


def sort_out():
    """★ 轮流点订单盒，把暂存格里需要的吸走"""
    import importlib
    T = importlib.import_module("整理师")
    before = nums()
    n0 = occ()
    for bx in BOX_X:
        for _ in range(2):
            T.click(bx, BOX_Y)
            time.sleep(1.1)
    a = nums()
    n1 = occ()
    gained = sum(max(0, a.get(k, (0, 0))[0] - before.get(k, (0, 0))[0]) for k in a)
    return gained, n0, n1


def collect_one():
    """收一个物品（不看类型）"""
    import importlib
    T = importlib.import_module("整理师")
    _, _, its = cx().get_centers()
    b = nums()
    n0 = occ()
    for i in its:
        if not i["onscreen"] or i["cy"] < 262:
            continue
        try:
            T.click(i["cx"], i["cy"])
        except Exception:
            continue
        time.sleep(1.25)
        a = nums()
        n1 = occ()
        ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
        if ch:
            print("  收 %s → 直接进 %s" % (i["id"], ch[0]), flush=True)
            return "direct", ch[0]
        if n1 > n0:
            print("  收 %s → 暂存格 %d→%d" % (i["id"], n0, n1), flush=True)
            return "buffer", None
    return None, None


def play():
    import importlib
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}
    if not cd():
        return "no-level", {}
    unlock()
    cd()

    for _ in range(400):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", cur
        if I.state() != "level":
            return "left", cur

        # 暂存格快满 → 先分拣
        if occ() >= cap() - 1:
            g, n0, n1 = sort_out()
            print("  [分拣] 订单+%d 占格%d→%d %s" % (g, n0, n1, nums()), flush=True)
            if g == 0 and n1 >= n0:
                # 分拣无效果 → 用装满
                if fills() < 2 and need:
                    t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                    ns = list(ro().progress().keys())
                    if t in ns:
                        T = importlib.import_module("整理师")
                        T.click(175 + 80 * ns.index(t), 120)
                        time.sleep(3)
                        cd()
                        print("  [装满]%s" % t, flush=True)
                        continue
                return "full", cur
            continue

        r, t = collect_one()
        if r is None:
            g, n0, n1 = sort_out()
            print("  [分拣] 订单+%d 占格%d→%d %s" % (g, n0, n1, nums()), flush=True)
            if g == 0 and n1 >= n0:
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


def main(rounds=15):
    best = jload(BEST, None)
    print("★ 分拣打法启动", flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, cur = play()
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
    print("最好: %s" % (best,))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 15)
