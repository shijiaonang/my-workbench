#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师订单名.py —— 从画面识别三个订单盒的**名字**（帽子/高跟鞋/衣架/包包…）

为什么需要：订单位置每局会轮换，之前按「位置」学到的映射会错位。
只有按**名字**对应才对。

做法：
  三个订单名区域（原图坐标，已实测能清晰看到「帽子」）：
      box0 (100,122)-(205,158)
      box1 (215,122)-(320,158)
      box2 (330,122)-(435,158)
  裁出来 → 二值化 → 与模板目录 data/ordertpl/<名字>.png 比对
  模板可用 learn() 现场采集。
"""
import sys, os, json, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
TPL = os.path.join(OUT, "ordertpl")
BOXES = [(100, 122, 205, 158), (215, 122, 320, 158), (330, 122, 435, 158)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def norm(img, box, size=(64, 20)):
    c = img.crop(box).convert("L")
    a = np.array(c).astype(int)
    # 文字是深褐色描边 + 浅底 → 取暗像素作为笔画
    thr = a.mean() - 25
    b = (a < thr).astype(np.uint8) * 255
    im = Image.fromarray(b)
    # 去掉边框：找非零的行列范围
    arr = np.array(im)
    ys, xs = np.where(arr > 0)
    if len(ys) < 10:
        return None
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    im = im.resize(size, Image.LANCZOS)
    return (np.array(im) > 110).astype(np.float32)


def learn(name, idx=None):
    """采集当前画面上某个订单盒的名字作为模板"""
    img = snap()
    os.makedirs(TPL, exist_ok=True)
    idxs = range(3) if idx is None else [idx]
    for i in idxs:
        v = norm(img, BOXES[i])
        if v is None:
            print("box%d 没读到文字" % i)
            continue
        Image.fromarray((v * 255).astype(np.uint8)).save(os.path.join(TPL, "%s.png" % name))
        print("已保存模板 %s（来自 box%d）" % (name, i))
        return name
    return None


def load_tpl():
    t = {}
    if not os.path.isdir(TPL):
        return t
    for f in os.listdir(TPL):
        if not f.endswith(".png") or f.startswith("cur_"):
            continue
        a = np.array(Image.open(os.path.join(TPL, f)).convert("L"))
        t[f[:-4]] = (a > 110).astype(np.float32)
    return t


def read_names(strict=0.06):
    """返回三个订单盒的名字（识别不出时为 None）

    ★ 关键：必须用**绝对距离阈值**（默认 0.06），不能只取最近邻。
      缺模板时最近邻会让「最像的那个」冒充正确答案，
      曾导致「衣架」被误读成「帽子」（距离 0.0922），整盘判定错乱。
    """
    img = snap()
    tpl = load_tpl()
    res = []
    for i, b in enumerate(BOXES):
        v = norm(img, b)
        if v is None or not tpl:
            res.append(None)
            continue
        best, bd = None, 1e9
        for name, t in tpl.items():
            if t.shape != v.shape:
                continue
            d = float(np.abs(v - t).mean())
            if d < bd:
                bd, best = d, name
        res.append(best if bd < strict else None)
    return res


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "learn":
        if len(sys.argv) > 3:
            learn(sys.argv[2], int(sys.argv[3]))
        else:
            learn(sys.argv[2])
    else:
        print("模板:", list(load_tpl().keys()))
        print("当前订单名:", read_names())
