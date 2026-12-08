// 我的工作台 · Electron 主进程
// 设计原则（照参考项目）：壳与引擎解耦 —— 只通过 HTTP 认识 DSH，不 import 它的任何代码。
//
// 启动顺序：
//   ① 起本地静态/API 服务（复用 07-网页外壳/server.mjs，含 DSH 自签 cookie 反代）
//   ② 等它监听成功
//   ③ 开无边框窗口，加载 http://127.0.0.1:<PORT>/
//
// 为什么让渲染层走 HTTP 而不是 file://：
//   AI 面板要钉会话（写 localStorage），必须和 DSH 同源。
//   server.mjs 已经把 /dsh/* 反代到 DSH 并自签 cookie ⇒ 同源成立，钉会话自动生效。

const { app, BrowserWindow, shell, ipcMain, screen, dialog } = require('electron');
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

// ⭐ AUMID 必须在 app ready 之前设置，否则 Windows 任务栏认不出身份（参考项目踩过）
app.setAppUserModelId('workbench.my.local');

// ---- 调试端口 ----
// ★ 2026-11-12：出问题时没有控制台可看，只能靠猜。
//   这里默认开 9222 调试端口（仅本机回环），这样：
//     · 你自己按 F12 能开 DevTools（见下面的 before-input-event）
//     · 我用 CDP 能直接连进来看 DOM / console / network，不用你贴截图
//   设环境变量 WORKBENCH_DEBUG=0 可以关掉。
if (process.env.WORKBENCH_DEBUG !== '0') {
  try {
    app.commandLine.appendSwitch('remote-debugging-port', process.env.WORKBENCH_DEBUG_PORT || '9222');
    app.commandLine.appendSwitch('remote-allow-origins', 'http://127.0.0.1:9222');
  } catch { /* 忽略 */ }
}

const SHELL_DIR = __dirname;                 // ...\外壳
const WORKBENCH_ROOT = path.dirname(SHELL_DIR); // ...\my-workbench
const SERVER_ENTRY = path.join(WORKBENCH_ROOT, '07-网页外壳', 'server.mjs');
const LOG_FILE = path.join(SHELL_DIR, 'data', 'shell.log');
const WIN_STATE_FILE = path.join(SHELL_DIR, 'data', 'window-state.json');

const PORT = Number(process.env.WORKBENCH_PORT || 31238);
// 端口被占时的实际端口（看门/复用场景；createWindow 用它拼 URL）
let PORT_ACTUAL = PORT;
const BASE = () => `http://127.0.0.1:${PORT_ACTUAL}`;
let watchdogTimer = null;

fs.mkdirSync(path.join(SHELL_DIR, 'data'), { recursive: true });

// ---- 日志：UTF-8 解码 + 轮转（只留上一份） ----
// 2026-11-04 第 4 期：原来 server.log 里中文全是乱码（"鎴戠殑宸ヤ綔鍙"）。
// 诊断：server.mjs 输出的字节本来就是 UTF-8（实测 230,136,145 = 「我」），
// 是主进程用 String(d) 按系统默认编码（中文机器 GBK）解码才坏的。
// 所以修在这里，不动服务端。
const LOG_MAX_BYTES = 2 * 1024 * 1024;
const LOG_PREV = path.join(SHELL_DIR, 'data', 'shell.log.prev');

function rotateLog() {
  try {
    const st = fs.statSync(LOG_FILE);
    if (st.size <= LOG_MAX_BYTES) return;
    try { fs.rmSync(LOG_PREV, { force: true }); } catch { /* ignore */ }
    fs.renameSync(LOG_FILE, LOG_PREV);
  } catch { /* 文件不存在或正被占用：忽略，不影响启动 */ }
}
rotateLog();

function log(line) {
  const s = `[${new Date().toISOString()}] ${line}`;
  try { fs.appendFileSync(LOG_FILE, s + '\r\n', 'utf8'); } catch { /* ignore */ }
  try { console.log(s); } catch { /* ignore */ }
  return s;
}

