#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师进关.py —— 把游戏带回「关卡进行中」的稳定状态

处理四种界面：
  1. 失败弹窗      中间有"失败"深色标题 + "重新开始"红按钮  → 点 (340,463)
  2. 体力不足弹窗  "一键获得"绿按钮                          → 点 (250,420)
  3. 装满/提示弹窗 "知道了"绿按钮                            → 点 (250,420)
  4. 主界面        "开始游戏"                                → 点 (250,450)
  5. 关卡进行中    有暂存格栏                              → 什么都不做

判定依据（像素特征，实测）：
  · 失败弹窗：y=78-100 区域偏深（标题条深棕）
  · 体力弹窗：y=140 处出现大面积浅米黄（弹窗纸）
  · 关卡中：  y=36 顶栏是橙色（R>230,G 150-200,B<120）
"""
import sys, os, json, time, base64, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image


def snap():
    import urllib.request
    with urllib.request.urlopen("http://127.0.0.1:31238/api/tidy/snapshot", timeout=20) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d["base64"]))).convert("RGB")


def _mean(im, box):
    a = np.array(im.crop(box)).astype(int).reshape(-1, 3)
    return a.mean(axis=0)


def _scene_flags():
    """★ 从引擎判断界面状态（弹窗优先于关卡）"""
    import importlib, json as _json
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        js = ("(function(){var sc=window.cc.director.getScene();"
              "var hasOrder=false,hasStart=false,hasFail=false,hasFilled=false,hasStamina=false;"
              "function w(n,d){if(!n||d>26)return;"
              "var cs=n._components||[];"
              "for(var i=0;i<cs.length;i++){try{var s=cs[i].string;"
              "if(!s||!n.activeInHierarchy)continue;"
              "if(s==='开始游戏')hasStart=true;"
              "if(s==='重新开始')hasFail=true;"
              "if(s==='额外槽位')hasFail=true;"
              "if(s==='知道了')hasFilled=true;"
              "if(s==='一键获得'||s==='体力不足')hasStamina=true;"
              "if(n.name==='num'&&/^\\d+\\/\\d+$/.test(String(s)))hasOrder=true;"
              "}catch(e){}}"
              "for(var k=0;k<n.children.length;k++)w(n.children[k],d+1);}"
              "w(sc,0);"
              "return JSON.stringify({hasStamina:hasStamina,hasOrder:hasOrder,hasStart:hasStart,"
              "hasFail:hasFail,hasFilled:hasFilled});})()")
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        return _json.loads(r["result"]["value"])
    finally:
        try:
            c.close()
        except Exception:
            pass


def state(im=None):
    """★ 引擎判据优先：弹窗 > 菜单 > 关卡"""
    try:
        f = _scene_flags()
        if f.get("hasStamina"):
            return "stamina"
        if f.get("hasFail"):
            return "fail"
        if f.get("hasFilled"):
            return "filled"
        if f.get("hasStart"):
            return "menu"
        if f.get("hasOrder"):
            return "level"
    except Exception:
        pass
    # 像素兜底
    im = im or snap()
    top = _mean(im, (200, 25, 300, 48))
    green = _mean(im, (150, 405, 350, 435))
    redbtn = _mean(im, (280, 440, 400, 485))
    graybtn = _mean(im, (90, 440, 220, 485))
    if redbtn[0] > 150 and (redbtn[0] - redbtn[1]) > 40 and graybtn[0] > 150:
        return "fail"
    if green[1] > green[0] + 10 and green[1] > 180:
        return "dialog"
    if top[0] > 225 and 140 < top[1] < 215 and top[2] < 140:
        return "level"
    return "unknown"


def ensure_level(tries=12, verbose=True):
    """反复处理，直到进入关卡"""
    import importlib
    T = importlib.import_module("整理师")
    S = importlib.import_module("整理师状态")
    for i in range(tries):
        im = snap()
        st = state(im)
        if verbose:
            print("  [%d] 界面=%s" % (i + 1, st))
        if st == "level":
            s = S.latest() or {}
            if s.get("level") or True:
                # ★ 进关后必须校验相机，漂移会让所有坐标错位
                # ★ 相机可以在任意位置（ScrollPane 可滚动），不再强制复位
                pass
                return True
            # 顶栏像关卡但没存档，可能还在加载
            time.sleep(2)
            continue
        if st == "fail":
            T.click(340, 463)     # 重新开始
            time.sleep(4.5)
            continue
        if st == "dialog":
            T.click(250, 420)     # 一键获得 / 知道了
            time.sleep(6)
            continue
        # unknown：可能是主界面
        T.click(250, 450)         # 开始游戏
        time.sleep(5)
    return False


if __name__ == "__main__":
    print("当前界面:", state())


def goto_level(max_try=6, verbose=True):
    """★ 从主菜单进入关卡（处理体力弹窗）"""
    import importlib, time
    T = importlib.import_module("整理师")
    for i in range(max_try):
        st = state()
        if st == "level":
            return True
        if st == "menu":
            # ★ 主菜单：必须用完整鼠标序列（click_full），单发无效
            for xy in ((253, 455), (250, 455), (253, 460), (250, 460), (300, 455)):
                try:
                    T.click_full(xy[0], xy[1])
                except Exception:
                    T.click(xy[0], xy[1])
                time.sleep(6)
                if state() == "level":
                    return True
                if state() == "dialog":
                    break
        if state() == "dialog":
            T.click(250, 432)      # 一键获得（看广告加体力）
            time.sleep(7)
            continue
        if state() == "fail":
            T.click(340, 463)      # 重新开始
            time.sleep(5)
            continue
        T.click(250, 432)
        time.sleep(6)
    if verbose:
        print("  goto_level 失败，最终状态:", state())
    return state() == "level"
