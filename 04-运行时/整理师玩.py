#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师玩.py —— 全自动收集：用引擎坐标精确点，用订单数字判断类型

核心（2026-12-09 突破）：
  ★ 道具节点的世界坐标可以直接读出来，换算成屏幕坐标后**点得准**
  ★ 每个道具点一下就知道它加到了哪个订单（看订单数字哪个变）
  ★ 所以可以做到：只点"订单要的那一种"，绝不让杂物占暂存格

用法：
  python 整理师玩.py status      看当前订单需求 + 已收集
  python 整理师玩.py items       列出所有道具屏幕坐标
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# 订单计数区域（已实测：两个订单的数字位置）
COUNT_BOXES = [(105, 128, 200, 168), (240, 128, 340, 168)]


def snap():
    import importlib, base64, io, urllib.request
    from PIL import Image
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def counts(img=None):
    """返回两个订单的 (已交, 需求)。数字用模板匹配太麻烦，先用 OCR 式粗读"""
    import numpy as np
    img = img or snap()
    res = []
    for (x1, y1, x2, y2) in COUNT_BOXES:
        sub = img.crop((x1, y1, x2, y2))
        res.append(sub)
    return res


def picked():
    import importlib
    S = importlib.import_module("整理师状态")
    return (S.latest() or {}).get("picked") or []


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "status":
        p = picked()
        print("暂存格已用:", len(p))
        print("picked:", p)
        import importlib
        D = importlib.import_module("整理师道具")
        its = D.items()
        vis = [i for i in its if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
        print("场景内可见道具:", len(vis), "（总 %d）" % len(its))
