#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师打标合一.py —— 先打完前几单，等包包/洋装出现时再标定

★★★ 关键机制（第51/79轮验证）：
   每局开局前三个订单永远是 帽子 / 高跟鞋 / 衣架。
   包包 / 洋装 只在**完成订单后**才轮换出现。

   → 所以想标定 包包/洋装，必须先把手上的单打完！

★ 流程：
   1. 阶段A：用已知映射，把当前订单能收的全收（零误收）
   2. 差几个时用「装满」补
   3. 订单轮换出 包包/洋装 → 阶段B：用空位探测未知物品
   4. 一直打到格子满
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
FILL_X = [175, 255, 335]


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


def fill_by(t):
    import importlib
    T = importlib.import_module("整理师")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    i = ns.index(t)
    b = fills()
    T.click(FILL_X[i], 120)
    time.sleep(3)
    clear_dialogs()
    ok = fills() > b
    print("   [装满]%s %s" % (t, nums()), flush=True)
    return ok


def click1(it):
    import importlib
    T = importlib.import_module("整理师")
    cur = nums()
    n0 = occ()
    T.click(it["x"], it["y"])
    time.sleep(1.6)
    a = nums()
    n1 = occ()
    ch = [k for k in a if cur.get(k) and a[k][0] > cur[k][0]]
    if len(ch) == 1:
        return ch[0]
    if n1 > n0:
        return "TRASH"
    return None


def play_and_label(byid, max_steps=250, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, "no-level"
    clear_dialogs()
    ensure_cam()
    unlock()

    learned = 0
    done = set()

    for _ in range(max_steps):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return learned, "ALL-DONE"
        if I.state() != "level":
            return learned, "left"
        if occ() >= cap() - 1:
            break

        its = U.items(only_live=False)
        # 优先：已知映射中属于当前订单的
        known = [i for i in its if byid.get(i["id"]) in need and i["id"] not in done]
        if known:
            known.sort(key=lambda i: cur[byid[i["id"]]][1] - cur[byid[i["id"]]][0])
            it = known[0]
            done.add(it["id"])
            r = click1(it)
            if r and r != "TRASH":
                if byid.get(it["id"]) != r:
                    byid[it["id"]] = r
                    jsave(BYID, byid)
                learned += 1
                if verbose:
                    print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
            elif r == "TRASH":
                byid.pop(it["id"], None)
                jsave(BYID, byid)
            continue

        # 没有已知可用：若当前订单含 包包/洋装，探测未知
        if any(t in need for t in ("包包", "洋装")):
            unk = [i for i in its if not byid.get(i["id"]) and i["id"] not in done]
            if unk:
                it = unk[0]
                done.add(it["id"])
                r = click1(it)
                if r and r != "TRASH":
                    byid[it["id"]] = r
                    jsave(BYID, byid)
                    learned += 1
                    print("   ★新 %s→%s %s" % (it["id"], r, nums()), flush=True)
                continue

        # 否则用装满补最缺的
        if fills() < 2 and need:
            t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
            b = fills()
            fill_by(t)
            if fills() == b:      # 装满没生效（已达上限/弹窗未处理）
                break
            done.clear()
            continue
        break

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
    import collections
    byid = jload(BYID, {})
    print("起始 %d 个：%s" % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        n, why = play_and_label(byid)
        print("  +%d → %d  %s  %s" % (n, len(byid), why, nums()), flush=True)
        if why == "no-level":
            break
        restart()
    print("\n最终 %d 个：%s" % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
