#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
分簇.py —— 按「外观相似度」自动给丸子分组（不依赖颜色命名）

思路：
  同一类丸子画得一模一样 → 把它们裁下来做像素级聚类，
  我只需要看一张「每组代表图」就能命名，不会再把浅粉/玫粉、蓝/紫搞错。

输出：
  data/clusters.png   —— 联系表：每组一行，显示该组代表丸子（放大）
  data/clusters.txt   —— 文字清单：组号 / 成员数 / 每颗的点击坐标(x,y)
  data/balls.json     —— 结构化数据
"""
import os, sys, io, json, base64, urllib.request
import numpy as np
from PIL import Image, ImageDraw

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "0"))

COLS = [36, 95, 154, 213, 272, 331, 390]
BANDS = [(272, 400), (425, 555), (556, 690)]


def grab():
    h = HWND or json.loads(urllib.request.urlopen(BASE + "/api/game/current", timeout=15).read()).get("hwnd")
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % h, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot failed")
    img = Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")
    img.save(os.path.join(OUT, "cluster_src.jpg"), "JPEG", quality=97)
    return img


def detect(img):
    a = np.array(img).astype(int)
    H, W = a.shape[:2]
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    bg = (b > 190) & (b - r > 8) & (g > 172) & (r > 145)
    # 橙框（细）
    orange = (r > 145) & (r < 255) & (r - g > 38) & (g > 60) & (g < 205) & (b < 160)
    cnt = np.zeros(orange.shape, np.int16)
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            cnt += np.roll(np.roll(orange, dy, 0), dx, 1).astype(np.int16)
    frame = orange & (cnt < 13)
    sat = a.max(axis=2) - a.min(axis=2)
    light = a.mean(axis=2)
    food = (~bg) & (~frame) & ((sat > 40) | (light > 200))

    balls = []
    for x in COLS:
        x1, x2 = max(0, x - 15), min(W, x + 15)
        for (y0, y1) in BANDS:
            col = food[:, x1:x2].sum(axis=1)
            st = None
            for y in range(y0, y1):
                if col[y] >= 15:
                    if st is None:
                        st = y
                else:
                    if st is not None:
                        if y - st >= 13:
                            balls.append(dict(x=x, y0=st, y1=y - 1, y=(st + y - 1) // 2))
                        st = None
            if st is not None and y1 - st >= 13:
                balls.append(dict(x=x, y0=st, y1=y1 - 1, y=(st + y1 - 1) // 2))
    return a, balls


def feature(a, ball):
    """取丸子中心区域的 12x12 RGB 特征"""
    x = ball["x"]; y = ball["y"]
    hh = max(8, min(20, (ball["y1"] - ball["y0"]) // 2))
    patch = a[y - hh:y + hh + 1, x - 11:x + 12]
    if patch.size == 0:
        return None, None
    im = Image.fromarray(patch.astype("uint8")).resize((12, 12), Image.LANCZOS)
    v = np.array(im).astype(float).flatten()
    return v, patch


def main():
    img = grab()
    a, balls = detect(img)
    feats = []
    for b in balls:
        v, patch = feature(a, b)
        if v is None:
            continue
        b["feat"] = v
        feats.append(b)

    # 贪心聚类
    clusters = []   # list of dict(centroid, members=[ball])
    TH = 42.0       # 特征距离阈值（0-255 尺度下的平均差）
    for b in feats:
        v = b["feat"]
        best, bd = None, 1e9
        for c in clusters:
            d = float(np.abs(v - c["centroid"]).mean())
            if d < bd:
                bd, best = d, c
        if best is not None and bd < TH:
            best["members"].append(b)
            best["centroid"] = np.mean([m["feat"] for m in best["members"]], axis=0)
        else:
            clusters.append(dict(centroid=v.copy(), members=[b]))

    # 按成员数排序
    clusters.sort(key=lambda c: -len(c["members"]))

    # 联系表
    CELL = 64
    PAD = 6
    rows = len(clusters)
    canvas = Image.new("RGB", (CELL * 5 + 90, (CELL + PAD) * rows + PAD), (250, 250, 250))
    dr = ImageDraw.Draw(canvas)
    lines = []
    for i, c in enumerate(clusters, 1):
        cy = PAD + (i - 1) * (CELL + PAD)
        dr.text((4, cy + CELL // 2), "G%d" % i, fill=(0, 0, 0))
        # 最多显示 4 个代表
        reps = c["members"][:4]
        for j, m in enumerate(reps):
            x = m["x"]; y = m["y"]
            hh = 24
            patch = a[max(0, y - hh):y + hh, max(0, x - 22):x + 22]
            if patch.size == 0:
                continue
            pim = Image.fromarray(patch.astype("uint8")).resize((CELL, CELL), Image.LANCZOS)
            canvas.paste(pim, (90 + j * CELL, cy))
        lines.append("G%-2d 数量=%d  成员: %s" % (
            i, len(c["members"]),
            ", ".join("(%d,%d)" % (m["x"], m["y"]) for m in c["members"])))
    canvas.save(os.path.join(OUT, "clusters.png"))

    # 文字
    out = ["共 %d 类，%d 颗丸子" % (len(clusters), len(feats)), ""]
    out += lines
    open(os.path.join(OUT, "clusters.txt"), "w", encoding="utf-8").write("\n".join(out))
    json.dump([dict(g=i + 1, members=[dict(x=m["x"], y=m["y"]) for m in c["members"]])
               for i, c in enumerate(clusters)],
              open(os.path.join(OUT, "balls.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("\n".join(out))


if __name__ == "__main__":
    main()
