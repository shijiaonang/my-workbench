#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师通关第2关.py —— 针对性策略：手collect已映射的两单 + 用「装满」处理未映射的两单

第 2 关共 4 单，同时只显示 2 单：
  第一轮：帽子 6 + 高跟鞋 5
  第二轮：衣架 6 + 包包 5

已知映射（data/asset_name.json）：
  帽子 9 个、高跟鞋 8 个、包包 6 个 —— 这三类能手动收
  衣架 —— 没有映射（场景里没找到可点的衣架道具）

策略：
  1. 帽子/高跟鞋出现时 → 手动收（映射足）
  2. 衣架/包包出现时 → 用「装满」广告一次补齐（每关 2 次）
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
FILL_X = {0: 175, 1: 255, 2: 335}      # 三个订单盒的「装满」按钮
SLOT_X = [145, 195, 245, 295, 345, 395, 445]
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def occ(im):
    a = np.array(im).astype(int)
    n = 0
    for x in SLOT_X:
        p = a[205:228, x - 12:x + 12]
        if p.size:
            s = p.max(axis=2) - p.min(axis=2)
            if (s > 75).mean() > 0.35:
                n += 1
    return n


def strips(im):
    return [np.array(im.crop(b)).astype(np.int16) for b in STRIPS]


def items():
    import importlib
    T = importlib.import_module("整理师")
    js = ("(function(){var sc=window.cc.director.getScene();var cv=window.cc.view;"
          "var vis=cv.getVisibleSize();var sx=cv.getScaleX(),sy=cv.getScaleY();var H=629;"
          "var out=[];function w(n){if(/^item_\\d+$/.test(n.name||'')){"
          "var p=null,aid='';try{p=n.getWorldPosition();}catch(e){}"
          "try{var g=n['$gobj'];var dt=g.data;if(dt){var o=(typeof dt==='string')?JSON.parse(dt):dt;aid=o.assetId||'';}}catch(e){}"
          "if(p)out.push({id:n.name,aid:aid,x:Math.round(p.x*sx),"
          "y:Math.round(H/2-(p.y-vis.height/2)*sy)});}"
          "for(var i=0;i<n.children.length;i++)w(n.children[i]);}w(sc);"
          "return JSON.stringify(out);})()")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        allit = json.loads(r["result"].get("value") or "[]")
    finally:
        c.close()
    return [i for i in allit if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625
            and not (195 <= i["y"] <= 258)]


def load():
    p = os.path.join(OUT, "asset_name.json")
    if os.path.exists(p):
        try:
            return json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return {}


def collect(names, max_clicks=25, verbose=True):
    """只收集名字在 names 里的道具，返回收集次数"""
    import importlib
    T = importlib.import_module("整理师")
    m = load()
    wanted = set(names)
    picked = 0
    tried = set()
    for _ in range(max_clicks):
        im = snap()
        if occ(im) >= 5:
            if verbose:
                print("  格子将满，停止")
            break
        s0 = strips(im)
        cands = [i for i in items()
                 if m.get(i["aid"]) in wanted and i["id"] not in tried]
        if not cands:
            if verbose:
                print("  场上没有目标类型了")
            break
        it = cands[0]
        tried.add(it["id"])
        T.click(it["x"], it["y"])
        time.sleep(1.5)
        im2 = snap()
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(im2))]
        if any(v > 50 for v in d):
            if verbose:
                print("  !! 失败弹窗")
            break
        if any(8 <= v <= 45 for v in d) or occ(im2) > occ(im):
            picked += 1
            if verbose:
                print("  + %s" % m.get(it["aid"]), flush=True)
    return picked


def fill(idx):
    """点第 idx 个订单盒的「装满」"""
    import importlib
    T = importlib.import_module("整理师")
    T.click(FILL_X[idx], 120)
    time.sleep(2.5)


def play_one_level(verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")
    N = importlib.import_module("整理师订单名")
    I = importlib.import_module("整理师进关")

    if not I.ensure_level():
        return False
    s = S.latest() or {}
    if (s.get("bufferSlots") or 5) < 6:
        T.click(352, 222)
        time.sleep(3)

    for phase in range(4):
        names = N.read_names()
        print("  阶段%d 订单=%s" % (phase + 1, names))
        valid = [n for n in names if n]
        if not valid:
            print("  订单名识别失败")
            return False

        # 有映射的类型手动收，没映射的（衣架）用装满
        mapped = [n for n in valid if n in ("帽子", "高跟鞋", "包包")]
        unmapped = [n for n in valid if n not in mapped]

        if mapped:
            print("  手动收集:", mapped)
            collect(mapped, verbose=verbose)
        for n in unmapped:
            idx = names.index(n)
            print("  用装满补:", n, "box", idx)
            fill(idx)

        # 看是否已经通关（画面出现通关界面）
        time.sleep(1)
        if I.state() != "level":
            print("  已离开关卡界面，可能通关")
            return True
    return True


if __name__ == "__main__":
    play_one_level()