/** 子进程 stdout/stderr 按 UTF-8 解码，且按行拆（避免半行中文被切断） */
function wireChildOutput(proc, tag) {
  const decode = (stream) => {
    let buf = '';
    stream.setEncoding('utf8');   // ★ 关键：显式 UTF-8，不靠系统默认
    stream.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line.trim()) log(`[${tag}] ${line}`);
      }
    });
    stream.on('end', () => { if (buf.trim()) log(`[${tag}] ${buf.replace(/\r$/, '')}`); });
  };
  decode(proc.stdout);
  decode(proc.stderr);
  proc.on('exit', (code) => log(`[${tag}] 进程退出 code=${code}`));
}

// ---- 全局兜底：绝不"点了没反应" ----
let fatalShown = false;
function reportFatal(where, err) {
  const detail = (err && (err.stack || err.message)) || String(err);
  log(`[FATAL] ${where}: ${detail}`);
  if (fatalShown) return;
  fatalShown = true;
  try {
    dialog.showErrorBox('李李的工作台 出错（已记录日志）',
      `${where}\n\n${String(detail).slice(0, 1200)}\n\n日志：${LOG_FILE}`);
  } catch { /* ignore */ }
}
process.on('uncaughtException', (e) => reportFatal('主进程未捕获异常', e));
process.on('unhandledRejection', (e) => reportFatal('未处理的 Promise 拒绝', e));

// ---- 本地服务进程 ----
let serverProc = null;

function probeOnce(base) {
  const url = (base || BASE()) + '/api/health';
  return new Promise((resolve) => {
    // ★ 第 4 期反例验收发现的洞：只看 HTTP 200 会把「任何占住端口的 HTTP 服务」
    //   误判成我们的服务（假进程 200 + 'other app' 就复用 ⇒ 页面白屏）。
    //   必须验证响应体真的是我们的 health（JSON 里含 workbenchRoot）。
    const req = http.get(url, { timeout: 1200 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
      res.on('end', () => {
        resolve(res.statusCode === 200 && body.includes('workbenchRoot'));
      });
      res.resume && res.on('aborted', () => resolve(false));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  // 端口已被占用：可能是上次没退干净的实例。先探一下是不是"我们的"服务。
  if (await probeOnce()) {
    log('[server] 端口已被占用且健康检查通过 ⇒ 直接复用');
    return true;
  }

  // 端口被**别人**占了（探不到 /api/health）：不让路就永远起不来。
  // 第 4 期：换一个空闲端口，界面照常工作（AI 面板走反代，不挑端口）。
  const portBusy = await new Promise((resolve) => {
    const s = require('net').createServer();
    s.once('error', () => resolve(true));
    s.once('listening', () => { s.close(); resolve(false); });
    s.listen(PORT, '127.0.0.1');
  });
  if (portBusy) {
    const alt = await findFreePort(PORT + 1);
    log(`[server] 端口 ${PORT} 被其它程序占用 ⇒ 让路，改用 ${alt}`);
    PORT_ACTUAL = alt;
  } else {
    PORT_ACTUAL = PORT;
  }
  const USE_BASE = `http://127.0.0.1:${PORT_ACTUAL}`;

  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`找不到本地服务：${SERVER_ENTRY}`);
  }

  log(`[server] 启动 ${SERVER_ENTRY} --port ${PORT_ACTUAL}`);
  serverProc = spawn(process.execPath, [SERVER_ENTRY, '--port', String(PORT_ACTUAL)], {
    cwd: path.dirname(SERVER_ENTRY),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // ★ 不再用 String(d)（会按 GBK 解 UTF-8 字节 → 乱码）
  wireChildOutput(serverProc, 'svc');

  // 最多等 20 秒
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    if (await probeOnce(USE_BASE)) {
      log('[server] 就绪');
      return true;
    }
    if (serverProc.exitCode !== null) {
      throw new Error(`本地服务启动即退出（code=${serverProc.exitCode}），见 ${LOG_FILE}`);
    }
  }
  throw new Error(`本地服务 20 秒内未就绪，见 ${LOG_FILE}`);
}

/** 从 from 开始找一个能绑上的端口 */
function findFreePort(from) {
  const net = require('net');
  return new Promise((resolve) => {
    const tryPort = (p) => {
      const s = net.createServer();
      s.once('error', () => tryPort(p + 1));
      s.once('listening', () => { s.close(); resolve(p); });
      s.listen(p, '127.0.0.1');
    };
    tryPort(from);
  });
}

/**
 * 服务看门（第 4 期）：每 30 秒探一次健康检查。
 * 连挂 3 次（约 90 秒）→ 自动重启服务，并广播给界面刷新。
 * 参考项目同类机制：白屏的第一件事就是看日志，我们直接把恢复做掉。
 */
function startWatchdog() {
  if (watchdogTimer) clearInterval(watchdogTimer);
  let fails = 0;
  watchdogTimer = setInterval(async () => {
    const alive = await probeOnce();
    if (alive) {
      if (fails > 0) log(`[watchdog] 服务恢复了（此前连挂 ${fails} 次）`);
      fails = 0;
      return;
    }
    fails++;
    if (fails < 3) { log(`[watchdog] 健康检查失败 ${fails}/3`); return; }
    log('[watchdog] 连挂 3 次 ⇒ 重启本地服务');
    killServer();
    try {
      await startServer();
      fails = 0;
      log('[watchdog] 服务已恢复');
      try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload(); } catch { /* ignore */ }
    } catch (e) {
      log(`[watchdog] 重启失败：${(e && e.message) || e}`);
      // 不再递增 fails（已是 3），下一轮继续尝试
    }
  }, 30000);
  watchdogTimer.unref && watchdogTimer.unref();
}

function killServer() {
  if (!serverProc) return;
  try { spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], { windowsHide: true }); } catch { /* ignore */ }
  serverProc = null;
}

