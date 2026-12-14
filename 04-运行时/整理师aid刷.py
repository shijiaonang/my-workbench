#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师aid刷.py —— 用 assetId 作为稳定键（2026-12-10 关键修正版）

★★★★ 核心真相（第 82 轮最终确认）：
   · `item_XXXX` 编号：**跨 reload 会重新分配**（所以按 id 存的映射老是失效）
   · `assetId`（如 yx_984bfd78900fdd24e6f341c7）：**跨 reload 完全稳定**（38/38 相同）

   → 必须按 **assetId** 存映射！这是唯一稳定的键。

★ 数据：data/aid_type.json   { aid: 类型 }
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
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


def play(a2t):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", 0, {}
    cd()
    unlock()

    learned = 0
    done = set()
    for _ in range(300):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", learned, cur
        if I.state() != "level":
            return "left", learned, cur
        if occ() >= cap() - 1:
            return "full", learned, cur

        its = U.items(only_live=True)
        known = [i for i in its if a2t.get(i["aid"]) in need and i["id"] not in done]

        it = None
        if known:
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
            if a2t.get(it["aid"]) != r:
                a2t[it["aid"]] = r
                jsave(A2T, a2t)
                learned += 1
            print("   OK %s aid=%s →%s %s"
                  % (it["id"], it["aid"][-10:], r, nums()), flush=True)
        elif r == "TRASH":
            if a2t.get(it["aid"]):
                a2t.pop(it["aid"], None)
                jsave(A2T, a2t)
    return "end", learned, cur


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
    a2t = jload(A2T, {})
    print("起始 aid→类型 %d 条：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    best = None
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, n, cur = play(a2t)
        done_n = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
        near = sum(1 for t, (a, b) in cur.items() if 0 < b - a <= 1) if cur else 0
        print("  [%s] +%d → a2t %d | %s | 完成%d 差1的%d"
              % (why, n, len(a2t), cur, done_n, near), flush=True)
        key = (done_n, near)
        if best is None or key > best[0]:
            best = (key, cur)
            print("  ★ 新最好 %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
        if why == "no-level":
            break
        restart()
    print("\n最终 a2t %d：%s" % (len(a2t), dict(collections.Counter(a2t.values()))))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
