#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师道具.py —— 从游戏引擎里直接读道具世界坐标，换算成屏幕点击坐标

原理（2026-12-09）：
  这个游戏是 Cocos Creator 3.x。
  · 设计分辨率 750×1334，可见区 750×943.5，视口 500×629，缩放 0.6667
  · 每个道具是名为 item_XXXX 的节点，getWorldPosition() 给出世界坐标
  · 世界坐标 → 屏幕：
        screenX = worldX * scale
        screenY = 视口高/2 - (worldY - worldCenterY) * scale
    其中 worldCenterY = 可见高/2 = 471.75

用法：
  python 整理师道具.py list        列出所有道具的 id + 屏幕坐标
  python 整理师道具.py pick ID     精确点击某个道具
  python 整理师道具.py map         逐步测出 id→类型 的映射
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

LIST_EXPR = """(() => {
  const cc = window.cc;
  const sc = cc.director.getScene();
  const cv = cc.view;
  const vis = cv.getVisibleSize();
  const sx = cv.getScaleX(), sy = cv.getScaleY();
  const winW = 500, winH = 629;
  const out = [];
  function walk(n) {
    const nm = n.name || '';
    if (/^item_\\d+$/.test(nm)) {
      let p = null;
      try { p = n.getWorldPosition(); } catch (e) {}
      if (p) {
        const screenX = p.x * sx;
        const screenY = winH / 2 - (p.y - vis.height / 2) * sy;
        out.push({ id: nm, wx: Math.round(p.x), wy: Math.round(p.y),
                   x: Math.round(screenX), y: Math.round(screenY),
                   active: n.active });
      }
    }
    for (const ch of n.children) walk(ch);
  }
  walk(sc);
  return JSON.stringify(out);
})()"""


def items():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": LIST_EXPR, "returnByValue": True})
        return json.loads(r["result"]["value"] or "[]")
    finally:
        c.close()


def pick(item_id):
    """点某个道具：先读它的屏幕坐标再点"""
    import importlib
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")
    its = items()
    me = next((i for i in its if i["id"] == item_id), None)
    if not me:
        return {"ok": False, "error": "找不到 " + item_id}
    before = len((S.latest() or {}).get("picked") or [])
    T.click(me["x"], me["y"])
    time.sleep(0.5)
    after_list = (S.latest() or {}).get("picked") or []
    return {"ok": True, "id": item_id, "xy": [me["x"], me["y"]],
            "before": before, "after": len(after_list),
            "gain": len(after_list) - before,
            "last": after_list[-1] if after_list else None}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    if cmd == "list":
        its = items()
        out = ["共 %d 个道具" % len(its)]
        for i in its:
            out.append("  %s  world(%4d,%4d)  screen(%3d,%3d)%s" % (
                i["id"], i["wx"], i["wy"], i["x"], i["y"], "" if i["active"] else " [hidden]"))
        txt = "\n".join(out)
        open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "07-网页外壳", "data", "items.txt"), "w", encoding="utf-8").write(txt)
        print(txt[:3000])
    elif cmd == "pick":
        print(json.dumps(pick(sys.argv[2]), ensure_ascii=False))
