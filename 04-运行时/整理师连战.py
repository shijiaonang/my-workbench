#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师连战.py —— 长时间连续冲关（12-11 版）

★ 战术（已验证）：
   收已知(免费) → 差最少的单用「装满」(整单完成, 2次/局)
   → 格满先「额外槽位」续命 → 再满才重开
   → 探测未知学新(命中免费+进订单)

★ 自动纠错：点错(占格)的 aid 当场删（对 need 类型安全）
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
A2T = os.path.join(OUT, "aid_type.json")
FILL_X = [175, 255, 335]


def ud():
    import importlib
    return importlib.import_module("整理师工具")


def ro():
    import importlib
    return importlib.import_module("整理师读订单")


def cx():
    import importlib
    return importlib.import_module("整理师精确坐标")


def jsave(p, o):
    json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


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
    try:
        return ud().occ_real()[0]
    except Exception:
        return -1


def cap():
    return (ud().save_data() or {}).get("bufferSlots") or 5


def fills():
    return (ud().save_data() or {}).get("orderFillUses", 0)


def stamina():
    import importlib, json as _j
    T = importlib.import_module("整理师")
    c = T.WS()
    try:
        js = ("(function(){var sc=window.cc.director.getScene();var o={};"
              "function w(n){if(!n)return;if(n.activeInHierarchy){var cs=n._components||[];"
              "for(var i=0;i<cs.length;i++){try{var s=cs[i].string;"
              "if(s!==undefined&&s!==''){if(n.name==='stamina')o.s=String(s);}}catch(e){}}}"
              "for(var k=0;k<n.children.length;k++)w(n.children[k]);}w(sc);"
              "return JSON.stringify(o);})()")
        r = c.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
        v = r.get("result", {}).get("value")
        return int(_j.loads(v).get("s", "5")) if v else 5
    except Exception:
        return 5
    finally:
        try:
            c.close()
        except Exception:
            pass


def cd(mt=18):
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    U = ud()
    for _ in range(mt):
        st = I.state()
        if st == "level":
            try:
                if U.occ_real()[0] == 0:
                    return True
            except Exception:
                return True
        if st == "menu":
            I.goto_level()
        elif st == "stamina":
            T.click_full(250, 420)
            time.sleep(8)
        elif st == "fail":
            T.click(340, 463)
            time.sleep(7)
        elif st == "filled":
            T.click(250, 420)
            time.sleep(5)
        elif st == "dialog":
            T.click(250, 432)
            time.sleep(6)
        else:
            T.click(250, 570)
            time.sleep(3)
    return I.state() == "level"


def unlock():
    import importlib
    T = importlib.import_module("整理师")
    d = ud().save_data() or {}
    if (d.get("orderBoxes") or 2) < 3:
        T.click_full(400, 120)
        time.sleep(9)
        cd()
    for _ in range(2):
        if cap() >= 7:
            break
        T.click(352, 222)
        time.sleep(3)
        cd()


def extra_slot():
    """格满时用额外槽位续命（一次+1格）"""
    import importlib
    T = importlib.import_module("整理师")
    I = importlib.import_module("整理师进关")
    if I.state() != "fail":
        return False
    c0 = cap()
    T.click(150, 462)
    time.sleep(3)
    T.click_full(250, 420)
    time.sleep(8)
    cd()
    return cap() > c0


def do_fill(t):
    import importlib
    T = importlib.import_module("整理师")
    ns = list(ro().progress().keys())
    if t not in ns:
        return False
    b = fills()
    T.click(FILL_X[ns.index(t)], 120)
    time.sleep(4)
    T.click_full(250, 420)
    time.sleep(8)
    cd()
    return fills() > b


def click1(x, y):
    import importlib
    T = importlib.import_module("整理师")
    b = nums()
    n0 = occ()
    try:
        T.click(x, y)
    except Exception:
        return "err", None
    time.sleep(1.45)
    a = nums()
    n1 = occ()
    ch = [k for k in a if b.get(k) and a[k][0] > b[k][0]]
    if len(ch) == 1:
        return "hit", ch[0]
    if n1 > n0:
        return "buffer", None
    return "miss", None


