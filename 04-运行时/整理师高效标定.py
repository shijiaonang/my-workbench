#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师高效标定.py —— 优先学高频 aid（一学覆盖多个位置）（2026-12-10）

★★★★ 关键优化：
   场景 61 个 item，只有 48 种 assetId，但少数 aid 重复出现 4 次！
   → 优先学「出现次数最多」的 aid，学一次等于覆盖 4 个位置
   → 效率 ×4

★ 只学不删（第 85 轮教训）

用法：
   python 整理师高效标定.py 40
"""
import sys
import os
import json
import time
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")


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


def round_learn(a2t):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    if not I.ensure_level():
        return 0, 0, 0
    cd()
    unlock()
    cd()

    got = trash = miss = 0
    tried = set()

    for _ in range(40):
        if occ() >= cap() - 1:
            break
        _, _, its = cx().get_centers()
        # 统计未知 aid 的出现次数
        cnt = collections.Counter(i["aid"] for i in its
                                  if i["aid"] and not a2t.get(i["aid"])
                                  and i["onscreen"] and i["cy"] >= 262)
        if not cnt:
            break
        # 优先"出现次数多 × 面积大"的
        def score(i):
            if i["aid"] not in cnt or i["id"] in tried:
                return -1
            return cnt[i["aid"]] * 1000 + i["bw"] * i["bh"]
        cands = sorted([i for i in its
                        if i["onscreen"] and i["cy"] >= 262
                        and i["aid"] and not a2t.get(i["aid"])
                        and i["id"] not in tried],
                       key=lambda i: -score(i))
        if not cands:
            break
        it = cands[0]
        tried.add(it["id"])

        cur = nums()
        n0 = occ()
        try:
            T.click(it["cx"], it["cy"])
        except Exception:
            break
        time.sleep(1.5)
        a = nums()
        n1 = occ()
        ch = [k for k in a if cur.get(k) and a[k][0] > cur[k][0]]
        if len(ch) == 1:
            a2t[it["aid"]] = ch[0]
            jsave(A2T, a2t)
            got += 1
            n_pos = sum(1 for x in its if x["aid"] == it["aid"])
            print("   ★ %s aid=%s(x%d 位置) → %s（a2t=%d）"
                  % (it["id"], it["aid"][-10:], n_pos, ch[0], len(a2t)), flush=True)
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
    a2t = jload(A2T, {})
    print("起始 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        before = len(a2t)
        g, t, m = round_learn(a2t)
        print("=== 局 %d：学到%d 占格%d miss%d | a2t %d → %d ==="
              % (r + 1, g, t, m, before, len(a2t)), flush=True)
        restart()
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
