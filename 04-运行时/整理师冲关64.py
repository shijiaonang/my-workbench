#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师冲关64.py —— 分工策略：能收的手收，收不了的用「装满」（2026-12-10 第64轮）

★★★ 关键策略转变（本轮想清楚的）：
   本关 5 个订单，但**「装满」有 2 次**，且「装满」对任何订单都有效！
   → 包包 / 洋装 这两个我坐标最少的，**根本不需要坐标 —— 直接装满**。

   分工：
   ┌─────────────┬──────────────────────────┐
   │ 帽子/高跟鞋/衣架 │ 手动收（坐标已覆盖大半）      │
   │ 包包/洋装       │ 一出现就装满（0 坐标需求）    │
   └─────────────┴──────────────────────────┘

   → 2 次装满负责 2 个难单，手动负责其余 ~3 单。
   → 这是唯一能在 6-8 格内完成的路径。

★ 每次点击都用 num 精确验证（第59轮验证），误收 0 就删掉错误映射。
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
RECTS = os.path.join(OUT, "rects.json")
FILL_X = [175, 255, 335]
HARD = ("包包", "洋装")     # 优先用装满解决的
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


def fill_by_name(t):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    i = ns.index(t)
    b = fills()
    print("   [★装满] %s (box%d)  fills=%d" % (t, i, b), flush=True)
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
    print("   fills %d→%d  订单 %s" % (b, fills(), nums()), flush=True)
    return fills() > b


def rect_table(byid):
    R = jload(RECTS, [])
    votes = collections.defaultdict(collections.Counter)
    for it in R:
        t = byid.get(it["id"])
        if t and it.get("rect"):
            votes[tuple(it["rect"])][t] += 1
    return {r: c.most_common(1)[0][0] for r, c in votes.items()}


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

    for step in range(150):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE"

        # ★ 优先：出现 包包/洋装 → 立刻装满（不用坐标）
        hardv = [t for t in need if t in HARD]
        if hardv and fills() < 2:
            fill_by_name(hardv[0])
            continue

        if occ() >= cap() - 1:
            break

        rt = rect_table(byid)
        R = jload(RECTS, [])
        cand = []
        for it in R:
            iid = it["id"]
            if iid in done:
                continue
            t = byid.get(iid)
            pri = 0
            if not t:
                t = rt.get(tuple(it["rect"])) if it.get("rect") else None
                pri = 1
            if t in need:
                cand.append((pri, iid, t, it))
        if not cand:
            break
        cand.sort(key=lambda x: (x[0], x[1]))
        _, iid, pred, it = cand[0]
        done.add(iid)

        for dx, dy in JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["cx"] + dx, it["cy"] + dy)
            if k == "hit":
                hits += 1
                if byid.get(iid) != nm:
                    byid[iid] = nm
                    jsave(BYID, byid)
                print("   OK %-11s→%-5s 格%d→%d %s"
                      % (iid, nm, n0, n1, nums()), flush=True)
                break
            if k == "trash":
                trash += 1
                if byid.get(iid):
                    byid.pop(iid)
                    jsave(BYID, byid)
                    print("   X  %-11s 删错映射" % iid, flush=True)
                break
            if k == "reset":
                return "reset"

    # 格子将满：用装满补最缺的
    cur = nums()
    need = [t for t, (a, b) in cur.items() if a < b]
    if fills() < 2 and need:
        for t in sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True):
            fill_by_name(t)
            break

    print("   h/t=%d/%d  %s" % (hits, trash, nums()), flush=True)
    return "ok"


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


def main(rounds=6):
    byid = jload(BYID, {})
    print("起始 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        res = play(byid)
        cur = nums()
        print("  →%s  %s  byid=%d" % (res, cur, len(byid)), flush=True)
        if res == "ALL-DONE":
            print("★★★ 全部订单完成！", flush=True)
            return
        if res == "no-level":
            break
        restart()
    print("\n最终 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6)
