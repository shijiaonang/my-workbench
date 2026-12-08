#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
读盘2.py —— 精确读盘（参考色最近邻 + 逐层扫描）

改进点（相对旧版）：
  1. 用「实测参考色」做最近邻分类，不靠模糊规则：
       浅粉(251,197,201) 绿(192,223,116) 黄(244,207,89) 玫粉(235,110,167)
       橙猫(240,160,80) 棕(125,92,68) 蓝(110,160,225) 白(246,246,246)
       奶牛 = 白底 + 黑斑（分别统计白/黑占比）
  2. 列坐标用实测：36/95/154/213/272/331/390（间距约 59px）
  3. 行带：R1 270-400, R2 425-555, R3 555-690
  4. 每列每行带内逐 3px 取样，按色变分段 → 每段一颗丸子，中心 y 可直接点击

输出 data/board.txt（人读）+ JSON（程序用）
"""
import os, sys, io, json, base64, urllib.request
import numpy as np
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "0"))

COLS = [36, 95, 154, 213, 272, 331, 390]
BANDS = [(272, 400, "R1"), (425, 555, "R2"), (556, 690, "R3")]

# 实测参考色
PALETTE = {
    "浅粉": (251, 197, 201),
    "绿":   (192, 223, 116),
    "黄":   (244, 207, 89),
    "玫粉": (235, 110, 167),
    "橙猫": (240, 160, 80),
    "棕":   (125, 92, 68),
    "蓝":   (110, 160, 225),
    "白":   (246, 246, 246),
}


def grab(hwnd=None):
    h = hwnd or HWND or json.loads(urllib.request.urlopen(BASE + "/api/game/current", timeout=15).read()).get("hwnd")
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % h, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot failed")
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def classify_px(rgb):
    """rgb: 单个 (r,g,b)。返回种类名或 None（背景/框）。"""
    r, g, b = rgb
    # 背景浅蓝
    if b > 190 and b - r > 8 and g > 172:
        return None
    # 橙框（细）—— 由调用方用厚度过滤，这里只做颜色判断
    best, bd = None, 1e9
    for name, (pr, pg, pb) in PALETTE.items():
        d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2
        if d < bd:
            bd, best = d, name
    # 距离太大 → 不认识
    if bd > 3600:          # 60^2
        return None
    return best


def classify_region(px):
    """px: Nx3 数组。综合判断（含奶牛：白+黑斑）"""
    if len(px) < 40:
        return None
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    white = ((r > 205) & (g > 205) & (b > 205)).mean()
    dark = ((r < 120) & (g < 120) & (b < 120)).mean()
    if white > 0.22 and dark > 0.015:
        return "奶牛"
    if white > 0.55:
        return "白"
    # 用中位色做最近邻
    med = np.median(px, axis=0)
    return classify_px((float(med[0]), float(med[1]), float(med[2])))


def read(hwnd=None):
    img = grab(hwnd)
    a = np.array(img).astype(int)
    H, W = a.shape[:2]
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    bg = (b > 190) & (b - r > 8) & (g > 172) & (r > 145)
    # 橙框（细）：橙色且 5x5 邻域不厚
    orange = (r > 150) & (r < 255) & (r - g > 40) & (g > 60) & (g < 200) & (b < 155)
    cnt = np.zeros(orange.shape, np.int16)
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            cnt += np.roll(np.roll(orange, dy, 0), dx, 1).astype(np.int16)
    frame = orange & (cnt < 13)

    result = {}
    for x in COLS:
        x1, x2 = max(0, x - 16), min(W, x + 16)
        for y0, y1, band in BANDS:
            rows = []
            for y in range(y0, y1, 3):
                px_all = a[y:y + 3, x1 + 3:x2 - 2].reshape(-1, 3).astype(float)
                fb = frame[y:y + 3, x1 + 3:x2 - 2].ravel()
                bb = bg[y:y + 3, x1 + 3:x2 - 2].ravel()
                sel = px_all[~fb & ~bb]
                if len(sel) < 25:
                    rows.append((y, None))
                    continue
                k = classify_region(sel)
                rows.append((y, k))

            # 连续同类 → 一颗丸子
            segs = []
            cur = None
            for y, k in rows:
                if k is None:
                    if cur:
                        segs.append(cur); cur = None
                    continue
                if cur and cur["kind"] == k and y - cur["y1"] <= 6:
                    cur["y1"] = y
                else:
                    if cur:
                        segs.append(cur)
                    cur = {"kind": k, "y0": y, "y1": y}
            if cur:
                segs.append(cur)

            items = []
            for s in segs:
                h = s["y1"] - s["y0"] + 3
                if h < 14:
                    continue
                items.append({"kind": s["kind"], "y": (s["y0"] + s["y1"]) // 2, "h": h})
            # 合并同种且重叠过近的（高光断裂）
            merged = []
            for it in items:
                if merged and merged[-1]["kind"] == it["kind"] and it["y"] - merged[-1]["y"] < 20:
                    merged[-1]["y"] = (merged[-1]["y"] + it["y"]) // 2
                    continue
                merged.append(it)
            result[(x, band)] = dict(x=x, band=band, items=merged)

    return result, img


def dump(result, img=None, tag="board"):
    lines = []
    for band in ["R1", "R2", "R3"]:
        row = [v for (x, b), v in result.items() if b == band]
        row.sort(key=lambda t: t["x"])
        cells = []
        for c in row:
            if not c["items"]:
                cells.append("x%d:空" % c["x"])
            else:
                cells.append("x%d:%s" % (c["x"], "/".join("%s@%d" % (i["kind"], i["y"]) for i in c["items"])))
        lines.append("%s | %s" % (band, "  ".join(cells)))
    txt = "\n".join(lines)
    open(os.path.join(OUT, tag + ".txt"), "w", encoding="utf-8").write(txt)
    if img is not None:
        img.save(os.path.join(OUT, tag + ".jpg"), "JPEG", quality=95)
    return txt


if __name__ == "__main__":
    res, img = read()
    print(dump(res, img))
