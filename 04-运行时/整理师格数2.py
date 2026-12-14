#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师格数2.py —— 正确的暂存格占用检测（2026-12-09 校准）

校准依据（实测饱和度剖面）：
  暂存格栏 y≈200-230，每格边缘饱和度≈100-130，**内部空格饱和度≈50**
  格子中心 x ≈ 145 / 195 / 245 / 295 / 345 / 395（每格 50px 间距）
  → 判据：取每格内部 (中心±12, y 205-225)，若「饱和>75 占比」>0.35 则占用
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

CENTERS = [145, 195, 245, 295, 345, 395]
Y0, Y1 = 205, 228


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def occupancy(img=None, centers=None):
    img = img or snap()
    a = np.array(img).astype(int)
    used = []
    for x in (centers or CENTERS):
        p = a[Y0:Y1, x - 12:x + 12]
        if p.size == 0:
            used.append(False)
            continue
        sat = p.max(axis=2) - p.min(axis=2)
        used.append(bool((sat > 75).mean() > 0.35))
    return sum(used), used


if __name__ == "__main__":
    n, u = occupancy()
    print("占用 %d/%d" % (n, len(CENTERS)))
    print(u)