// ---- 窗口几何记忆 ----
function loadWinState() {
  try {
    const j = JSON.parse(fs.readFileSync(WIN_STATE_FILE, 'utf8'));
    if (j && typeof j.width === 'number') return j;
  } catch { /* 首次运行 */ }
  return null;
}
function saveWinState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const max = win.isMaximized();
    const b = max && win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(WIN_STATE_FILE, JSON.stringify({ ...b, maximized: max }, null, 2));
  } catch { /* ignore */ }
}

let mainWindow = null;

function createWindow() {
  const saved = loadWinState();

  // 恢复前校验：副屏被拔 / 坐标跑到屏幕外 → 夹回主屏
  let bounds = { width: 1380, height: 900 };
  if (saved) {
    bounds = { width: Math.max(1000, saved.width), height: Math.max(660, saved.height) };
    try {
      const displays = screen.getAllDisplays();
      const visible = displays.some((d) => {
        const a = d.workArea;
        return saved.x < a.x + a.width && saved.x + bounds.width > a.x
            && saved.y < a.y + a.height && saved.y + bounds.height > a.y;
      });
      if (visible) { bounds.x = saved.x; bounds.y = saved.y; }
      else log('[win] 上次的窗口位置已不在任何屏幕上，改为主屏居中');
    } catch { /* ignore */ }
  }

  const win = new BrowserWindow({
    ...bounds,
    minWidth: 1000,
    minHeight: 660,
    title: '李李的工作台',
    backgroundColor: '#0b0d12',
    frame: false,                 // 无边框：顶栏自己画（和参考项目一致）
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(SHELL_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,              // preload 需要 require('electron')
      webviewTag: true,            // embed 面板要用 <webview>
    },
  });

  win.once('ready-to-show', () => {
    win.show();
    if (saved && saved.maximized) { try { win.maximize(); } catch { /* ignore */ } }
    log('[win] 窗口已显示');
  });

  // 外链一律交给系统浏览器（对话里的网址点一下跳默认浏览器）
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) || /^mailto:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const u = String(url);
    if (!u.startsWith(BASE())) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  win.on('move', () => saveWinState(win));
  win.on('resize', () => saveWinState(win));
  win.on('close', () => saveWinState(win));
  win.on('closed', () => { mainWindow = null; });

  // ---- 开发者工具 ----
  // ★ 2026-11-12：原来完全没有开 DevTools 的入口，出问题只能靠猜。
  //   F12 / Ctrl+Shift+I 打开；Ctrl+R 重载；Ctrl+Shift+R 强制重载（清缓存）。
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '');
    const ctrl = input.control || input.meta;

    if (key === 'F12' || (ctrl && input.shift && key.toLowerCase() === 'i')) {
      win.webContents.toggleDevTools();
      event.preventDefault();
      return;
    }
    // Ctrl+Shift+R：强制重载（绕过缓存）
    if (ctrl && input.shift && key.toLowerCase() === 'r') {
      win.webContents.reloadIgnoringCache();
      event.preventDefault();
      return;
    }
    // F5 / Ctrl+R：普通重载
    if (key === 'F5' || (ctrl && key.toLowerCase() === 'r')) {
      win.webContents.reload();
      event.preventDefault();
    }
  });

  // 渲染进程崩溃 / 加载失败时给出可见提示（否则就是一片白）
  win.webContents.on('render-process-gone', (_e, details) => {
    try {
      win.webContents.executeJavaScript(
        `document.body.insertAdjacentHTML('afterbegin',`
        + `'<div style="position:fixed;inset:0;z-index:99999;background:#1a1d24;color:#ff8d8d;`
        + `padding:40px;font:14px/1.8 sans-serif">渲染进程崩了：${details.reason}<br>`
        + `请按 Ctrl+R 重载，或关掉重开工作台。</div>')`,
      );
    } catch { /* 忽略 */ }
  });

  win.loadURL(BASE() + '/');
  mainWindow = win;
  return win;
}

