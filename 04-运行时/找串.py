#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
找串.py v2 —— 贪吃小萌物：自动读棋盘（架子定位 + 每层食物 + 串顶坐标）

v2 修正（2026-12-03）：
  旧版把"架子框内第一行有色像素"当作串顶，结果比真实食物高 ~25px，点击总是点到空白。
  新版改为：在架子框内做「食物色块」的连通域检测，取最上面那块色块的**中心**作为串顶点击点。
  同时用色块尺寸过滤噪点，空架子能正确判为 0 层。

用法：
  python 找串.py --hwnd 12345
  python 找串.py --image x.jpg
输出 JSON（写 DSH_JSON_OUT 或 stdout）：
  {"ok":true,"width":..,"height":..,
   "racks":[{"id":"R1","x":92,"x1":..,"x2":..,"y1":..,"y2":..,
             "count":3,"top":{"x":92,"y":305,"kind":"橙猫"},
             "layers":[{"x":92,"y":305,"kind":"橙猫"},...]}],   # 串顶→串底
   "order":{"kinds":["奶牛","玫粉"]}}
"""
import sys, os, io, json, base64, argparse

OUT_FILE = os.environ.get("DSH_JSON_OUT")


def emit(obj):
    t = json.dumps(obj, ensure_ascii=False)
    if OUT_FILE:
        tmp = OUT_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(t)
        os.replace(tmp, OUT_FILE)
    else:
        sys.stdout.write(t)


# ---------------- 颜色分类 ----------------
def classify(px):
    """px: Nx3 float（食物色块像素）。返回种类名或 None。"""
    if len(px) < 20:
        return None
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    rm, gm, bm = r.mean(), g.mean(), b.mean()
    white = ((r > 198) & (g > 198) & (b > 198)).mean()
    dark = ((r < 130) & (g < 130) & (b < 130)).mean()
    red = ((r > 195) & (g < 160) & (b < 160)).mean()
    sat = (px.max(axis=1) - px.min(axis=1)).mean()

    if white > 0.30 and dark > 0.02:      # 白底黑斑
        return "奶牛"
    if white > 0.50 and dark < 0.02:      # 纯白团子
        return "白"
    if rm < 180 and gm < 150 and bm < 130 and rm - bm > 15:
        return "棕"
    if bm > rm + 22:
        return "蓝"
    if gm > rm + 10 and gm > bm + 15:
        return "绿"
    if rm > 185 and bm < 180 and rm - bm > 40:
        if gm >= 200:
            return "黄鸡" if red > 0.005 else "黄"
        return "橙猫" if sat > 88 else "橙"
    if rm > 185 and bm > 120 and gm < 200 and rm - gm > 20:
        return "浅粉" if gm > 178 else "玫粉"
    return None


# ---------------- 主检测 ----------------
def analyze(img):
    import numpy as np
    from collections import deque

    a = np.array(img.convert("RGB")).astype(int)
    H, W = a.shape[:2]
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]

    bg = (b > 190) & (b - r > 8) & (g > 172) & (r > 145)      # 浅蓝背景
    frame_col = (r > 140) & (r < 253) & (r - g > 40) & (g > 60) & (g < 200) & (b < 155)  # 橙色系

    # ★ 关键修正：橙框是「细线」，橙猫/橙团是「大片色块」，两者颜色几乎一样。
    #   用腐蚀判断：在 5x5 邻域里几乎全是橙色系 → 大色块（食物）；否则 → 细线（框/格纹）。
    import numpy as _np
    from scipy import ndimage as _ndi  # 若无 scipy 走下面的兜底
    try:
        dense = _ndi.uniform_filter(frame_col.astype(_np.float32), size=5) > 0.82
    except Exception:
        # 兜底：用手写的滑窗均值（慢但稳）
        dense = _np.zeros_like(frame_col)
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                dense = dense + _np.roll(_np.roll(frame_col, dy, axis=0), dx, axis=1).astype(_np.float32)
        dense = dense / 25.0 > 0.82
    # 只有「细线型橙色」才算边框；大片橙色留给食物检测
    frame = frame_col & (~dense)

    Y0, Y1, X0, X1 = 262, 700, 6, 409

    # ---- 1) 找架子框（非背景连通域 + 中央木签）----
    obj = ~bg
    obj[:Y0, :] = False
    obj[Y1:, :] = False
    obj[:, :X0] = False
    obj[:, X1:] = False

    lab = np.zeros((H, W), np.int32)
    comps = []
    cur = 0
    for yy in range(Y0, Y1):
        for xx in range(X0, X1):
            if not obj[yy, xx] or lab[yy, xx]:
                continue
            cur += 1
            q = deque([(yy, xx)])
            lab[yy, xx] = cur
            minx = maxx = xx
            miny = maxy = yy
            n = 0
            while q:
                cy, cx = q.popleft()
                n += 1
                minx = min(minx, cx); maxx = max(maxx, cx)
                miny = min(miny, cy); maxy = max(maxy, cy)
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    ny, nx = cy + dy, cx + dx
                    if Y0 <= ny < Y1 and X0 <= nx < X1 and obj[ny, nx] and not lab[ny, nx]:
                        lab[ny, nx] = cur
                        q.append((ny, nx))
            comps.append(dict(minx=minx, maxx=maxx, miny=miny, maxy=maxy, n=n))

    cand = []
    for c in comps:
        w = c["maxx"] - c["minx"]
        h = c["maxy"] - c["miny"]
        if not (c["n"] > 1800 and 26 < w < 105 and 50 < h < 200):
            continue
        cx = (c["minx"] + c["maxx"]) // 2
        sub = a[c["miny"] + 4:c["maxy"] - 4, cx - 3:cx + 3]
        if sub.size == 0:
            continue
        rr, gg, bb = sub[:, :, 0], sub[:, :, 1], sub[:, :, 2]
        darkish = (rr < 150) & (gg < 125) & (bb < 115) & (rr > 60)
        if darkish.any(axis=1).mean() < 0.15:      # 没有竖直木签 → 广告按钮
            continue
        cand.append(c)

    # 合并重叠框
    def ov(a1, b1):
        ix = min(a1["maxx"], b1["maxx"]) - max(a1["minx"], b1["minx"])
        iy = min(a1["maxy"], b1["maxy"]) - max(a1["miny"], b1["miny"])
        if ix <= 0 or iy <= 0:
            return 0.0
        ar = (a1["maxx"] - a1["minx"]) * (a1["maxy"] - a1["miny"])
        br = (b1["maxx"] - b1["minx"]) * (b1["maxy"] - b1["miny"])
        return ix * iy / float(min(ar, br))

    merged = []
    for c in sorted(cand, key=lambda t: -t["n"]):
        hit = None
        for m in merged:
            if ov(c, m) > 0.35:
                hit = m; break
        if hit is None:
            merged.append(dict(c))
        else:
            hit["minx"] = min(hit["minx"], c["minx"])
            hit["maxx"] = max(hit["maxx"], c["maxx"])
            hit["miny"] = min(hit["miny"], c["miny"])
            hit["maxy"] = max(hit["maxy"], c["maxy"])

    merged.sort(key=lambda c: (c["miny"] // 130, c["minx"]))

    # ---- 2) 在每个架子框内找「食物色块」--------
    #   食物 = 该像素不是背景、不是橙框、且颜色足够饱和/亮
    racks = []
    for idx, c in enumerate(merged, 1):
        x1, x2, y1, y2 = c["minx"], c["maxx"], c["miny"], c["maxy"]
        cx0 = (x1 + x2) // 2
        ix1, ix2 = x1 + 6, x2 - 5
        iy1, iy2 = y1 + 6, y2 - 6
        if ix2 - ix1 < 10 or iy2 - iy1 < 10:
            racks.append(dict(id="R%d" % idx, x=cx0, x1=x1, x2=x2, y1=y1, y2=y2,
                              count=0, top=None, layers=[]))
            continue

        # 局部遮罩
        sub_bg = bg[iy1:iy2, ix1:ix2]
        sub_fr = frame[iy1:iy2, ix1:ix2]
        sub_a = a[iy1:iy2, ix1:ix2]
        rr, gg, bb = sub_a[:, :, 0], sub_a[:, :, 1], sub_a[:, :, 2]
        # 食物：亮且有一定饱和（排除浅蓝背景与橙框）
        bright = (rr + gg + bb) / 3.0 > 110
        food = bright & (~sub_bg) & (~sub_fr)

        # 连通域（只在本架内）
        hh, ww = food.shape
        seen = np.zeros((hh, ww), bool)
        blobs = []
        for yy in range(hh):
            for xx in range(ww):
                if not food[yy, xx] or seen[yy, xx]:
                    continue
                q = deque([(yy, xx)])
                seen[yy, xx] = True
                pts = []
                while q:
                    cy, cx = q.popleft()
                    pts.append((cy, cx))
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < hh and 0 <= nx < ww and food[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            q.append((ny, nx))
                if len(pts) < 260:      # 太小 → 噪点/花纹
                    continue
                ys = [p[0] for p in pts]
                xs = [p[1] for p in pts]
                bh = max(ys) - min(ys) + 1
                bw = max(xs) - min(xs) + 1
                # 食物块应该是横向宽的（宽度接近架宽），高度 18~40
                if bw < (ix2 - ix1) * 0.45:
                    continue
                if not (10 <= bh <= 60):
                    continue
                colpx = sub_a[np.array(ys), np.array(xs)].astype(float)
                kind = classify(colpx)
                if kind is None:
                    continue
                blobs.append(dict(
                    y=int(np.mean(ys)) + iy1,
                    x=int(np.mean(xs)) + ix1,
                    h=bh, w=bw, n=len(pts), kind=kind,
                    ytop=int(min(ys)) + iy1,
                ))

        # 按 y 从上到下排序；合并紧邻同类的碎块
        blobs.sort(key=lambda t: t["y"])
        layers = []
        for bl in blobs:
            if layers and bl["kind"] == layers[-1]["kind"] and bl["y"] - layers[-1]["y"] < 26:
                # 同一颗被拆成两块 → 合并（取更靠上的中心）
                layers[-1]["y"] = min(layers[-1]["y"], bl["y"])
                layers[-1]["n"] += bl["n"]
                continue
            layers.append(dict(x=bl["x"], y=bl["y"], kind=bl["kind"], n=bl["n"], h=bl["h"]))

        top = layers[0] if layers else None
        racks.append(dict(
            id="R%d" % idx,
            x=cx0, x1=x1, x2=x2, y1=y1, y2=y2,
            count=len(layers), top=top, layers=layers,
        ))

    return a, racks


def read_order(img):
    import numpy as np
    a = np.array(img.convert("RGB")).astype(int)
    kinds = []
    for x1, x2 in [(18, 96), (104, 190)]:
        p = a[178:242, x1:x2].reshape(-1, 3).astype(float)
        kinds.append(classify(p) if len(p) else None)
    return kinds


def grab(hwnd):
    import urllib.request
    url = "http://127.0.0.1:31238/api/game/snapshot?hwnd=%d" % hwnd
    with urllib.request.urlopen(url, timeout=25) as r:
        d = json.loads(r.read())
    if not d.get("ok"):
        raise RuntimeError(d.get("error") or "snapshot 失败")
    from PIL import Image
    return Image.open(io.BytesIO(base64.b64decode(d["base64"])))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hwnd", type=int, default=0)
    ap.add_argument("--image", default="")
    args = ap.parse_args()

    from PIL import Image
    if args.image:
        img = Image.open(args.image)
    else:
        hwnd = args.hwnd
        if not hwnd:
            import urllib.request
            with urllib.request.urlopen("http://127.0.0.1:31238/api/game/current", timeout=15) as r:
                hwnd = json.loads(r.read()).get("hwnd") or 0
        if not hwnd:
            emit({"ok": False, "error": "没有选中窗口"})
            return
        img = grab(hwnd)

    a, racks = analyze(img)
    emit(dict(ok=True, width=img.width, height=img.height,
              racks=racks, order={"kinds": read_order(img)}))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        emit({"ok": False, "error": str(e)})
