#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
执行.py —— 安全的「拿-放-交付」原子操作（贪吃小萌物）

核心安全规则（2026-12-04 血泪教训）：
  **点同一列时，如果手里是空的，点击会变成"拿取"，会把目标串的丸子偷走！**
  所以每次点击前必须先判断"手里有没有货"，再决定这次点击是"拿"还是"放"。

判断"手里有货"的方法：
  手持的丸子会悬在画面中部（订单盒下方、棋盘上方那条无架子的空带），
  实测位置 y≈555~640 左右会跟着鼠标走；更稳的做法是：
  比较「点击前后画面中部区域」是否出现新的彩色团块。

接口：
  hand()        -> True/False  手里是否有货
  click(x,y)    -> dict
  pick(cx, cy)  -> 拿（要求 hand()==False）
  drop(cx, cy)  -> 放（要求 hand()==True）
  deliver(box)  -> 点订单盒交付（box=1/2）
"""
import os, io, json, time, sys
import numpy as np
import urllib.request
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "0"))

# 手持丸子的悬停带（实测）：订单盒正下方、第一行烤架上方
HAND_BAND = (525, 600)     # y 范围
HAND_X = (60, 360)         # x 范围


def _hwnd():
    global HWND
    if not HWND:
        with urllib.request.urlopen(BASE + "/api/game/current", timeout=15) as r:
            HWND = json.loads(r.read()).get("hwnd") or 0
    return HWND


def shot(save=None):
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % _hwnd(), timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot failed")
    img = Image.open(io.BytesIO(__import__("base64").b64decode(d["base64"]))).convert("RGB")
    if save:
        img.save(os.path.join(OUT, save), "JPEG", quality=95)
    return np.array(img).astype(int)


def click(x, y):
    q = urllib.request.Request(BASE + "/api/game/ai-action",
                               data=json.dumps({"op": "click", "x": int(x), "y": int(y)}).encode(),
                               headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(q, timeout=20) as r:
        return json.loads(r.read())


def _hand_pixels(a):
    y0, y1 = HAND_BAND
    x0, x1 = HAND_X
    reg = a[y0:y1, x0:x1]
    r, g, b = reg[:, :, 0], reg[:, :, 1], reg[:, :, 2]
    bg = (b > 185) & (b - r > 5) & (g > 170)
    sat = reg.max(axis=2) - reg.min(axis=2)
    bright = reg.mean(axis=2)
    food = (~bg) & ((sat > 55) | (bright > 210))
    return int(food.sum())


def hand(threshold=2500, save=None):
    """手里有货 True / 空 False"""
    a = shot(save)
    n = _hand_pixels(a)
    return n > threshold


def info(save=None):
    a = shot(save)
    return dict(hand_px=_hand_pixels(a), mean=float(a.mean()))


def pick(cx, cy, expect_empty=True):
    """拿：先确认手里空，再点。返回 (ok, 变化量)"""
    if expect_empty and hand():
        return (False, -1.0, "手里已有货，拒绝拿取")
    before = shot()
    click(cx, cy)
    time.sleep(1.2)
    after = shot()
    d = float(np.abs(before - after).mean())
    return (d > 2.0, d, "pick")


def drop(cx, cy):
    """放：先确认手里有货，再点。返回 (ok, 变化量)"""
    if not hand():
        return (False, -1.0, "手里是空的，拒绝点击（防止误拿）")
    before = shot()
    click(cx, cy)
    time.sleep(1.4)
    after = shot()
    d = float(np.abs(before - after).mean())
    return (d > 2.0, d, "drop")


def deliver(box=1):
    """点订单盒交付。box=1 左盒，box=2 右盒"""
    x = 55 if box == 1 else 145
    y = 215
    before = shot()
    click(x, y)
    time.sleep(2.0)
    after = shot()
    return (float(np.abs(before - after).mean()),)


def progress(a=None):
    """读进度条：返回蓝色填充的右端 x（越大进度越多）"""
    if a is None:
        a = shot()
    p = a[186:212, 150:300]
    r, g, b = p[:, :, 0], p[:, :, 1], p[:, :, 2]
    m = (b > 150) & (b - r > 55) & (g > 95)
    ys, xs = np.where(m)
    return int(xs.max()) + 150 if len(xs) else 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "info"
    if cmd == "info":
        print(info("chk.jpg"))
        print("progress_x =", progress())
    elif cmd == "hand":
        print("hand =", hand())
    elif cmd == "progress":
        print("progress_x =", progress())
