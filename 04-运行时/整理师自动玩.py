#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师自动玩.py —— 用已学的 assetId→订单 映射自动通关

已学映射在 data/asset_order.json：
  0/1/2 = 属于第 0/1/2 个订单；-1 = 杂物（绝不点）

流程：
  1. 进关 → 扩格
  2. 读画面当前两个订单的名字（用订单标题的图片/文字区 OCR 风险大，
     改为：直接收集所有 0/1/2 类型的道具，让游戏自己分配）
  3. 收满 / 订单完成自动切换
  4. 用「装满」补最难的单
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_order.json")
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
SLOT_X = [145, 195, 245, 295, 345, 395, 445]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im):
    return [np.array(im.crop(b)).astype(np.int16) for b in STRIPS]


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
    return [i for i in allit if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def play(max_clicks=80):
    import importlib
    T = importlib.import_module("整理师")
    m = load()
    known = sum(1 for v in m.values() if v >= 0)
    print("已知订单类型 %d 个，杂物 %d 个" % (known, sum(1 for v in m.values() if v == -1)))

    picked = 0
    trash_skip = 0
    tried = set()
    for step in range(max_clicks):
        im = snap()
        if occ(im) >= 5:
            print("格子将满，停止")
            break
        its = items()
        # 只点已知属于订单的，且没试过的
        cands = [i for i in its if m.get(i["aid"], -1) >= 0 and i["id"] not in tried]
        if not cands:
            print("场上没有可点的已知订单物品了")
            break
        it = cands[0]
        tried.add(it["id"])
        s0 = strips(im)
        T.click(it["x"], it["y"])
        time.sleep(0.42)
        im2 = snap()
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(im2))]
        if any(v > 50 for v in d):
            print("!! 失败弹窗")
            break
        if occ(im2) > occ(im) or any(8 <= v <= 45 for v in d):
            picked += 1
            print("+ %s order=%s (%d,%d)" % (it["aid"][-10:], m.get(it["aid"]), it["x"], it["y"]), flush=True)
        else:
            trash_skip += 1
            print("  %s 没反应，跳过" % it["aid"][-10:], flush=True)
    print("收集 %d 次，跳过 %d" % (picked, trash_skip))


if __name__ == "__main__":
    play(int(sys.argv[1]) if len(sys.argv) > 1 else 80)
