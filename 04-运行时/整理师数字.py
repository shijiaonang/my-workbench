#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师数字.py —— 精确读三个订单的 cur/max（2026-12-09 校准版）

数字精确区域（实测清晰可读 "2/6" "3/5"）：
    订单0  (105,160)-(160,190)
    订单1  (225,160)-(280,190)
    订单2  (345,160)-(400,190)

数字是**白色填充 + 深棕描边**，底色是深红/棕（暗）。
所以判据：像素 RGB 三通道都 > 200 → 笔画。

识别：切出 3 个字符（大数字 / 斜杠 / 小数字），各自归一化后与手写 0-9 字模比对。
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOXES = [(105, 160, 160, 190), (225, 160, 280, 190), (345, 160, 400, 190)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def _chars(img, box, scale=8):
    c = img.crop(box).resize(((box[2] - box[0]) * scale, (box[3] - box[1]) * scale),
                             Image.LANCZOS)
    a = np.array(c).astype(int)
    white = (a[:, :, 0] > 185) & (a[:, :, 1] > 185) & (a[:, :, 2] > 185)
    # 去掉背景白条：整行几乎全白的行不是笔画
    rowfrac = white.mean(axis=1)
    white[rowfrac > 0.85, :] = False
    # 再去掉整列几乎全白的列
    colfrac = white.mean(axis=0)
    white[:, colfrac > 0.85] = False
    cols = white.sum(axis=0)
    if cols.max() == 0:
        return []
    thr = max(3, cols.max() * 0.10)
    runs, st = [], None
    for i, v in enumerate(cols):
        if v >= thr:
            if st is None:
                st = i
        else:
            if st is not None:
                if i - st >= 6:
                    runs.append((st, i - 1))
                st = None
    if st is not None:
        runs.append((st, len(cols) - 1))
    out = []
    for (x1, x2) in runs:
        sub = white[:, x1:x2 + 1]
        rows = sub.sum(axis=1)
        ys = np.where(rows > 0)[0]
        if len(ys) < 6:
            continue
        out.append(sub[ys[0]:ys[-1] + 1, :])
    return out


def _norm(sub, n=14):
    im = Image.fromarray((sub * 255).astype(np.uint8)).resize((n, n), Image.LANCZOS)
    return (np.array(im) > 110).astype(np.float32)


FONTS = {
    "0": ["0111110", "1100011", "1100111", "1101011", "1110011", "1100011", "0111110"],
    "1": ["0011000", "0111000", "0011000", "0011000", "0011000", "0011000", "0111110"],
    "2": ["0111110", "1100011", "0000011", "0000110", "0001100", "0011000", "1111111"],
    "3": ["0111110", "1100011", "0000011", "0011110", "0000011", "1100011", "0111110"],
    "4": ["0000110", "0001110", "0010110", "0100110", "1111111", "0000110", "0000110"],
    "5": ["1111111", "1100000", "1111110", "0000011", "0000011", "1100011", "0111110"],
    "6": ["0011110", "0110000", "1100000", "1111110", "1100011", "1100011", "0111110"],
    "7": ["1111111", "0000011", "0000110", "0001100", "0011000", "0011000", "0011000"],
    "8": ["0111110", "1100011", "1100011", "0111110", "1100011", "1100011", "0111110"],
    "9": ["0111110", "1100011", "1100011", "0111111", "0000011", "0000110", "0111100"],
}


def _tpl(n=14):
    t = {}
    for k, rows in FONTS.items():
        im = Image.new("L", (n, n), 0)
        px = im.load()
        h, w = len(rows), len(rows[0])
        for y in range(n):
            for x in range(n):
                if rows[int(y * h / n)][int(x * w / n)] == "1":
                    px[x, y] = 255
        t[k] = (np.array(im) > 110).astype(np.float32)
    return t


T = _tpl()


def _recognize(sub):
    a = _norm(sub)
    best, bd = None, 1e9
    for k, t in T.items():
        d = float(np.abs(a - t).mean())
        if d < bd:
            bd, best = d, k
    return best if bd < 0.30 else None


def read_one(img, box):
    subs = _chars(img, box)
    if len(subs) < 2:
        return None
    ds = [_recognize(s) for s in subs]
    ds = [d for d in ds if d]
    if len(ds) >= 2:
        try:
            return (int(ds[0]), int(ds[-1]))
        except Exception:
            return None
    return None


def read_orders(img=None):
    img = img or snap()
    return [read_one(img, b) for b in BOXES]


def debug(img=None):
    img = img or snap()
    for i, b in enumerate(BOXES):
        subs = _chars(img, b)
        print("订单%d 字符数=%d 识别=%s" % (i, len(subs), [_recognize(s) for s in subs]))


if __name__ == "__main__":
    debug()
    print("orders:", read_orders())
