#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
cdp.py —— 独立 Chrome 实例 + CDP 协议驱动网页游戏（后台运行，不碰用户浏览器）

设计要点：
  · 用独立 user-data-dir（04-运行时/.chrome-tidyroom），不干扰用户现有浏览器
  · --headless=new 支持完整渲染（canvas / WebGL 都能跑）
  · 截图走 Page.captureScreenshot，点击走 Input.dispatchMouseEvent
  · 全程后台，不需要真实鼠标、不需要窗口焦点

用法：
  python cdp.py start <url>     启动并打开页面
  python cdp.py shot            截图并保存
  python cdp.py click x y       点击页面坐标
  python cdp.py info            看页面尺寸/标题
  python cdp.py stop            关闭
"""
import os, sys, json, time, base64, subprocess, socket
import urllib.request
import websocket

HERE = os.path.dirname(os.path.abspath(__file__))
PROFILE = os.path.join(HERE, ".chrome-tidyroom")
OUT = os.path.join(os.path.dirname(HERE), "07-网页外壳", "data")
PORT = 9223

CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def find_chrome():
    for p in CHROME_CANDIDATES:
        if os.path.exists(p):
            return p
    raise RuntimeError("找不到 Chrome/Edge")


def http_json(path):
    with urllib.request.urlopen("http://127.0.0.1:%d%s" % (PORT, path), timeout=10) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def wait_port(timeout=30):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            s = socket.create_connection(("127.0.0.1", PORT), 0.5)
            s.close()
            return True
        except OSError:
            time.sleep(0.3)
    return False


class Session:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.mid = 0

    def call(self, method, params=None):
        self.mid += 1
        msg = {"id": self.mid, "method": method, "params": params or {}}
        self.ws.send(json.dumps(msg))
        while True:
            data = json.loads(self.ws.recv())
            if data.get("id") == self.mid:
                if "error" in data:
                    raise RuntimeError("%s -> %s" % (method, data["error"]))
                return data.get("result", {})

    def send(self, method, params=None):
        self.mid += 1
        self.ws.send(json.dumps({"id": self.mid, "method": method, "params": params or {}}))

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def start(url, width=420, height=800):
    if wait_port(3):
        print("已有实例在跑，直接导航")
        return nav(url)
    chrome = find_chrome()
    args = [
        chrome,
        "--remote-debugging-port=%d" % PORT,
        "--user-data-dir=%s" % PROFILE,
        "--no-first-run",
        "--no-default-browser-check",
        "--headless=new",
        "--disable-gpu",
        "--window-size=%d,%d" % (width, height),
        "--hide-scrollbars",
        "--mute-audio",
        url,
    ]
    subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=0x08000000)  # CREATE_NO_WINDOW
    if not wait_port(40):
        raise RuntimeError("Chrome 调试端口没起来")
    time.sleep(1.5)
    return nav(url)


def page_target():
    for t in http_json("/json/list"):
        if t.get("type") == "page":
            return t
    raise RuntimeError("没有 page target")


def nav(url):
    t = page_target()
    s = Session(t["webSocketDebuggerUrl"])
    try:
        s.call("Page.enable")
        s.call("Page.navigate", {"url": url})
        time.sleep(3.5)
    finally:
        s.close()
    return info()


def info():
    t = page_target()
    s = Session(t["webSocketDebuggerUrl"])
    try:
        r = s.call("Runtime.evaluate", {
            "expression": "JSON.stringify({url:location.href,title:document.title,w:innerWidth,h:innerHeight,dpr:devicePixelRatio,canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])})",
            "returnByValue": True})
        return r["result"]["value"]
    finally:
        s.close()


def shot(name="tidyroom.png", full=False):
    t = page_target()
    s = Session(t["webSocketDebuggerUrl"])
    try:
        params = {"format": "png"}
        if full:
            params["captureBeyondViewport"] = True
        r = s.call("Page.captureScreenshot", params)
        raw = base64.b64decode(r["data"])
    finally:
        s.close()
    os.makedirs(OUT, exist_ok=True)
    p = os.path.join(OUT, name)
    with open(p, "wb") as f:
        f.write(raw)
    return p, len(raw)


def click(x, y):
    t = page_target()
    s = Session(t["webSocketDebuggerUrl"])
    try:
        for typ in ("mousePressed", "mouseReleased"):
            s.call("Input.dispatchMouseEvent", {
                "type": typ, "x": x, "y": y,
                "button": "left", "clickCount": 1})
            time.sleep(0.05)
    finally:
        s.close()
    time.sleep(0.6)


def stop():
    try:
        t = page_target()
        s = Session(t["webSocketDebuggerUrl"])
        s.call("Browser.close")
        s.close()
    except Exception:
        pass
    subprocess.run(["taskkill", "/F", "/FI", "WINDOWTITLE eq *tidyroom*"],
                   capture_output=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "info"
    if cmd == "start":
        print(start(sys.argv[2]))
    elif cmd == "info":
        print(info())
    elif cmd == "shot":
        print(shot(sys.argv[2] if len(sys.argv) > 2 else "tidyroom.png"))
    elif cmd == "click":
        click(int(sys.argv[2]), int(sys.argv[3]))
        print("clicked", sys.argv[2], sys.argv[3])
    elif cmd == "stop":
        stop()
        print("stopped")
