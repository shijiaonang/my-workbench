#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师资产学习.py —— 用 _url（ui://iXXX）当分类键，学出「资源ID → 订单类别」

原理：
  · item 节点的 $gobj._url 形如 ui://ic5b3e10984bfd78
  · 同一个 _url = 同一种物品（实测同一 assetId 会映射到同一 _url）
  · 点一个物品后，读引擎里的订单文本，看哪个订单 cur 变大
  → 学到的映射存进 url_class.json，以后直接查表，只点需要的

订单文本形如：title={name=道具} ; num={cur=5}/{max=6}
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "url_class.json")

ITEMS_JS = ("(function(){var sc=window.cc.director.getScene();var cv=window.cc.view;"
            "var vis=cv.getVisibleSize();var sx=cv.getScaleX(),sy=cv.getScaleY();var H=629;"
            "var out=[];function w(n){if(/^item_\\d+$/.test(n.name||'')){"
            "var p=null,u='';try{p=n.getWorldPosition();}catch(e){}"
            "try{u=String(n['$gobj']._url||'');}catch(e){}"
            "if(p)out.push({id:n.name,u:u,x:Math.round(p.x*sx),"
            "y:Math.round(H/2-(p.y-vis.height/2)*sy)});}"
            "for(var i=0;i<n.children.length;i++)w(n.children[i]);}w(sc);"
            "return JSON.stringify(out);})()")


def items():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": ITEMS_JS, "returnByValue": True})
        return json.loads(r["result"].get("value") or "[]")
    finally:
        c.close()


def orders():
    import importlib
    O = importlib.import_module("整理师订单")
    return O.parse()


def load():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def main():
    import importlib
    T = importlib.import_module("整理师")
    m = load()
    print("已有映射", len(m))

    its = [i for i in items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
    todo = {}
    for i in its:
        if i["u"] and i["u"] not in m:
            todo.setdefault(i["u"], []).append(i)

    print("待学", len(todo))
    for u, lst in todo.items():
        it = lst[0]
        o0 = orders()
        T.click(it["x"], it["y"])
        time.sleep(0.55)
        o1 = orders()
        hit = None
        for a, b in zip(o0, o1):
            if a.get("locked") or b.get("locked"):
                continue
            if b["cur"] > a["cur"]:
                hit = b["name"]
                break
        print("  %s (%d,%d) -> %s" % (u[-12:], it["x"], it["y"], hit))
        if hit:
            m[u] = hit
            save(m)
        if len((importlib.import_module("整理师状态").latest() or {}).get("picked") or []) >= 5:
            print("格子快满，停")
            break
    print("映射总数", len(m))


if __name__ == "__main__":
    main()
