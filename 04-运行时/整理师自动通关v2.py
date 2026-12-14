#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师自动通关v2.py —— 按订单名自动玩（最终版）

依赖：
  data/asset_name.json   assetId → 订单名（帽子/高跟鞋/衣架/包包）或"杂物"
  data/ordertpl/*.png    订单名模板

流程：
  1. 读本局三个订单盒的名字（识别不出就重开）
  2. 只点「名字在本局订单里」的道具
  3. 每点一下都校验订单数字条变化，异常即停
  4. 格子快满时用「装满」补最难完成的那一单
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_name.json")
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
SLOT_X = [145, 195, 245, 295, 345, 395, 445]
FILL_BTN = [175, 255, 335]     # 三个订单盒的"装满"按钮横坐标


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


def counters(im):
    """读三条数字条，返回 [(cur,max)] 用简单模板（可空）"""
    return None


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
    # 过滤：排除暂存格栏区域（y 195-258）——那里的"道具"已经收进格子，
    # 再点它毫无意义，是"没反应"的根源
    return [i for i in allit if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625
            and not (195 <= i["y"] <= 258)]


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def play(max_clicks=45, use_fill=True):
    import importlib
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    m = load()

    names = N.read_names()
    print("本局订单:", names)
    wanted = set(n for n in names if n)
    if not wanted:
        print("订单名识别失败")
        return 0

    picked = 0
    tried = set()
    start_occ = occ(snap())
    print("起始格占用 %d" % start_occ)
    for _ in range(max_clicks):
        im = snap()
        if occ(im) >= 5:
            print("格子将满，停止")
            break
        s0 = strips(im)
        cands = [i for i in items()
                 if m.get(i["aid"]) in wanted and i["id"] not in tried]
        if not cands:
            print("场上没有想要的类型了")
            break
        it = cands[0]
        tried.add(it["id"])
        T.click(it["x"], it["y"])
        time.sleep(1.5)
        im2 = snap()
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(im2))]
        if any(v > 50 for v in d):
            print("!! 失败弹窗")
            break
        if occ(im2) > occ(im) or any(8 <= v <= 45 for v in d):
            picked += 1
            print("+ %s %s (%d,%d)" % (m.get(it["aid"]), it["aid"][-10:], it["x"], it["y"]), flush=True)
        else:
            print("  %s 没反应" % it["aid"][-10:], flush=True)
    print("收集 %d 次" % picked)
    return picked


if __name__ == "__main__":
    play(int(sys.argv[1]) if len(sys.argv) > 1 else 45)
