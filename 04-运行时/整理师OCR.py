#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师OCR.py —— 读画面上两个订单的 cur/max（小数字，字模比对）

数字框（原图坐标，已验证「3/6」清晰）：
  帽子   (100,152)-(152,182)
  高跟鞋 (222,152)-(274,182)
  衣架   (372,152)-(424,182)

方法：
  1. 裁出数字条，放大 6 倍
  2. 取暗色像素（数字是深棕描边 + 白填充）→ 用「白色填充」区域
  3. 按列投影切出 3 个字符（cur / "/" / max）
  4. 每个字符按 7x10 网格采样，与内置字模比对

为了稳，字模直接在第一次运行时自动采集（用用户能看清的画面），
或者用手写的 0-9 骨架。
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BOXES = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def digits_of(img, box, scale=8):
    """返回该区域里每个字符的二值图（1=笔画）"""
    c = img.crop(box)
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    a = np.array(c).astype(int)
    # 数字是白填充 + 深色描边；取「很亮」的像素作为笔画主体
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    w = (r > 225) & (g > 225) & (b > 225)
    # 列投影
    cols = w.sum(axis=0)
    thr = max(2, cols.max() * 0.12) if cols.max() > 0 else 1
    runs = []
    st = None
    for i, v in enumerate(cols):
        if v >= thr:
            if st is None:
                st = i
        else:
            if st is not None:
                if i - st >= 4:
                    runs.append((st, i - 1))
                st = None
    if st is not None:
        runs.append((st, len(cols) - 1))
    out = []
    for (x1, x2) in runs:
        sub = w[:, x1:x2 + 1]
        rows = sub.sum(axis=1)
        ys = np.where(rows >= 1)[0]
        if len(ys) < 4:
            continue
        y1, y2 = ys[0], ys[-1]
        sub = sub[y1:y2 + 1, :]
        out.append(sub)
    return out


def norm(sub, n=12):
    im = Image.fromarray((sub * 255).astype(np.uint8))
    im = im.resize((n, n), Image.LANCZOS)
    return (np.array(im) > 110).astype(np.float32)


# 手写 0-9 骨架（12x12 的粗笔画），够区分小数字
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


def build_templates(n=12):
    t = {}
    for k, rows in FONTS.items():
        img = Image.new("L", (n, n), 0)
        px = img.load()
        h = len(rows)
        w = len(rows[0])
        for y in range(n):
            for x in range(n):
                sy = int(y * h / n)
                sx = int(x * w / n)
                if rows[sy][sx] == "1":
                    px[x, y] = 255
        t[k] = (np.array(img) > 110).astype(np.float32)
    return t


TEMPLATES = build_templates()


def read_num(sub):
    if sub is None or sub.size == 0:
        return None
    a = norm(sub)
    best, bd = None, 1e9
    for k, t in TEMPLATES.items():
        d = float(np.abs(a - t).mean())
        if d < bd:
            bd, best = d, k
    if bd > 0.34:
        return None
    return best


def read_orders():
    """返回 [(cur, max), ...]"""
    img = snap()
    res = []
    for i, box in enumerate(BOXES):
        subs = digits_of(img, box)
        if len(subs) < 2:
            res.append(None)
            continue
        d = [read_num(s) for s in subs]
        d = [x for x in d if x]
        if len(d) >= 2:
            res.append((int(d[0]), int(d[-1])))
        else:
            res.append(None)
    return res


if __name__ == "__main__":
    img = snap()
    for name, box in zip(["帽子", "高跟鞋", "衣架"], BOXES):
        subs = digits_of(img, box)
        ds = [read_num(s) for s in subs]
        print("%-6s 字符数 %d  识别 %s" % (name, len(subs), ds))
    print("orders:", read_orders())
