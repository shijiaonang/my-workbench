#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
对比.py —— 一步操作 + 并排对比图（供人眼确认）

用法：
  python 对比.py move 源x 源y 目标x 目标y
  python 对比.py board                # 输出当前整盘大图
  python 对比.py col 213              # 输出某列放大图

每次 move 后会生成 data/cmp.png：左边是操作前，右边是操作后，各显示源列和目标列。
"""
import os, sys, io, json, time
import numpy as np
import urllib.request
from PIL import Image, ImageDraw

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "0"))
COLS = [36, 95, 154, 213, 272, 331, 390]


def shot(save=None):
    h = HWND or json.loads(urllib.request.urlopen(BASE + "/api/game/current", timeout=15).read()).get("hwnd")
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % h, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error"))
    img = Image.open(io.BytesIO(__import__("base64").b64decode(d["base64"]))).convert("RGB")
    if save:
        img.save(os.path.join(OUT, save), "JPEG", quality=95)
    return img


def click(x, y):
    q = urllib.request.Request(BASE + "/api/game/ai-action",
                               data=json.dumps({"op": "click", "x": int(x), "y": int(y)}).encode(),
                               headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(q, timeout=20) as r:
        return json.loads(r.read())


def col_crop(img, x, half=26, y0=265, y1=695):
    return img.crop((max(0, x - half), y0, min(img.width, x + half), y1))


def board_img(img, tag="board"):
    c = img.crop((0, 140, img.width, 700))
    c = c.resize((c.width * 2, c.height * 2), Image.LANCZOS)
    p = os.path.join(OUT, tag + ".png")
    c.save(p)
    return p


def move(sx, sy, tx, ty):
    before = shot("before.jpg")
    click(sx, sy)
    time.sleep(1.6)
    mid = shot("mid.jpg")
    click(tx, ty)
    time.sleep(2.0)
    after = shot("after.jpg")

    # 并排：左=操作前源/目标列，右=操作后源/目标列
    c1 = col_crop(before, sx); c2 = col_crop(before, tx)
    c3 = col_crop(after, sx);  c4 = col_crop(after, tx)
    w = c1.width + c2.width + 24
    h = max(c1.height, c2.height) + 28
    canvas = Image.new("RGB", (w * 2 + 30, h), (255, 255, 255))
    dr = ImageDraw.Draw(canvas)
    dr.text((2, 2), "BEFORE  src", fill=(0, 0, 0))
    canvas.paste(c1, (0, 24))
    dr.text((c1.width + 14, 2), "tgt", fill=(0, 0, 0))
    canvas.paste(c2, (c1.width + 12, 24))
    dr.text((w + 32, 2), "AFTER  src", fill=(200, 0, 0))
    canvas.paste(c3, (w + 30, 24))
    dr.text((w + 30 + c3.width + 14, 2), "tgt", fill=(200, 0, 0))
    canvas.paste(c4, (w + 30 + c3.width + 12, 24))
    canvas.save(os.path.join(OUT, "cmp.png"))
    return os.path.join(OUT, "cmp.png")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "board"
    if cmd == "move":
        sx, sy, tx, ty = map(int, sys.argv[2:6])
        p = move(sx, sy, tx, ty)
        print("saved", p)
    elif cmd == "board":
        img = shot("cur.jpg")
        print("saved", board_img(img))
    elif cmd == "col":
        x = int(sys.argv[2])
        img = shot("cur.jpg")
        c = col_crop(img, x, half=30)
        c = c.resize((c.width * 6, c.height * 6), Image.LANCZOS)
        p = os.path.join(OUT, "col_%d.png" % x)
        c.save(p)
        print("saved", p)