def play(a2t, stats):
    """一局。返回原因"""
    import importlib
    I = importlib.import_module("整理师进关")
    tried = set()
    for step in range(300):
        if I.state() != "level":
            # fail → 先试续命
            if I.state() == "fail" and extra_slot():
                print("   [额外槽位] 续命 slots=%d" % cap(), flush=True)
                tried.clear()
                continue
            return "left"
        cur = nums()
        need = [k for k, (a, b) in cur.items() if a < b]
        if not need:
            return "ALL-DONE"

        _, _, its = cx().get_centers()
        cands = [i for i in its if i["onscreen"] and a2t.get(i["aid"]) in need
                 and i["id"] not in tried and i["cy"] >= 262]
        if cands:
            cands.sort(key=lambda i: cur[a2t[i["aid"]]][1] - cur[a2t[i["aid"]]][0])
            it = cands[0]
            tried.add(it["id"])
            k, r = click1(it["cx"], it["cy"])
            if k == "hit":
                stats["hit"] = stats.get("hit", 0) + 1
                if a2t.get(it["aid"]) != r:
                    a2t[it["aid"]] = r
                    jsave(A2T, a2t)
                print("   OK %s→%s %s" % (it["id"], r, nums()), flush=True)
            elif k == "buffer":
                stats["bad"] = stats.get("bad", 0) + 1
                a2t.pop(it["aid"], None)
                jsave(A2T, a2t)
            continue

        # 已知收尽 → 装满
        if fills() < 2 and need:
            t = sorted(need, key=lambda x: cur[x][1] - cur[x][0])[0]
            if do_fill(t):
                stats["fill"] = stats.get("fill", 0) + 1
                print("   [装满]%s → 整单完成! 剩%s" % (t, nums()), flush=True)
                tried.clear()
                continue

        # 探测未知
        if occ() < cap() - 1:
            unk = [i for i in its if i["onscreen"] and i["cy"] >= 262
                   and i["aid"] and not a2t.get(i["aid"]) and i["id"] not in tried]
            if unk:
                unk.sort(key=lambda i: -(i["bw"] * i["bh"]))
                i2 = unk[0]
                tried.add(i2["id"])
                k, r = click1(i2["cx"], i2["cy"])
                if k == "hit":
                    a2t[i2["aid"]] = r
                    jsave(A2T, a2t)
                    stats["learn"] = stats.get("learn", 0) + 1
                    print("   ★ %s → %s (a2t=%d)" % (i2["id"], r, len(a2t)), flush=True)
                continue

        # 格将满且无路 → 续命 or 重开
        if I.state() == "fail" and extra_slot():
            print("   [额外槽位] slots=%d" % cap(), flush=True)
            tried.clear()
            continue
        return "stall"
    return "end"


def main(rounds=30):
    import importlib
    C = importlib.import_module("整理师清格")
    a2t = json.load(open(A2T, encoding="utf-8"))
    for game in range(rounds):
        st = stamina()
        if st <= 0:
            print("★ 体力 %d，等待或看广告补" % st, flush=True)
            # 试一次广告补体力
            import importlib
            T = importlib.import_module("整理师")
            T.click_full(250, 420)
            time.sleep(8)
            if stamina() <= 0:
                print("体力仍不足，退出", flush=True)
                break
        print("=== 局 %d（体力%d a2t%d）===" % (game + 1, st, len(a2t)), flush=True)
        C.restart_verified()
        time.sleep(2)
        cd()
        unlock()
        stats = {}
        why = play(a2t, stats)
        print("局%d [%s] %s | 命中%d 删%d 装满%d 学%d | 占格%d/%d fills%d a2t%d" % (
            game + 1, why, nums(), stats.get("hit", 0), stats.get("bad", 0),
            stats.get("fill", 0), stats.get("learn", 0), occ(), cap(), fills(), len(a2t)), flush=True)
        if why == "ALL-DONE":
            print("★★★ 通关！", flush=True)
            return True
    return False


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
