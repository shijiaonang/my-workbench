#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师坐标库.py —— 坐标 → 物品名（全部来自实测命中记录）

★ 核心事实（已多次验证）：
  同一关重启后，**所有道具的坐标完全不变**（62 个道具，位置与 assetId 全同）。
  所以「坐标 → 物品名」是稳定映射，可以跨局复用。

★ 判据回顾：
  点一下 → 订单数字条恰好一条变化（约 15~25，其余 0）= 命中该订单盒
  该订单盒此刻的名字 = 这个坐标的物品名
"""
import os
import json

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
COORD_MAP_FILE = os.path.join(OUT, "coord_map.json")

# 实测确认（坐标 → 物品名）。来源：每次点完确认命中了哪个订单盒、该盒名字是什么
BASE = {
    # ===== 帽子 =====
    (254, 595): "帽子",
    (365, 548): "帽子",
    (327, 555): "帽子",
    (250, 580): "帽子",
    (299, 540): "帽子",
    (263, 585): "帽子",
    (308, 584): "帽子",
    (291, 597): "帽子",
    (340, 555): "帽子",
    # ===== 高跟鞋 =====
    (315, 265): "高跟鞋",
    (313, 340): "高跟鞋",
    (320, 440): "高跟鞋",
    (144, 517): "高跟鞋",
    (355, 335): "高跟鞋",
    (300, 340): "高跟鞋",
    (135, 505): "高跟鞋",
    (120, 510): "高跟鞋",
    (305, 435): "高跟鞋",
    (300, 430): "高跟鞋",
    # ===== 包包 =====
    (400, 295): "包包",
    (345, 262): "包包",
    (380, 290): "包包",
    (427, 307): "包包",
    (355, 280): "包包",
    (385, 290): "包包",
}


def load():
    m = {("%d,%d" % k): v for k, v in BASE.items()}
    if os.path.exists(COORD_MAP_FILE):
        try:
            extra = json.load(open(COORD_MAP_FILE, encoding="utf-8"))
            m.update(extra)
        except Exception:
            pass
    return m


def pts_for(name, m=None):
    m = m or load()
    return [tuple(int(x) for x in k.split(",")) for k, v in m.items() if v == name]


def add(x, y, name):
    m = {}
    if os.path.exists(COORD_MAP_FILE):
        try:
            m = json.load(open(COORD_MAP_FILE, encoding="utf-8"))
        except Exception:
            pass
    m["%d,%d" % (x, y)] = name
    json.dump(m, open(COORD_MAP_FILE, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)


if __name__ == "__main__":
    m = load()
    import collections
    print("坐标库 %d 个" % len(m))
    print(dict(collections.Counter(m.values())))
