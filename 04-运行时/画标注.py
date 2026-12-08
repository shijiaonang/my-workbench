#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
画标注.py —— 用「找串.py」的检测结果，在截图上画出每个架子的编号/层数/串顶坐标，供人眼核对。

用法：
  python 画标注.py              # 自动抓帧 + 检测 + 标注，输出 data/labeled.png
  python 画标注.py --hwnd 123  --out 路径.png
"""
import sys, os, io, json, base64, argparse, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "找串.py")
DATA = os.path.join(os.path.dirname(HERE), "07-网页外壳", "data")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hwnd", type=int, default=0)
    ap.add_argument("--out", default=os.path.join(DATA, "labeled.png"))
    args = ap.parse_args()

    from PIL import Image, ImageDraw

    # 调 找串.py 拿结构（同一进程内 import 更稳）
    sys.path.insert(0, HERE)
    import importlib
    mod = importlib.import_module("找串")

    if args.hwnd:
        img = mod.grab(args.hwnd)
    else:
        import urllib.request
        with urllib.request.urlopen("http://127.0.0.1:31238/api/game/current", timeout=15) as r:
            h = json.loads(r.read()).get("hwnd") or 0
        if not h:
            print("没有选中窗口")
            return
        img = mod.grab(h)

    _, racks = mod.analyze(img)
    out = img.convert("RGB").copy()
    S = 2
    big = out.resize((out.width * S, out.height * S), Image.LANCZOS)
    dr = ImageDraw.Draw(big)

    for r in racks:
        x1, x2, y1, y2 = r["x1"], r["x2"], r["y1"], r["y2"]
        # 架子框（紫）
        dr.rectangle([x1 * S, y1 * S, x2 * S, y2 * S], outline=(200, 0, 200), width=2)
        # 编号 + 层数
        dr.text((x1 * S + 1, (y1 - 13) * S), "%s n=%d" % (r["id"], r["count"]), fill=(150, 0, 150))
        # 每层种类 + 串顶红星
        for i, L in enumerate(r["layers"]):
            col = (0, 0, 255) if i else (255, 0, 0)
            dr.text((x1 * S + 1, (L["y"] - 6) * S), L["kind"], fill=col)
        if r["top"]:
            ty = r["top"]["y"]
            cx = r["x"]
            dr.ellipse([(cx - 4) * S, (ty - 4) * S, (cx + 4) * S, (ty + 4) * S], outline=(255, 0, 0), width=2)
            dr.text(((cx + 6) * S, (ty - 6) * S), "TOP(%d,%d)" % (cx, ty), fill=(255, 0, 0))
        else:
            dr.text((x1 * S + 1, ((y1 + y2) // 2) * S), "EMPTY", fill=(255, 0, 0))

    big.save(args.out)
    print("saved:", args.out, big.size)


if __name__ == "__main__":
    main()
