#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师查稳定.py —— 验证「item 编号 → assetId」是否跨局稳定（2026-12-10 第61轮）

★★★ 为什么这件事很关键：
   如果 `item_0003` 这个编号在不同局里**总是指同一个 assetId**，
   那么"位置→类型"的知识就能**跨局累积**：
   每局只能测 5-6 个（格子满），但下一局接着测，
   积累几十局后就能把每一类都标全。

   反之如果编号是随机的，那每局都要从零开始，几乎不可能通关。

用法：
   python 整理师查稳定.py            # 打印当前局编号→aid 表
   python 整理师查稳定.py --save     # 追加到 data/idstable.json
"""
import sys
import os
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
DB = os.path.join(OUT, "idstable.json")


def main():
    import importlib
    U = importlib.import_module("整理师工具")
    its = U.items(only_live=False)
    cur = {}
    for i in its:
        cur[i["id"]] = i["aid"]

    db = {}
    if os.path.exists(DB):
        try:
            db = json.load(open(DB, encoding="utf-8"))
        except Exception:
            db = {}

    save = "--save" in sys.argv
    conflicts = []
    for iid, aid in cur.items():
        if iid in db and db[iid] != aid:
            conflicts.append((iid, db[iid][-10:], aid[-10:]))
        if save:
            db[iid] = aid

    print("当前局 %d 个 item" % len(cur))
    print("历史记录 %d 个 item" % len(db))
    if conflicts:
        print("\n!! 冲突（说明编号不固定在同一 assetId）：")
        for c in conflicts[:20]:
            print("   %s: 历史 %s vs 现在 %s" % c)
    else:
        print("\n无冲突 —— 编号与 assetId 一致！")

    if save:
        json.dump(db, open(DB, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("已保存 %s" % DB)


if __name__ == "__main__":
    main()
