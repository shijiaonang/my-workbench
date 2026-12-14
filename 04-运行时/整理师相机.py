#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师相机.py —— 相机复位 / 校验（2026-12-09）

★ 反复出现的坑：
   camera.centerX / centerY 会漂移（实测漂到 0.397 / 0.213），
   一旦不是 0.5，画面只显示场景一角，**所有坐标全部错位**，
   表现为"点击没反应"或"点到了别的东西"。这是最难察觉的故障。

修复：直接改存档 camera 字段 → reload 页面。
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def fix(verbose=True):
    import importlib
    T = importlib.import_module("整理师")
    U = importlib.import_module("整理师工具")

    d = U.save_data() or {}
    cam = d.get("camera") or {}
    cx = cam.get("centerX", 0.5)
    cy = cam.get("centerY", 0.5)
    if abs(cx - 0.5) < 0.05 and abs(cy - 0.5) < 0.05:
        if verbose:
            print("相机正常 (%.3f, %.3f)" % (cx, cy))
        return True

    if verbose:
        print("相机漂移 (%.3f, %.3f) → 复位" % (cx, cy))

    c = T.WS()
    try:
        js = ("(function(){var ks=[];for(var i=0;i<localStorage.length;i++){"
              "var k=localStorage.key(i);if(k.indexOf('sortGame')>=0)ks.push(k);}"
              "if(!ks.length)return 'nokey';"
              "var k=ks[0];var v=JSON.parse(localStorage.getItem(k));"
              "v.camera={zoom:1,centerX:0.5,centerY:0.5};"
              "localStorage.setItem(k,JSON.stringify(v));"
              "return 'ok';})()")
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        if verbose:
            print("  存档写入:", r.get("result", {}).get("value"))
        c.call("Page.reload", {"ignoreCache": False})
    finally:
        c.close()

    time.sleep(13)
    d2 = U.save_data() or {}
    cam2 = d2.get("camera") or {}
    ok = (abs(cam2.get("centerX", 0.5) - 0.5) < 0.05 and
          abs(cam2.get("centerY", 0.5) - 0.5) < 0.05)
    if verbose:
        print("  复位后 (%.3f, %.3f) ok=%s" %
              (cam2.get("centerX", -1), cam2.get("centerY", -1), ok))
    return ok


if __name__ == "__main__":
    fix()
