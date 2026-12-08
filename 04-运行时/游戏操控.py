#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
游戏操控.py —— 微信小游戏窗口的画面抓取 + 虚拟鼠标

工作台「game」场景的后端引擎。只用 Python 标准库 + Pillow，不装 pywin32。

用法（由 07-网页外壳/server.mjs 通过 DSH_JSON_OUT 调用）：
  python 游戏操控.py list                     列出候选小游戏窗口
  python 游戏操控.py frame --hwnd 12345       抓窗口画面，写 PNG + 输出 JSON
  python 游戏操控.py action --hwnd 12345 --payload '{"op":"click","x":320,"y":480}'

为什么需要它：
  DSH 的 computer-use 插件能操作鼠标，但那是「AI 自己去点」。
  本场景要的是「面板里显示游戏画面，用户/AI 在面板上点，等于点真实窗口」，
  所以必须自己按 hwnd 抓帧 + 按相对坐标换算绝对坐标发鼠标事件。

坐标约定：
  前端给的是「窗口客户区内的相对坐标」(x, y)，0..width / 0..height。
  这里用 ClientToScreen 换算成屏幕绝对坐标，再 SendInput。

安全：
  · 只对 --hwnd 指定的窗口操作，不碰其它窗口
  · 所有动作都先 SetForegroundWindow（小游戏才会收点击）
  · 不发送键盘输入里的敏感内容；key 只放行白名单
