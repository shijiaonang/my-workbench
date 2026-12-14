#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师扫描.py —— 高速网格点击收集（一条连接批量派发）

为什么要批量：每次 T.click 都新建一条 CDP 连接（约 400ms），几百个点就废掉几分钟。
这里复用一条连接，连续 dispatch，点与点之间几乎无延迟。

用法：
  python 整理师扫描.py desk         扫桌面区
  python 整理师扫描.py floor        扫地面区
  python 整理师扫描.py all          全屏
  python 整理师扫描.py click 250 460  单点
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

REGIONS = {
    # (x0,y0,x1,y1,step)
    "desk":  (70, 290, 480, 470, 14),
    "floor": (60, 460, 500, 629, 14),
    "top":   (60, 260, 500, 300, 14),
    "all":   (60, 280, 500, 628, 14),
}


def scan(region="desk", step=None, gap=0.012):
    import importlib
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")
    x0, y0, x1, y1, st = REGIONS[region]
    st = step or st

    base = len((S.latest() or {}).get("picked") or [])
    hits = []
    c = T.WS()
    try:
        for y in range(y0, y1, st):
            for x in range(x0, x1, st):
                # 一条连接里连续派发，不等待、不新建
                c.call("Input.dispatchMouseEvent", {
                    "type": "mousePressed", "x": x, "y": y,
                    "button": "left", "clickCount": 1})
                c.call("Input.dispatchMouseEvent", {
                    "type": "mouseReleased", "x": x, "y": y,
                    "button": "left", "clickCount": 1})
                if gap:
                    time.sleep(gap)
    finally:
        c.close()
    time.sleep(0.6)
    final = len((S.latest() or {}).get("picked") or [])
    return {"region": region, "step": st, "before": base, "after": final, "delta": final - base}


def click(x, y):
    import importlib
    T = importlib.import_module("整理师")
    return T.click(x, y)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "desk"
    if cmd == "click":
        print(click(int(sys.argv[2]), int(sys.argv[3])))
    else:
        r = scan(cmd)
        print(json.dumps(r, ensure_ascii=False))
