#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师边打边学63.py —— 用「图集矩形(rect)」推断未标注物品（2026-12-10 第63轮）

★★★ 新发现的推理链：
   item 节点里有一个 Sprite，它的 `_spriteFrame.rect` 是**在图集里的裁剪矩形**。
   同一个图集矩形 = 同一个美术资源 = 同一个物品类型。

   已验证的 16 个 item 中，15 个 rect 各对应唯一类型；
   只有 1 个 rect 出现冲突（说明其中一条映射是错的，点一次即可判定）。

   于是：**已知 16 个 → 反推出 15 条 rect→类型 → 预测其它所有 item！**

★ 打法（每格都用在刀刃上）：
   1. 先用 byid 已确认的映射点（零风险）
   2. 再用 rect 预测出的点（大概率对，点一次即可验证/纠错）
   3. 每点一次都用 num 精确判定，命中的写入 byid + 更新 rect 表
"""
import sys
import os
import json
import time
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
BYID = os.path.join(OUT, "amap_by_id.json")
RECTS = os.path.join(OUT, "rects.json")
FILL_X = [175, 255, 335]

JS_RECTS = r"""
(function(){
  var sc=window.cc.director.getScene();
  var out=[];
  function walk(n,d){
    if(!n||d>20)return;
    if(/^item_\d+$/.test(n.name||'')){
      var rec={id:n.name,x:n['$gobj']?n['$gobj'].x:null};
      try{ var g=n['$gobj']; if(g&&g.data) rec.aid=g.data.assetId; }catch(e){}
      (function ww(m,dd){
        if(!m||dd>4)return;
        var cs=m._components||[];
        for(var i=0;i<cs.length;i++){
          try{
            var sf=cs[i]._spriteFrame;
            if(sf&&sf.rect&&!rec.rect){ rec.rect=[sf.rect.x,sf.rect.y,sf.rect.width,sf.rect.height]; }
          }catch(e){}
        }
        for(var k=0;k<m.children.length;k++)ww(m.children[k],dd+1);
      })(n,0);
      out.push(rec);
    }
    for(var i=0;i<n.children.length;i++)walk(n.children[i],d+1);
  }
  for(var i=0;i<sc.children.length;i++)walk(sc.children[i],0);
  return JSON.stringify(out);
})()
"""


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def jload(p, d):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return d


def jsave(p, o):
    json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def collect_rects():
    import importlib
    T = importlib.import_module("整理师")
    U = ud()
    live = {i["id"]: i for i in U.items(only_live=False)}
    c = T.WS()
    try:
        r = c.call("Runtime.evaluate", {"expression": JS_RECTS, "returnByValue": True})
        data = json.loads(r.get("result", {}).get("value") or "[]")
    finally:
        try:
            c.close()
        except Exception:
            pass
    for it in data:
        if it["id"] in live:
            it["cx"] = live[it["id"]]["x"]
            it["cy"] = live[it["id"]]["y"]
            it["aid"] = live[it["id"]]["aid"]
    jsave(RECTS, data)
    return data


def rect_table(byid, rects):
    """rect → 类型（多数投票）"""
    votes = collections.defaultdict(collections.Counter)
    for it in rects:
        t = byid.get(it["id"])
        if t and it.get("rect"):
            votes[tuple(it["rect"])][t] += 1
    return {r: c.most_common(1)[0][0] for r, c in votes.items()}


def nums():
    out = {}
    for t, s in ro().progress().items():
        try:
            a, b = s.split("/")
            out[t] = (int(a), int(b))
        except Exception:
            pass
    return out


def occ():
    U = ud()
    return U.occ(U.snap())


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def clear_dialogs(max_try=8):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    for _ in range(max_try):
        st = I.state()
        if st == "level":
            return True
        if st == "fail":
            T.click(340, 463)
            time.sleep(4.5)
            continue
        T.click(245, 420)
        time.sleep(5)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    return I.state() == "level"


def ensure_camera():
    import importlib
    U = importlib.import_module("整理师工具")
    if U.camera_ok():
        return True
    C = importlib.import_module("整理师相机")
    try:
        C.fix(verbose=False)
    except Exception:
        pass
    return U.camera_ok()


def click_num(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    T.click(x, y)
    time.sleep(1.7)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0], n0, n1
    if n1 < n0:
        return "reset", None, n0, n1
    if n1 > n0:
        return "trash", None, n0, n1
    return "miss", None, n0, n1


def fill_by_name(t):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    i = ns.index(t)
    b = fills()
    print("   [装满] %s" % t, flush=True)
    T.click(FILL_X[i], 120)
    time.sleep(3)
    for _ in range(4):
        if I.state() == "level":
            break
        T.click(245, 420)
        time.sleep(9)
        if I.state() != "level":
            T.click(245, 497)
            time.sleep(2.5)
    print("   fills %d→%d  %s" % (b, fills(), nums()), flush=True)
    return fills() > b


def one_game(byid, verbose=True):
    """打一局：先点已确认，再点 rect 预测，实时学习"""
    import importlib
    U = ud()
    I = importlib.import_module("整理师进关")
    if not I.ensure_level():
        return 0, "no-level"
    clear_dialogs()
    ensure_camera()

    rects = collect_rects()
    rt = rect_table(byid, rects)
    if verbose:
        print("   订单 %s 占格%d/%d rect表%d条"
              % (nums(), occ(), cap(), len(rt)), flush=True)

    learned = 0
    hits = trash = 0
    done = set()

    for step in range(120):
        cur = nums()
        need = [t for t, (a, b) in cur.items() if a < b]
        if not need:
            return learned, "ALL-DONE"
        if occ() >= cap() - 1:
            break

        # 候选：先已确认的，再 rect 预测的
        cands = []
        for it in rects:
            iid = it["id"]
            if iid in done:
                continue
            t = byid.get(iid)
            src = "known"
            if not t:
                t = rt.get(tuple(it["rect"])) if it.get("rect") else None
                src = "rect"
            if t in need:
                cands.append((0 if src == "known" else 1, iid, t, it))
        if not cands:
            break
        cands.sort(key=lambda x: (x[0], x[1]))
        _, iid, pred, it = cands[0]
        done.add(iid)

        for dx, dy in [(0, 0), (0, -10), (0, 10), (-10, 0), (10, 0)]:
            if occ() >= cap() - 1:
                break
            k, nm, n0, n1 = click_num(it["cx"] + dx, it["cy"] + dy)
            if k == "hit":
                hits += 1
                if byid.get(iid) != nm:
                    byid[iid] = nm
                    jsave(BYID, byid)
                    learned += 1
                print("   OK %-11s→%-5s (预测%s) 格%d→%d %s"
                      % (iid, nm, pred, n0, n1, nums()), flush=True)
                break
            if k == "trash":
                trash += 1
                if byid.get(iid):
                    byid.pop(iid)
                    jsave(BYID, byid)
                    print("   X  %-11s 删除错误映射(%s)" % (iid, pred), flush=True)
                else:
                    print("   -  %-11s 占格(rect预测=%s错)" % (iid, pred), flush=True)
                break
            if k == "reset":
                return learned, "reset"

    cur = nums()
    need = [t for t, (a, b) in cur.items() if a < b]
    if fills() < 2 and need and (occ() >= cap() - 2 or len(need) <= 2):
        for t in sorted(need, key=lambda x: cur[x][1] - cur[x][0], reverse=True):
            fill_by_name(t)
            break

    print("   本局 h/t=%d/%d 学到%d  %s" % (hits, trash, learned, nums()), flush=True)
    return learned, "ok"


def restart():
    import importlib
    C = importlib.import_module("整理师清格")
    try:
        C.restart_verified()
    except Exception:
        try:
            C.restart_clean()
        except Exception:
            pass


def main(rounds=8):
    byid = jload(BYID, {})
    print("起始 byid %d 个：%s"
          % (len(byid), dict(collections.Counter(byid.values()))), flush=True)
    for r in range(rounds):
        print("=== 局 %d ===" % (r + 1), flush=True)
        n, why = one_game(byid)
        print("  +%d → byid %d   %s" % (n, len(byid), why), flush=True)
        if why == "no-level":
            break
        if why == "ALL-DONE":
            print("★★★ 全部订单完成！", flush=True)
            return
        restart()
    print("\n最终 byid %d 个：%s"
          % (len(byid), dict(collections.Counter(byid.values()))))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
