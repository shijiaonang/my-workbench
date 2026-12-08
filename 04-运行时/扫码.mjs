#!/usr/bin/env node
/**
 * 扫码.mjs —— 常驻二维码看板
 *
 * 为什么要有它：
 *   NapCat 的登录二维码每 ~2 分钟就自己换一张（实测 11:15:31 出的码，11:17:35 被换掉）。
 *   所以任何「截图 / 发到聊天里 / 存成文件」的码，等你看到的时候基本都过期了。
 *   唯一可靠的扫法是：盯着一块**自己会变**的屏幕。
 *
 * 它做的事：
 *   起一个本地小网页（默认 http://127.0.0.1:3090），页面每 3 秒去 NapCat 要一次当前二维码，
 *   变了就重画。你打开这个页面，屏幕上的码永远是服务器此刻认的那张。
 *
 * 用法：
 *   node 04-运行时/扫码.mjs              # 默认 127.0.0.1:3090
 *   node 04-运行时/扫码.mjs --port 3099
 *
 * 依赖：只要 Node 自带能力（不装包）。二维码图片直接用 NapCat 自己存的那张
 *       D:\DSH-Home\napcat\app\napcat\cache\qrcode.png，所以不会有「画的和认的不一样」。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const DSH = process.env.DSH_HOME || 'D:/DSH-Home'
const NAPCAT = process.env.NAPCAT_BASE || 'http://127.0.0.1:6099'
const TOKEN = (() => {
  try { return fs.readFileSync(path.join(DSH, '.dsh', 'napcat-webui-token.txt'), 'utf8').trim() || 'napcat_webui' }
  catch { return process.env.NAPCAT_WEBUI_SECRET_KEY || 'napcat_webui' }
})()
const QR_CACHE = path.join(DSH, 'napcat', 'app', 'napcat', 'cache', 'qrcode.png')

const argv = process.argv.slice(2)
const argVal = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const PORT = Number(argVal('--port', 3090))
const HOST = argVal('--host', '127.0.0.1')

// ── NapCat 会话 ────────────────────────────────────────────────────
let cred = null

async function login() {
  const hash = crypto.createHash('sha256').update(`${TOKEN}.napcat`).digest('hex')
  const r = await fetch(`${NAPCAT}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hash }), signal: AbortSignal.timeout(5000),
  })
  const j = await r.json()
  cred = j?.data?.Credential || null
  return cred
}

async function napcatApi(p, tries = 2) {
  for (let i = 0; i < tries; i++) {
    if (!cred && !(await login().catch(() => null))) throw new Error('NapCat 认证失败')
    const r = await fetch(NAPCAT + p, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cred },
      body: '{}', signal: AbortSignal.timeout(6000),
    })
    const j = await r.json().catch(() => null)
    if (j && j.code === 0) return j
    // 凭证失效的各种说法：NapCat 重启后旧 Credential 一律作废，返回 "Unauthorized"
    const msg = String(j?.message || '')
    if (msg.includes('身份') || msg.includes('登录态') || /unauthor/i.test(msg)) {
      cred = null; continue
    }
    return j
  }
  return null
}

async function current() {
  const j = await napcatApi('/api/QQLogin/CheckLoginStatus')
  const d = j?.data ?? {}
  return {
    phase: d.loginPhase || null,
    accepted: !!d.qrLoginAccepted,
    isLogin: !!d.isLogin,
    coreReady: !!d.coreReady,
    url: d.qrcodeurl || '',
    key: (d.qrcodeurl || '').replace(/.*[?&]k=/, '').replace(/&.*/, ''),
    error: d.loginError || '',
  }
}

