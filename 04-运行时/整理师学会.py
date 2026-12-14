#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学会.py —— 用「订单文本」判断道具类别（最终可靠版 2026-12-09）

原理：
  点一个道具后，直接读引擎里的订单文本（title={name=帽子} num={cur=5}/{max=6}）。
  **哪个订单的 cur 变大，这个 assetId 就属于那个订单。**
  这不再是像素差猜测，而是读游戏真实数据。
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "asset_class.json")


def orders():
    import importlib
    O = importlib.import_module("整理师订单")
    return O.parse()


def picked_len():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def load():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def main():
    import importlib
    T = importlib.import_module("整理师")
    C = importlib.import_module("整理师聚类")

    m = load()
    print("已有映射", len(m))

    done = set()
    try:
        import importlib as il
        S = il.import_module("整理师状态")
        done = set((S.latest() or {}).get("picked") or [])
    except Exception:
        pass

    its = [i for i in C.read() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    groups = {}
    for i in its:
        groups.setdefault(i["aid"] or "?", []).append(i)

    for aid, lst in groups.items():
        if aid in m:
            continue
        if picked_len() >= 5:
            print("格子快满")
            break
        it = lst[0]
        o0 = orders()
        n0 = picked_len()
        T.click(it["x"], it["y"])
        time.sleep(0.6)
        o1 = orders()
        n1 = picked_len()
        if n1 <= n0:
            print("  %s 未拿起" % it["id"])
            continue
        # 找哪个订单 cur 变大
        hit = None
        for a, b in zip(o0, o1):
            if not a.get("locked") and not b.get("locked"):
                if b["cur"] > a["cur"]:
                    hit = b["name"]
                    break
        print("  %s (%s) -> %s" % (it["id"], aid[:12], hit))
        if hit:
            m[aid] = hit
            save(m)

    print("映射总数", len(m))


if __name__ == "__main__":
    main()
