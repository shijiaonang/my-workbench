#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师格子名.py —— 读暂存格里每个物品的**名称**

原理（已实测 2026-12-09）：
  把鼠标移到暂存格的某一格上，游戏会弹出该物品的名字小标签
  （画面里见过「手链」「发夹」）。

做法：逐格 dispatchMouseEvent(mouseMoved) → 截图 → 用模板匹配找名字标签区域，
      再和已知名字模板比对。

由于名字种类多，这里先提供「读标签位置 + 截图」能力，名字识别可以逐步补模板。
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
SLOT_X = [145, 195, 245, 295, 345, 395, 445]
SLOT_Y = 215
# 名称小标签大致出现在暂存格下方
LABEL_BOX = (150, 240, 400, 275)


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def hover(x, y):
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        c.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y})
    finally:
        c.close()


def occ(im):
    a = np.array(im).astype(int)
    used = []
    for x in SLOT_X:
        p = a[205:228, x - 12:x + 12]
        if p.size == 0:
            used.append(False)
            continue
        s = p.max(axis=2) - p.min(axis=2)
        used.append(bool((s > 75).mean() > 0.35))
    return used


def label_signature(im):
    """名称标签是否出现：标签是浅米色圆角块，位于暂存格下方"""
    a = np.array(im.crop(LABEL_BOX)).astype(int)
    return a


def probe_names(tag="slot"):
    img = snap()
    used = occ(img)
    res = []
    for i, u in enumerate(used):
        if not u:
            continue
        hover(SLOT_X[i], SLOT_Y)
        time.sleep(0.7)
        im = snap()
        im.save(os.path.join(OUT, "%s_%d.png" % (tag, i)))
        res.append(i)
    print("有物品的格子:", res)
    return res


if __name__ == "__main__":
    probe_names()
