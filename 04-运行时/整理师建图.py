#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师建图.py —— 跨局建图：每局学 5 个，重开后接着学，直到全图完成

关键事实：
  · 暂存格 `slots` 只有 5~7 个；`picked` 是累计历史，不能当占用数
  · 每局最多能收 5 个左右，满了就失败 → 所以每局只学 5 个
  · 同一关重开，**物品坐标不变**（stageFlag 相同）
  · 判定：点一下，订单数字条哪条像素差 > 0.8 → 属于哪个订单；全 0 = 杂物

用法：
  python 整理师建图.py           继续建图（自动重开）
  python 整理师建图.py status    看已学到多少
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPF = os.path.join(OUT, "layout_map.json")
BOX = [(100, 152, 152, 182), (222, 152, 274, 182), (372, 152, 424, 182)]
PER_ROUND = 5


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def strips(im=None):
    im = im or snap()
    return [np.array(im.crop(b)).astype(np.int16) for b in BOX]


def pc():
    import importlib
    S = importlib.import_module("整理师状态")
    return (S.latest() or {}).get("picked") or []


def items():
    import importlib
    A = importlib.import_module("整理师资产学习")
    return [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]


def load():
    if os.path.exists(MAPF):
        try:
            return json.load(open(MAPF, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def reload_page():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        c.call("Page.reload", {"ignoreCache": False})
    finally:
        c.close()
    time.sleep(11)


def enter_level():
    """从主界面点「开始游戏」"""
    import importlib
    T = importlib.import_module("整理师")
    T.click(250, 450)
    time.sleep(4.5)


def one_round(m):
    """在一局里学最多 PER_ROUND 个未学坐标，返回学了几个"""
    import importlib
    T = importlib.import_module("整理师")
    its = items()
    todo = [i for i in its if "%d,%d" % (i["x"], i["y"]) not in m]
    print("  待学 %d 个" % len(todo))

    learned = 0
    for it in todo:
        if learned >= PER_ROUND:
            break
        key = "%d,%d" % (it["x"], it["y"])
        before = len(pc())
        s0 = strips()
        T.click(it["x"], it["y"])
        time.sleep(0.45)
        s1 = strips()
        after = len(pc())
        if after <= before:
            # 点不到（被遮挡或已空）——记为 miss，但也可能只是这局格子满了
            continue
        d = [round(float(np.abs(a - b).mean()), 2) for a, b in zip(s0, s1)]
        hit = [i for i, v in enumerate(d) if v > 0.8]
        m[key] = hit[0] if hit else -1
        save(m)
        learned += 1
        print("    %s (%d,%d) -> %s  %s" % (it["id"], it["x"], it["y"], m[key], d))
    return learned


def main(rounds=12):
    m = load()
    print("已有 %d 条" % len(m))
    for r in range(rounds):
        allits = items() if r > 0 else []
        # 重新载入关卡
        print("第 %d 轮：重载页面" % (r + 1))
        reload_page()
        enter_level()
        n = one_round(m)
        print("  本轮学到 %d，累计 %d" % (n, len(m)))
        if n == 0:
            print("  本轮无进展，可能已学完或格子满")
            break
    print("完成，共 %d 条" % len(m))


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "status":
        m = load()
        pos = {k: v for k, v in m.items() if isinstance(v, int) and v >= 0}
        print("总 %d，有归属 %d，杂物 %d，没点到 %d" % (
            len(m), len(pos),
            sum(1 for v in m.values() if v == -1),
            sum(1 for v in m.values() if v == "miss")))
    else:
        main(int(sys.argv[1]) if len(sys.argv) > 1 else 12)
