#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师打一局.py —— 用引擎道具节点逐个尝试，不重复点同一个

关键：
  · 每次重新读取 item 列表（收走后节点会消失）
  · 维护 tried 集合（坐标 + assetId），避免死循环
  · 判断：只有一条订单数字条变化 8~45 且其余<4 才算命中；任何>50 = 失败弹窗立即停
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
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
            sat = p.max(axis=2) - p.min(axis=2)
            if (sat > 75).mean() > 0.35:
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


def run(max_clicks=40):
    import importlib
    T = importlib.import_module("整理师")
    tried = set()
    stats = {"hit": 0, "miss": 0}
    for step in range(max_clicks):
        im = snap()
        if occ(im) >= 5:
            print("格子将满，停止")
            break
        s0 = strips(im)
        its = [i for i in items() if i["id"] not in tried]
        if not its:
            print("所有道具都试过了")
            break
        it = its[0]
        tried.add(it["id"])
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        im2 = snap()
        s1 = strips(im2)
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
        if any(v > 50 for v in d):
            print("!! 失败弹窗")
            break
        ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
        if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
            stats["hit"] += 1
            print("+ %s %s (%d,%d) → 订单%d" % (it["id"], it["aid"][-10:], it["x"], it["y"], ok[0]), flush=True)
        else:
            stats["miss"] += 1
            if occ(im2) > occ(im):
                print("  %s (%d,%d) 杂物（占格 %d→%d）" % (it["id"], it["x"], it["y"], occ(im), occ(im2)), flush=True)
    print("命中 %d，杂物 %d" % (stats["hit"], stats["miss"]))
    return stats


if __name__ == "__main__":
    run(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
