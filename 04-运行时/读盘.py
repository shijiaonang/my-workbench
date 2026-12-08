#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
读盘.py v2 —— 逐行判色分段（丸子紧贴也能拆开）

对每一列每 4px 取一条横带，判出该带主色类别；连续同类合成一颗丸子。
输出每颗丸子的中心 y（可直接点击）与种类。

种类代号：
  COW 奶牛(白底黑斑) / WHT 白团子 / BLU 蓝 / GRN 绿 / YEL 黄团子 / CHK 黄小鸡
  CAT 橙猫 / ORG 橙团 / PNK 玫粉 / LPK 浅粉 / BRN 棕
"""
import os, io, json, base64, urllib.request
import numpy as np
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "20583702"))
COLS = [35, 95, 155, 215, 275, 335, 395]


def grab():
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % HWND, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot 失败")
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def classify_rgb(rm, gm, bm, white_ratio, dark_ratio, sat):
    """基于整条横带统计的类别判定（实测调参）"""
    if white_ratio > 0.26 and dark_ratio > 0.015:
        return "COW"
    if white_ratio > 0.55:
        return "WHT"
    if bm > rm + 30 and bm > 170:
        return "BLU"
    if gm > rm + 12 and gm > bm + 15 and gm > 150:
        return "GRN"
    if rm > 175 and gm > 185 and bm < 180 and gm - bm > 40:
        return "YEL" if gm >= 205 else "CHK"
    if rm > 180 and gm < 185 and bm < 150 and rm - gm > 55:
        return "ORG"
    if rm > 175 and bm > 150 and gm < 200 and bm - gm > 15:
        return "PNK" if gm < 180 else "LPK"
    if rm < 185 and gm < 155 and bm < 135 and rm >= gm >= bm:
        return "BRN"
    return None


def read_board(img=None, debug=False, verbose=False):
    if img is None:
        img = grab()
    a = np.array(img).astype(int)
    H, W = a.shape[:2]
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]

    bg = (b > 190) & (b - r > 8) & (g > 172) & (r > 145)
    # 橙框（细线）：橙色但邻域不厚
    orange = (r > 140) & (r < 253) & (r - g > 38) & (g > 60) & (g < 200) & (b < 160)
    cnt = np.zeros(orange.shape, np.int16)
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            cnt += np.roll(np.roll(orange, dy, axis=0), dx, axis=1).astype(np.int16)
    frame = orange & (cnt < 14)

    result = []
    for x in COLS:
        x1, x2 = max(0, x - 11), min(W, x + 11)
        rows = []
        for y in range(270, 686, 4):
            band = a[y:y + 4, x1:x2].reshape(-1, 3).astype(float)
            fb = frame[y:y + 4, x1:x2].ravel()
            bb_ = bg[y:y + 4, x1:x2].ravel()
            sel = band[~fb & ~bb_]
            if len(sel) < 12:
                rows.append((y, None))
                continue
            rm = sel[:, 0].mean(); gm = sel[:, 1].mean(); bm = sel[:, 2].mean()
            white = ((sel[:, 0] > 198) & (sel[:, 1] > 198) & (sel[:, 2] > 198)).mean()
            dark = ((sel[:, 0] < 130) & (sel[:, 1] < 130) & (sel[:, 2] < 130)).mean()
            sat = float((sel.max(axis=1) - sel.min(axis=1)).mean())
            k = classify_rgb(rm, gm, bm, white, dark, sat)
            rows.append((y, k))

        # 连续同类 → 一段
        segs = []
        cur = None
        for y, k in rows:
            if k is None:
                if cur:
                    segs.append(cur); cur = None
                continue
            if cur and cur[0] == k and y - cur[2] <= 8:
                cur = (k, cur[1], y)
            else:
                if cur:
                    segs.append(cur)
                cur = (k, y, y)
        if cur:
            segs.append(cur)

        items = []
        for k, s, e in segs:
            h = e - s + 4
            if h < 14:
                continue
            items.append(dict(kind=k, y=(s + e) // 2, h=h, y0=s, y1=e))

        # 合并因高光断裂的同类（间距小）
        clean = []
        for it in items:
            if clean and it["kind"] == clean[-1]["kind"] and it["y"] - clean[-1]["y"] <= 20:
                clean[-1]["y"] = (clean[-1]["y"] + it["y"]) // 2
                clean[-1]["y1"] = it["y1"]
                continue
            clean.append(it)

        result.append(dict(x=x, items=clean))

    if debug:
        lines = []
        for c in result:
            lines.append("x=%3d: %s" % (c["x"],
                " | ".join("%s@%d(h%d)" % (i["kind"], i["y"], i["h"]) for i in c["items"]) or "EMPTY"))
        open(os.path.join(OUT, "read.txt"), "w", encoding="utf-8").write("\n".join(lines))
    return result


if __name__ == "__main__":
    b = read_board(debug=True)
    for c in b:
        print("x=%3d: %s" % (c["x"], " | ".join("%s@%d" % (i["kind"], i["y"]) for i in c["items"]) or "EMPTY"))
