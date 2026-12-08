#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
读盘3.py —— 基于实测 RGB 的精确读盘（2026-12-04 实测校准）

实测参考色（来自本关真实采样，median RGB）：
    玫粉 (234,114,169)   ← G 很低，最好认
    浅粉 (253,199,202)   ← G≈199
    白   (253,242,243)   ← G≈242
    黄   (247,208, 92)
    绿   (190,222,115)
    蓝   (140,175,222)
    棕   (120, 88, 64)
    橙猫 (240,160, 80)
    奶牛 = 白底 + 深色斑点（白占比高 且 有暗像素）

判别靠 G 通道 + 饱和度就能把这些分开，不需要猜。

用法：  python 读盘3.py           打印整盘
        python 读盘3.py row 1     只看第一行
"""
import os, sys, io, json, base64, urllib.request
import numpy as np
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "116657744"))

COLS = [36, 95, 154, 213, 272, 331, 390]
BANDS = [(268, 405), (415, 560), (562, 693)]


def grab(save="rd3.jpg"):
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % HWND, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error"))
    img = Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")
    if save:
        img.save(os.path.join(OUT, save), "JPEG", quality=96)
    return np.array(img).astype(np.int16)


def classify(patch):
    """patch: Nx3 int。返回种类名或 None（背景）"""
    r, g, b = patch[:, 0], patch[:, 1], patch[:, 2]
    mr, mg, mb = float(np.median(r)), float(np.median(g)), float(np.median(b))
    white_ratio = ((r > 205) & (g > 205) & (b > 205)).mean()
    dark_ratio = ((r < 140) & (g < 140) & (b < 140)).mean()

    # 背景浅蓝
    if mb > 195 and mb - mr > 8 and mg > 180:
        return None

    # 奶牛：大片白 + 有深色斑
    if white_ratio > 0.20 and dark_ratio > 0.02:
        return "奶牛"
    # 纯白
    if mr > 235 and mg > 228 and mb > 228 and (mr - mg) < 18:
        return "白"
    # 玫粉：G 很低
    if mr > 195 and mg < 155 and mb > 130 and (mr - mg) > 70:
        return "玫粉"
    # 浅粉
    if mr > 235 and 175 < mg < 220 and 175 < mb < 220 and 35 < (mr - mg) < 75:
        return "浅粉"
    # 黄
    if mr > 225 and 185 < mg < 225 and mb < 130:
        return "黄"
    # 绿
    if mg > 195 and 160 < mr < 215 and mb < 165 and (mg - mb) > 50:
        return "绿"
    # 蓝
    if mb > 190 and (mb - mr) > 40 and (mb - mg) > 25:
        return "蓝"
    # 棕
    if mr < 165 and mg < 140 and mb < 125 and (mr - mb) > 25:
        return "棕"
    # 橙猫：橙但比黄红
    if mr > 220 and 130 < mg < 190 and mb < 130 and (mr - mg) > 55:
        return "橙猫"
    return "?"


def read_board(a):
    H, W = a.shape[:2]
    board = {}
    for x in COLS:
        x1, x2 = max(0, x - 13), min(W, x + 13)
        for (y0, y1) in BANDS:
            # 每 4px 采样一次，取该行中位色
            seq = []
            for y in range(y0, y1, 4):
                patch = a[y:y + 4, x1:x2].reshape(-1, 3)
                seq.append((y, classify(patch)))
            # 连续同类合并成一颗
            balls = []
            cur = None
            for y, k in seq:
                if k is None or k == "?":
                    if cur:
                        balls.append(cur); cur = None
                    continue
                if cur and cur["kind"] == k and y - cur["y1"] <= 6:
                    cur["y1"] = y
                else:
                    if cur:
                        balls.append(cur)
                    cur = {"kind": k, "y0": y, "y1": y}
            if cur:
                balls.append(cur)
            items = []
            for bd in balls:
                h = bd["y1"] - bd["y0"] + 4
                if h < 18:
                    continue
                items.append({"kind": bd["kind"], "y": (bd["y0"] + bd["y1"]) // 2, "h": h})
            board[(x, (y0, y1))] = items
    return board


def fmt(board):
    lines = []
    for bi, (y0, y1) in enumerate(BANDS, 1):
        cells = []
        for x in COLS:
            items = board[(x, (y0, y1))]
            if not items:
                cells.append("x%3d:—" % x)
            else:
                cells.append("x%3d:%s" % (x, "/".join("%s@%d" % (i["kind"], i["y"]) for i in items)))
        lines.append("R%d  %s" % (bi, "  ".join(cells)))
    return "\n".join(lines)


if __name__ == "__main__":
    a = grab()
    b = read_board(a)
    txt = fmt(b)
    open(os.path.join(OUT, "rd3.txt"), "w", encoding="utf-8").write(txt)
    print(txt)