"""

import sys
import os
import json
import time
import ctypes
from ctypes import wintypes

# ---------- 输出通道：与 server.mjs 的 runNodeJson 一致 ----------
OUT_FILE = os.environ.get("DSH_JSON_OUT")
FRAME_FILE = os.environ.get("GAME_FRAME_FILE") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "07-网页外壳", "data", "game-frame.png",
)


def emit(obj):
    """把结果写进 DSH_JSON_OUT（不靠 stdout，Windows 上子管道会挂）"""
    if not OUT_FILE:
        return
    tmp = OUT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, OUT_FILE)


def fail(msg):
    emit({"ok": False, "error": str(msg)})
    sys.exit(1)


# ---------- Win32 ----------
user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", wintypes.LONG), ("top", wintypes.LONG),
        ("right", wintypes.LONG), ("bottom", wintypes.LONG),
    ]


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


# MOUSEINPUT / INPUT for SendInput
ULONG_PTR = ctypes.c_ulonglong if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_ulong


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG), ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD), ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD), ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class INPUTUNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", INPUTUNION)]


INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_WHEEL = 0x0800
KEYEVENTF_KEYUP = 0x0002

SW_RESTORE = 9

# ---------- 消息投递模式（2026-12-02 新增） ----------
#
# 用户要求：虚拟鼠标**不得**移动真实光标、不得抢占前台。
# 做法：直接向游戏窗口（或其 CEF 渲染子窗口）PostMessage 鼠标消息，
#       完全不碰 SendInput / SetCursorPos / SetForegroundWindow。
#
# CEF（WeChatAppEx）的输入由子窗口类 Chrome_RenderWidgetHostHWND 接收，
# 顶层窗口往往不响应，所以要枚举子窗口找它。
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_RBUTTONDOWN = 0x0204
WM_RBUTTONUP = 0x0205
WM_MOUSEWHEEL = 0x020A
WM_KEYDOWN = 0x0100
WM_KEYUP = 0x0101
MK_LBUTTON = 0x0001
MK_RBUTTON = 0x0002

ENUMCHILDPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def find_input_target(hwnd):
    """返回真正接收鼠标消息的窗口：优先 CEF 渲染子窗口，否则顶层窗口本身。"""
    children = []

    @ENUMCHILDPROC
    def cb(child, _):
        children.append((int(child), get_class_name(child)))
        return True

    user32.EnumChildWindows(hwnd, cb, 0)
    for child, cls in children:
        if "Chrome_RenderWidgetHostHWND" in cls:
            return child
    return hwnd


def msg_lparam(x, y):
    """客户区坐标打包成 lParam（低16位x，高16位y）。"""
    return ((int(y) & 0xFFFF) << 16) | (int(x) & 0xFFFF)


def msg_move(target, x, y, buttons=0):
    user32.PostMessageW(target, WM_MOUSEMOVE, buttons, msg_lparam(x, y))


def msg_click(target, x, y, right=False):
    lp = msg_lparam(x, y)
    down = WM_RBUTTONDOWN if right else WM_LBUTTONDOWN
    up = WM_RBUTTONUP if right else WM_LBUTTONUP
    btn = MK_RBUTTON if right else MK_LBUTTON
    msg_move(target, x, y, btn)
    time.sleep(0.03)
    user32.PostMessageW(target, down, btn, lp)
    time.sleep(0.06)
    user32.PostMessageW(target, up, 0, lp)


def get_window_text(hwnd):
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def get_class_name(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 256)
    return buf.value


def get_pid(hwnd):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def is_visible(hwnd):
    return bool(user32.IsWindowVisible(hwnd))


def client_rect(hwnd):
    r = RECT()
    if not user32.GetClientRect(hwnd, ctypes.byref(r)):
        return None
    return r


def client_size(hwnd):
    r = client_rect(hwnd)
    if not r:
        return (0, 0)
    return (r.right - r.left, r.bottom - r.top)


def client_to_screen(hwnd, x, y):
    p = POINT(int(x), int(y))
    user32.ClientToScreen(hwnd, ctypes.byref(p))
    return (p.x, p.y)


def screen_to_client(hwnd, x, y):
    p = POINT(int(x), int(y))
    user32.ScreenToClient(hwnd, ctypes.byref(p))
    return (p.x, p.y)


def window_rect(hwnd):
    r = RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(r)):
        return None
    return (r.left, r.top, r.right, r.bottom)


# ---------- 候选窗口 ----------
#
# 2026-12-02 用户明确要求：**只投射个人微信的微信小程序/小游戏窗口**，
# 不要把工作台、浏览器、企业微信等其它窗口混进来。
#
# 实测（本机）：
#   个人微信小游戏 → WeChatAppEx.exe，路径含 `xwechat\xplugin\plugins\RadiumWMPF`
#                      窗口标题 = 游戏名（如「解压超解压」），类 Chrome_WidgetWin_0
#   企业微信小程序 → 同样叫 WeChatAppEx.exe，但路径含 `WXWork\wmpf_Applet`（必须排除）
#   微信主窗口     → Weixin.exe（不是游戏本体，也要排除）
#
# 因此判据用「进程完整路径」，而不是进程名或窗口类名 —— 后两者会误收企业微信。
PERSONAL_WECHAT_MARK = "\\xwechat\\xplugin\\plugins\\radiumwmpf\\wechatappex.exe"
ENTERPRISE_MARK = "\\wxwork\\wmpf_applet\\"


def process_path(pid):
    """QueryFullProcessImageNameW 拿进程完整路径。"""
    try:
        k32 = gdi32  # 已加载的 DLL 句柄复用不行，需要 kernel32
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not h:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(1024)
            sz = wintypes.DWORD(1024)
            if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(sz)):
                return buf.value
            return ""
        finally:
            kernel32.CloseHandle(h)
    except Exception:
        return ""


def is_personal_wechat_minigame(hwnd):
    """严格判定：可见 + 有标题 + 个人微信 WeChatAppEx 进程 + 尺寸够大。"""
    if not is_visible(hwnd):
        return False
    title = get_window_text(hwnd)
    if not title.strip():
        return False
    p = process_path(get_pid(hwnd)).lower().replace("/", "\\")
    if PERSONAL_WECHAT_MARK not in p:
        return False
    if ENTERPRISE_MARK in p:
        return False
    w, h = client_size(hwnd)
    if w < 200 or h < 200:
        return False
    return True


def list_windows():
    """只返回个人微信的小游戏窗口。其它窗口一律不出现在下拉框里。"""
    found = []

    @WNDENUMPROC
    def cb(hwnd, _):
        if not is_personal_wechat_minigame(hwnd):
            return True
        w, h = client_size(hwnd)
        found.append({
            "hwnd": int(hwnd),
            "title": get_window_text(hwnd),
            "className": get_class_name(hwnd),
            "width": w,
            "height": h,
            "pid": get_pid(hwnd),
            "processPath": process_path(get_pid(hwnd)),
            "minimized": bool(user32.IsIconic(hwnd)),
        })
        return True

    user32.EnumWindows(cb, 0)
    # 未最小化的排前面
    found.sort(key=lambda x: (x["minimized"], -x["width"] * x["height"]))
    return found


# ---------- 抓帧 ----------
def grab_frame(hwnd):
    """优先 PrintWindow（能抓被遮挡的窗口），失败退回 ImageGrab 屏幕裁剪。"""
    from PIL import ImageGrab, Image

    w, h = client_size(hwnd)
    if w <= 0 or h <= 0:
        return None, "窗口客户区尺寸为 0"

    # 方案 A：PrintWindow（PW_RENDERFULLCONTENT = 2）
    hwnd_dc = None
    mfc_dc = None
    try:
        hwnd_dc = user32.GetWindowDC(hwnd)
        mfc_dc = gdi32.CreateCompatibleDC(hwnd_dc)
        bitmap = gdi32.CreateCompatibleBitmap(hwnd_dc, w, h)
        gdi32.SelectObject(mfc_dc, bitmap)
        result = user32.PrintWindow(hwnd, mfc_dc, 2)

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG),
                ("biHeight", wintypes.LONG), ("biPlanes", wintypes.WORD),
                ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD),
                ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD),
            ]

        bi = BITMAPINFOHEADER()
        bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bi.biWidth = w
        bi.biHeight = -h  # top-down
        bi.biPlanes = 1
        bi.biBitCount = 32
        bi.biCompression = 0

        buf = ctypes.create_string_buffer(w * h * 4)
        got = gdi32.GetDIBits(mfc_dc, bitmap, 0, h, buf, ctypes.byref(bi), 0)
        gdi32.DeleteObject(bitmap)
        gdi32.DeleteDC(mfc_dc)
        user32.ReleaseDC(hwnd, hwnd_dc)

        if result and got:
            img = Image.frombuffer("RGB", (w, h), buf, "raw", "BGRX", 0, 1)
            # 全黑/全白视为失败（GPU 窗口 PrintWindow 常返回黑屏）
            extrema = img.convert("L").getextrema()
            if extrema[1] - extrema[0] > 12:
                return img, None
    except Exception:
        try:
            if mfc_dc:
                gdi32.DeleteDC(mfc_dc)
            if hwnd_dc:
                user32.ReleaseDC(hwnd, hwnd_dc)
        except Exception:
            pass

    # 方案 B：屏幕裁剪（需要窗口在前台、未被遮挡）
    try:
        wr = window_rect(hwnd)
        if not wr:
            return None, "拿不到窗口屏幕坐标"
        # 用客户区左上角对齐
        ox, oy = client_to_screen(hwnd, 0, 0)
        bbox = (ox, oy, ox + w, oy + h)
        img = ImageGrab.grab(bbox=bbox, all_screens=True)
        if img.size != (w, h):
            img = img.resize((w, h))
        return img, None
    except Exception as e:
        return None, "抓屏失败：" + str(e)


def save_frame(img, out_path):
    """保存帧（带重试，兼容前端并发读文件）。

    2026-12-03 流畅度改造：PNG → JPEG。
      实测（常驻进程内，409×790）：PNG 编码 31-49ms / 296KB；
      JPEG(q72) 编码 1-3ms / 59KB —— 编码快 ~15 倍、传输量小 5 倍。
    格式按输出文件后缀自动选择，兼容老的 .png 调用。
    """
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    ext = os.path.splitext(out_path)[1].lower()
    is_jpeg = ext in (".jpg", ".jpeg")
    tmp = out_path + ".tmp" + (ext or ".png")
    if is_jpeg:
        # PrintWindow 拿到的是 RGBX，JPEG 不支持 alpha，转 RGB 保险
        img = img.convert("RGB")
        img.save(tmp, "JPEG", quality=72, optimize=False)
    else:
        img.save(tmp, "PNG", optimize=False)
    last_err = None
    for _ in range(10):
        try:
            os.replace(tmp, out_path)
            last_err = None
            break
        except OSError as e:
            last_err = e
            time.sleep(0.08)
    if last_err is not None:
        try:
            os.remove(tmp)
        except Exception:
            pass
        return False
    return True


def do_frame(hwnd, out_path):
    img, err = grab_frame(hwnd)
    if img is None:
        return {"ok": False, "error": err or "抓帧失败"}
    if not save_frame(img, out_path):
        return {"ok": False, "error": "保存帧失败"}
    w, h = img.size
    return {
        "ok": True,
        "hwnd": hwnd,
        "width": w,
        "height": h,
        "bytes": os.path.getsize(out_path),
        "at": int(time.time() * 1000),
    }



def motion_score(a, b):
    """
    两帧的「运动量」：缩到 64×64 灰度后算平均绝对差。
    借鉴零件库 adaptive-frame-extractor 的思路：画面没动就别重复出帧。
    返回 0..255，越大表示变化越大。
    """
    try:
        from PIL import ImageChops, ImageStat
        ga = a.convert("L").resize((64, 64))
        gb = b.convert("L").resize((64, 64))
        d = ImageChops.difference(ga, gb)
        return float(ImageStat.Stat(d).mean[0])
    except Exception:
        return 255.0  # 算不出就当「变了」，保守不跳帧

def do_stream(hwnd, out_path, fps):
    """常驻抓帧：循环抓帧写文件，前端高频拉 /api/game/frame 即可得到连续画面。

    心跳 JSON 每秒写一次到 DSH_JSON_OUT，供 server 判断进程活着 + 拿最新尺寸。
    """
    interval = 1.0 / max(0.2, min(15.0, float(fps)))
    beat_acc = 0.0
    prev_img = None
    last_saved_at = 0.0
    frame_no = 0
    # 运动自适应：静止画面最多每 1.2 秒补一帧（保活），变化画面按 fps 正常出
    STATIC_KEEPALIVE = 1.2
    MOTION_THRESHOLD = 0.9   # 缩略图平均差 < 0.9 视为「几乎没动」
    while True:
        now = time.time()
        w = h = 0
        saved = False
        img, _err = grab_frame(hwnd)
        if img is not None:
            w, h = img.size
            changed = True
            if prev_img is not None:
                score = motion_score(prev_img, img)
                changed = score >= MOTION_THRESHOLD
            # 判定是否要写这一帧
            since = now - last_saved_at
            need_keepalive = since >= STATIC_KEEPALIVE
            if changed or need_keepalive:
                if save_frame(img, out_path):
                    saved = True
                    frame_no += 1
                    last_saved_at = now
            prev_img = img
        beat_acc += interval
        if OUT_FILE and beat_acc >= 1.0:
            beat_acc = 0.0
            try:
                hb_tmp = OUT_FILE + ".tmp"
                with open(hb_tmp, "w", encoding="utf-8") as f:
                    json.dump({
                        "ok": True, "streaming": True, "saved": saved,
                        "width": w, "height": h,
                        "frame": frame_no,
                        "at": int(time.time() * 1000),
                    }, f, ensure_ascii=False)
                os.replace(hb_tmp, OUT_FILE)
            except Exception:
                pass
        time.sleep(interval)


# ---------- 鼠标动作 ----------
KEY_WHITELIST = {
    "esc": 0x1B, "enter": 0x0D, "space": 0x20, "tab": 0x09,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "backspace": 0x08,
}


def send_mouse(flags, dx=0, dy=0, data=0):
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp.u.mi = MOUSEINPUT(dx, dy, data, flags, 0, 0)
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def send_key(vk, up=False):
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    inp.u.ki = KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP if up else 0, 0, 0)
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def abs_coords(x, y):
    sw = user32.GetSystemMetrics(0)
    sh = user32.GetSystemMetrics(1)
    return (
        int(x * 65535 / max(1, sw - 1)),
        int(y * 65535 / max(1, sh - 1)),
    )


def move_absolute(sx, sy):
    ax, ay = abs_coords(sx, sy)
    send_mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, ax, ay)


def do_action(hwnd, payload):
    op = str(payload.get("op") or "click").lower()
    x = payload.get("x")
    y = payload.get("y")

    # 消息投递模式：不激活窗口、不移动真实光标。
    # 例外：仅当用户显式传 foreground=true 时才走旧的 SendInput 路径。
    if not payload.get("foreground"):
        target = find_input_target(hwnd)

        if x is None or y is None:
            r = client_rect(hwnd)
            x = (r.right - r.left) / 2
            y = (r.bottom - r.top) / 2
        x, y = int(x), int(y)

        if op in ("move", "hover"):
            msg_move(target, x, y)
            return {"ok": True, "op": op, "mode": "message", "target": target, "xy": [x, y]}

        if op == "click" or op == "left":
            msg_click(target, x, y)
            return {"ok": True, "op": "click", "mode": "message", "xy": [x, y]}

        if op == "right":
            msg_click(target, x, y, right=True)
            return {"ok": True, "op": "right", "mode": "message", "xy": [x, y]}

        if op == "dblclick":
            msg_click(target, x, y)
            time.sleep(0.08)
            msg_click(target, x, y)
            return {"ok": True, "op": "dblclick", "mode": "message", "xy": [x, y]}

        if op == "drag":
            x2, y2 = payload.get("x2"), payload.get("y2")
            if x2 is None or y2 is None:
                return {"ok": False, "error": "drag 需要 x2 / y2"}
            x2, y2 = int(x2), int(y2)
            steps = max(6, min(24, int(payload.get("steps") or 12)))
            lp1, lp2 = msg_lparam(x, y), msg_lparam(x2, y2)
            msg_move(target, x, y, MK_LBUTTON)
            time.sleep(0.05)
            user32.PostMessageW(target, WM_LBUTTONDOWN, MK_LBUTTON, lp1)
            time.sleep(0.08)
            for i in range(1, steps + 1):
                t = i / steps
                msg_move(target, int(x + (x2 - x) * t), int(y + (y2 - y) * t), MK_LBUTTON)
                time.sleep(0.02)
            time.sleep(0.05)
            user32.PostMessageW(target, WM_LBUTTONUP, 0, lp2)
            msg_move(target, x2, y2)
            return {"ok": True, "op": "drag", "mode": "message", "from": [x, y], "to": [x2, y2]}

        if op == "scroll":
            delta = int(payload.get("delta") or -120)
            # WM_MOUSEWHEEL 的 delta 在 wParam 高 16 位
            wp = ((delta & 0xFFFF) << 16) | 0
            user32.PostMessageW(target, WM_MOUSEWHEEL, wp, msg_lparam(x, y))
            return {"ok": True, "op": "scroll", "mode": "message", "delta": delta}

        if op == "key":
            k = str(payload.get("key") or "").lower()
            vk = KEY_WHITELIST.get(k)
            if vk is None:
                return {"ok": False, "error": "不支持的按键：" + k + "（白名单：" + ", ".join(KEY_WHITELIST) + "）"}
            user32.PostMessageW(target, WM_KEYDOWN, vk, 0)
            time.sleep(0.03)
            user32.PostMessageW(target, WM_KEYUP, vk, 0xC0000000)
            return {"ok": True, "op": "key", "mode": "message", "key": k}

        return {"ok": False, "error": "未知动作：" + op}

    # ---------- 旧路径（仅 foreground=true 时使用） ----------
    # 先激活窗口（小游戏只收前台窗口的点击）
    user32.ShowWindow(hwnd, SW_RESTORE)
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.12)

    if x is not None and y is not None:
        sx, sy = client_to_screen(hwnd, float(x), float(y))
    else:
        r = client_rect(hwnd)
        sx, sy = client_to_screen(hwnd, (r.right - r.left) / 2, (r.bottom - r.top) / 2)

    if op in ("move", "hover"):
        user32.SetCursorPos(int(sx), int(sy))
        return {"ok": True, "op": op, "screen": [int(sx), int(sy)]}

    if op == "click" or op == "left":
        user32.SetCursorPos(int(sx), int(sy))
        time.sleep(0.04)
        send_mouse(MOUSEEVENTF_LEFTDOWN)
        time.sleep(0.05)
        send_mouse(MOUSEEVENTF_LEFTUP)
        return {"ok": True, "op": "click", "xy": [int(x or 0), int(y or 0)], "screen": [int(sx), int(sy)]}

    if op == "right":
        user32.SetCursorPos(int(sx), int(sy))
        send_mouse(MOUSEEVENTF_RIGHTDOWN)
        send_mouse(MOUSEEVENTF_RIGHTUP)
        return {"ok": True, "op": "right", "screen": [int(sx), int(sy)]}

    if op == "dblclick":
        user32.SetCursorPos(int(sx), int(sy))
        for _ in range(2):
            send_mouse(MOUSEEVENTF_LEFTDOWN)
            send_mouse(MOUSEEVENTF_LEFTUP)
            time.sleep(0.06)
        return {"ok": True, "op": "dblclick", "screen": [int(sx), int(sy)]}

    if op == "drag":
        x2, y2 = payload.get("x2"), payload.get("y2")
        if x2 is None or y2 is None:
            return {"ok": False, "error": "drag 需要 x2 / y2"}
        sx2, sy2 = client_to_screen(hwnd, float(x2), float(y2))
        user32.SetCursorPos(int(sx), int(sy))
        send_mouse(MOUSEEVENTF_LEFTDOWN)
        time.sleep(0.08)
        steps = max(6, min(24, int(payload.get("steps") or 12)))
        for i in range(1, steps + 1):
            t = i / steps
            user32.SetCursorPos(int(sx + (sx2 - sx) * t), int(sy + (sy2 - sy) * t))
            time.sleep(0.02)
        send_mouse(MOUSEEVENTF_LEFTUP)
        return {"ok": True, "op": "drag", "from": [int(x), int(y)], "to": [int(x2), int(y2)]}

    if op == "scroll":
        user32.SetCursorPos(int(sx), int(sy))
        delta = int(payload.get("delta") or -120)
        send_mouse(MOUSEEVENTF_WHEEL, 0, 0, ctypes.c_uint32(delta & 0xFFFFFFFF).value)
        return {"ok": True, "op": "scroll", "delta": delta}

    if op == "key":
        k = str(payload.get("key") or "").lower()
        vk = KEY_WHITELIST.get(k)
        if vk is None:
            return {"ok": False, "error": "不支持的按键：" + k + "（白名单：" + ", ".join(KEY_WHITELIST) + "）"}
        send_key(vk)
        time.sleep(0.03)
        send_key(vk, up=True)
        return {"ok": True, "op": "key", "key": k}

    return {"ok": False, "error": "未知动作：" + op}


# ---------- main ----------
def main():
    argv = sys.argv[1:]
    if not argv:
        fail("缺少命令：list / frame / action")

    cmd = argv[0].lower()

    def arg(name, default=None):
        if name in argv:
            i = argv.index(name)
            if i + 1 < len(argv):
                return argv[i + 1]
        return default

    if cmd == "list":
        emit({"ok": True, "windows": list_windows()})
        return

    hwnd_s = arg("--hwnd")
    if not hwnd_s:
        fail("缺少 --hwnd")
    try:
        hwnd = int(hwnd_s)
    except ValueError:
        fail("--hwnd 不是数字")

    if not user32.IsWindow(hwnd):
        fail("窗口不存在（hwnd=" + str(hwnd) + "）")

    if cmd == "frame":
        emit(do_frame(hwnd, FRAME_FILE))
        return

    if cmd == "stream":
        fps = arg("--fps", "6")
        emit({"ok": True, "streaming": True})
        try:
            do_stream(hwnd, FRAME_FILE, fps)
        except KeyboardInterrupt:
            pass
        return

    if cmd == "action":
        # ★ Windows 命令行会吞掉 JSON 里的双引号，所以优先用文件传参。
        #   --payload-file <path> > 环境变量 GAME_ACTION_FILE > --payload（兼容）
        payload_file = arg("--payload-file") or os.environ.get("GAME_ACTION_FILE")
        raw = ""
        if payload_file:
            try:
                # utf-8-sig 兼容 PowerShell 写出来的带 BOM 文件
                with open(payload_file, "r", encoding="utf-8-sig") as f:
                    raw = f.read()
            except Exception as e:
                fail("读取动作文件失败：" + str(e))
        else:
            raw = arg("--payload") or os.environ.get("GAME_ACTION_PAYLOAD") or ""
        try:
            payload = json.loads(raw) if raw.strip() else {}
        except Exception as e:
            fail("动作参数不是合法 JSON：" + str(e))
        emit(do_action(hwnd, payload))
        return

    fail("未知命令：" + cmd)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        fail("引擎异常：" + str(e))
