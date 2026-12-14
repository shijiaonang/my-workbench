#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师组标65.py —— 按 rect 组学习，一次点击标一整组（2026-12-10 第65轮）

★★★ 效率飞跃：
   以前：点一次只能标 1 个 item。
   现在：按 rect 分组，点一次代表 → num 验证 → **整组全部标注**！
        （有的组 3-4 个 item，等于效率 ×3）

★ 验证（本轮实测）：
   (322,445) → 高跟鞋 格2→2
   (127,513) → 高跟鞋 格2→2
   → 看图判读 + num 验证，零误收。

★ 流程：
   每局：遍历未学 rect 组 → 点代表 → 命中则整组写入 byid → 格子满则重开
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


def groups_of(rects, byid):
    g = collections.OrderedDict()
    for it in rects:
        r = tuple(it.get("rect") or ())
        if not r:
            continue
        g.setdefault(r, []).append(it)
    return g


def one_game(byid, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, "no-level"
    clear_dialogs()
    ensure_camera()

    rects = jload(RECTS, [])
    live = {i["id"]: i for i in U.items(only_live=False)}
    gs = groups_of(rects, byid)

    learned_items = 0
    learned_groups = 0
    for r, items in gs.items():
        if any(byid.get(i["id"]) for i in items):
            continue
        if occ() >= cap() - 1:
            break
        # 选在场的代表
        rep = None
        for it in items:
            p = live.get(it["id"])
            if p:
                rep = (it["id"], p["x"], p["y"])
                break
        if not rep:
            continue
        iid, cx, cy = rep
        if cx <= 20 or cy <= 100:
            continue

        for dx, dy in JIT:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(cx + dx, cy + dy)
            if k == "hit" and nm:
                for it in items:
                    byid[it["id"]] = nm
                jsave(BYID, byid)
                learned_items += len(items)
                learned_groups += 1
                tag = "★★" if nm in ("包包", "洋装") else "★"
                print("   %s组 #%s %-11s→%-5s 标了%d个  (总%d/%d)"
                      % (tag, ",".join(i[-4:] for i in [it["id"] for it in items][:1]),
                         iid, nm, len(items), len(byid), len(rects)), flush=True)
                break
            if k == "trash":
                if verbose:
                    print("   -  组 %s 占格（不属于当前订单）" % iid, flush=True)
                break
            if k == "reset":
                return learned_items, "reset"
    return learned_items, "ok"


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
    byid = jload(BYID, {})
    print("起始 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        n, why = one_game(byid)
        print("  +%d 个 item  →  byid %d  %s" % (n, len(byid), why), flush=True)
        if why == "no-level":
            break
        restart()
    print("\n最终 byid %d：%s"
          % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 10)
