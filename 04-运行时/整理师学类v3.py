#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师学类v3.py —— 用 assetId 建「道具类型 → 订单」永久映射（最终版）

修正了之前所有已知错误：
  1. 用「画面格数」判断格子占用（不用 picked 长度，那是历史累计）
  2. 严格判据：只有一条数字条变化在 8~45、其余 <4 才算订单增加
     三条全都 >50 = 失败弹窗，必须丢弃
  3. 检测第三个订单（372-424），它广告解锁后会出现
  4. 以 assetId 为键（同 assetId = 同一种物品，跨局稳定）

用法：python 整理师学类v3.py [每局学几个] [轮数]
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "asset_order.json")
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
SLOT_CENTERS = [145, 195, 245, 295, 345, 395]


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
    for x in SLOT_CENTERS:
        p = a[205:228, x - 12:x + 12]
        sat = p.max(axis=2) - p.min(axis=2)
        if (sat > 75).mean() > 0.35:
            n += 1
    return n


def judge(d):
    """严格判定：恰好一条在 8~45，其余 <4；有任何 >50 视为弹窗"""
    if any(v > 50 for v in d):
        return None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ok[0]
    return None


def items():
    """返回 [{id, assetId, x, y}]"""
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
        all_it = json.loads(r["result"].get("value") or "[]")
    finally:
        c.close()
    return [i for i in all_it if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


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


def one_round(m, budget=5):
    import importlib
    T = importlib.import_module("整理师")
    its = items()
    todo = []
    seen = set()
    for i in its:
        if not i["aid"] or i["aid"] in m or i["aid"] in seen:
            continue
        seen.add(i["aid"])
        todo.append(i)
    print("  道具 %d，待学 %d" % (len(its), len(todo)))
    learned = 0
    for it in todo:
        if learned >= budget:
            break
        im = snap()
        n0 = occ(im)
        if n0 >= 5:
            print("    格将满，本轮结束")
            break
        s0 = strips(im)
        T.click(it["x"], it["y"])
        time.sleep(0.32)
        im2 = snap()
        n1 = occ(im2)
        if n1 <= n0:
            continue
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(im2))]
        j = judge(d)
        if j is None:
            print("    弹窗，停止本局")
            break
        m[it["aid"]] = j
        save(m)
        learned += 1
        print("    %s %s (%d,%d) -> 订单%d %s" % (it["id"], it["aid"][-10:], it["x"], it["y"], j, d), flush=True)
    return learned


def main(budget=5, rounds=12):
    m = load()
    print("已有类型映射 %d 个" % len(m))
    for r in range(rounds):
        print("第 %d 轮" % (r + 1))
        n = one_round(m, budget)
        print("  学到 %d，累计 %d" % (n, len(m)))
        if n == 0:
            restart()
            continue
        restart()
    print("完成：%d 个类型" % len(m))


if __name__ == "__main__":
    b = int(sys.argv[1]) if len(sys.argv) > 1 else 5
    r = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    main(b, r)
