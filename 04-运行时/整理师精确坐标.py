#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师精确坐标.py —— 用锚点+尺寸算「视觉中心」（2026-12-10 根因修复）

★★★★ 终于找到 ±16px 偏移的根因：
   item 的子节点 Image 的 **anchorPoint = [0, 1]**
   → node.getWorldPosition() 返回的是**精灵左上角**，不是中心！
   → 直接点 node 位置，实际点到了物品的左上角外侧 → miss

★ 正确公式（CSS 像素）：
   中心偏移 = (w/2 * scale, h/2 * scale)  其中 scale = 500/750 = 0.6667
   cx = sx + (w/2 * scale)
   cy = sy + (h/2 * scale)     （屏幕 y 向下）

用法：
   python 整理师精确坐标.py
"""
import sys
import os
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

JS = r"""
(function(){
  var cc=window.cc, sc=cc.director.getScene();
  var cam=sc.getComponentInChildren(cc.Camera);
  var vs=cc.view.getVisibleSize();
  var sc2=cc.view.getScaleX();
  var out=[];
  function walk(n){
    if(/^item_\d+$/.test(n.name||'')){
      var aid='';
      try{var dt=n['$gobj'].data;
        if(dt){var o=(typeof dt==='string')?JSON.parse(dt):dt; aid=o.assetId||'';}}catch(e){}
      // 找第一个有 spriteFrame 的子孙，取其锚点/尺寸/世界坐标
      var found=null;
      (function ww(m,dd){
        if(!m||dd>3||found)return;
        var cs=m._components||[];
        for(var i=0;i<cs.length;i++){
          var comp=cs[i];
          try{
            if(comp.spriteFrame){
              var ap=m.getAnchorPoint?m.getAnchorPoint():{x:0.5,y:0.5};
              var sz=m.getContentSize?m.getContentSize():{width:0,height:0};
              var wp=m.getWorldPosition();
              var ws=cam.worldToScreen(wp);
              found={anchor:[ap.x,ap.y],
                     w:sz.width,h:sz.height,
                     sx:ws.x, sy:ws.y};
            }
          }catch(e){}
        }
        for(var k=0;k<m.children.length;k++)ww(m.children[k],dd+1);
      })(n,0);
      if(found) out.push({id:n.name, aid:aid,
        anchor:found.anchor, w:found.w, h:found.h,
        sx:found.sx, sy:found.sy, active:n.active});
    }
    for(var i=0;i<n.children.length;i++)walk(n.children[i]);
  }
  walk(sc);
  return JSON.stringify({vis:[vs.width,vs.height], scale:sc2, items:out});
})()
"""


def n_active(item_id):
    """检查 item 节点是否仍然 active（未被收走）"""
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        js = ("(function(){var sc=window.cc.director.getScene();var r=null;"
              "function w(n){if(!n||r!==null)return;"
              "if(n.name==='%s'){r=n.active;return;}"
              "for(var i=0;i<n.children.length;i++)w(n.children[i]);}w(sc);"
              "return JSON.stringify(r);})()" % item_id)
        rr = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        v = json.loads(rr["result"]["value"])
        return True if v is None else bool(v)
    finally:
        try:
            c.close()
        except Exception:
            pass


def get_centers():
    """返回 [{id,aid,cx,cy,onscreen}]，cx/cy 是 CSS 像素的**视觉中心**"""
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS, "returnByValue": True})
        d = json.loads(r["result"]["value"])
    finally:
        c.close()

    H = 629.0
    out = []
    for it in d["items"]:
        ax, ay = it["anchor"]
        w, h = it["w"], it["h"]
        # worldToScreen 的 sx/sy 是 CSS 像素，y 向上
        sx = it["sx"]
        sy_up = it["sy"]
        # 锚点：node 位置对应精灵上 (ax*w, ay*h) 处（从左上角算，y 向上为正）
        # 中心相对 node 的偏移（节点局部坐标，y 向上）：
        # ★ 关键：偏移必须先乘 scale 再叠加（sx/sy 已是 CSS 像素）
        SC = 500.0 / 750.0
        dx = (0.5 - ax) * w * SC
        dy = (0.5 - ay) * h * SC
        # 转到屏幕：x 同向，y 反向（因为 sy = H - sy_up）
        cx = sx + dx
        cy = H - (sy_up + dy)
        on = (0 <= cx <= 500 and 90 <= cy <= 629) and it.get("active", True)
        # 屏幕上的包围盒（CSS 像素）
        bw = w * (500.0 / 750.0)
        bh = h * (500.0 / 750.0)
        x0 = min(sx + (0 - ax) * w * (500.0/750.0), sx + (1 - ax) * w * (500.0/750.0))
        y0 = 629.0 - (sy_up + (1 - ay) * h * (500.0/750.0))
        out.append({"id": it["id"], "aid": it["aid"],
                    "cx": int(round(cx)), "cy": int(round(cy)),
                    "onscreen": on,
                    "w": w, "h": h, "anchor": [ax, ay],
                    "active": it.get("active", True),
                    "bx": int(round(x0)), "by": int(round(y0)),
                    "bw": int(round(bw)), "bh": int(round(bh))})
    return d["vis"], d["scale"], out


def main():
    vis, scale, its = get_centers()
    on = [i for i in its if i["onscreen"]]
    print("可视 %s scale=%.4f  物品 %d，屏内 %d" % (vis, scale, len(its), len(on)))
    print("\n前 8 个（看锚点与尺寸）：")
    for i in its[:8]:
        print("  %-12s anchor=%s w=%d h=%d → 中心(%d,%d) %s"
              % (i["id"], i["anchor"], i["w"], i["h"], i["cx"], i["cy"],
                 "ON" if i["onscreen"] else "off"))


if __name__ == "__main__":
    main()
