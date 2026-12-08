#!/usr/bin/env node
/**
 * napcat-restart.mjs —— NapCat 定期重启守护
 *
 * 为什么需要它（2026-11-26 实测）：
 *   NapCat 连续跑 16 天后僵死：QQ 掉线、OneBot 3000 端口不监听、
 *   RefreshQrcode 一直返回「二维码刷新超时」。重启就全好了。
 *   僵死时它自己不会报错，只会让 QQ 通道闷着重试 2000+ 次 —— 很难发现。
 *
 * 关键前提（已验证 2026-11-26 11:35）：
 *   带 `-q 2244844657` 启动，NapCat 会用本地登录态**自动登录，不用扫码**。
 *   所以定期重启对用户是无感的。
 *
 * 用法：
 *   node 04-运行时/napcat-restart.mjs --check      只看现在状态，不动它
 *   node 04-运行时/napcat-restart.mjs --restart    立刻重启一次
 *   node 04-运行时/napcat-restart.mjs --daemon     常驻，每天固定时间自己重启
 *
 * 守护模式默认每天 04:30 重启（避开 23:30-07:00 的安静期活跃段，
 * 也避开白天聊天高峰）。重启后会自动验证登录，失败就写警示文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'

const DSH = process.env.DSH_HOME || 'D:/DSH-Home'
const NAPCAT_ROOT = path.join(DSH, 'napcat')
const APP_DIR = path.join(NAPCAT_ROOT, 'app')
const NODE_EXE = path.join(APP_DIR, 'node.exe')
const ENTRY = path.join(APP_DIR, 'index.js')
const LOG_FILE = path.join(NAPCAT_ROOT, 'restart-log.txt')
const STATE_FILE = path.join(NAPCAT_ROOT, 'restart-state.json')
const ALERT_FILE = path.join(NAPCAT_ROOT, 'restart-ALERT.txt')
const CONSOLE_LOG = path.join(NAPCAT_ROOT, 'napcat-console.log')
const CONSOLE_ERR = path.join(NAPCAT_ROOT, 'napcat-console-err.log')

const WEBUI = 'http://127.0.0.1:6099'
const TOKEN = (() => {
  try { return fs.readFileSync(path.join(DSH, '.dsh', 'napcat-webui-token.txt'), 'utf8').trim() || 'napcat_webui' }
  catch { return process.env.NAPCAT_WEBUI_SECRET_KEY || 'napcat_webui' }
})()

const argv = process.argv.slice(2)
const argVal = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const DAEMON = argv.includes('--daemon')
const RESTART_NOW = argv.includes('--restart')
const CHECK_ONLY = argv.includes('--check') && !RESTART_NOW
const UIN = argVal('--uin', '2244844657')
const AT = argVal('--at', '04:30')          // 每天几点重启 HH:mm
const MAX_LOG_BYTES = 512 * 1024            // 日志到 512KB 就轮转一次

const log = (s) => {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${s}`
  console.log(line)
  try {
    try { if (fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) fs.renameSync(LOG_FILE, LOG_FILE + '.1') } catch { /* 没有就算了 */ }
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8')
  } catch { /* 写日志失败不影响重启本身 */ }
}

function writeState(patch) {
  let prev = {}
  try { prev = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { /* 第一次 */ }
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ ...prev, ...patch }, null, 2) + '\n', 'utf8') } catch { /* */ }
}

// ── NapCat WebUI 会话 ──────────────────────────────────────────────
async function webuiCall(p, body = '{}') {
  const hash = crypto.createHash('sha256').update(`${TOKEN}.napcat`).digest('hex')
  const lr = await fetch(`${WEBUI}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hash }), signal: AbortSignal.timeout(6000),
  })
  const lj = await lr.json()
  const cred = lj?.data?.Credential
  if (!cred) throw new Error('NapCat 认证失败')
  const r = await fetch(WEBUI + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cred },
    body, signal: AbortSignal.timeout(8000),
  })
  return r.json()
}

async function loginState() {
  const j = await webuiCall('/api/QQLogin/CheckLoginStatus')
  const d = j?.data ?? {}
  return { isLogin: !!d.isLogin, coreReady: !!d.coreReady, phase: d.loginPhase || null, error: d.loginError || '' }
}

async function onebotInfo(timeoutMs = 5000) {
  try {
    const r = await fetch('http://127.0.0.1:3000/get_login_info', { signal: AbortSignal.timeout(timeoutMs) })
    const j = await r.json()
    return j?.status === 'ok' ? { ok: true, uin: j.data?.user_id, nick: j.data?.nickname } : { ok: false }
  } catch { return { ok: false } }
}

// ── 进程 ───────────────────────────────────────────────────────────
function findNapcatPids() {
  // ⚠️ 只能认 napcat 自己那个 node.exe。
  //   一开始用 CommandLine 模糊匹配 '*napcat*'，结果把「命令行里恰好含 napcat 字样」的
  //   DSH 子进程 runner 也当成 NapCat 一起杀了 —— 差点把当前会话干掉。
  //   现在按**可执行文件路径**精确匹配，只认 D:\DSH-Home\napcat\app\node.exe。
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-NoLogo', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq '${NODE_EXE}' } | ForEach-Object { $_.ProcessId }`,
    ], { encoding: 'utf8', timeout: 20000, windowsHide: true })
    return out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
  } catch { return [] }
}

