#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学习局.py —— 学习局：把整关所有物品点一遍，建「坐标 → 订单」映射

关键前提（待验证）：同一关重开后，物品坐标不变
所以：学习局点完（格子满了就失败没关系）→ 重开 → 照表只点需要的

判定方法（已验证）：
  点一个物品，订单数字条（3 个小窄条）哪条像素差 > 0.8 → 属于哪个订单
  三条都 0 → 该物品是「订单不要的杂物」

输出 data/layout_map.json ：{"x,y": orderIndex 或 -1}
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "layout_map.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im=None):
    im = im or snap()
    return [np.array(im.crop(b)).astype(np.int16) for b in BOX]


def pc():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def items():
    import importlib
    A = importlib.import_module("整理师资产学习")
    return [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


def learn():
    import importlib
    T = importlib.import_module("整理师")
    m = {}
    its = items()
    print("学习局：物品 %d 个" % len(its))
    for it in its:
        if pc() >= 6:          # 格子快满，停止（学习局不追求通关）
            print("格子已满，学习结束")
            break
        s0 = strips()
        n0 = pc()
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        s1 = strips()
        n1 = pc()
        key = "%d,%d" % (it["x"], it["y"])
        if n1 <= n0:
            m[key] = "miss"       # 没点到（被遮挡/空白）
            continue
        d = [round(float(np.abs(a - b).mean()), 2) for a, b in zip(s0, s1)]
        hit = [i for i, v in enumerate(d) if v > 0.8]
        m[key] = hit[0] if hit else -1     # -1 = 订单不要的杂物
        print("  %s (%d,%d) -> %s  %s" % (it["id"], it["x"], it["y"], m[key], d))
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("保存 %d 条" % len(m))
    return m


if __name__ == "__main__":
    learn()
