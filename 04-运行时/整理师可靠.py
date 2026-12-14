#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师可靠.py —— 用引擎真实数据打（2026-12-10 彻底重写）

★ 本轮修复的根本问题：
   `occ()` 是基于像素方差的猜测，实测 真实占格6 → 报0，完全不可用。
   所有基于它的推断（尤其"暂存格是分拣池"）全部作废。

★ 现在只用两个可靠数据源：
   · 订单进度 = 引擎 Label.string（"帽子" / "2/6"）
   · 暂存格占用 = 引擎 heldItem 节点 activeInHierarchy + 有子节点

★ 真实机制（已用可靠读数验证）：
   点物品
    ├─ 当前订单需要的类型 → 订单 +1，不占格（免费）
    └─ 其他类型           → 进暂存格（消耗1格）
   暂存格满 → 失败弹窗
   点订单盒 → 无任何效果（已 6 个位置实测）

★ 打法：
   1. 用 a2t（assetId→类型）找出当前订单需要的物品
   2. 精确点击（视觉中心）
   3. 命中 → 记入 a2t
   4. 不命中 → 该 aid 不是订单要的，但这不代表 a2t 错（可能只是这局不需要）
   5. 暂存格 ≥ 4 → 用「装满」补，或直接重开

用法：
   python 整理师可靠.py 25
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
    """★ 真实占格（引擎 heldItem）"""
    try:
        return ud().occ_real()[0]
    except Exception:
        return -1


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def cd(mt=18):
    """★ 状态机：stamina/fail/filled/menu/level 全处理"""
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
    T.click(FILL_X[ns.index(t)], 120)
    time.sleep(3)
    cd()
    return fills() > b


def click_and_read(x, y):
    """点一次 + 读真实结果"""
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
    import importlib
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return "no-level", {}, 0
    if not cd():
        return "no-level", {}, 0
    unlock()
    cd()

    learned = 0
    tried = set()
    for _ in range(250):
        if I.state() != "level":
            return "left", nums(), learned
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE", cur, learned

        # 真实占格接近上限 → 收尾
        if occ() >= cap() - 1:
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    continue
            return "full", cur, learned

        _, _, its = cx().get_centers()
        cands = [i for i in its
                 if i["onscreen"] and a2t.get(i["aid"]) in need
                 and i["id"] not in tried and i["cy"] >= 262]
        if not cands:
            if fills() < 2:
                t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
                if use_fill(t):
                    print("   [装满]%s %s" % (t, nums()), flush=True)
                    tried.clear()
                    continue
            return "nothing", cur, learned

        # 优先差得最少的订单
        cands.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
        it = cands[0]
        tried.add(it["id"])
        k, t = click_and_read(it["cx"], it["cy"])
        if k == "hit":
            if a2t.get(it["aid"]) != t:
                a2t[it["aid"]] = t
                jsave(A2T, a2t)
                learned += 1
            print("   OK %s→%s %s" % (it["id"], t, nums()), flush=True)
        elif k == "buffer":
            print("   X  %s 进暂存格（预测=%s 不对）" % (it["id"], a2t.get(it["aid"])), flush=True)
        elif k == "miss":
            pass
    return "end", nums(), learned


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


def main(rounds=25):
    a2t = jload(A2T, {})
    best = jload(BEST, None)
    print("a2t %d" % len(a2t), flush=True)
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
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 25)
