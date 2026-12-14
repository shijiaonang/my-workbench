#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师工具.py —— 最终版：正确的坐标 + 排除已收走 + 足够等待

三个根因都已定位（2026-12-09）：
  1. 相机 centerX/centerY 会漂移 → 点全错位。用相机 worldToScreen 或复位相机解决
  2. 订单数字有 ~1.2s 动画 → 必须等 1.5s 再判定
  3. **已收进暂存格的道具节点仍在场景里**（位置不变），再点毫无反应
     → 用 localStorage['picked'] 排除
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
# 格子内框（由橙黄边框实测：122-133 / 171-182 / 219-230 / 268-279 / 317-327 / 365-376 / 414
SLOT_X = [152, 200, 249, 298, 346, 395]
SLOT_INNER = [152, 200, 249, 298, 346, 395]
STRIPS = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
SAVEKEY = "tidyroom.sortGame"


def snap():
    """★ 直接从 CDP 截图（不用工作台缓存接口，那个会返回旧帧）"""
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Page.captureScreenshot", {"format": "png"})
        data = r["data"]
    finally:
        c.close()
    return Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB")


def save_data():
    """读游戏存档（picked / bufferSlots / camera / actions 等）"""
    import importlib
    T = importlib.import_module("整理师")
    js = ("(function(){for(var i=0;i<localStorage.length;i++){"
          "var k=localStorage.key(i);if(k.indexOf('sortGame')>=0)return localStorage.getItem(k);}"
          "return '{}';})()")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        v = r.get("result", {}).get("value")
        if not v or v == "null":
            return {}
        d = json.loads(v)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}
    finally:
        c.close()


def actions():
    """存档里的操作流水：[{kind:'pick', id, orderIndex?}, {kind:'bufferSlot'}]"""
    return save_data().get("actions") or []


def picked_set():
    return set(save_data().get("picked") or [])


def camera_relaxed():
    """★ 相机可以在任意位置（ScrollPane 可滚动），只要不是极端即可"""
    d = save_data() or {}
    c = d.get("camera") or {}
    cx = c.get("centerX", 0.5)
    cy = c.get("centerY", 0.5)
    return 0.0 <= cx <= 1.0 and 0.0 <= cy <= 1.0


def items(only_live=True, onscreen=True):
    """返回场景道具。only_live=True 时排除已被收走的
       onscreen=False 时返回全部（含滚动到屏外的），坐标可能超出 0-500/90-629"""
    import importlib
    T = importlib.import_module("整理师")
    js = ("(function(){var cc=window.cc;var sc=cc.director.getScene();"
          "var cam=sc.getComponentInChildren(cc.Camera);"
          "var cv=cc.view,vis=cv.getVisibleSize(),sx=cv.getScaleX(),sy=cv.getScaleY();"
          "var H=629;var out=[];"
          "function walk(n){if(/^item_\\d+$/.test(n.name||'')){"
          "var p=null,aid='';try{p=n.getWorldPosition();}catch(e){}"
          "try{var dt=n['$gobj'].data;if(dt){var o=(typeof dt==='string')?JSON.parse(dt):dt;aid=o.assetId||'';}}catch(e){}"
          "if(p)out.push({id:n.name,aid:aid,"
          "x:Math.round(p.x*sx),y:Math.round(H/2-(p.y-vis.height/2)*sy)});}"
          "for(var i=0;i<n.children.length;i++)walk(n.children[i]);}walk(sc);"
          "return JSON.stringify(out);})()")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        allit = json.loads(r["result"].get("value") or "[]")
    finally:
        c.close()
    if onscreen:
        live = [i for i in allit if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    else:
        live = allit
    if only_live:
        picked = picked_set()
        live = [i for i in live if i["id"] not in picked]
    return live


def slot_centers(im):
    """动态找出所有暂存格中心（排除右侧橙色播放键）

    实测：格子边框是橙黄竖线 (254,193,73)；右侧两个播放键底色偏橙 (250,218,153)。
    """
    a = np.array(im).astype(int)
    band = a[205:230, :, :]
    border = ((np.abs(band[:, :, 0] - 254) < 10) &
              (np.abs(band[:, :, 1] - 193) < 16) &
              (np.abs(band[:, :, 2] - 73) < 25)).mean(axis=0)
    runs, st = [], None
    for x in range(60, 485):
        if border[x] > 0.45:
            if st is None:
                st = x
        else:
            if st is not None:
                runs.append((st, x - 1))
                st = None
    if st is not None:
        runs.append((st, 484))
    centers = []
    for i in range(len(runs) - 1):
        a1, b1 = runs[i][1], runs[i + 1][0]
        if 25 < b1 - a1 < 70:
            centers.append((a1 + b1) // 2)
    out = []
    for x in centers:
        med = np.median(a[210:225, x - 9:x + 9].reshape(-1, 3), axis=0)
        if not (med[0] > 240 and 200 < med[1] < 235 and med[2] < 185):
            out.append(x)
    return out


def occ_real():
    """★ 可靠占格数：从引擎 heldItem 节点读（不靠像素猜）
       返回 (n, aids) —— aids 是暂存格里的 assetId 列表"""
    import importlib, json as _j
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        js = ("(function(){var sc=window.cc.director.getScene();var n=0,a=[];"
              "function w(x){if(!x)return;"
              "if(x.name==='heldItem'&&x.parent&&x.parent.activeInHierarchy"
              "&&x.activeInHierarchy&&x.children.length>0){n++;"
              "try{a.push(x['$gobj']?JSON.parse(x['$gobj'].data).assetId:'')}catch(e){}}"
              "for(var i=0;i<x.children.length;i++)w(x.children[i]);}w(sc);"
              "return JSON.stringify({n:n,aids:a});})()")
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        d = _j.loads(r["result"]["value"])
        return d["n"], d["aids"]
    finally:
        c.close()


def occ(im):
    """数出暂存格里有几个物品：空格内部纯米黄 (255,249,205)，方差≈0；
    有物品时花纹/颜色使方差明显变大。"""
    a = np.array(im).astype(int)
    n = 0
    for x in slot_centers(im):
        p = a[207:226, x - 12:x + 12]
        if p.size == 0:
            continue
        std = float(p.reshape(-1, 3).std(axis=0).mean())
        if std > 14:
            n += 1
    return n


def strips(im):
    return [np.array(im.crop(b)).astype(np.int16) for b in STRIPS]


def hit(d):
    """严格判据：恰好一条 8~45，其余<4"""
    if any(v > 50 for v in d):
        return None
    ok = [i for i, v in enumerate(d) if 8 <= v <= 45]
    if len(ok) == 1 and sum(1 for v in d if v < 4) >= 2:
        return ok[0]
    return None


def camera_ok():
    """相机 center 是否在默认位置"""
    cam = save_data().get("camera") or {}
    cx = cam.get("centerX", 0.5)
    cy = cam.get("centerY", 0.5)
    return abs(cx - 0.5) < 0.05 and abs(cy - 0.5) < 0.05
