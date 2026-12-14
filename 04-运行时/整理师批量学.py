#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师批量学.py —— 分批学习「资源URL → 订单索引」，自动重开直到学全

为什么分批：
  暂存格只有 5~7 格。点中「非订单物品」会占格且永远不释放，
  满了就失败。所以每轮最多学 4 个，然后重开继续。

怎么重开：
  失败弹窗上点「重新开始」；或直接 localStorage 清存档 + reload。

输出 url_class.json：{ "ui://ixxx": 0/1/2 }  0=第一个订单盒，1=第二个…
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "07-网页外壳", "data")
MAPFILE = os.path.join(OUT, "url_class.json")
MAX_PER_ROUND = 4


def patch(path, old, new):
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), path)
    s = open(p, encoding="utf-8").read()
    if old in s:
        open(p, "w", encoding="utf-8").write(s.replace(old, new))
        return True
    return False


def restart():
    """重开：点「重新开始」，坐标 (340,463)"""
    import importlib
    T = importlib.import_module("整理师")
    T.click(340, 463)
    time.sleep(3.5)


def load():
    if os.path.exists(MAPFILE):
        try:
            return json.load(open(MAPFILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save(m):
    json.dump(m, open(MAPFILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def main(rounds=8):
    import importlib
    T = importlib.import_module("整理师")
    A = importlib.import_module("整理师资产学习")
    S = importlib.import_module("整理师状态")
    O = importlib.import_module("整理师订单")

    m = load()
    print("起始映射", len(m))

    for rd in range(rounds):
        its = [i for i in A.items() if 0 <= i["x"] <= 500 and 90 <= i["y"] <= 625]
        todo = {}
        for i in its:
            if i["u"] and i["u"] not in m:
                todo.setdefault(i["u"], []).append(i)
        if not todo:
            print("全部学完")
            break
        print("第%d轮，待学 %d" % (rd + 1, len(todo)))

        n = 0
        for u, lst in todo.items():
            if n >= MAX_PER_ROUND:
                break
            it = lst[0]
            o0 = O.parse()
            T.click(it["x"], it["y"])
            time.sleep(0.55)
            o1 = O.parse()
            idx = None
            for i2, (a, b) in enumerate(zip(o0, o1)):
                if a.get("locked") or b.get("locked"):
                    continue
                if b["cur"] > a["cur"]:
                    idx = i2
                    break
            if idx is not None:
                m[u] = idx
                save(m)
                print("  %s -> 订单%d" % (u[-12:], idx))
            else:
                # 点到了但订单没涨 = 非本单物品，占了格子；也记成 -1 表示"不是任何订单"
                m[u] = -1
                save(m)
                print("  %s -> 无（占格）" % u[-12:])
            n += 1
            if len((S.latest() or {}).get("picked") or []) >= 5:
                break

        restart()

    print("总映射", len(m))
    pos = {k: v for k, v in m.items() if v >= 0}
    print("有订单归属:", len(pos))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8)
