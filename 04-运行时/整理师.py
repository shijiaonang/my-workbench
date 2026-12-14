#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
整理师.py —— 「明星整理师」网页游戏的操控引擎（与贪吃小萌物完全独立）

原理：独立 Chrome(headless) + CDP 协议
  · 截图 Page.captureScreenshot
  · 点击/拖拽 Input.dispatchMouseEvent
  · 页面在后台跑，不碰用户浏览器、不碰真实鼠标

命令（全部输出 JSON 到 stdout 或 DSH_JSON_OUT）：
  start   --url <url>          启动 Chrome 并打开页面
  shot    [--out 文件]          截图，返回 {ok,w,h,at}
  click   --x N --y N          点击
  drag    --x1 N --y1 N --x2 N --y2 N   拖拽
  info                         页面信息
  stop                        关闭 Chrome
"""
import os, sys, json, time, base64, subprocess, socket
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WORKBENCH = os.path.dirname(HERE)
DATA = os.path.join(WORKBENCH, "07-网页外壳", "data")
PROFILE = os.path.join(HERE, ".chrome-tidy")
PORT = 9223
DEFAULT_URL = "http://game.wonderstar.net/tidyRoom/001003001/1.0.2/index.html"
FRAME = os.path.join(DATA, "tidy-frame.png")

CHROME = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

VIEW_W, VIEW_H = 420, 780


def out(obj):
    p = os.environ.get("DSH_JSON_OUT")
    s = json.dumps(obj, ensure_ascii=False)
    if p:
        with open(p, "w", encoding="utf-8") as f:
            f.write(s)
    else:
        sys.stdout.write(s)


def find_chrome():
    for p in CHROME:
        if os.path.exists(p):
            return p
    raise RuntimeError("找不到 Chrome/Edge")


def port_open(timeout=1.0):
    try:
        s = socket.create_connection(("127.0.0.1", PORT), timeout)
        s.close()
        return True
    except OSError:
        return False


def http_json(path):
    with urllib.request.urlopen("http://127.0.0.1:%d%s" % (PORT, path), timeout=8) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def page_ws():
    for t in http_json("/json/list"):
        if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
            return t["webSocketDebuggerUrl"]
    raise RuntimeError("没有可用的 page target")


class WS:
    """极简 CDP 客户端（只用 websocket-client）

    ★ 不要用 Emulation.setDeviceMetricsOverride：这个游戏的 canvas 固定
      500×629，一旦覆盖视口就整屏黑（渲染层和合成层对不上）。
      直接按浏览器原生视口跑，坐标就是截图坐标，不需要换算。
    """
    def __init__(self):
        import websocket
        self.ws = websocket.create_connection(page_ws(), timeout=20)
        self.mid = 0

    def call(self, method, params=None):
        self.mid += 1
        self.ws.send(json.dumps({"id": self.mid, "method": method, "params": params or {}}))
        while True:
            d = json.loads(self.ws.recv())
            if d.get("id") == self.mid:
                if "error" in d:
                    raise RuntimeError(d["error"].get("message") or str(d["error"]))
                return d.get("result", {})

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def start(url=None):
    url = url or DEFAULT_URL
    if port_open():
        c = WS()
        try:
            c.call("Page.navigate", {"url": url})
        finally:
            c.close()
        time.sleep(2.0)
        return info()
    exe = find_chrome()
    args = [exe,
            "--remote-debugging-port=%d" % PORT,
            "--user-data-dir=%s" % PROFILE,
            "--headless=new", "--no-sandbox",
            "--no-proxy-server", "--ignore-certificate-errors",
            "--no-first-run", "--no-default-browser-check",
            "--disable-gpu", "--mute-audio", "--hide-scrollbars",
            "--window-size=%d,%d" % (VIEW_W, VIEW_H),
            url]
    subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=0x08000000)
    t0 = time.time()
    while time.time() - t0 < 40:
        if port_open():
            break
        time.sleep(0.3)
    time.sleep(2.5)
    c = WS()
    try:
        c.call("Emulation.setDeviceMetricsOverride",
               {"width": VIEW_W, "height": VIEW_H, "deviceScaleFactor": 1, "mobile": True})
    finally:
        c.close()
    time.sleep(1.0)
    return info()


def info():
    c = WS()
    try:
        r = c.call("Runtime.evaluate", {
            "expression": "JSON.stringify({url:location.href,title:document.title,w:innerWidth,h:innerHeight,canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])})",
            "returnByValue": True})
        return json.loads(r["result"]["value"])
    finally:
        c.close()


def shot(path=None):
    path = path or FRAME
    c = WS()
    try:
        r = c.call("Page.captureScreenshot", {"format": "png"})
        raw = base64.b64decode(r["data"])
    finally:
        c.close()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, path)
    import struct
    w = h = 0
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", raw[16:24])
    return {"ok": True, "bytes": len(raw), "width": w, "height": h, "at": int(time.time() * 1000), "file": path}


def _mouse(c, typ, x, y, buttons=1):
    c.call("Input.dispatchMouseEvent", {
        "type": typ, "x": float(x), "y": float(y),
        "button": "left", "buttons": buttons, "clickCount": 1})


def click(x, y):
    c = WS()
    try:
        c.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": float(x), "y": float(y)})
        _mouse(c, "mousePressed", x, y)
        time.sleep(0.06)
        _mouse(c, "mouseReleased", x, y, 0)
    finally:
        c.close()
    time.sleep(0.45)
    return {"ok": True, "x": x, "y": y}


def drag(x1, y1, x2, y2, steps=14):
    c = WS()
    try:
        c.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": float(x1), "y": float(y1)})
        _mouse(c, "mousePressed", x1, y1)
        for i in range(1, steps + 1):
            t = i / float(steps)
            x = x1 + (x2 - x1) * t
            y = y1 + (y2 - y1) * t
            c.call("Input.dispatchMouseEvent", {
                "type": "mouseMoved", "x": float(x), "y": float(y), "button": "left", "buttons": 1})
            time.sleep(0.02)
        _mouse(c, "mouseReleased", x2, y2, 0)
    finally:
        c.close()
    time.sleep(0.5)
    return {"ok": True, "from": [x1, y1], "to": [x2, y2]}


def stop():
    try:
        c = WS()
        c.call("Browser.close")
        c.close()
    except Exception:
        pass
    return {"ok": True}


def stream(fps=8, path=None):
    """常驻抓帧：一条 WS 连接反复截图，写 tidy-frame.png（原子替换）。

    常驻连接是画面连续的关键——每次新建 WS 要 ~400ms，8fps 根本做不到。
    """
    path = path or FRAME
    os.makedirs(os.path.dirname(path), exist_ok=True)
    c = WS()
    try:
        c.call("Page.enable")
    except Exception:
        pass
    interval = 1.0 / max(1, min(20, fps))
    last_ok = 0
    try:
        while True:
            t0 = time.time()
            try:
                r = c.call("Page.captureScreenshot", {"format": "png"})
                raw = base64.b64decode(r["data"])
                tmp = path + ".tmp"
                with open(tmp, "wb") as f:
                    f.write(raw)
                os.replace(tmp, path)
                last_ok = time.time()
            except Exception as e:
                # 连接断了就重连一次
                try:
                    c.close()
                except Exception:
                    pass
                time.sleep(0.8)
                try:
                    c = WS()
                except Exception:
                    time.sleep(1.5)
                continue
            dt = time.time() - t0
            if dt < interval:
                time.sleep(interval - dt)
    finally:
        try:
            c.close()
        except Exception:
            pass


def wheel(x, y, dy, times=1):
    """滚轮：dy<0 放大，dy>0 缩小（Cocos 里通常映射成 zoom）"""
    c = WS()
    try:
        for _ in range(times):
            c.call("Input.dispatchMouseEvent", {
                "type": "mouseWheel", "x": float(x), "y": float(y),
                "deltaX": 0, "deltaY": float(dy)})
            time.sleep(0.08)
    finally:
        c.close()
    time.sleep(0.5)
    return {"ok": True, "x": x, "y": y, "dy": dy, "times": times}


def pinch(x, y, factor=1.5):
    """双指捏合缩放：factor>1 放大，<1 缩小"""
    c = WS()
    try:
        c.call("Input.synthesizePinchGesture", {
            "x": float(x), "y": float(y),
            "scaleFactor": float(factor),
            "relativeSpeed": 600,
            "gestureSourceType": "touch"})
    except Exception as e:
        # 退回滚轮
        try:
            c.call("Input.dispatchMouseEvent", {
                "type": "mouseWheel", "x": float(x), "y": float(y),
                "deltaX": 0, "deltaY": -120 if factor > 1 else 120})
        except Exception:
            pass
    finally:
        c.close()
    time.sleep(0.8)
    return {"ok": True, "x": x, "y": y, "factor": factor}


def camera():
    """读当前相机参数（判断缩放有没有生效）"""
    c = WS()
    try:
        r = c.call("Runtime.evaluate", {
            "expression": "(()=>{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k.indexOf('sortGame')>=0){try{const v=JSON.parse(localStorage.getItem(k));if(v&&v.camera)return JSON.stringify(v.camera);}catch(e){}}}return '{}';})()",
            "returnByValue": True})
        return json.loads(r["result"]["value"] or "{}")
    finally:
        c.close()


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "info"
    try:
        if cmd == "start":
            out({"ok": True, **start(arg("--url"))})
        elif cmd == "info":
            out({"ok": True, **info()})
        elif cmd == "shot":
            out(shot(arg("--out")))
        elif cmd == "click":
            out(click(int(arg("--x")), int(arg("--y"))))
        elif cmd == "drag":
            out(drag(int(arg("--x1")), int(arg("--y1")), int(arg("--x2")), int(arg("--y2"))))
        elif cmd == "wheel":
            out(wheel(int(arg("--x")), int(arg("--y")), int(arg("--dy")), int(arg("--times", "1"))))
        elif cmd == "pinch":
            out(pinch(int(arg("--x")), int(arg("--y")), float(arg("--factor", "1.5"))))
        elif cmd == "camera":
            out({"ok": True, **(camera() or {})})
        elif cmd == "stop":
            out(stop())
        elif cmd == "stream":
            stream(int(arg("--fps", "8")), arg("--out"))
        else:
            out({"ok": False, "error": "unknown cmd " + cmd})
    except Exception as e:
        out({"ok": False, "error": "%s: %s" % (type(e).__name__, e)})


def click_full(x, y, hold=0.12):
    """★ 完整鼠标事件序列（mousePressed + mouseReleased）。
       某些按钮（如主菜单"开始游戏"）只认这个，单发 mouseReleased 无效。"""
    c = WS()
    try:
        c.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x, "y": y,
                                            "button": "left", "clickCount": 1, "buttons": 1})
        time.sleep(hold)
        c.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x, "y": y,
                                            "button": "left", "clickCount": 1, "buttons": 0})
    finally:
        try:
            c.close()
        except Exception:
            pass
