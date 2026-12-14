#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师分类.py —— 逐个点道具，通过订单计数变化判断它属于哪一类

思路（2026-12-09）：
  现在能精确点到每个道具（引擎坐标 → 屏幕坐标）。
  点一个道具后：
    · picked 数组 +1        → 成功拿起
    · 看画面订单数字哪个 +1 → 知道它是什么类型
  把结果记下来，之后就能"只点目标类型"，不浪费暂存格。
"""
import sys, os, json, time, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def grab():
    import importlib, base64, io, urllib.request
    from PIL import Image
    D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                     "07-网页外壳", "data")
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    img = Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")
    return img


def order_region(img, idx=0):
    """截订单计数区域（两个订单的 N/M 数字）"""
    boxes = [(120, 130, 200, 165), (255, 130, 340, 165)]
    return img.crop(boxes[idx])


def read_counts(img):
    """读两个订单的 已交/需求 数字。返回 [(a,b),(c,d)]，识别失败给 None"""
    import numpy as np
    out = []
    boxes = [(120, 130, 205, 168), (255, 130, 345, 168)]
    for (x1, y1, x2, y2) in boxes:
        sub = np.array(img.crop((x1, y1, x2, y2)).convert("L"))
        # 数字是深色，统计深色像素列分布 → 只能粗判，靠 OCR 更准
        dark = (sub < 120).sum()
        out.append(int(dark))
    return out


def picked_len():
    import importlib
    S = importlib.import_module("整理师状态")
    return len((S.latest() or {}).get("picked") or [])


def main():
    import importlib
    T = importlib.import_module("整理师")
    D = importlib.import_module("整理师道具")
    its = D.items()
    print("道具数:", len(its))

    mapping = {}
    for it in its:
        # 只点屏幕内的
        if not (0 <= it["x"] <= 500 and 100 <= it["y"] <= 620):
            continue
        before = picked_len()
        T.click(it["x"], it["y"])
        time.sleep(0.35)
        after = picked_len()
        if after > before:
            mapping[it["id"]] = {"xy": [it["x"], it["y"]], "picked": True}
            print("PICK", it["id"], it["x"], it["y"], before, "->", after)
            # 暂存格满就停
            if after % 5 == 0:
                print("暂存格可能满了，停止")
                break
        else:
            mapping[it["id"]] = {"xy": [it["x"], it["y"]], "picked": False}

    json.dump(mapping, open(os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "07-网页外壳", "data", "item_map.json"), "w"), ensure_ascii=False, indent=1)
    print("done, picked items:", sum(1 for v in mapping.values() if v["picked"]))


if __name__ == "__main__":
    main()
