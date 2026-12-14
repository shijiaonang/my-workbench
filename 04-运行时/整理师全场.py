#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师全场.py —— 用【局部坐标】扫描全场 + 按局部坐标裁图（2026-12-10 定稿）

★★★ 关键修正（本轮最重要的技术发现）：
   item 节点的 `getWorldPosition()` 会随 ScrollPane 滚动而改变，
   **不能用它做跨截图对齐**。

   而 `getPosition()`（相对父容器的局部坐标）**拖动后 72/72 完全不变**，
   这是唯一稳定的基准。

★ 所以：
   1. 用 getPosition() 记录每个物品的固定"房间坐标"
   2. 滚动到不同位置时，把局部坐标 → 屏幕坐标（用当前容器位置换算）
   3. 从那次截图里裁出物品

用法：
   python 整理师全场.py              # 扫描并生成完整联络表
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
LP = os.path.join(OUT, "local_pos.json")


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def vp():
    import importlib
    return importlib.import_module("整理师视口")


def reload_page():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        c.call("Page.reload", {"ignoreCache": False})
    finally:
        try:
            c.close()
        except Exception:
            pass
    time.sleep(14)


def scan(max_rounds=40, verbose=True):
    """滚动扫描，为每个物品找到一张能看清它的截图"""
    U = ud()
    V = vp()
    reload_page()

    shots = []          # [(contpos, image)]
    slot = {}           # id -> shot index
    local = {}          # id -> (lx, ly) 固定
    aid_of = {}

    seq = [(0, 0)]
    for gx in (-300, -300, -300, 300, 300, 300, 300, 300, 300):
        for gy in (0, -300, 0, 300, -300, 0, 300):
            seq.append((gx, gy))

    for i, (dx, dy) in enumerate(seq[:max_rounds]):
        if dx or dy:
            V.drag_by(dx, dy)
            time.sleep(0.5)
        cur = V.cont_pos()
        visW, visH, its = V.items_screen()
        im = U.snap().convert("RGB")
        shots.append((cur, im))
        si = len(shots) - 1
        nnew = 0
        for it in its:
            local[it["id"]] = (it["lx"], it["ly"])
            aid_of[it["id"]] = it["aid"]
            if it["onscreen"] and it["id"] not in slot:
                # 检查是否在画面中部（避开顶部 UI 和边缘）
                if 110 <= it["y"] <= 590 and 10 <= it["x"] <= 490:
                    slot[it["id"]] = si
                    nnew += 1
        if verbose:
            print("  #%d 容器%s 屏内%d 新覆盖%d 累计%d"
                  % (i, cur, len([k for k in its if k["onscreen"]]), nnew, len(slot)),
                  flush=True)
        if len(slot) >= len(its) - 2:
            break

    json.dump({k: list(v) for k, v in local.items()},
              open(LP, "w"), indent=1)
    print("\n局部坐标记录 %d 个，可裁图 %d 个" % (len(local), len(slot)), flush=True)
    return shots, slot, local, aid_of


def make_sheet(shots, slot, local, aid_of):
    byid = {}
    try:
        byid = json.load(open(os.path.join(OUT, "amap_by_id.json"), encoding="utf-8"))
    except Exception:
        pass

    CELL, PAD, COLS = 150, 6, 7
    items = sorted(slot.items(), key=lambda kv: (-local[kv[0]][1], local[kv[0]][0]))
    rows = (len(items) + COLS - 1) // COLS
    W = COLS * (CELL + PAD) + PAD
    H = rows * (CELL + 24 + PAD) + PAD
    sh = Image.new("RGB", (W, H), (12, 12, 16))
    dr = ImageDraw.Draw(sh)
    meta = []
    for k, (iid, si) in enumerate(items):
        cur, im = shots[si]
        visW, visH, its = vp().items_screen()   # 仅为了拿换算用的当前值
        # 用局部坐标 + 容器位置算屏幕坐标
        lx, ly = local[iid]
        # 容器 pos=(cx,cy)；局部 (lx,ly) 在容器坐标系里
        # 实测：screen_x = lx + cx + 常数A；用当前已知点标定
        # 简化：直接找该截图中该 id 的屏幕坐标
        found = None
        for it in its:
            if it["id"] == iid:
                found = it
                break
        # 当前屏坐标不一定对应 si 那次截图，改用记录时算好的：可靠做法是重新算
        # 这里退而求其次：用 local 与当时的 contpos 反推
        # screen_x = A + lx + cx ; 其中 A 是容器到屏幕的固定偏移（含 scale）
        # 用一次实测标定 A
        A_x, A_y = _calibrate(its, local, cur)
        sx = A_x + lx
        sy = A_y - ly
        r = 46
        box = (max(0, int(sx - r)), max(0, int(sy - r)),
               min(im.width, int(sx + r)), min(im.height, int(sy + r)))
        if box[2] - box[0] < 12 or box[3] - box[1] < 12:
            continue
        tile = im.crop(box).resize((CELL, CELL), Image.LANCZOS)
        rr, cc = divmod(k, COLS)
        px = PAD + cc * (CELL + PAD)
        py = PAD + rr * (CELL + 24 + PAD)
        sh.paste(tile, (px, py))
        t = byid.get(iid)
        col = (120, 255, 120) if t else (255, 180, 60)
        dr.rectangle([px, py, px + CELL - 1, py + CELL - 1], outline=col)
        dr.text((px + 3, py + CELL + 4), "#%d %s %s" % (k, iid[-4:], t or "?"), fill=col)
        meta.append({"n": k, "id": iid, "aid": aid_of.get(iid, ""),
                     "lx": lx, "ly": ly, "known": t})

    p = os.path.join(OUT, "final_sheet.png")
    sh.save(p)
    json.dump(meta, open(os.path.join(OUT, "final_sheet_meta.json"), "w"),
              ensure_ascii=False, indent=1)
    print("联络表 %s (%dx%d)，%d 个" % (p, W, H, len(meta)))


_A = {}


def _calibrate(its, local, cur):
    """用当前截图里的一个已知点标定 A：screen = A + local"""
    if "x" in _A:
        return _A["x"], _A["y"]
    for it in its:
        if it["onscreen"] and it["id"] in local:
            lx, ly = local[it["id"]]
            _A["x"] = it["x"] - lx
            _A["y"] = it["y"] + ly
            return _A["x"], _A["y"]
    _A["x"], _A["y"] = 0, 0
    return 0, 0


def main():
    reload_page()
    # 1) 先记录局部坐标
    V = vp()
    local, aid_of = {}, {}
    for it in V.items_screen()[2]:
        local[it["id"]] = (it["lx"], it["ly"])
        aid_of[it["id"]] = it["aid"]
    json.dump({k: list(v) for k, v in local.items()}, open(LP, "w"), indent=1)
    print("记录 %d 个物品的局部坐标" % len(local))

    # 2) 标定 A（当前容器位置下，screen = A + local）
    its = V.items_screen()[2]
    on = [i for i in its if i["onscreen"]]
    A_x = on[0]["x"] - local[on[0]["id"]][0]
    A_y = on[0]["y"] + local[on[0]["id"]][1]
    print("标定 A = (%.1f, %.1f)" % (A_x, A_y))

    # 3) 验证标定
    err = []
    for i in on[:10]:
        ex = (A_x + local[i["id"]][0]) - i["x"]
        ey = (A_y - local[i["id"]][1]) - i["y"]
        err.append((abs(ex), abs(ey)))
    print("标定误差(前10个): max dx=%.1f max dy=%.1f"
          % (max(e[0] for e in err), max(e[1] for e in err)))


if __name__ == "__main__":
    main()
