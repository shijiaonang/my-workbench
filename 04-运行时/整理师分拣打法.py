#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师分拣打法.py —— 基于「暂存格=分拣池」的终极打法（2026-12-10 定稿）

★★★★★ 核心机制（第 91 轮发现，之前 90 轮一直误解）：

   暂存格不是惩罚，是**分拣池**！
   · 收物品时不管类型 → 全进暂存格
   · 点订单盒 → 该订单需要的那类被**批量吸走并计数**
   · 不需要的自动清掉

   实测：
   ```
   收3个 → 帽子1/6，暂存格2
   点盒1 → 帽子 1/6 → 3/6   （暂存格里的帽子被吸走2个）
   点盒2 → 帽子 3/6 → 4/6 → 完成，轮换成新订单
   ```

★ 打法：
   1. 疯狂收物品（不看类型）
   2. 暂存格快满 → 点3个订单盒分拣
   3. 循环

★ 坐标（视觉中心，已验证）：
   订单盒：(127,135) (250,135) (373,135)
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BEST = os.path.join(OUT, "best.json")
BOXES = [(127, 135), (250, 135), (373, 135)]
FILL_X = [175, 255, 335]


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
    """回关卡；处理所有弹窗"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "menu":
            if I.goto_level():
                return True
            continue
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
            continue
        if st == "dialog":
            T.click(250, 432)
            time.sleep(6)
            continue
        # 未知弹窗：试各种关闭位置
        T.click(250, 570)
        time.sleep(3)
        T.click(250, 432)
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


def sort_out(verbose=True):
    """★ 点3个订单盒，把暂存格里需要的吸走"""
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    for bx, by in BOXES:
        T.click(bx, by)
        time.sleep(1.4)
    a = nums()
    n1 = occ()
    gained = 0
    for k in a:
        if k in b:
            gained += max(0, a[k][0] - b[k][0])
    newbox = set(a) - set(b)
    if verbose and (gained or n1 != n0):
        print("  [分拣] 订单+%d 占格%d→%d %s"
              % (gained, n0, n1, a), flush=True)
    return gained, n0, n1, newbox


def collect(verbose=True):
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
        time.sleep(1.3)
        a = nums()
        n1 = occ()
        ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
        if ch:
            if verbose:
                print("  收 %s → 直接进 %s" % (i["id"], ch[0]), flush=True)
            return "direct"
        if n1 > n0:
            if verbose:
                print("  收 %s → 暂存格 %d→%d" % (i["id"], n0, n1), flush=True)
            return "buffer"
    return None


def play():
    import importlib
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}
    if not cd():
        return "no-level", {}
    unlock()
    cd()

    stall = 0
    for _ in range(600):
        if I.state() != "level":
            return "left", nums()
        cur = nums()
        if not cur:
            return "noorder", {}

        # 暂存格快满 → 分拣
        if occ() >= cap() - 1:
            g, n0, n1, nb = sort_out()
            if g == 0 and n1 >= n0:
                if fills() < 2:
                    need = [t for t, (a, b) in cur.items() if a < b]
                    if need:
                        t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                        ns = list(ro().progress().keys())
                        if t in ns:
                            T = importlib.import_module("整理师")
                            T.click(FILL_X[ns.index(t)], 120)
                            time.sleep(3)
                            cd()
                            print("  [装满]%s" % t, flush=True)
                            continue
                return "full", cur
            continue

        r = collect()
        if r is None:
            g, n0, n1, nb = sort_out()
            if g == 0 and n1 >= n0:
                stall += 1
                if stall >= 3:
                    return "nothing", cur
            else:
                stall = 0
        else:
            stall = 0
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


def score(cur):
    if not cur:
        return [0, 0, 0]
    done = sum(1 for t, (a, b) in cur.items() if a >= b)
    total = sum(a for a, b in cur.values())
    return [total, done]


def main(rounds=10):
    best = jload(BEST, None)
    print("★ 分拣打法（暂存格=分拣池）", flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, cur = play()
        k = score(cur)
        print("  [%s] %s | 进度%d件 完成%d单 | 占格%d/%d | %.0fs"
              % (why, cur, k[0], k[1], occ(), cap(), time.time() - t0), flush=True)
        if best is None or k > best.get("key", [-1, -1]):
            best = {"key": k, "cur": {t: list(v) for t, v in (cur or {}).items()}}
            jsave(BEST, best)
            print("  ★ 新最好 %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
        if why in ("no-level", "noorder"):
            print("  无法继续:", why, flush=True)
            break
        restart()
    print("\n最好: %s" % (best,))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
