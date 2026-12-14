#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师真映射.py —— 用存档 actions 的 orderIndex 建权威映射（2026-12-09 最终）

★★ 权威判据（不再依赖像素）：
   游戏自己在 localStorage 的 actions 里记录了每次 pick：
     {"kind":"pick","id":"item_XXXX","orderIndex":N}  ← 属于订单 N
     {"kind":"pick","id":"item_XXXX"}                  ← 杂物（进暂存格）
   以及 {"kind":"bufferSlot"} / {"kind":"fill",...} 等

   所以只要读 actions，就能100%准确知道
   每个 item 属于哪个订单盒 / 是不是杂物。

流程：
   一局里点若干道具 → 读 actions → 把 (itemId, orderIndex) 记下来
   订单盒此刻的名字可以通过「订单名模板」读出来
   → 得到 (物品, 订单名) 的稳定映射

  一局点 5~6 个，然后重开继续，直到覆盖足够多。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "item_order.json")


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def probe_round(budget=6, verbose=True):
    """在一局里点道具，用 actions 判定归属。返回 {itemId: (orderName 或 '杂物')}"""
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return {}
    if not U.camera_ok():
        return {}

    d = U.save_data() or {}
    if (d.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    names = N.read_names()
    if verbose:
        print("  订单:", names)
    if all(n is None for n in names):
        return {}

    base = len(U.actions())
    got = {}
    its = U.items()
    tried = set()
    for _ in range(budget):
        im = U.snap()
        if U.occ(im) >= 5:
            break
        todo = [i for i in its if i["id"] not in tried]
        if not todo:
            break
        it = todo[0]
        tried.add(it["id"])
        T.click(it["x"], it["y"])
        time.sleep(1.5)
        acts = U.actions()
        if len(acts) <= base:
            continue
        new = acts[base:]
        base = len(acts)
        for a in new:
            if a.get("kind") != "pick":
                continue
            iid = a.get("id")
            oi = a.get("orderIndex")
            if oi is None:
                got[iid] = "杂物"
                if verbose:
                    print("    %s → 杂物" % iid)
            else:
                nm = names[oi] if oi < len(names) else None
                if nm:
                    got[iid] = nm
                    if verbose:
                        print("    %s → %s（订单%d）" % (iid, nm, oi))
        # 检测失败弹窗
        if I.state() != "level":
            break
    return got


def restart():
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(5):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break


def main(rounds=15):
    m = load()
    print("已有 %d 条" % len(m))
    for r in range(rounds):
        print("第 %d 轮（已知 %d）" % (r + 1, len(m)))
        got = probe_round()
        if not got:
            print("  本轮无收获")
        else:
            m.update(got)
            save(m)
            print("  +%d，累计 %d" % (len(got), len(m)))
        restart()
    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 15)
