#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师滚动打.py —— 支持滚动到屏外物品再点击（2026-12-10 关键版本）

★★★ 解决了 80 轮最大的技术障碍：
   之前 `items()` 用 `0<=x<=500 and 90<=y<=625` 过滤，
   **把滚动到屏幕外的 20-30 个物品全丢弃了**，
   导致我一直在"不完整的场景"里打。

   现在：先读全部物品 → 目标在屏外就滚动过去 → 再点。

★ 滚动策略：
   ScrollPane 容器 pos 会随鼠标拖动改变（拖右=容器 x 增大=内容右移）。
   用 items_screen() 的实时屏幕坐标判断是否在屏内，
   不在就按差值拖动。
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


def vp():
    import importlib
    return importlib.import_module("整理师视口")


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


def bring_onscreen(target_id, max_try=4):
    """把指定物品滚动到屏幕中部，返回屏幕坐标或 None"""
    V = vp()
    for _ in range(max_try):
        visW, visH, its = V.items_screen()
        it = next((i for i in its if i["id"] == target_id), None)
        if it is None:
            return None
        if 60 <= it["x"] <= 440 and 160 <= it["y"] <= 560:
            return it
        dx = 0
        dy = 0
        if it["x"] < 60:
            dx = min(240, 250 - it["x"])
        elif it["x"] > 440:
            dx = max(-240, 250 - it["x"])
        if it["y"] < 160:
            dy = min(240, 350 - it["y"])
        elif it["y"] > 560:
            dy = max(-240, 350 - it["y"])
        if abs(dx) < 12 and abs(dy) < 12:
            return it if it["onscreen"] else None
        V.drag_by(dx, dy)
        time.sleep(0.55)
    visW, visH, its = V.items_screen()
    it = next((i for i in its if i["id"] == target_id), None)
    return it if it and it["onscreen"] else None


def click_target(target_id):
    """滚动到目标后点击，返回命中类型 / 'TRASH' / None"""
    import importlib
    T = importlib.import_module("整理师")
    it = bring_onscreen(target_id)
    if not it:
        return None, "offscreen"
    cur = nums()
    n0 = occ()
    T.click(it["x"], it["y"])
    time.sleep(1.6)
    a = nums()
    n1 = occ()
    ch = [k for k in a if cur.get(k) and a[k][0] > cur[k][0]]
    if len(ch) == 1:
        return ch[0], "hit"
    if n1 > n0:
        return "TRASH", "trash"
    return None, "miss"


def play(byid, verbose=True, max_steps=300):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", 0
    clear_dialogs()
    ensure_cam()
    unlock()

    learned = 0
    done = set()

    for _ in range(max_steps):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", learned
        if I.state() != "level":
            return "left", learned
        if occ() >= cap() - 1:
            return "full", learned

        its = U.items(only_live=False, onscreen=False)
        known = [i for i in its if byid.get(i["id"]) in need and i["id"] not in done]
        unk = [i for i in its if not byid.get(i["id"]) and i["id"] not in done]

        if known:
            known.sort(key=lambda i: cur[byid[i["id"]]][1] - cur[byid[i["id"]]][0])
            it = known[0]
        elif any(t in need for t in ("包包", "洋装")) and unk:
            it = unk[0]
        else:
            # 差几个用装满
            if fills() < 2 and need:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
                ns = list(ro().progress().keys())
                if t in ns:
                    i = ns.index(t)
                    b = fills()
                    import importlib as _i
                    T = _i.import_module("整理师")
                    T.click(FILL_X[i], 120)
                    time.sleep(3)
                    clear_dialogs()
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    if fills() == b:
                        return "fill-exhausted", learned
                    done.clear()
                    continue
            return "nothing", learned

        done.add(it["id"])
        r, why = click_target(it["id"])
        if r and r != "TRASH":
            if byid.get(it["id"]) != r:
                byid[it["id"]] = r
                jsave(BYID, byid)
                learned += 1
            if verbose:
                print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
        elif r == "TRASH":
            if byid.get(it["id"]):
                byid.pop(it["id"], None)
                jsave(BYID, byid)
    return "maxsteps", learned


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
    print("起始 %d：%s" % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, n = play(byid)
        print("  +%d → %d  [%s]  %s 占格%d/%d"
              % (n, len(byid), why, nums(), occ(), cap()), flush=True)
        if why == "no-level":
            break
        restart()
    print("\n最终 %d：%s" % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
