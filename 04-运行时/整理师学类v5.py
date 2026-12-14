#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学类v5.py —— 学「assetId → 订单名」（不是位置！）

关键修正：订单位置每局轮换，按位置学到的映射会错位。
必须先读本局三个订单盒的名字，再把道具归属记成名字。

判定：点一个道具，看三条数字条哪条变化 → 那就是该位置订单 → 查本局该位置的订单名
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
    T.click(340, 463)
    time.sleep(4.0)


def one_round(m):
    import importlib
    T = importlib.import_module("整理师")
    N = importlib.import_module("整理师订单名")
    names = N.read_names()
    print("  本局订单:", names)
    if all(n is None for n in names):
        print("  订单名识别失败，跳过本局")
        return 0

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
        time.sleep(1.5)
        im2 = snap()
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(im2))]
        if any(v > 50 for v in d):
            print("    失败弹窗，停")
            break
        ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
        if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
            nm = names[ok[0]] if ok[0] < len(names) else None
            if nm:
                m[it["aid"]] = nm
                save(m)
                n_new += 1
                print("    OK %s (%d,%d) → %s" % (it["aid"][-10:], it["x"], it["y"], nm), flush=True)
        elif occ(im2) > occ(im):
            m[it["aid"]] = "杂物"
            save(m)
            n_new += 1
            print("    X  %s (%d,%d) → 杂物" % (it["aid"][-10:], it["x"], it["y"]), flush=True)
    return n_new


def main(rounds=15):
    m = load()
    print("已有 %d 个" % len(m))
    for r in range(rounds):
        print("第 %d 轮（已知 %d）" % (r + 1, len(m)))
        n = one_round(m)
        print("  本轮 +%d" % n)
        restart()
    import collections
    print("分布:", dict(collections.Counter(m.values())))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 15)