function killAll(graceMs = 4000) {
  const pids = findNapcatPids()
  if (!pids.length) return []
  log(`停止 NapCat 进程：${pids.join(', ')}`)
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM') } catch { /* 已经没了 */ } }
  const deadline = Date.now() + graceMs
  while (Date.now() < deadline) {
    if (!findNapcatPids().length) return pids
    execFileSync('powershell', ['-NoProfile', '-NoLogo', '-Command', 'Start-Sleep -Milliseconds 300'], { timeout: 5000 })
  }
  const left = findNapcatPids()
  if (left.length) { log(`有进程没退，强杀：${left.join(', ')}`); for (const pid of left) { try { process.kill(pid, 'SIGKILL') } catch { /* */ } } }
  return pids
}

function startNapcat(uin = UIN) {
  log(`启动 NapCat（-q ${uin} 自动登录）`)
  const out = fs.openSync(CONSOLE_LOG, 'w')
  const err = fs.openSync(CONSOLE_ERR, 'w')
  const child = spawn(NODE_EXE, [ENTRY, '-q', uin], {
    cwd: APP_DIR, detached: true, stdio: ['ignore', out, err], windowsHide: true,
    env: { ...process.env, NAPCAT_WEBUI_SECRET_KEY: TOKEN, NAPCAT_HOME: NAPCAT_ROOT },
  })
  child.unref()
  return child.pid
}

// ── 重启 + 验证 ────────────────────────────────────────────────────
async function waitLogin(maxMs = 90000) {
  const deadline = Date.now() + maxMs
  let last = null
  while (Date.now() < deadline) {
    try { last = await loginState(); if (last.isLogin && last.coreReady) return { ok: true, state: last } }
    catch { /* WebUI 还没起来 */ }
    await new Promise((r) => setTimeout(r, 2000))
  }
  return { ok: false, state: last }
}

async function waitOneBot(maxMs = 60000) {
  const deadline = Date.now() + maxMs
  while (Date.now() < deadline) {
    const info = await onebotInfo(4000)
    if (info.ok) return info
    await new Promise((r) => setTimeout(r, 2000))
  }
  return { ok: false }
}

async function doRestart(reason, opts = {}) {
  const uin = String(opts.uin || UIN)
  const t0 = Date.now()
  log(`=== 开始重启（${reason}）===`)
  const before = await loginState().catch(() => null)
  writeState({ lastRestartStartedAt: new Date().toISOString(), lastReason: reason })

  const killed = killAll()
  if (!killed.length) log('（重启前没有找到 NapCat 进程，按「直接拉起」处理）')
  await new Promise((r) => setTimeout(r, 2000))

  let pid
  try { pid = startNapcat(uin) }
  catch (e) {
    log(`❌ 启动失败：${e?.message ?? e}`)
    writeState({ lastRestartOk: false, lastRestartError: '启动失败：' + (e?.message ?? e), lastRestartAt: new Date().toISOString() })
    try { fs.writeFileSync(ALERT_FILE, `NapCat 重启失败（启动异常）\n时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\n原因：${e?.message ?? e}\n`, 'utf8') } catch { /* */ }
    return { ok: false, error: String(e?.message ?? e) }
  }
  log(`进程已拉起（PID ${pid}），等自动登录…`)

  const login = await waitLogin()
  const ob = login.ok ? await waitOneBot() : { ok: false }

  if (login.ok && ob.ok) {
    const sec = Math.round((Date.now() - t0) / 1000)
    log(`✅ 重启完成，${sec} 秒恢复。QQ ${ob.nick}（${ob.uin}）在线，OneBot 正常。`)
    try { fs.rmSync(ALERT_FILE, { force: true }) } catch { /* 没有更好 */ }
    writeState({
      lastRestartOk: true, lastRestartAt: new Date().toISOString(), lastRestartMs: sec * 1000,
      lastUin: String(ob.uin ?? ''), lastNick: ob.nick ?? '', lastRestartError: null,
      before: before ?? null,
    })
    return { ok: true, seconds: sec }
  }

  const why = !login.ok
    ? `自动登录超时（phase=${login.state?.phase ?? '?'}${login.state?.error ? '，' + login.state.error : ''}）—— 可能需要重新扫码`
    : '登录成功但 OneBot 3000 没起来'
  log(`❌ 重启后验证失败：${why}`)
  writeState({ lastRestartOk: false, lastRestartError: why, lastRestartAt: new Date().toISOString() })
  try {
    fs.writeFileSync(ALERT_FILE,
      `NapCat 重启失败\n时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\n原因：${why}\n` +
      `要不要重新扫码：跑 node 04-运行时/扫码.mjs，开 http://127.0.0.1:3090 扫\n`, 'utf8')
  } catch { /* */ }
  return { ok: false, error: why }
}