// ---- IPC：窗口控制（无边框窗口需要自己实现最小化/最大化/关闭）----
ipcMain.handle('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.handle('win:toggleMax', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return false;
  if (w.isMaximized()) w.unmaximize(); else w.maximize();
  return w.isMaximized();
});
ipcMain.handle('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());

ipcMain.handle('app:info', () => ({
  workbenchRoot: WORKBENCH_ROOT,
  shellDir: SHELL_DIR,
  port: PORT,
  base: BASE(),
  electron: process.versions.electron || '',
  chrome: process.versions.chrome || '',
  node: process.versions.node || '',
  gui: (() => { try { return JSON.parse(fs.readFileSync(path.join(SHELL_DIR, 'package.json'), 'utf8')).version; } catch { return ''; } })(),
}));

// ---- <webview> 加固 ----
// embed 面板用 webview 嵌 B站 / DeepSeek 等站点。默认权限全放开不安全，
// 这里只保留「能正常浏览」所需的，其余一律拒。
app.on('web-contents-created', (event, contents) => {
  let type = '';
  try { type = contents.getType(); } catch { return; }
  if (type !== 'webview') return;

  // 新窗口（target=_blank / window.open）：一律交给系统浏览器，不在应用里开
  try {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  } catch { /* ignore */ }

  // 权限请求：只允许剪贴板读，其它（摄像头/麦克风/定位/通知）全拒
  try {
    contents.session.setPermissionRequestHandler((wc, permission, callback) => {
      callback(permission === 'clipboard-read');
    });
  } catch { /* ignore */ }
});

// ---- 生命周期 ----
// 单实例：第二次启动只把已有窗口拉到前台，不重复起服务
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      await startServer();
      createWindow();
      startWatchdog();   // ★ 第 4 期：服务挂了自动拉起（白屏自愈）
    } catch (e) {
      // ★ 第 4 期：启动失败不再弹系统错误框就退出（用户只能干瞪眼），
      //   改成开一个应用内失败页：原因 + 日志位置 + 重试按钮。
      //   重试会重新走 startServer（服务可能只是启动慢/端口被临时占用）。
      log(`[boot] 启动失败：${(e && e.message) || e}`);
      createErrorWindow(e);
    }
  });

  app.on('window-all-closed', () => {
    // 失败页被关掉时主窗口可能正要建：给 2 秒宽限，只有「确实没有窗口要来了」才退出
    if (errorWindow || mainWindow) return;
    setTimeout(() => { if (!mainWindow && !errorWindow) app.quit(); }, 2000);
  });
  app.on('before-quit', () => { killServer(); });
}

