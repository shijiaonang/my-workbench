#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师状态.py —— 直接读游戏内部状态（最可靠的判断依据）

原理：这个游戏的进度存在 localStorage 的 tidyroom.sortGame.<uuid> 里，
      是一个 JSON：{level, picked:[...], elapsedMs, orderBoxes, bufferSlots, actions:[...]}
      点一下物品，picked 就多一个 id —— 这是**事实**，不是从像素猜出来的。

用法：
  python 整理师状态.py            打印当前状态
  python 整理师状态.py watch 5    每 0.5 秒读一次，共 5 秒
"""
import sys, json, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

EXPR = """(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.indexOf('sortGame') >= 0) {
      try { out[k] = JSON.parse(localStorage.getItem(k)); }
      catch (e) { out[k] = localStorage.getItem(k); }
    }
  }
  return JSON.stringify(out);
})()"""


def read():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": EXPR, "returnByValue": True})
        raw = r["result"]["value"]
    finally:
        c.close()
    return json.loads(raw or "{}")


def latest():
    """取当前关卡的那条存档"""
    d = read()
    if not d:
        return None
    # 取 elapsedMs 最大的那条（即当前正在玩的那局）
    best = None
    for k, v in d.items():
        if isinstance(v, dict) and "picked" in v:
            if best is None or (v.get("elapsedMs", 0) > best.get("elapsedMs", 0)):
                best = v
    return best


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "show"
    if cmd == "show":
        s = latest()
        if not s:
            print("没有存档（可能还没开始游戏）")
        else:
            print(json.dumps({
                "level": s.get("level"),
                "picked": s.get("picked"),
                "picked_count": len(s.get("picked") or []),
                "elapsedMs": s.get("elapsedMs"),
                "orderBoxes": s.get("orderBoxes"),
                "bufferSlots": s.get("bufferSlots"),
            }, ensure_ascii=False, indent=1))
    elif cmd == "watch":
        secs = int(sys.argv[2]) if len(sys.argv) > 2 else 5
        for i in range(secs * 2):
            s = latest()
            print(i, len((s or {}).get("picked") or []), (s or {}).get("picked"))
            time.sleep(0.5)
