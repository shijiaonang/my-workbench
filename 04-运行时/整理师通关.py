#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师通关.py —— 真正的自动通关（2026-12-09 最终版）

三个已证实的机制，组合起来就能通关：
  ① 点物品 → 进暂存格
  ② 点暂存格里的物品 → **把它丢掉**（占用 -1）
  ③ 订单数字窄条差分 → 判断某物品属于哪个订单

算法：
  对场上每个道具：
    点它 → 看有没有订单数字条变化
      有 → 留着（进订单了）
      没有 → 它是杂物，立即在暂存格里找到它并点掉（丢弃）
  直到所有订单完成

这样永不因"格子满"而失败。
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
SLOT_CENTERS = [145, 195, 245, 295, 345, 395, 445]
SLOT_Y = 215


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im):
    return [np.array(im.crop(b)).astype(np.int16) for b in STRIPS]


def occ(im):
    """返回每格是否占用"""
    a = np.array(im).astype(int)
    used = []
    for x in SLOT_CENTERS:
        p = a[205:228, x - 12:x + 12]
        if p.size == 0:
            used.append(False)
            continue
        sat = p.max(axis=2) - p.min(axis=2)
        used.append(bool((sat > 75).mean() > 0.35))
    return used


def judge(d):
    """严格：恰好一条在 8~45，其余<4；任何>50 = 弹窗"""
    if any(v > 50 for v in d):
        return None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ok[0]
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
        all_it = json.loads(r["result"].get("value") or "[]")
    finally:
        c.close()
    return [i for i in all_it if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


def discard_slot(idx):
    """点第 idx 个暂存格，把里面的物品丢掉"""
    import importlib
    T = importlib.import_module("整理师")
    T.click(SLOT_CENTERS[idx], SLOT_Y)
    time.sleep(0.35)


def play(max_steps=60, verbose=True):
    import importlib
    T = importlib.import_module("整理师")

    stats = {"keep": 0, "trash": 0, "skip": 0}
    for step in range(max_steps):
        before = snap()
        u0 = occ(before)
        s0 = strips(before)
        its = items()
        if not its:
            if verbose:
                print("场上没道具了，停止")
            break
        it = its[0]
        T.click(it["x"], it["y"])
        time.sleep(0.32)
        after = snap()
        u1 = occ(after)
        d = [round(float(np.abs(a - b).mean()), 1) for a, b in zip(s0, strips(after))]

        if any(v > 50 for v in d):
            print("检测到失败弹窗，停止")
            break

        j = judge(d)
        added = sum(u1) - sum(u0)
        if added <= 0:
            stats["skip"] += 1
            if verbose:
                print("· %s (%d,%d) 没拿起" % (it["id"], it["x"], it["y"]))
            continue

        if j is not None:
            stats["keep"] += 1
            if verbose:
                print("+ %s (%d,%d) → 订单%d  %s" % (it["id"], it["x"], it["y"], j, d))
        else:
            # 杂物：找到新增的那一格并丢弃
            new_idx = None
            for i, (a, b) in enumerate(zip(u0, u1)):
                if b and not a:
                    new_idx = i
            if new_idx is None:
                # 找最后一个占用的
                for i in range(len(u1) - 1, -1, -1):
                    if u1[i]:
                        new_idx = i
                        break
            if new_idx is not None:
                discard_slot(new_idx)
                stats["trash"] += 1
                if verbose:
                    print("- %s (%d,%d) 杂物，丢弃第%d格" % (it["id"], it["x"], it["y"], new_idx + 1))
            else:
                stats["skip"] += 1
    print("统计：保留 %d，丢弃 %d，跳过 %d" % (stats["keep"], stats["trash"], stats["skip"]))
    return stats


if __name__ == "__main__":
    play(int(sys.argv[1]) if len(sys.argv) > 1 else 60)
