#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师读单.py —— 从画面 OCR 读两个订单的 "cur/max" 数字（不依赖引擎模板）

为什么要 OCR：引擎里的 num 文本是模板占位（道具 5/6），真实值只画在画面上。

做法：把订单数字区裁成小块，放大后二值化，按「数字轮廓宽度」识别。
简化：只识别单个数字（0-6 够用），用固定字模比对。
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")

# 订单数字 "2/6" 这类的位置（实测，原图坐标）
# 从 ordzoom 看：帽子数字在 x 100-150, y 155-180；高跟鞋在 x 222-272
BOXES = {
    "帽子":   (100, 152, 152, 182),
    "高跟鞋": (222, 152, 274, 182),
    "衣架":   (372, 152, 424, 182),
}


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def crop_num(name, img=None):
    img = img or snap()
    b = BOXES.get(name)
    if not b:
        return None
    return img.crop(b)


def save_all(tag="ord"):
    img = snap()
    for k in BOXES:
        c = crop_num(k, img)
        if c:
            c.resize((c.width * 6, c.height * 6)).save(os.path.join(OUT, "%s_%s.png" % (tag, k)))
    return True


if __name__ == "__main__":
    save_all("ocr")
    print("saved", list(BOXES.keys()))
