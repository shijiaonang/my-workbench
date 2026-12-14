#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学类.py —— 一次学会「assetId → 订单序号」的对应关系

为什么之前失败：
  用「订单区像素差」判断太敏感（动画、数字字体抗锯齿都会动）。
  改成：**把两个订单的数字区域裁成小图，逐组点击后拼成一张大表，由人眼一次读完。**

输出：data/learn_table.png
  每行 = 一个 assetId 的首次点击结果
  左：assetId 前 10 位 + 点击坐标
  右：订单1数字 / 订单2数字 / 订单3数字 三块小图
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "asset_class.json")

# 订单数字区域（"帽子 2/6" 里偏下方的 2/6 那一行）
CNT_BOXES = [
    (108, 155, 200, 192),   # 订单1 帽子
    (240, 155, 335, 192),   # 订单2 高跟鞋
    (390, 155, 480, 192),   # 订单3 衣架(未解锁时空)
]
NROWS = 22


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def picked_len():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def learn():
    import importlib
    T = importlib.import_module("整理师")
    C = importlib.import_module("整理师聚类")

    m = {}
    if os.path.exists(MAPFILE):
        try:
            m = json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            m = {}

    its = [i for i in C.read() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    groups = {}
    for i in its:
        groups.setdefault(i["aid"] or "?", []).append(i)

    todo = [(aid, lst[0]) for aid, lst in groups.items() if aid not in m][:NROWS]

    rows = []
    for aid, it in todo:
        if picked_len() >= 6:
            break
        b = picked_len()
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        a = picked_len()
        img = snap()
        crops = [img.crop(bx).resize((200, 54)) for bx in CNT_BOXES]
        rows.append((aid, it["id"], it["x"], it["y"], a - b, crops))

    W = 240 + 200 * 3 + 20
    H = 66 * len(rows) + 10
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    dr = ImageDraw.Draw(canvas)
    for i, (aid, iid, x, y, d, crops) in enumerate(rows):
        yy = 5 + i * 66
        dr.text((3, yy + 4), aid[3:13], fill=(0, 0, 0))
        dr.text((3, yy + 20), "%s(%d,%d)" % (iid.replace("item_", ""), x, y), fill=(80, 80, 80))
        dr.text((3, yy + 38), "+%d" % d if d else "no", fill=(200, 0, 0) if d else (150, 150, 150))
        for j, c in enumerate(crops):
            canvas.paste(c, (238 + j * 205, yy + 5))
    p = os.path.join(OUT, "learn_table.png")
    canvas.save(p)
    print("saved", p, "rows", len(rows))
    # 同时输出文本清单，便于对照
    txt = "\n".join("%s  %s(%d,%d)  +%d" % (aid, iid, x, y, d) for aid, iid, x, y, d, _ in rows)
    open(os.path.join(OUT, "learn_rows.txt"), "w", encoding="utf-8").write(txt)
    print(txt)


if __name__ == "__main__":
    learn()
