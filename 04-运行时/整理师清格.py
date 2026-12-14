#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师清格.py —— 把暂存格里的杂物全部处理掉（2026-12-09）

★ 结论：暂存格里的物品**无法丢弃**（点了只是选中）。
   唯一重置方式：设置 →「重新开始 ❤️1」（消耗爱心，数量有限且会恢复）。

本工具在重开前先记录当前格子里有什么，方便复盘为什么失败。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def snapshot_slots():
    """把暂存格里每件物品单独裁出来存图（带格号）"""
    import importlib
    from PIL import Image
    U = importlib.import_module("整理师工具")
    OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                       "07-网页外壳", "data")
    im = U.snap()
    centers = U.slot_centers(im)
    files = []
    for i, x in enumerate(centers):
        crop = im.crop((x - 20, 203, x + 20, 232))
        crop = crop.resize((crop.width * 6, crop.height * 6), Image.LANCZOS)
        p = os.path.join(OUT, "slot_%d.png" % i)
        crop.save(p)
        files.append(p)
    return files


def restart_clean():
    """设置 → 重新开始，真正清空暂存格"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    U = importlib.import_module("整理师工具")

    for _ in range(8):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break
    if I.state() != "level":
        return False

    T.click(35, 36)          # 设置
    time.sleep(2)
    T.click(305, 347)        # 重新开始 ❤️1（截图核对：按钮中心约 305,347）
    time.sleep(6)

    for _ in range(4):
        st = I.state()
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
        elif st == "dialog":
            T.click(250, 420)
            time.sleep(6)
        else:
            break

    d = U.save_data() or {}
    ok = (U.occ(U.snap()) == 0)
    print("重开完成 level=%s slots=%s fills=%s 占格=%d"
          % (I.state(), d.get("bufferSlots"), d.get("orderFillUses"),
             U.occ(U.snap())))
    return ok


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "snap":
        print(snapshot_slots())
    else:
        restart_clean()


def restart_verified(max_try=3):
    """重开并【验证】占格归零；失败则再试（2026-12-10 第49轮）"""
    import importlib
    U = importlib.import_module("整理师工具")
    I = importlib.import_module("整理师进关")
    for i in range(max_try):
        restart_clean()
        occ = U.occ(U.snap())
        print("  第%d次重开 → 占格=%d" % (i + 1, occ))
        if occ == 0 and I.state() == "level":
            return True
    print("  !! 重开三次仍未清空，放弃")
    return False
