#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师稳测.py —— 干净、保守的探测（只加不删）（2026-12-10）

★★★ 设计原则（避免之前的反复丢数据）：
   · **只学不删**：命中就写入 aid→类型；miss/占格 一律不删已有映射
   · 抖动只用 5 点：居中 + 上下左右各 16px（已足够覆盖系统偏移）
   · 每局结束都落盘
   · 每局前彻底清弹窗

用法：
   python 整理师稳测.py 30
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
JIT = [(0, 0), (0, -16), (0, 16), (-16, 0), (16, 0),
       (-16, -16), (16, 16), (-16, 16), (16, -16)]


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


def try_click(x, y):
    """点一次，返回 ('hit',类型) / ('trash',None) / ('miss',None)"""
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.4)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "trash", None
    return "miss", None


def probe(a2t, stats):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, 0
    cd()
    unlock()
    cd()

    hits = trash = 0
    for _ in range(40):
        if occ() >= cap() - 1:
            break
        its = U.items(only_live=True)
        cands = [i for i in its if i["aid"] and not a2t.get(i["aid"])]
        if not cands:
            break
        # 优先试统计里"命中率最高"的位置（居中且 y 在画面中部）
        cands.sort(key=lambda i: (abs(i["y"] - 380), abs(i["x"] - 250)))
        it = cands[0]

        # ★★ 几何过滤：偏移点如果更靠近「别的物品」，说明会点到邻物，跳过
        all_its = U.items(only_live=True)
        def closer_to_other(px, py):
            best_id = None
            best_d = 1e9
            for o in all_its:
                d = (o["x"] - px) ** 2 + (o["y"] - py) ** 2
                if d < best_d:
                    best_d = d
                    best_id = o["id"]
            return best_id != it["id"]

        got = None
        for dx, dy in JIT:
            if occ() >= cap() - 1:
                break
            px, py = it["x"] + dx, it["y"] + dy
            if closer_to_other(px, py):
                continue          # 这个点会点到邻物，跳过
            k, t = try_click(px, py)
            if k == "hit":
                got = t
                break
            if k == "trash":
                break
        stats[it["aid"]] = stats.get(it["aid"], 0) + 1
        if got:
            a2t[it["aid"]] = got
            jsave(A2T, a2t)
            hits += 1
            print("   ★ %s aid=%s → %s（a2t=%d）"
                  % (it["id"], it["aid"][-10:], got, len(a2t)), flush=True)
        else:
            trash += 1
    return hits, trash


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
    stats = {}
    print("起始 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        print("=== 探测 %d（a2t=%d）===" % (r + 1, len(a2t)), flush=True)
        h, t = probe(a2t, stats)
        print("  命中%d 未中%d → a2t %d" % (h, t, len(a2t)), flush=True)
        restart()
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
