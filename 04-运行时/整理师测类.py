#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师测类.py —— 一次点一个道具，把订单数字拼成一张图，最后一次性读

做法：
  对每个候选道具：
    1. 点它
    2. 截「订单1 数字 + 订单2 数字」那条，追加到长图
  最后得到一张「每个道具对应的订单数字变化」联系表，一眼读出每个 id 属于哪类。

输出：data/classify.png（左侧标 id，右侧是两次订单数字）
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def picked_len():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def main(limit=24):
    import importlib
    D = importlib.import_module("整理师道具")
    T = importlib.import_module("整理师")
    its = [i for i in D.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    its = its[:limit]

    rows = []   # (id, xy, 订单区截图, picked变化)
    for it in its:
        b = picked_len()
        T.click(it["x"], it["y"])
        time.sleep(0.32)
        a = picked_len()
        img = snap()
        # 订单数字条：两个订单盒的 已交/需求 区域
        crop = img.crop((100, 125, 345, 172))
        rows.append((it["id"], (it["x"], it["y"]), crop, a - b))

    W = 260 + 245
    H = 30 * len(rows) + 10
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    dr = ImageDraw.Draw(canvas)
    for i, (iid, xy, crop, delta) in enumerate(rows):
        y = 5 + i * 30
        dr.text((3, y + 8), "%s (%d,%d) %s" % (iid.replace("item_", ""), xy[0], xy[1],
                                               "+%d" % delta if delta else "-"), fill=(0, 0, 0))
        c2 = crop.resize((245, 24))
        canvas.paste(c2, (255, y + 2))
    p = os.path.join(OUT, "classify.png")
    canvas.save(p)
    print("saved", p, "rows", len(rows))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 24)
