#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师聚类.py —— 用 assetId 把道具按「同类」分组（引擎级精确分类）

2026-12-09 突破：
  每个 item_XXXX 节点的 FairyGUI data 里有 assetId，形如 yx_xxxxxx。
  **assetId 相同 = 同一种物品**（实测 item_0005 和 item_0007 同为 yx_9c2a...）。

所以现在可以：
  · 精确知道场景里有几个 A 类、几个 B 类
  · 只点「订单要的那一类」，绝不用猜
"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

EXPR = r"""(() => {
  const cc = window.cc;
  const sc = cc.director.getScene();
  const cv = cc.view, vis = cv.getVisibleSize();
  const sx = cv.getScaleX(), sy = cv.getScaleY();
  const winH = 629;
  const out = [];
  function walk(n) {
    if (/^item_\d+$/.test(n.name || '')) {
      let p = null, aid = null, seq = null;
      try { p = n.getWorldPosition(); } catch (e) {}
      try {
        const g = n['$gobj'];
        if (g && g.data) {
          const d = JSON.parse(g.data);
          aid = d.assetId; seq = d.sourceSeq;
        }
      } catch (e) {}
      if (p) {
        out.push({
          id: n.name, aid: aid, seq: seq,
          wx: Math.round(p.x), wy: Math.round(p.y),
          x: Math.round(p.x * sx),
          y: Math.round(winH / 2 - (p.y - vis.height / 2) * sy),
          active: n.active
        });
      }
    }
    for (const ch of n.children) walk(ch);
  }
  walk(sc);
  return JSON.stringify(out);
})()"""


def read():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": EXPR, "returnByValue": True})
        return json.loads(r["result"]["value"] or "[]")
    finally:
        c.close()


def groups():
    """按 assetId 分组，返回 {aid: [items]}，按数量降序"""
    its = read()
    g = {}
    for i in its:
        k = i["aid"] or "?"
        g.setdefault(k, []).append(i)
    return dict(sorted(g.items(), key=lambda kv: -len(kv[1])))


if __name__ == "__main__":
    its = read()
    g = groups()
    print("道具总数 %d，分 %d 类" % (len(its), len(g)))
    for aid, lst in g.items():
        inscreen = [i for i in lst if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
        print("  %s  共%2d个 (屏内%2d)  %s" % (
            aid, len(lst), len(inscreen),
            " ".join("%s(%d,%d)" % (i["id"].replace("item_", ""), i["x"], i["y"])
                     for i in inscreen[:6])))
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                       "07-网页外壳", "data", "groups.json")
    json.dump({k: v for k, v in g.items()}, open(out, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print("saved", out)
