#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师自动.py —— 自动通关：按订单需求精确点击（差分判定类别的最终版）

已验证有效（2026-12-09）：
  · 订单数字条像素差 > 0.8 的那一条 = 该道具属于该订单
  · 奶白帽(365,548) → 帽子单；地面黑高跟(300,425) → 高跟鞋单

策略：
  1. 进入关卡，记录当前订单是哪两种（通过观察数字条位置 100/222/372）
  2. 对每个候选物品：点一下 → 看哪条数字变了 → 记住这个类
  3. 之后只点「还需要」的类
  4. 暂存格接近满时用「装满」补单
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
KNOW = os.path.join(OUT, "known_items.json")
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


def loadk():
    if os.path.exists(KNOW):
        try:
            return json.load(open(KNOW, encoding="utf-8"))
        except Exception:
            pass
    return {}


def savek(m):
    json.dump(m, open(KNOW, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def probe(x, y):
    """点一下，返回 (变动的订单索引列表, diff)"""
    import importlib
    T = importlib.import_module("整理师")
    s0 = strips()
    n0 = pc()
    T.click(x, y)
    time.sleep(0.5)
    s1 = strips()
    n1 = pc()
    if n1 <= n0:
        return None, None
    d = [round(float(np.abs(a - b).mean()), 2) for a, b in zip(s0, s1)]
    hit = [i for i, v in enumerate(d) if v > 0.8]
    return hit, d


if __name__ == "__main__":
    import importlib
    A = importlib.import_module("整理师资产学习")
    m = loadk()
    its = [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    print("道具 %d，已知 %d" % (len(its), len(m)))
    for it in its:
        if pc() >= 5:
            print("格子近满")
            break
        key = "%d,%d" % (it["x"], it["y"])
        if it["u"] in m:
            continue
        hit, d = probe(it["x"], it["y"])
        if hit is None:
            continue
        print("%s (%d,%d) -> %s %s" % (it["id"], it["x"], it["y"], hit, d))
        if hit:
            m[it["u"]] = hit[0]
            savek(m)
    print("已知类别", len(m))
