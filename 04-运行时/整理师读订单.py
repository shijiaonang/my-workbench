#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师读订单.py —— 直接从引擎读订单名和进度（2026-12-10 第58轮的突破）

★★★ 重大发现：
   之前我一直以为引擎文本全是模板占位符（title={name=道具}），
   所以用模板匹配去"看"订单名，还经常误读。

   实际上：**orderList → Container → 每个 box → Container → title/num**
   的 `string` 属性里就是真实数据！

   ```js
   box.children[0].children[i]['$gobj'].string
   // title → "帽子" / "高跟鞋" / "衣架" / "包包" / "洋装"
   // num   → "0/6" / "3/5" ...
   ```

   → 再也不用模板匹配了，直接读字符串，100% 准确。

用法：
   python 整理师读订单.py
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

JS = r"""
(function(){
  var sc=window.cc.director.getScene();
  var node=null;
  function walk(n){if(!n||node)return;
    if(n.name==='orderList'){node=n;return;}
    for(var i=0;i<n.children.length;i++)walk(n.children[i]);}
  for(var i=0;i<sc.children.length;i++)walk(sc.children[i]);
  if(!node) return JSON.stringify({error:'no orderList'});
  var cont=node.children[0];
  var out=[];
  for(var j=0;j<cont.children.length;j++){
    var box=cont.children[j];
    var info={idx:j, title:null, num:null, locked:null, active:true, titleActive:true};
    (function w(n,d){
      if(!n||d>9)return;
      if(n.name==='lockedBasket'){ try{ info.locked=n.active===true; }catch(e){} }
      if(n.name==='title'){ try{ info.titleActive=(n.active!==false); }catch(e){} }
      var s=null;
      var cs=n._components||[];
      for(var i=0;i<cs.length;i++){
        try{ if(cs[i].string!==undefined&&cs[i].string!==null&&cs[i].string!==''){ s=cs[i].string; break; } }catch(e){}
      }
      if(s!==null&&s!==undefined){
        if(n.name==='title') info.title=s;
        else if(n.name==='num') info.num=s;
        else if(n.name==='unlock') info.unlockText=s;
      }
      for(var k=0;k<n.children.length;k++)w(n.children[k],d+1);
    })(box,0);
    out.push(info);
  }
  return JSON.stringify(out);
})()
"""


def read_orders():
    import importlib
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS, "returnByValue": True})
        v = r.get("result", {}).get("value")
        if not v:
            return None
        return json.loads(v)
    finally:
        try:
            c.close()
        except Exception:
            pass


def names_only():
    """只返回【启用中】的订单名（过滤掉 '已完成' 的空盒子）"""
    d = read_orders() or []
    return [b["title"] for b in d
            if isinstance(b, dict)
            and b.get("title") and b.get("titleActive")
            and b["title"] not in ("已完成",)]


def progress():
    d = read_orders() or []
    out = {}
    for b in d:
        if not isinstance(b, dict):
            continue
        t = b.get("title")
        if t and b.get("titleActive") and t not in ("已完成",):
            out[t] = b.get("num")
    return out


def done():
    """返回已完成的订单名（num 形如 6/6）"""
    out = []
    for t, n in progress().items():
        try:
            a, b = n.split("/")
            if int(a) >= int(b):
                out.append(t)
        except Exception:
            pass
    return out


def main():
    import importlib
    U = importlib.import_module("整理师工具")
    d = read_orders()
    if not d:
        print("读取失败")
        return
    print("=== 订单（直接读引擎字符串）===")
    for b in d:
        print("  box%d: %-8s %-6s %s"
              % (b["idx"], b.get("title") or "?", b.get("num") or "?",
                 "(未解锁)" if b.get("locked") else ""))
    print("\n识别:", names_only())
    print("进度:", progress())
    print("已完成:", done())
    print("占格:", U.occ(U.snap()), "/", (U.save_data() or {}).get("bufferSlots"))


if __name__ == "__main__":
    main()
