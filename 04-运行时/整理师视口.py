#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师视口.py —— 拖拽滚动 + 精确坐标（2026-12-10 用户提示后重写）

★★★ 关键发现（用户提示）：
   "这个画面是可以上下左右拖动的，假如有些地方你看不清的话"

   整个场景在一个 **ScrollPane** 里：
     /scene/Canvas/GRoot/Container/GComponent/Container/GComponent/
     Container/stageRoot/ScrollPane/Container  ← 这个是可滚动的容器

   它的 getPosition() 会随拖动改变（实测 -588 → -363）。
   而 item 的世界坐标**也跟着变**（因为挂在容器下）。

   → 所以坐标必须用 **cam.worldToScreen(node.getWorldPosition())** 实时算，
     不能用固定公式。

★ 物品在世界上的横向跨度是 -103 ~ 868，视野一次只能看 750 宽，
  两边各有物品在屏外，**必须拖动才能看到/点到**。

用法：
   python 整理师视口.py             # 列出屏内/屏外物品
   python 整理师视口.py --look 800  # 把相机移到 wx=800 附近
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

JS_ITEMS = r"""
(function(){
  var cc=window.cc, sc=cc.director.getScene();
  var cam=sc.getComponentInChildren(cc.Camera);
  var vs=cc.view.getVisibleSize();
  var dpr = window.devicePixelRatio||1;
  var out=[];
  function walk(n){
    if(/^item_\d+$/.test(n.name||'')){
      var aid='', p=null, s=null, lp=null;
      try{p=n.getWorldPosition();}catch(e){}
      try{lp=n.getPosition();}catch(e){}
      try{var dt=n['$gobj'].data;
        if(dt){var o=(typeof dt==='string')?JSON.parse(dt):dt; aid=o.assetId||'';}}catch(e){}
      if(p){
        try{ s=cam.worldToScreen(p); }catch(e){}
        if(s) out.push({id:n.name, aid:aid, wx:p.x, wy:p.y, sx:s.x, sy:s.y,
                        lx:(lp?lp.x:0), ly:(lp?lp.y:0)});
      }
    }
    for(var i=0;i<n.children.length;i++)walk(n.children[i]);
  }
  walk(sc);
  return JSON.stringify({vis:[vs.width,vs.height], items:out});
})()
"""

JS_CONT = r"""
(function(){
  var cc=window.cc, sc=cc.director.getScene();
  var stage=null;
  function w(n){if(!n||stage)return;
    if(n.name==='stageRoot'){stage=n;return;}
    for(var i=0;i<n.children.length;i++)w(n.children[i]);}
  w(sc);
  if(!stage) return 'null';
  var pane=stage.children[0], cont=pane.children[0];
  return JSON.stringify({pos:[cont.getPosition().x, cont.getPosition().y]});
})()
"""


def ws():
    import importlib
    T = importlib.import_module("整理师")
    return T.WS()


def items_screen():
    """返回 (visW, visH, [{id,aid,x,y,wx,wy,onscreen}])，x/y 为 CSS 像素"""
    c = ws()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS_ITEMS, "returnByValue": True})
        d = json.loads(r["result"]["value"])
    finally:
        c.close()
    visW, visH = d["vis"]
    H = 629.0
    out = []
    for it in d["items"]:
        # worldToScreen 已含 scale（750*0.6667=500），直接就是 CSS 像素
        sx = it["sx"]
        sy = H - it["sy"]
        on = (0 <= sx <= 500 and 90 <= sy <= H)
        out.append({"id": it["id"], "aid": it["aid"],
                    "x": int(round(sx)), "y": int(round(sy)),
                    "wx": it["wx"], "wy": it["wy"],
                    "lx": it.get("lx", 0), "ly": it.get("ly", 0),
                    "onscreen": on})
    return visW, visH, out


def cont_pos():
    c = ws()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS_CONT, "returnByValue": True})
        v = r["result"]["value"]
        return json.loads(v)["pos"] if v and v != "null" else None
    finally:
        c.close()


def drag_by(dx, dy, steps=14, start=None):
    """拖动画面 (dx,dy) 为屏幕像素位移。返回容器位置变化。"""
    import importlib
    T = importlib.import_module("整理师")
    before = cont_pos()
    # 选一个空白点当起点（左上角偏内，通常无物品）
    x0, y0 = start if start else (250, 560)
    c = T.WS()
    try:
        c.call("Input.dispatchMouseEvent", {"type": "mouseMoved",
                                            "x": float(x0), "y": float(y0)})
        time.sleep(0.08)
        c.call("Input.dispatchMouseEvent", {"type": "mousePressed",
                                            "x": float(x0), "y": float(y0),
                                            "button": "left", "buttons": 1, "clickCount": 1})
        time.sleep(0.06)
        for i in range(1, steps + 1):
            t = i / float(steps)
            c.call("Input.dispatchMouseEvent", {
                "type": "mouseMoved", "x": float(x0 + dx * t), "y": float(y0 + dy * t),
                "button": "left", "buttons": 1})
            time.sleep(0.035)
        c.call("Input.dispatchMouseEvent", {"type": "mouseReleased",
                                            "x": float(x0 + dx), "y": float(y0 + dy),
                                            "button": "left", "buttons": 0, "clickCount": 1})
    finally:
        c.close()
    time.sleep(0.9)
    return before, cont_pos()


def look_at_wx(target_wx, max_iter=4):
    """把目标世界 X 移到屏幕中间附近"""
    for _ in range(max_iter):
        _, _, its = items_screen()
        # 用当前可见物品拟合：找 wx 最接近目标的
        cand = sorted(its, key=lambda i: abs(i["wx"] - target_wx))
        if not cand:
            return False
        it = cand[0]
        if it["onscreen"] and 100 <= it["x"] <= 400:
            return True
        # 需要移动：屏幕像素差 = (target - 当前) * scale
        dx = -(it["x"] - 250)
        dx = max(-220, min(220, dx))
        if abs(dx) < 15:
            return it["onscreen"]
        drag_by(dx, 0)
    return False


def main():
    visW, visH, its = items_screen()
    on = [i for i in its if i["onscreen"]]
    off = [i for i in its if not i["onscreen"]]
    print("可视 %.0fx%.0f  容器位置 %s" % (visW, visH, cont_pos()))
    print("物品 %d 个：屏内 %d，屏外 %d" % (len(its), len(on), len(off)))
    if "--look" in sys.argv:
        w = float(sys.argv[sys.argv.index("--look") + 1])
        print("移动到 wx=%.0f ..." % w)
        print("结果:", look_at_wx(w))
        _, _, its2 = items_screen()
        print("现在屏内 %d 个" % len([i for i in its2 if i["onscreen"]]))
        return
    print("\n屏外物品（需拖动）：")
    for i in off[:25]:
        print("   %s wx=%.0f wy=%.0f 屏(%d,%d)" % (i["id"], i["wx"], i["wy"], i["x"], i["y"]))


if __name__ == "__main__":
    main()
