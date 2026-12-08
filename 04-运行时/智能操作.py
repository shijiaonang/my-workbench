#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
智能操作.py —— 用「列指纹」验证每一步操作（不依赖颜色识别）

原理（可靠、无歧义）：
  把每一列 x 在棋盘区域内的像素取一个指纹。
  · 拿取成功后：**源列**的指纹会变
  · 放下成功后：**目标列**的指纹会变
  所以不需要知道"手里有没有货"，只要看"哪一列变了"。

用法：
  python 智能操作.py move 213 610 154 630
     → 从 x=213,y=610 拿，放到 x=154,y=630
     → 自动报告：源列变了没 / 目标列变了没

  python 智能操作.py sig         打印 7 列当前指纹
  python 智能操作.py check 213   打印该列指纹
"""
import os, sys, io, json, time, hashlib
import numpy as np
import urllib.request
from PIL import Image

BASE = "http://127.0.0.1:31238"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "07-网页外壳", "data")
HWND = int(os.environ.get("GAME_HWND", "0"))
COLS = [36, 95, 154, 213, 272, 331, 390]
BOARD = (265, 695)      # 棋盘 y 范围


def shot(save=None):
    h = HWND or json.loads(urllib.request.urlopen(BASE + "/api/game/current", timeout=15).read()).get("hwnd")
    with urllib.request.urlopen(BASE + "/api/game/snapshot?hwnd=%d" % h, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error"))
    img = Image.open(io.BytesIO(__import__("base64").b64decode(d["base64"]))).convert("RGB")
    if save:
        img.save(os.path.join(OUT, save), "JPEG", quality=95)
    return np.array(img).astype(np.uint8)


def click(x, y):
    q = urllib.request.Request(BASE + "/api/game/ai-action",
                               data=json.dumps({"op": "click", "x": int(x), "y": int(y)}).encode(),
                               headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(q, timeout=20) as r:
        return json.loads(r.read())


def colpatch(a, x):
    """某列的像素块"""
    y0, y1 = BOARD
    x1, x2 = max(0, x - 18), min(a.shape[1], x + 18)
    return a[y0:y1, x1:x2].astype(np.int16)


def sig(a, x):
    """某列的指纹（保留兼容）"""
    return hashlib.md5(colpatch(a, x).tobytes()).hexdigest()[:10]


def col_diff(a1, a2, x):
    """两帧在某列的平均像素差"""
    p1, p2 = colpatch(a1, x), colpatch(a2, x)
    if p1.shape != p2.shape:
        return 999.0
    return float(np.abs(p1 - p2).mean())


def all_sig(a):
    return {x: sig(a, x) for x in COLS}


def diff_cols(a1, a2, thresh=3.5):
    """返回平均像素差超过阈值的列"""
    return [x for x in COLS if col_diff(a1, a2, x) > thresh]


def move(sx, sy, tx, ty, verbose=True):
    a0 = shot(); 
    click(sx, sy); time.sleep(1.6)
    a1 = shot()
    ch1 = diff_cols(a0, a1)
    ok_pick = sx in ch1
    if verbose:
        print("  拿取: 变动列 %s -> %s" % (ch1, "源列已变(成功)" if ok_pick else "源列没变(失败)"))

    click(tx, ty); time.sleep(2.0)
    a2 = shot()
    ch2 = diff_cols(a1, a2)
    ok_drop = any(abs(c - tx) <= 2 for c in ch2)
    if verbose:
        print("  放下: 变动列 %s -> %s" % (ch2, "目标列已变(成功)" if ok_drop else "目标列没变(失败)"))
    Image.fromarray(a2).save(os.path.join(OUT, "move_last.jpg"), "JPEG", quality=95)
    return dict(pick_ok=ok_pick, pick_changed=ch1, drop_ok=ok_drop, drop_changed=ch2)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "sig"
    if cmd == "sig":
        a = shot("sig.jpg"); print(all_sig(a))
    elif cmd == "move":
        sx, sy, tx, ty = map(int, sys.argv[2:6])
        r = move(sx, sy, tx, ty)
        print(json.dumps(r, ensure_ascii=False))
    elif cmd == "check":
        a = shot("sig.jpg"); print(sig(a, int(sys.argv[2])))
