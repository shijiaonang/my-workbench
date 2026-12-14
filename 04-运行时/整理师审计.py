#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师审计.py —— 用正确坐标全量审计 aid→类型（2026-12-10）

★★★★ 为什么必须审计：
   之前 a2t 里的映射多数是「±16px 抖动 + 错误坐标」学来的，
   存在大量错标。实测：预测"帽子"的物品点下去却占格。

★ 审计方法（每步都验证）：
   1. 清格，保证 0 占格
   2. 取一个待验 aid 的实例，用**视觉中心**点一次
   3. 订单+1 且类型符合 → 保留；类型不符 → 纠正
   4. 占格 → 该映射错误 → 删除
   5. 连续占格达上限就停（避免浪费）

用法：
   python 整理师审计.py
"""
import sys
import os
import json
import time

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


def cd(mt=14):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(mt):
        st = I.state()
        if st == "level":
            return True
        if st == "menu":
            return I.goto_level()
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
    return I.state() == "level"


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


def audit_round(a2t, stats):
    """一轮审计：只验 aid，不改数据质量以外的东西"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    T = importlib.import_module("整理师")
    if not I.ensure_level():
        return 0, 0, 0
    if not cd():
        return 0, 0, 0

    ok = bad = unknown = 0
    tried = set()
    for _ in range(30):
        if occ() >= max(1, cap() - 1):
            break
        _, _, its = cx().get_centers()
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            break
        # ★★★ 只验「预测类型属于当前订单需求」的物品！
        #     否则它本来就该进暂存格，删映射是错的。
        cands = [i for i in its
                 if i["onscreen"] and a2t.get(i["aid"]) in need
                 and i["id"] not in tried and i["cy"] >= 262]
        if not cands:
            break
        it = cands[0]
        tried.add(it["id"])
        pred = a2t[it["aid"]]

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
            if ch[0] == pred:
                ok += 1
                print("   ✓ %s 预测=%s 正确" % (it["id"], pred), flush=True)
            else:
                bad += 1
                a2t[it["aid"]] = ch[0]
                jsave(A2T, a2t)
                print("   ! %s 预测=%s → 实际=%s（纠正）"
                      % (it["id"], pred, ch[0]), flush=True)
        elif n1 > n0:
            bad += 1
            a2t.pop(it["aid"], None)
            jsave(A2T, a2t)
            print("   X %s 预测=%s → 占格（删除）" % (it["id"], pred), flush=True)
        else:
            unknown += 1
    return ok, bad, unknown


def main(rounds=25):
    import collections
    a2t = jload(A2T, {})
    print("开始审计：a2t %d 条" % len(a2t), flush=True)
    print("  %s" % dict(collections.Counter(a2t.values())), flush=True)

    for r in range(rounds):
        before = len(a2t)
        ok, bad, unk = audit_round(a2t, {})
        print("=== 审计轮 %d：正确%d 纠正/删除%d 未命中%d | a2t %d → %d ==="
              % (r + 1, ok, bad, unk, before, len(a2t)), flush=True)
        if ok + bad + unk == 0:
            print("  本轮无验证，停止", flush=True)
            break
        restart()

    print("\n审计完成 a2t %d：%s"
          % (len(a2t), dict(collections.Counter(a2t.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 25)
