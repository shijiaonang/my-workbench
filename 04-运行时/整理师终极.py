#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师终极.py —— 整合 7 处 bug 修正的完整打法（2026-12-10 定稿）

★★★ 已修正的 7 处：
   ① snap() CDP 直连（不读工作台缓存）
   ② items() 支持屏外
   ③ ScrollPane 滚动
   ④ assetId 作为稳定键
   ⑤ 状态判定顶栏优先
   ⑥ 点击抖动 ±24px（坐标有 ±16px 系统偏移）
   ⑦ 体力弹窗 (250,432)

★ 每局流程：
   1. 清格 → 解锁第3盒 → 扩格 → 清弹窗
   2. 阶段A：已知映射，带抖动点击（命中率高）
   3. 差几个 → 装满
   4. 阶段B：订单含包包/洋装时，探测未知物品
   5. 格子满 → 重开

用法：
   python 整理师终极.py 20
"""
import sys
import os
import json
import time
import itertools

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
BEST = os.path.join(OUT, "best.json")
FILL = [175, 255, 335]

# 抖动半径：0 先试（快），再 ±16（系统偏移），再 ±8/±24 兜底
JIT = [(0, 0),
       (0, -16), (0, 16), (-16, 0), (16, 0),
       (-16, -16), (16, -16), (-16, 16), (16, 16),
       (0, -8), (0, 8), (-8, 0), (8, 0),
       (0, -24), (0, 24), (-24, 0), (24, 0)]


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
    """清理所有弹窗（含体力），直到回到关卡"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "fail":
            T.click(340, 463)      # 重新开始
            time.sleep(4.5)
            continue
        if st == "dialog":
            T.click(250, 432)      # 一键获得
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


def click_hit(x, y, max_r=24):
    """带抖动点击，返回 (结果, 是否命中)"""
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return None, False
    time.sleep(1.4)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return ch[0], True
    if n1 > n0:
        return "TRASH", False
    return None, False


def scan_click(x, y, known_type=None):
    """抖动扫描：返回 (类型/TRASH/None, 是否命中)
    ★ 关键：只有 (0,0) 直接点占格才说明映射错了；
      抖动点占格可能点到相邻物品，不能据此删映射。"""
    for idx, (dx, dy) in enumerate(JIT):
        if occ() >= cap() - 1:
            return "FULL", False
        r, hit = click_hit(x + dx, y + dy)
        if r == "TRASH":
            # 只有原点占格才算映射错
            if idx == 0 and known_type:
                return "TRASH_ORIGIN", False
            continue
        if r:
            return r, hit
    return None, False


def play(a2t, best, verbose=True):
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", 0, {}
    cd()
    unlock()

    learned = 0
    done = set()
    for _ in range(150):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", learned, cur
        if I.state() != "level":
            return "left", learned, cur
        if occ() >= cap() - 1:
            # 先尝试用装满续命
            if fills() < 2 and need:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    done.clear()
                    continue
            return "full", learned, cur

        its = U.items(only_live=True)
        known = [i for i in its if a2t.get(i["aid"]) in need and i["id"] not in done]

        it = None
        if known:
            # 优先收"差得最少"的订单
            known.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
            it = known[0]
        else:
            if fills() < 2 and need:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True)[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    done.clear()
                    continue
            return "nothing", learned, cur

        done.add(it["id"])
        r, hit = scan_click(it["x"], it["y"], a2t.get(it["aid"]))
        if r and r not in ("TRASH", "FULL"):
            if a2t.get(it["aid"]) != r:
                a2t[it["aid"]] = r
                jsave(A2T, a2t)
                learned += 1
            if verbose:
                print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
        elif r == "TRASH_ORIGIN":
            if a2t.get(it["aid"]):
                a2t.pop(it["aid"], None)
                jsave(A2T, a2t)
    return "end", learned, nums()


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


def main(rounds=20):
    import collections
    a2t = jload(A2T, {})
    best = jload(BEST, None)
    print("起始 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d ===" % (r + 1), flush=True)
        why, n, cur = play(a2t, best)
        done_n = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
        near = sum(1 for t, (a, b) in cur.items() if 0 < b - a <= 1) if cur else 0
        print("  [%s] +%d → a2t %d | %s | 完成%d 差1的%d | %.0fs"
              % (why, n, len(a2t), cur, done_n, near, time.time() - t0), flush=True)
        key = [done_n, near, -sum(max(0, b - a) for a, b in cur.values()) if cur else -99]
        if best is None or key > best.get("key", [-1, -1, -99]):
            best = {"key": key, "cur": {k: list(v) for k, v in cur.items()}}
            jsave(BEST, best)
            print("  ★ 新最好 %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
        if why == "no-level":
            break
        restart()
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))
    print("最好: %s" % (best,))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
