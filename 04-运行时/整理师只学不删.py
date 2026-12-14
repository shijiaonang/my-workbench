#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师只学不删.py —— 严格单调增长的标定（2026-12-10 定稿）

★★★ 铁律（第 85 轮教训）：
   · **只学不删**：命中才写入 aid→类型；占格/miss 一律不动已有映射
   · 每局结束立即落盘
   · 用视觉中心精确点击（不抖动，避免点到邻物）

★ 每局：清格 → 解锁 → 用 5-8 格探测未知物品 → 落盘 → 重开

用法：
   python 整理师只学不删.py 40
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
LOG = os.path.join(OUT, "learn_log.json")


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


def learn_round(a2t):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    if not I.ensure_level():
        return 0, 0, 0
    cd()
    unlock()
    cd()

    got = 0
    trash = 0
    miss = 0
    tried = set()
    for _ in range(50):
        if occ() >= cap() - 1:
            break
        _, _, its = cx().get_centers()
        unk = [i for i in its
               if i["onscreen"] and i["id"] not in tried
               and not a2t.get(i["aid"])
               and i["cy"] >= 262]        # 避开顶部 UI 条
        if not unk:
            break
        # 优先"面积大"的物品（更容易点中，数据更可靠）
        unk.sort(key=lambda i: -(i["bw"] * i["bh"]))
        it = unk[0]
        tried.add(it["id"])

        b = nums()
        n0 = occ()
        try:
            T.click(it["cx"], it["cy"])
        except Exception:
            break
        time.sleep(1.5)
        a = nums()
        n1 = occ()
        ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
        if len(ch) == 1:
            # ★ 只学不删
            a2t[it["aid"]] = ch[0]
            jsave(A2T, a2t)
            got += 1
            print("   ★ %s aid=%s → %s（a2t=%d）"
                  % (it["id"], it["aid"][-10:], ch[0], len(a2t)), flush=True)
        elif n1 > n0:
            trash += 1
        else:
            miss += 1
    return got, trash, miss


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


def main(rounds=40):
    import collections
    a2t = jload(A2T, {})
    hist = jload(LOG, [])
    print("起始 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        before = len(a2t)
        g, t, m = learn_round(a2t)
        after = len(a2t)
        hist.append({"r": r + 1, "got": g, "trash": t, "miss": m, "a2t": after})
        jsave(LOG, hist)
        print("=== 局 %d：学到%d 占格%d miss%d | a2t %d → %d ==="
              % (r + 1, g, t, m, before, after), flush=True)
        if after >= 55:
            print("★ a2t 已达 %d，覆盖率应该足够，可以冲关" % after, flush=True)
        restart()
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
