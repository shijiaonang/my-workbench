#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
自动点.py —— 带"点击后验证"的稳健操作器（贪吃小萌物专用）

为什么需要它：
  手工估串顶 y 坐标总有 10~30px 误差，导致点空。本工具改成：
    沿目标列上下扫描若干候选 y，每点一次立刻抓帧比较该列区域，
    一旦该列画面发生明显变化（丸子被拿走/换上），就认为点中了，停止试探。

核心接口：
  pick(cx, y_lo, y_hi)  → 在该列试探拿最顶部丸子，返回实际生效的 (x,y)
  drop(cx, y_lo, y_hi)  → 在该列试探放下手中丸子
  hand_empty()          → 判断手里是否空（中上部是否还有悬空物）
  state()               → 抓帧返回 numpy 数组

用法（作为库）：
  import 自动点 as A
  A.pick(95, 280, 400)
  A.drop(165, 580, 660)

也可以命令行：
  python 自动点.py state
  python 自动点.py pick 95 280 400
  python 自动点.py drop 165 580 660
"""
import sys, os, io, json, time
import numpy as np
import urllib.request
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")

HWND = int(os.environ.get("GAME_HWND", "20583702"))


def _api(path, body=None, timeout=20):
    if body is None:
        with urllib.request.urlopen(BASE + path, timeout=timeout) as r:
            return json.loads(r.read())
    q = urllib.request.Request(BASE + path, data=json.dumps(body).encode(),
                               headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(q, timeout=timeout) as r:
        return json.loads(r.read())


def click(x, y):
    return _api("/api/game/ai-action", {"op": "click", "x": int(x), "y": int(y)})


def state(save_name=None):
    """抓一帧 → numpy 数组"""
    d = _api("/api/game/snapshot?hwnd=%d" % HWND)
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot 失败")
    img = Image.open(io.BytesIO(__import__("base64").b64decode(d["base64"]))).convert("RGB")
    if save_name:
        img.save(os.path.join(OUT, save_name), "JPEG", quality=92)
    return np.array(img).astype(int)


def _coldiff(a, b, cx, y1, y2, half=14):
    """比较某列 [y1,y2) 区域的差异。"""
    s1 = a[y1:y2, max(0, cx - half):cx + half]
    s2 = b[y1:y2, max(0, cx - half):cx + half]
    if s1.size == 0 or s2.size == 0:
        return 0.0
    return float(np.abs(s1 - s2).mean())


def _floating(a):
    """估计"手里拿着"的像素量。

    手里拎起的丸子会跟着一根签子悬在画面**中部无架子的空带**里
    （实测 y≈390~470 这一横条，两边只有浅蓝背景）。
    这里只统计这片区域的非背景彩色像素。
    """
    reg = a[385:475, 60:360]
    r, g, b = reg[:, :, 0], reg[:, :, 1], reg[:, :, 2]
    bg = (b > 185) & (b - r > 5) & (g > 170)          # 浅蓝背景
    sat = reg.max(axis=2) - reg.min(axis=2)
    bright = reg.mean(axis=2)
    food = (~bg) & ((sat > 60) | (bright > 215))
    return int(food.sum())


def hand_empty(tol=2600):
    return _floating(state()) < tol


def pick(cx, y_lo, y_hi, step=7, thresh=6.0, verbose=True):
    """在该列上下试探，找能拿起顶部丸子的 y。返回 (x,y) 或 None。"""
    base = state()
    ys = list(range(y_lo, y_hi + 1, step))
    # 从中间开始向上下扩散，命中更快
    mid = ys[len(ys) // 2]
    ys.sort(key=lambda y: abs(y - mid))
    for y in ys:
        click(cx, y)
        time.sleep(0.85)
        cur = state()
        d = _coldiff(base, cur, cx, y_lo - 20, y_hi + 20)
        if verbose:
            print("  try y=%3d  diff=%.2f" % (y, d))
        if d > thresh:
            return (cx, y)
        base = cur
    return None


def drop(cx, y_lo, y_hi, step=7, verbose=True):
    """在目标列上下试探放下手中丸子。

    判定成功的标准不是"画面变了"（那样点到别处也会算成功），
    而是 **手里的悬空丸子消失**（_floating 明显下降）。
    """
    base = state()
    f0 = _floating(base)
    ys = list(range(y_lo, y_hi + 1, step))
    mid = ys[len(ys) // 2]
    ys.sort(key=lambda y: abs(y - mid))
    for y in ys:
        click(cx, y)
        time.sleep(1.0)
        cur = state()
        f1 = _floating(cur)
        if verbose:
            print("  drop y=%3d float %d -> %d" % (y, f0, f1))
        if f1 < f0 - 900:          # 手里明显空了 → 放成功
            return (cx, y)
        base = cur
    return None


def report(tag="state"):
    a = state(tag + ".jpg")
    print("mean=%.1f hand_float=%d" % (a.mean(), _floating(a)))
    return a


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "state"
    if cmd == "state":
        report()
    elif cmd == "pick":
        cx, lo, hi = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
        r = pick(cx, lo, hi)
        print("PICK ->", r)
    elif cmd == "drop":
        cx, lo, hi = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
        r = drop(cx, lo, hi)
        print("DROP ->", r)
    else:
        print("unknown cmd")
