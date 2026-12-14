#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师合并.py —— 打 + 学 合并（2026-12-10 最终定稿）

★ 已验证的事实（全部用引擎真实数据，不靠像素猜）：
   · 收对（当前订单需要的类型）→ 订单+1，**不占格**
   · 收错 → 进暂存格，**占 1 格**
   · 暂存格满 → 失败弹窗
   · 点订单盒 → 无效果
   · 「装满」→ 某单 +1~3 件，每关最多 2 次

★ 策略（每局）：
   1. 用 a2t 收所有能匹配当前订单的物品（零成本）
   2. 收完 → 用「装满」补差得最少的单（最多2次）
   3. 还有格子 → 探测未知物品学类型（每格换1个知识）
   4. 学完/格子满 → 重开下一局
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
BEST = os.path.join(OUT, "best.json")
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
    try:
        return ud().occ_real()[0]
    except Exception:
        return -1


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def cd(mt=18):
    """状态机"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    U = ud()
    for _ in range(mt):
        st = I.state()
        if st == "level":
            try:
                if U.occ_real()[0] == 0:
                    return True
            except Exception:
                return True
        if st == "menu":
            if I.goto_level():
                continue
        elif st == "stamina":
            T.click(250, 420)
            time.sleep(7)
        elif st == "fail":
            T.click(340, 463)
            time.sleep(7)
        elif st == "filled":
            T.click(250, 420)
            time.sleep(5)
        elif st == "dialog":
            T.click(250, 432)
            time.sleep(6)
        else:
            T.click(250, 570)
            time.sleep(3)
    return I.state() == "level"


def use_fill(t):
    import importlib
    T = importlib.import_module("整理师")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    b = fills()
    T.click(FILL_X[ns.index(t)], 120)
    time.sleep(3)
    n0 = occ()
    cd()
    return fills() > b


def click1(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.45)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "buffer", None
    return "miss", None


def play(a2t):
    """一局：先收割，再装满，最后探测"""
    import importlib
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}, 0
    if not cd():
        return "no-level", {}, 0

    learned = 0
    tried = set()
    phase = "harvest"

    for _ in range(300):
        if I.state() != "level":
            return "left", nums(), learned
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", cur, learned

        # ===== 阶段1：收割已知目标（零成本）=====
        if phase == "harvest":
            if occ() >= cap() - 1:
                phase = "fill"
                continue
            _, _, its = cx().get_centers()
            cands = [i for i in its
                     if i["onscreen"] and a2t.get(i["aid"]) in need
                     and i["id"] not in tried and i["cy"] >= 262]
            if not cands:
                phase = "fill"
                continue
            cands.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
            it = cands[0]
            tried.add(it["id"])
            k, t = click1(it["cx"], it["cy"])
            if k == "hit":
                if a2t.get(it["aid"]) != t:
                    a2t[it["aid"]] = t
                    jsave(A2T, a2t)
                    learned += 1
                print("   OK %s→%s %s" % (it["id"], t, nums()), flush=True)
            continue

        # ===== 阶段2：装满补差 =====
        if phase == "fill":
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    phase = "harvest"
                    continue
                phase = "probe"
                continue
            phase = "probe"
            continue

        # ===== 阶段3：探测未知（有格子才做）=====
        if phase == "probe":
            if occ() >= cap() - 1:
                return "full", cur, learned
            _, _, its = cx().get_centers()
            unk = [i for i in its
                   if i["onscreen"] and i["cy"] >= 262
                   and i["aid"] and not a2t.get(i["aid"])
                   and i["id"] not in tried]
            if not unk:
                return "nothing", cur, learned
            unk.sort(key=lambda i: -(i["bw"] * i["bh"]))
            it = unk[0]
            tried.add(it["id"])
            k, t = click1(it["cx"], it["cy"])
            if k == "hit":
                a2t[it["aid"]] = t
                jsave(A2T, a2t)
                learned += 1
                print("   ★ %s aid=%s → %s（a2t=%d）"
                      % (it["id"], it["aid"][-10:], t, len(a2t)), flush=True)
            continue

    return "end", nums(), learned


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        return C.restart_verified()
    except Exception:
        return False


def main(rounds=30):
    a2t = jload(A2T, {})
    best = jload(BEST, None)
    print("起始 a2t %d" % len(a2t), flush=True)
    for r in range(rounds):
        t0 = time.time()
        print("=== 局 %d（a2t=%d）===" % (r + 1, len(a2t)), flush=True)
        why, cur, n = play(a2t)
        done = sum(1 for t, (a, b) in cur.items() if a >= b) if cur else 0
        prog = sum(a for a, b in cur.values()) if cur else 0
        print("  [%s] %s | 进度%d件 完成%d单 | 占格%d/%d | +%d | %.0fs"
              % (why, cur, prog, done, occ(), cap(), n, time.time() - t0), flush=True)
        key = [prog, done]
        if best is None or key > best.get("key", [-1, -1]):
            best = {"key": key, "cur": {t: list(v) for t, v in (cur or {}).items()}}
            jsave(BEST, best)
            print("  ★ 新最好 %s" % (cur,), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
        if why == "no-level":
            break
        restart()
    print("\n最终 a2t %d，最好 %s" % (len(a2t), best))
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