// ── 守护：每天 AT 点重启 ──────────────────────────────────────────
function nextRunAt(at) {
  const [h, m] = at.split(':').map(Number)
  const now = new Date()
  const t = new Date(now)
  t.setHours(h || 4, m || 0, 0, 0)
  if (t <= now) t.setDate(t.getDate() + 1)
  return t
}

function fmtDur(ms) {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return h ? `${h} 小时 ${m} 分` : `${m} 分`
}

async function daemon() {
  log(`=== 守护启动：每天 ${AT} 重启一次（QQ ${UIN}）===`)
  writeState({ daemonStartedAt: new Date().toISOString(), dailyAt: AT, uin: UIN })
  let target = nextRunAt(AT)
  log(`下一次重启：${target.toLocaleString('zh-CN', { hour12: false })}`)
  for (;;) {
    const wait = target.getTime() - Date.now()
    if (wait > 0) {
      log(`等 ${fmtDur(wait)}…`)
      await new Promise((r) => setTimeout(r, Math.min(wait, 3600_000)))   // 最多睡 1 小时，防止休眠/改时间出错
      continue
    }
    // 到点了：只在 NapCat 确实在跑时才重启（不在跑就顺便拉起来）
    try { await doRestart(`每日定时 ${AT}`) } catch (e) { log(`重启抛错：${e?.message ?? e}`) }
    target = nextRunAt(AT)
    log(`下一次重启：${target.toLocaleString('zh-CN', { hour12: false })}`)
  }
}

// ── 供 server.mjs 直接引入用（避免多起一个常驻进程）───────────────
export { doRestart as restart, loginState, onebotInfo, findNapcatPids, nextRunAt }

// ── 入口 ───────────────────────────────────────────────────────────
const invokedDirectly = (() => {
  try {
    const self = decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\')
    const entry = process.argv[1] ? path.resolve(process.argv[1]) : ''
    return !!entry && path.resolve(self) === entry
  } catch { return false }
})()
if (!invokedDirectly) {
  // 被 import 进来的（server.mjs），只提供 export，什么也不执行
} else if (CHECK_ONLY) {
  const pids = findNapcatPids()
  const st = await loginState().catch((e) => ({ error: e.message }))
  const ob = await onebotInfo()
  console.log('NapCat 进程：', pids.length ? pids.join(', ') : '没在跑')
  console.log('登录态：', st.error ? '查不到（' + st.error + '）' : `isLogin=${st.isLogin} coreReady=${st.coreReady} phase=${st.phase}`)
  console.log('OneBot：', ob.ok ? `${ob.nick}（${ob.uin}）` : '不通')
  let uptime = ''
  if (pids.length) {
    try {
      const out = execFileSync('powershell', ['-NoProfile', '-NoLogo', '-Command',
        `(Get-Process -Id ${pids[0]} -ErrorAction SilentlyContinue).StartTime.ToString('yyyy-MM-dd HH:mm:ss')`,
      ], { encoding: 'utf8', timeout: 15000, windowsHide: true }).trim()
      if (out) uptime = out
    } catch { /* */ }
  }
  if (uptime) console.log('进程启动于：', uptime)
  try { console.log('重启历史：', fs.readFileSync(STATE_FILE, 'utf8').trim()) } catch { /* 还没重启过 */ }
  process.exit(0)
} else if (RESTART_NOW) {
  const r = await doRestart('手动触发')
  process.exit(r.ok ? 0 : 1)
} else if (DAEMON) { await daemon() }
else {
  console.log('用法：')
  console.log('  node 04-运行时/napcat-restart.mjs --check      # 看状态')
  console.log('  node 04-运行时/napcat-restart.mjs --restart    # 立刻重启')
  console.log('  node 04-运行时/napcat-restart.mjs --daemon     # 常驻，每天自动重启')
  console.log('可选： --at 04:30  --uin 2244844657')
  process.exit(0)
}
