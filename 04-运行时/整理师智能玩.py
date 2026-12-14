#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师智能玩.py —— 精确分类 + 只收目标物品（v2，2026-12-09）

核心思路：
  1. 从引擎读每个道具的 assetId + 屏幕坐标（分类的依据 + 点击的坐标）
  2. 点一个道具，看**两个订单数字哪一块像素变了** → 这个 assetId 属于哪个订单
  3. 学到的映射写进 asset_class.json，以后直接查表
  4. 只点「订单还需要」的类别，绝不让杂物占格

订单数字区域（实测）：
  帽子   (108,155)-(200,192)
  高跟鞋 (240,155)-(335,192)
  衣架   (390,155)-(480,192)
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "asset_class.json")

CNT = {
    "帽子":   (108, 155, 200, 192),
    "高跟鞋": (240, 155, 335, 192),
    "衣架":   (390, 155, 480, 192),
}


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def zones(img):
    return {k: np.array(img.crop(v)).astype(np.int16) for k, v in CNT.items()}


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


def probe(it):
    """点一个道具，返回 (分类名 or None, 差异明细)"""
    import importlib
    T = importlib.import_module("整理师")
    z0 = zones(snap())
    n0 = picked_len()
    T.click(it["x"], it["y"])
    time.sleep(0.55)
    z1 = zones(snap())
    n1 = picked_len()
    if n1 <= n0:
        return None, "未拿起(格子满或点空)"
    diffs = {}
    for k in z0:
        a, b = z0[k], z1[k]
        if a.shape != b.shape:
            continue
        diffs[k] = float(np.abs(a - b).mean())
    if not diffs:
        return None, "无差异"
    best = max(diffs, key=diffs.get)
    vals = sorted(diffs.values(), reverse=True)
    second = vals[1] if len(vals) > 1 else 0.0
    if diffs[best] < 0.8:
        return None, "差异过小 %s" % {k: round(v, 2) for k, v in diffs.items()}
    if second > 0 and diffs[best] < second * 1.8:
        return None, "差异不明显 %s" % {k: round(v, 2) for k, v in diffs.items()}
    return best, {k: round(v, 2) for k, v in diffs.items()}


def main():
    import importlib
    C = importlib.import_module("整理师聚类")
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")

    m = load_map()
    print("已有映射 %d 条" % len(m))

    its = [i for i in C.read() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    done = set((S.latest() or {}).get("picked") or [])
    its = [i for i in its if i["id"] not in done]

    # 先补全映射
    groups = {}
    for i in its:
        groups.setdefault(i["aid"] or "?", []).append(i)

    for aid, lst in list(groups.items()):
        if aid in m:
            continue
        if len(frozenset((S.latest() or {}).get("picked") or [])) >= 5:
            print("格子快满，先停止学习")
            break
        cls, info = probe(lst[0])
        print("  %s -> %s  %s" % (aid[:14], cls, info))
        if cls:
            m[aid] = cls
            save_map(m)

    print("映射 %d 条: %s" % (len(m), json.dumps(m, ensure_ascii=False)))


if __name__ == "__main__":
    main()
