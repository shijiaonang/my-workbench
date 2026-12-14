#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师循环.py —— 自动循环：进关 → 扩格 → 收集 → 装满补单 → 通关/失败 → 重来

把已验证的四个部件串起来：
  整理师进关.ensure_level()      自动处理弹窗/主界面
  整理师订单名.read_names()      读本局三个订单的名字
  整理师自动通关v2.play()         只点属于这些名字的道具
  装满按钮                       差得多时补满

用法：python 整理师循环.py [局数]
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
FILL_X = [175, 255, 335]


def snapshot():
    import urllib.request
    from PIL import Image
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def save(im, name):
    im.save(os.path.join(OUT, name), "JPEG", quality=95)


def read_counters(im):
    """从画面读三个订单的 (cur,max) —— 交给 整理师OCR 的思路太脆，
    这里改成返回三个「数字条」的哈希，用于比较是否变化"""
    import numpy as np
    boxes = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
    return [np.array(im.crop(b)).astype(np.int16) for b in boxes]


def one_level(verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")
    P = importlib.import_module("整理师自动通关v2")

    if not I.ensure_level():
        print("进不去关卡")
        return False

    # 扩格
    s = S.latest() or {}
    if (s.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)
        s = S.latest() or {}
        if verbose:
            print("扩格 → slots=%s" % s.get("bufferSlots"))

    names = N.read_names()
    print("订单:", names)
    wanted = set(n for n in names if n)
    if not wanted:
        print("订单名没识别出来")
        return False

    P.play(45)
    return True


def main(rounds=5):
    for i in range(rounds):
        print("=" * 40)
        print("第 %d 局" % (i + 1))
        try:
            one_level()
        except Exception as e:
            print("异常:", e)
        im = snapshot()
        save(im, "loop_%d.jpg" % i)
        print("画面已存 loop_%d.jpg" % i)
        time.sleep(2)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 5)
