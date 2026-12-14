#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师判类.py —— 窄条差分正式版：学会「资源URL → 订单索引」，并只点需要的

已验证有效（2026-12-09）：
  订单数字条像素差 > 0.8 的那一条 = 该道具所属订单

流程：
  1. learn()：逐类点一个，记录 url → orderIndex（0=第一单，1=第二单…）
  2. play()：读当前订单（哪几个还没满），只点对应类别
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "url_class.json")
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


def load():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def learn(max_n=8):
    import importlib
    T = importlib.import_module("整理师")
    A = importlib.import_module("整理师资产学习")
    m = load()
    print("已有映射", len(m))

    its = [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    todo = {}
    for i in its:
        if i["u"] and i["u"] not in m:
            todo.setdefault(i["u"], []).append(i)

    learned = 0
    for u, lst in todo.items():
        if learned >= max_n:
            break
        if pc() >= 4:
            print("格子近满，停")
            break
        it = lst[0]
        s0 = strips()
        n0 = pc()
        T.click(it["x"], it["y"])
        time.sleep(0.5)
        s1 = strips()
        n1 = pc()
        if n1 <= n0:
            continue
        d = [float(np.abs(a - b).mean()) for a, b in zip(s0, s1)]
        best = max(range(len(d)), key=lambda i: d[i])
        if d[best] > 0.8:
            m[u] = best
            save(m)
            learned += 1
            print("  %s -> 订单%d  %s" % (u[-12:], best, [round(x, 2) for x in d]))
    print("映射总数", len(m))
    return m


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "show":
        m = load()
        for k, v in m.items():
            print(k, "->", v)
    else:
        learn(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