// ── 网页 ────────────────────────────────────────────────────────────
const PAGE = `<!doctype html>
<html lang="zh"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>扫码登录 · 胖胖鱼</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100vh; display:flex; flex-direction:column; align-items:center; justify-content:center;
         background:#14161a; color:#e6e8eb; font:15px/1.6 "Microsoft YaHei",system-ui,sans-serif; gap:18px; padding:24px; }
  .card { background:#1c1f24; border:1px solid #2c3138; border-radius:16px; padding:22px; text-align:center; }
  img { width:340px; height:340px; image-rendering:pixelated; background:#fff; border-radius:8px; display:block; }
  .t { font-size:19px; font-weight:600; margin-bottom:6px; }
  .s { color:#9aa4af; font-size:13px; }
  .ok { color:#5ad27a; } .warn { color:#e5b567; } .err { color:#e56565; }
  code { background:#2a2f36; padding:2px 6px; border-radius:5px; font-size:12px; }
  .timer { font-variant-numeric: tabular-nums; }
</style></head>
<body>
  <div class="card">
    <div class="t" id="title">正在读取二维码…</div>
    <div class="s" id="sub">连接 NapCat</div>
  </div>
  <div class="card"><img id="qr" alt="二维码"></div>
  <div class="s">这个页面每 3 秒自动换码，<b>屏幕上是哪张就扫哪张</b>。手机 QQ → 右上角 + → 扫一扫。</div>
  <div class="s">当前码：<code id="key">-</code> <span class="timer" id="age"></span></div>
<script>
let lastKey = '', lastAt = 0;
async function tick() {
  try {
    const r = await fetch('/status', { cache: 'no-store' });
    const d = await r.json();
    const t = document.getElementById('title'), s = document.getElementById('sub');
    if (d.isLogin) {
      t.textContent = '✅ 已登录'; t.className = 't ok';
      s.textContent = d.nick ? d.nick + '（' + d.uin + '）' : '登录成功，正在启动 OneBot…';
      document.getElementById('qr').style.visibility = 'hidden';
    } else {
      t.textContent = '请用手机 QQ 扫码'; t.className = 't';
      s.textContent = d.accepted ? '已扫描，等待手机确认…' : '等待扫码';
      document.getElementById('qr').style.visibility = 'visible';
    }
    if (d.key && d.key !== lastKey) {
      lastKey = d.key; lastAt = Date.now();
      document.getElementById('qr').src = '/qr.png?v=' + encodeURIComponent(d.key) + '&t=' + Date.now();
      document.getElementById('key').textContent = d.key.slice(0, 12) + '…';
    }
    document.getElementById('age').textContent = lastAt ? '（' + Math.floor((Date.now() - lastAt) / 1000) + ' 秒前）' : '';
    if (d.error) { s.textContent = '⚠ ' + d.error; s.className = 's err'; }
  } catch (e) {
    document.getElementById('sub').textContent = '连不上服务：' + e.message;
  }
}
setInterval(tick, 3000); tick();
</script></body></html>`

// ── HTTP ────────────────────────────────────────────────────────────
let lastGood = { buf: null, mtime: 0 }

function readQr() {
  try {
    const st = fs.statSync(QR_CACHE)
    if (lastGood.buf && st.mtimeMs === lastGood.mtime) return lastGood.buf
    const buf = fs.readFileSync(QR_CACHE)
    lastGood = { buf, mtime: st.mtimeMs }
    return buf
  } catch { return lastGood.buf }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`)
  try {
    if (u.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(PAGE)
    }
    if (u.pathname === '/status') {
      const d = await current()
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify(d))
    }
    if (u.pathname === '/qr.png') {
      const buf = readQr()
      if (!buf) { res.writeHead(404); return res.end('no qr') }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
      return res.end(buf)
    }
    res.writeHead(404); res.end('not found')
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('err: ' + e.message)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`扫码看板已启动： http://${HOST}:${PORT}`)
  console.log(`NapCat: ${NAPCAT}`)
  console.log(`二维码来源: ${QR_CACHE}`)
  console.log('关掉这个进程，看板就没了（不影响 NapCat）。')
})
