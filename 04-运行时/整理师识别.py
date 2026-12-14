#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师识别.py —— 只用「窄数字条的像素差」判断订单是否增长（最稳）

核心：
  订单数字框已实测为 3 个小窄条：
      帽子   (100,152)-(152,182)
      高跟鞋 (222,152)-(274,182)
      衣架   (372,152)-(424,182)
  点一个道具后，**哪一条的像素变了，就说明那个订单 +1**。
  这条路不依赖 OCR、不依赖引擎模板文本，只看真实渲染。

学到 url → orderIndex 映射，存 url_class.json
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "url_class.json")
BOXES = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(img=None):
    img = img or snap()
    return [np.array(img.crop(b)).astype(np.int16) for b in BOXES]


def picked():
    import importlib
    S = importlib.import_module("整理师状态")
    return (S.latest() or {}).get("picked") or []


def load():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def learn_one(it, thresh=1.6):
    """点一下，返回 (订单索引 or None, 差异明细)"""
    import importlib
    T = importlib.import_module("整理师")
    s0 = strips()
    n0 = len(picked())
    T.click(it["x"], it["y"])
    time.sleep(0.5)
    s1 = strips()
    n1 = len(picked())
    if n1 <= n0:
        return None, "未拿起"
    d = [float(np.abs(a - b).mean()) for a, b in zip(s0, s1)]
    order = [i for i, v in enumerate(d) if v > thresh]
    return (order[0] if order else None), [round(v, 2) for v in d]


def main(max_n=6):
    import importlib
    A = importlib.import_module("整理师资产学习")
    S = importlib.import_module("整理师状态")
    m = load()
    print("已有映射", len(m))

    its = [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    todo = {}
    for i in its:
        if i["u"] and i["u"] not in m:
            todo.setdefault(i["u"], []).append(i)

    n = 0
    for u, lst in todo.items():
        if n >= max_n:
            break
        if len(picked()) >= 4:
            print("格子近满，停")
            break
        idx, info = learn_one(lst[0])
        print("  %s (%d,%d) -> 订单%s  %s" % (u[-12:], lst[0]["x"], lst[0]["y"], idx, info))
        if idx is not None:
            m[u] = idx
            save(m)
            n += 1
    print("总映射", len(m), "其中已定类", sum(1 for v in m.values() if v >= 0))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6)
