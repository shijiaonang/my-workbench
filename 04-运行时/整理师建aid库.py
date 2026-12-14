#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师建aid库.py —— 按 assetId 重建类型库（2026-12-10）

★★★★ 已确认的事实（第 82 轮）：
   · `item_XXXX` 跨 reload 会重新分配 → 按 id 存的映射全部失效
   · `assetId` 跨 reload 完全稳定（38/38）→ **必须按 aid 存**

★ 策略：
   每局清格 + 扩格后有 6-8 格。
   用来探测"当前订单里还没有已知位置"的未知物品。
   命中 → 记 aid→类型（永久有效）
   占格 → 记 aid 在这组订单下不需要（下次换订单再试）

用法：
   python 整理师建aid库.py 20
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
TRY = os.path.join(OUT, "aid_tried.json")
FILL = [175, 255, 335]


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


def cd(mt=10):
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
        T.click(250, 432)
        time.sleep(6)
        if I.state() == "level":
            continue
        T.click(245, 420)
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


def blocked(im):
    """判断是否有弹窗遮挡（中间区域发亮米黄）"""
    import numpy as np
    a = np.array(im.crop((150, 150, 350, 250))).astype(int)
    return a.mean() > 185


def probe_round(a2t, tried):
    """一局：只为探测未知物品"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    if not I.ensure_level():
        return 0, 0
    cd()
    unlock()
    # ★ 循环清弹窗直到干净
    for _ in range(6):
        if not blocked(U.snap()):
            break
        T.click(250, 432); time.sleep(7)
        if blocked(U.snap()):
            T.click(245, 497); time.sleep(3)
        if blocked(U.snap()):
            T.click(245, 420); time.sleep(5)

    hits = trash = 0
    for _ in range(30):
        if occ() >= cap() - 1:
            break
        cur = nums()
        if not cur:
            break
        cur_set = frozenset(cur.keys())
        its = U.items(only_live=True)
        # 候选：未知 aid，且在这组订单下没试过
        cands = []
        for i in its:
            if not i["aid"] or a2t.get(i["aid"]):
                continue
            rec = tried.get(i["aid"], {})
            done_sets = [frozenset(x) for x in rec.get("tried", [])]
            if done_sets.count(cur_set) >= 2:   # 同组合最多试 2 次
                continue
            cands.append(i)
        if not cands:
            break
        it = cands[0]
        # ★ 坐标有 ±16px 系统偏移，必须抖动扫描
        b = nums()
        n0 = occ()
        ch = []
        for _r in (0, 16, 8, 24):
            done_rad = False
            for _dx in range(-_r, _r + 1, 8):
                for _dy in range(-_r, _r + 1, 8):
                    if max(abs(_dx), abs(_dy)) != _r:
                        continue
                    if occ() >= cap() - 1:
                        break
                    b2 = nums()
                    _n0 = occ()
                    try:
                        T.click(it["x"] + _dx, it["y"] + _dy)
                    except Exception:
                        done_rad = True
                        break
                    time.sleep(1.4)
                    a2 = nums()
                    _n1 = occ()
                    c2 = [k for k in a2 if b2.get(k) and a2[k][0] > b2[k][0]]
                    if c2:
                        ch = c2
                        done_rad = True
                        break
                    if _n1 > _n0:
                        done_rad = True
                        break
                if done_rad:
                    break
            if ch or done_rad:
                break
        a = nums()
        n1 = occ()

        rec = tried.setdefault(it["aid"], {"tried": []})
        done_sets = [frozenset(x) for x in rec["tried"]]
        if cur_set not in done_sets:
            rec["tried"].append(sorted(cur_set))

        if len(ch) == 1:
            a2t[it["aid"]] = ch[0]
            jsave(A2T, a2t)
            hits += 1
            print("   ★ aid=%s → %s" % (it["aid"][-12:], ch[0]), flush=True)
        elif n1 > n0:
            trash += 1
        jsave(TRY, tried)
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


def main(rounds=20):
    import collections
    a2t = jload(A2T, {})
    tried = jload(TRY, {})
    print("起始 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))), flush=True)
    for r in range(rounds):
        print("=== 探测局 %d（a2t=%d）===" % (r + 1, len(a2t)), flush=True)
        h, t = probe_round(a2t, tried)
        print("  命中%d 占格%d → a2t %d" % (h, t, len(a2t)), flush=True)
        restart()
        if h == 0 and t == 0:
            print("  本轮无进展，继续", flush=True)
    print("\n最终 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