/** 启动失败页：数据 URL 页面，不依赖本地服务（服务正是起不来的东西） */
function createErrorWindow(err) {
  const detail = String((err && (err.stack || err.message)) || err).slice(0, 1500);
  const html = `<!doctype html><html><head><meta charset="utf-8">
<style>
  body { background:#0b0d12; color:#e6e8ee; font:14px/1.8 system-ui,"Microsoft YaHei",sans-serif;
         display:flex; align-items:center; justify-content:center; margin:0; min-height:100vh; }
  .card { max-width:620px; padding:28px 32px; border:1px solid #2a3550; border-radius:10px;
          background:#111722; -webkit-app-region:drag; }
  h2 { margin:0 0 10px; font-size:17px; color:#fca5a5; }
  pre { white-space:pre-wrap; word-break:break-all; font:12px/1.6 Consolas,monospace;
        color:#94a3b8; background:#0d1219; padding:10px 12px; border-radius:6px; margin:12px 0; }
  .row { display:flex; gap:10px; margin-top:16px; -webkit-app-region:no-drag; }
  button { flex:1; padding:9px 0; border-radius:7px; border:0; font-size:14px; cursor:pointer;
           font-family:inherit; }
  .retry { background:#2563eb; color:#fff; }
  .retry:hover { background:#1d4ed8; }
  .quit { background:#262c3a; color:#cbd5e1; }
  .quit:hover { background:#333b4e; }
  .logline { font-size:12px; color:#64748b; }
</style></head><body><div class="card">
  <h2>⚠ 李李的工作台 启动失败</h2>
  <div>本地服务没能就绪。通常是端口被占用或服务脚本出错，重试一次往往能解决。</div>
  <pre>${detail.replace(/</g, '&lt;')}</pre>
  <div class="logline">日志：${LOG_FILE.replace(/</g, '&lt;')}</div>
  <div class="row">
    <button class="retry" id="retry">重试启动</button>
    <button class="quit" id="quit">退出</button>
  </div>
</div>
<script>
  (async () => {
    const r = document.getElementById('retry');
    const q = document.getElementById('quit');
    r.onclick = async () => {
      r.disabled = true; r.textContent = '正在重试…';
      const res = await window.shell.bootRetry();
      if (res && res.ok) return;             // 成功：窗口会被关掉，无需做事
      r.disabled = false; r.textContent = '再试一次';
      const pre = document.querySelector('pre');
      if (res && res.error && pre) pre.textContent = res.error;
    };
    q.onclick = () => window.shell.bootQuit();
  })();
</script></body></html>`;

  const win = new BrowserWindow({
    width: 720, height: 460,
    title: '李李的工作台 · 启动失败',
    backgroundColor: '#0b0d12',
    frame: false,
    resizable: false,
    show: false,
    webPreferences: {
      preload: path.join(SHELL_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { errorWindow = null; });
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  errorWindow = win;
  return win;
}

// ---- 启动失败页的 IPC ----
let errorWindow = null;
ipcMain.handle('boot:retry', async () => {
  try {
    if (errorWindow && !errorWindow.isDestroyed()) {
      // 给用户即时反馈：标题改掉，避免点了没反应
      errorWindow.setTitle('正在重试启动…');
    }
    killServer();
    await startServer();
    if (errorWindow && !errorWindow.isDestroyed()) errorWindow.close();
    createWindow();
    return { ok: true };
  } catch (e) {
    log(`[boot] 重试仍失败：${(e && e.message) || e}`);
    return { ok: false, error: String((e && e.message) || e) };
  }
});
ipcMain.handle('boot:quit', () => { app.quit(); });
