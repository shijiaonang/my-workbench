#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师刷全.py —— 快速把整关所有道具类型都识别完（多局累积）

原理：
  · 一局最多能试 5~7 个「未知」道具（每试错一个占一格，满了就失败）
  · 但失败很快（1~2 分钟），重开后布局完全一致
  · 所以就一局局刷，每局学 5 个，直到所有 assetId 都有归属

判定（已严格验证）：
  点一下 → 等 1.5 秒 → 比三条订单数字条
    · 恰好一条 8~45，其余<4  → 命中，记订单名
    · 三条都≈0 且暂存格 +1    → 杂物
    · 三条全 >50             → 失败弹窗
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_name.json")


def load_map():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_map(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def probe(it, names, U, T):
    im = U.snap()
    s0 = U.strips(im)
    o0 = U.occ(im)
    T.click(it["x"], it["y"])
    time.sleep(1.5)
    im2 = U.snap()
    o1 = U.occ(im2)
    d = [round(float(abs(a - b).mean()), 1) for a, b in zip(s0, U.strips(im2))]
    if any(v > 50 for v in d):
        return ("dialog", None)
    h = U.hit(d)
    if h is not None:
        return ("hit", names[h] if h < len(names) else None)
    if o1 > o0:
        return ("trash", None)
    return ("miss", None)


def one_round(m, budget=5, verbose=True):
    import importlib
    U = importlib.import_module("整理师工具")
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return 0
    if not U.camera_ok():
        if verbose:
            print("  相机偏移，跳过")
        return 0

    s = U.save_data() or {}
    if (s.get("bufferSlots") or 5) < 7:
        T.click(352, 222)
        time.sleep(3)

    names = N.read_names()
    if verbose:
        print("  订单:", names)
    if all(n is None for n in names):
        return 0

    learned = 0
    for _ in range(budget + 4):
        if learned >= budget:
            break
        im = U.snap()
        if U.occ(im) >= 5:
            break
        todo = [i for i in U.items() if i["aid"] and i["aid"] not in m]
        if not todo:
            break
        it = todo[0]
        kind, nm = probe(it, names, U, T)
        if kind == "dialog":
            if verbose:
                print("  失败弹窗")
            break
        if kind == "hit" and nm:
            m[it["aid"]] = nm
            save_map(m)
            learned += 1
            if verbose:
                print("   %s → %s" % (it["aid"][-10:], nm), flush=True)
        elif kind == "trash":
            m[it["aid"]] = "杂物"
            save_map(m)
            learned += 1
            if verbose:
                print("   %s → 杂物" % it["aid"][-10:], flush=True)
        else:
            m[it["aid"]] = "杂物"      # 没反应也当杂物，避免反复试
            save_map(m)
    return learned


def main(rounds=20):
    m = load_map()
    print("起始映射 %d" % len(m))
    for r in range(rounds):
        print("第 %d 轮（已知 %d）" % (r + 1, len(m)))
        n = one_round(m)
        print("  +%d" % n)
        # 结束本局
        import importlib
        T = importlib.import_module("整理师")
        I = importlib.import_module("整理师进关")
        for _ in range(4):
            st = I.state()
            if st == "fail":
                T.click(340, 463)
                time.sleep(4.5)
            elif st == "dialog":
                T.click(250, 420)
                time.sleep(6)
            elif st == "level":
                # 主动开新局：点设置→重开（用失败弹窗路线更快：直接等格子满）
                break
        # 若仍在关卡且格子没满，手动点几个杂物灌满以尽快结束
        import importlib as _i
        U = _i.import_module("整理师工具")
        for _ in range(8):
            if I.state() != "level":
                break
            if U.occ(U.snap()) >= 5:
                break
            todo = [i for i in U.items() if i["aid"] and i["aid"] not in m]
            if not todo:
                break
            T.click(todo[0]["x"], todo[0]["y"])
            time.sleep(1.4)

    import collections
    print("最终 %d 条：%s" % (len(m), dict(collections.Counter(m.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
