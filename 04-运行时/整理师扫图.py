#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师扫图.py —— 全屏网格扫描，用窄条差分判定每个位置属于哪个订单

用法：python 整理师扫图.py [step]
输出：data/scan_hits.json  [{"x":..,"y":..,"order":0/1}]

安全：
  · 每点一下都检查是否进入失败界面（画面四角出现弹窗颜色）
  · 暂存格将满就停
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
HITF = os.path.join(OUT, "scan_hits.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im=None):
    im = im or snap()
    return [np.array(im.crop(b)).astype(np.int16) for b in BOX]


def picked():
    import importlib
    S = importlib.import_module("整理师状态")
    return (S.latest() or {}).get("picked") or []


def is_failed(im):
    """失败弹窗：顶部中央出现深棕色「失败」标题条
    正常画面该位置是橙色顶栏（R≈250,G≈180），弹窗时是深棕（R<130）"""
    px = np.array(im.crop((225, 78, 275, 100))).astype(int).reshape(-1, 3).mean(axis=0)
    return px[0] < 140 and px[1] < 120


def main(step=8):
    import importlib
    T = importlib.import_module("整理师")
    hits = []
    last_n = len(picked())
    for y in range(255, 620, step):
        for x in range(65, 470, step):
            im = snap()
            if is_failed(im):
                print("检测到失败界面，停止")
                json.dump(hits, open(HITF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                print("命中 %d" % len(hits))
                return hits
            s0 = strips(im)
            n0 = len(picked())
            T.click(x, y)
            time.sleep(0.16)
            im2 = snap()
            s1 = strips(im2)
            n1 = len(picked())
            if n1 <= n0:
                continue
            d = [round(float(np.abs(a - b).mean()), 2) for a, b in zip(s0, s1)]
            hit = [i for i, v in enumerate(d) if v > 0.8]
            if hit:
                hits.append({"x": x, "y": y, "order": hit[0]})
                print("HIT (%d,%d) order=%d %s" % (x, y, hit[0], d))
            if n1 - last_n >= 4:
                print("本局已收较多，停止以免满格")
                json.dump(hits, open(HITF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                print("命中 %d" % len(hits))
                return hits
    json.dump(hits, open(HITF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("命中 %d" % len(hits))
    return hits


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
