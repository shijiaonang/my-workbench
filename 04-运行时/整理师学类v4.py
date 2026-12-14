#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学类v4.py —— 跨局学习 assetId → 订单号（记录杂物为 -1）

已证实的差分判据（正确）：
  · 真命中：恰好一条订单数字条变化 8~45，其余 <4
  · 杂物：  三条都 ~0
  · 失败弹窗：任意一条 >50（此时必须停止本局）

学习目标：把每个 assetId 判成 0/1/2（订单）或 -1（杂物）。
学完后玩的时候只点 0/1/2 里当前需要的，永不收杂物。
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


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def restart():
    import importlib
    T = importlib.import_module("整理师")
    T.click(340, 463)      # 重新开始
    time.sleep(4.0)


def one_round(m):
    """在当前局里学到格子快满为止，返回本轮新学数量"""
    import importlib
    T = importlib.import_module("整理师")
    n_new = 0
    tried = set()
    for _ in range(30):
        im = snap()
        if occ(im) >= 5:
            break
        s0 = strips(im)
        todo = [i for i in items() if i["aid"] and i["aid"] not in m and i["id"] not in tried]
        if not todo:
            break
        it = todo[0]
        tried.add(it["id"])
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        im2 = snap()
        s1 = strips(im2)
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, s1)]
        if any(v > 50 for v in d):
            print("    失败弹窗，停")
            break
        ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
        if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
            m[it["aid"]] = ok[0]
            save(m)
            n_new += 1
            print("    OK %s (%d,%d) → 订单%d" % (it["aid"][-10:], it["x"], it["y"], ok[0]), flush=True)
        elif occ(im2) > occ(im):
            m[it["aid"]] = -1
            save(m)
            n_new += 1
            print("    X %s (%d,%d) → 杂物" % (it["aid"][-10:], it["x"], it["y"]), flush=True)
    return n_new


def main(rounds=15):
    m = load()
    print("已有 %d 个类型" % len(m))
    for r in range(rounds):
        print("第 %d 轮（已知 %d）" % (r + 1, len(m)))
        n = one_round(m)
        print("  本轮 +%d" % n)
        restart()
        if n == 0:
            print("  无进展")
    pos = {k: v for k, v in m.items() if v >= 0}
    print("完成：总 %d，订单归属 %d，杂物 %d" % (len(m), len(pos), sum(1 for v in m.values() if v == -1)))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 15)
