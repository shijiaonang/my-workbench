#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师建图v2.py —— 跨局建图（布局已验证稳定）

关键前提（已验证 2026-12-09）：
  同一关卡重开后，**50 个道具的坐标和 _url 完全一致**。
  所以可以：每局学几个 → 重开 → 接着学 → 直到全图完成。

判定（已验证）：
  点道具前后，订单数字窄条 (100-152 / 222-274, y152-182) 哪条像素差 >0.8
  → 该道具属于哪个订单；全 0 = 订单不要的杂物

用法：python 整理师建图v2.py [每局学几个] [总轮数]
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "url_order.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im=None):
    im = im or snap()
    return [np.array(im.crop(b)).astype(np.int16) for b in BOX]


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def items():
    import importlib
    A = importlib.import_module("整理师资产学习")
    return [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


def restart():
    import importlib
    T = importlib.import_module("整理师")
    T.click(340, 463)
    time.sleep(4.0)


def one_round(m, budget=4):
    import importlib
    T = importlib.import_module("整理师")
    its = items()
    todo = [i for i in its if i["u"] and i["u"] not in m]
    print("  待学 %d" % len(todo))
    learned = 0
    for it in todo:
        if learned >= budget:
            break
        s0 = strips()
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        s1 = strips()
        d = [round(float(np.abs(a - b).mean()), 2) for a, b in zip(s0, s1)]
        if max(d) < 0.5:
            continue
        hit = [i for i, v in enumerate(d) if v > 0.8]
        m[it["u"]] = hit[0] if hit else -1
        save(m)
        learned += 1
        print("    %s (%d,%d) -> %s %s" % (it["id"], it["x"], it["y"], m[it["u"]], d), flush=True)
    return learned


def main(budget=4, rounds=15):
    m = load()
    print("已有 %d 条" % len(m))
    for r in range(rounds):
        print("第 %d 轮" % (r + 1))
        n = one_round(m, budget)
        print("  学到 %d，累计 %d" % (n, len(m)))
        if n == 0:
            print("  无进展，可能已学完")
            break
        restart()
    pos = {k: v for k, v in m.items() if v >= 0}
    print("完成：总 %d，有订单归属 %d" % (len(m), len(pos)))


if __name__ == "__main__":
    b = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    r = int(sys.argv[2]) if len(sys.argv) > 2 else 15
    main(b, r)
