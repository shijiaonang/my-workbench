#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师订单.py —— 直接读游戏引擎里的订单信息（最终可靠方案 2026-12-09）

从 FairyGUI 的 GLabel 文本里解析：
    stamina / staminaTime / levelName
    title={name=帽子}   num={cur=5}/{max=6}    ← 订单1
    title={name=衣服}   num={cur=5}/{max=6}    ← 订单2
    unlock=广告解锁                              ← 未解锁的订单

这就是**游戏内部真实状态**，比看图准一万倍。
"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

JS = ("(function(){var sc=window.cc.director.getScene();var out=[];"
      "function walk(n){var g=n['$gobj'];if(g){var t=null;try{t=g.text;}catch(e){}"
      "if(t!==null&&t!==undefined&&String(t).length>0)out.push(n.name+'='+String(t));}"
      "for(var i=0;i<n.children.length;i++)walk(n.children[i]);}walk(sc);"
      "return out.join(' ; ');})()")


def raw():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS, "returnByValue": True})
        return r["result"].get("value") or ""
    finally:
        c.close()


def parse(txt=None):
    """解析出订单列表 [{name, cur, max, locked}]"""
    txt = txt if txt is not None else raw()
    parts = [p.strip() for p in txt.split(";")]
    orders = []
    cur_name = None
    for p in parts:
        if p.startswith("title={name="):
            cur_name = p[len("title={name="):].rstrip("}")
        elif p.startswith("num={cur="):
            body = p[len("num="):]
            try:
                cur = int(body.split("cur=")[1].split("}")[0])
                mx = int(body.split("/{max=")[1].rstrip("}"))
                orders.append({"name": cur_name, "cur": cur, "max": mx, "locked": False})
            except Exception:
                pass
            cur_name = None
        elif p.startswith("unlock=") and cur_name:
            orders.append({"name": cur_name, "cur": -1, "max": -1, "locked": True})
            cur_name = None
    return orders


def info():
    txt = raw()
    d = {}
    for p in txt.split(";"):
        p = p.strip()
        if "=" in p and not p.startswith("title") and not p.startswith("num"):
            k, v = p.split("=", 1)
            d[k] = v
    d["orders"] = parse(txt)
    return d


if __name__ == "__main__":
    i = info()
    print("关卡:", i.get("levelName"))
    print("体力:", i.get("stamina"), "恢复:", i.get("staminaTime"))
    for o in i["orders"]:
        if o["locked"]:
            print("  订单: %s  【未解锁·广告】" % o["name"])
        else:
            print("  订单: %-8s %d/%d" % (o["name"], o["cur"], o["max"]))
