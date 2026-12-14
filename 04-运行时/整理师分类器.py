#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师分类器.py —— 最终版：用极窄数字区差分判断道具类别

数字区实测（原图坐标，从 ordzoom.png 精确换算出）：
  帽子   "0/6" 中心约 (122, 165)，取框 (98,148)-(150,182)
  高跟鞋 "0/5" 中心约 (245, 165)，取框 (218,148)-(272,182)

只比较这一小块灰色数字，避免整块背景的干扰。
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "asset_class.json")

# 只框住数字本身（去掉了大部分背景）
NUM = {
    "帽子":   (100, 150, 152, 182),
    "高跟鞋": (220, 150, 272, 182),
}


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def numz(img):
    return {k: np.array(img.crop(v).convert("L")).astype(np.int16) for k, v in NUM.items()}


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


def probe(it, verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    z0 = numz(snap())
    n0 = len(picked())
    T.click(it["x"], it["y"])
    time.sleep(0.55)
    z1 = numz(snap())
    n1 = len(picked())
    if n1 <= n0:
        if verbose:
            print("   %s 未拿起" % it["id"])
        return None
    d = {k: float(np.abs(z0[k] - z1[k]).mean()) for k in z0}
    best = max(d, key=d.get)
    if verbose:
        print("   %s -> %s  %s" % (it["id"], best, {k: round(v, 2) for k, v in d.items()}))
    if d[best] < 1.0:
        return None
    return best


def main():
    import importlib
    C = importlib.import_module("整理师聚类")
    m = load()
    print("已有映射", len(m))

    done = set(picked())
    its = [i for i in C.read() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625
           and i["id"] not in done]
    groups = {}
    for i in its:
        groups.setdefault(i["aid"] or "?", []).append(i)

    for aid, lst in groups.items():
        if aid in m:
            continue
        if len(picked()) >= 4:
            print("格子快满，停止学习")
            break
        cls = probe(lst[0])
        if cls:
            m[aid] = cls
            save(m)
    print("映射", len(m), json.dumps(m, ensure_ascii=False))


if __name__ == "__main__":
    main()
