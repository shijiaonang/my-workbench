#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师定类.py —— 建立「assetId → 订单类型」映射表（一次学会，长期复用）

方法（2026-12-09）：
  订单计数区的位置是固定的：
      订单1（帽子）  (105,128)-(200,168)
      订单2（高跟鞋）(240,128)-(340,168)
      订单3（衣架）  (390,128)-(470,168)
  点击某个道具前后，比较这三块区域的像素差异：
      **哪一块变了，这个道具就属于那个订单**

  每个 assetId 只需测一次，写进 asset_class.json，以后直接查表。
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "asset_class.json")

ORDER_BOXES = [
    ("order1", (105, 128, 200, 168)),
    ("order2", (240, 128, 340, 168)),
    ("order3", (390, 128, 470, 168)),
]


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def boxes_np(img):
    return {name: np.array(img.crop(box)).astype(np.int16) for name, box in ORDER_BOXES}


def picked_len():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def load_map():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_map(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def classify_one(it):
    """点一个道具，返回它属于哪个订单（'order1'/'order2'/'order3'/None）"""
    import importlib
    T = importlib.import_module("整理师")
    before = boxes_np(snap())
    b0 = picked_len()
    T.click(it["x"], it["y"])
    time.sleep(0.5)
    after = boxes_np(snap())
    b1 = picked_len()
    if b1 <= b0:
        return None, "没拿起"
    diffs = {}
    for name, a in before.items():
        bb = after[name]
        if a.shape != bb.shape:
            continue
        diffs[name] = float(np.abs(a - bb).mean())
    if not diffs:
        return None, "无差异"
    best = max(diffs, key=diffs.get)
    # 最大差异必须明显高于其它
    second = sorted(diffs.values())[-2] if len(diffs) > 1 else 0
    if diffs[best] < 1.0 or diffs[best] < second * 1.5:
        return None, "差异不明显 %s" % {k: round(v, 2) for k, v in diffs.items()}
    return best, {k: round(v, 2) for k, v in diffs.items()}


def learn(max_probe=20):
    import importlib
    C = importlib.import_module("整理师聚类")
    m = load_map()
    its = [i for i in C.read() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    seen = {}
    for i in its:
        seen.setdefault(i["aid"] or "?", []).append(i)

    todo = [(aid, lst[0]) for aid, lst in seen.items() if aid not in m]
    print("待测类别:", len(todo))
    for aid, it in todo[:max_probe]:
        if picked_len() >= 6:
            print("暂存格快满，停止学习")
            break
        cls, info = classify_one(it)
        print("  %s -> %s  %s" % (aid[:14], cls, info))
        if cls:
            m[aid] = cls
            save_map(m)
    print("已学会 %d 类" % len(m))
    return m


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "learn"
    if cmd == "learn":
        learn(int(sys.argv[2]) if len(sys.argv) > 2 else 20)
    elif cmd == "show":
        m = load_map()
        for k, v in m.items():
            print("  %s  %s" % (k, v))
