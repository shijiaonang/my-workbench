/**
 * 养鱼健康数据采集器
 *
 * 输出一份 JSON，给工作台「养鱼」场景的面板读。
 * 采集的是**真实文件**，不做任何推测 —— 面板显示什么，就是这个函数算出来的。
 *
 * 用法：node 02-场景/养鱼/健康数据.mjs
 * 输出：02-场景/养鱼/健康数据.json
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'

const DSH = process.env.DSH_HOME || 'D:/DSH-Home'
const OUT = path.resolve('02-场景/养鱼/健康数据.json')

const now = Date.now()
const iso = (t) => (t ? new Date(t).toISOString() : null)
const mb = (b) => Math.round((Number(b) || 0) / 1024 / 10.24) / 100   // → MB，两位小数
const kb = (b) => Math.round((Number(b) || 0) / 102.4) / 10
const ageMin = (t) => (t ? Math.round((now - Number(t)) / 60000) : null)

function readJson(p, fallback = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return fallback }
}
function readText(p, fallback = '') {
  try { return fs.readFileSync(p, 'utf8') } catch { return fallback }
}
function stat(p) {
  try { return fs.statSync(p) } catch { return null }
}

// ── 1. 基础：DSH 进程 / NapCat / OneBot ─────────────────────────────
function checkDsh() {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*@deepseek-ai*dsh*bin.js*web*' } | Select-Object -First 1 | ForEach-Object { $_.ProcessId }",
    ], { encoding: 'utf8', timeout: 20000 }).trim()
    if (!out) return { running: false }
    const psOut = execFileSync('powershell', ['-NoProfile', '-Command',
      `(Get-Process -Id ${out} -ErrorAction SilentlyContinue).StartTime.ToString('o')`,
    ], { encoding: 'utf8', timeout: 20000 }).trim()
    return { running: true, pid: Number(out), startedAt: psOut || null }
  } catch {
    return { running: false }
  }
}

async function onebotAlive() {
  try {
    const r = await fetch('http://127.0.0.1:3000/get_login_info', { signal: AbortSignal.timeout(4000) })
    const j = await r.json()
    return { ok: j?.status === 'ok', uin: j?.data?.user_id, nick: j?.data?.nickname }
  } catch {
    return { ok: false }
  }
}

async function napcatState() {
  const { createHash } = await import('node:crypto')
  try {
    const webuiToken = readText(path.join(DSH, '.dsh', 'napcat-webui-token.txt')) || 'napcat_webui'
    const hash = createHash('sha256').update(`${webuiToken}.napcat`).digest('hex')
    const lr = await fetch('http://127.0.0.1:6099/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash }),
      signal: AbortSignal.timeout(4000),
    })
    const lb = await lr.json()
    const token = lb?.data?.Credential
    if (!token) return { webui: true, authed: false }
    const call = async (p) => {
      const r = await fetch('http://127.0.0.1:6099' + p, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: '{}', signal: AbortSignal.timeout(4000),
      })
      return r.json().catch(() => null)
    }
    const st = (await call('/api/QQLogin/CheckLoginStatus'))?.data ?? {}
    const info = st.isLogin ? ((await call('/api/QQLogin/GetQQLoginInfo'))?.data ?? {}) : {}
    return {
      webui: true, authed: true,
      isLogin: !!st.isLogin, coreReady: !!st.coreReady, phase: st.loginPhase || null,
      uin: info.uin || null, nick: info.nick || null,
    }
  } catch {
    return { webui: false, authed: false }
  }
}

// ── 2. 通道状态 ─────────────────────────────────────────────────────
const qqState = readJson(path.join(DSH, 'whale-channels', 'qq-state.json'), {}) || {}
const qqCfg = readJson(path.join(DSH, 'whale-channels', 'channels', 'qq.json'), {}) || {}
const indexJson = readJson(path.join(DSH, 'whale-channels', 'index.json'), {}) || {}
const bodyJson = readJson(path.join(DSH, 'whale-body.json'), {}) || {}
const riskJson = readJson(path.join(DSH, 'whale-channels', 'risk-state.json'), {}) || {}

// ── 3. 上下文（会话文件）─────────────────────────────────────────────
function inspectSession() {
  const sid = String(bodyJson.id || '').trim()
  if (!sid) return { sessionId: null, exists: false }

  // 找所有 cwd 目录下的这个会话
  const sessRoot = path.join(DSH, 'sessions')
  const candidates = []
  try {
    for (const cwdDir of fs.readdirSync(sessRoot)) {
      const full = path.join(sessRoot, cwdDir, sid, 'session.v4.jsonl.zstd')
      const st = stat(full)
      if (st) candidates.push({ cwdDir, file: full, size: st.size, mtime: st.mtimeMs })
    }
  } catch { /* 没有 */ }

  if (candidates.length === 0) return { sessionId: sid, exists: false }

  const c = candidates.sort((a, b) => b.mtime - a.mtime)[0]
  let turns = null
  let messages = null
  let lastTurnAt = null
  try {
    const raw = zlib.zstdDecompressSync(fs.readFileSync(c.file)).toString('utf8')
    const lines = raw.split('\n').filter(Boolean)
    let t = 0
    let m = 0
    for (const l of lines) {
      let o
      try { o = JSON.parse(l) } catch { continue }
      if (o.type === 'turn/start') { t++; lastTurnAt = o.time || lastTurnAt }
      if (o.type === 'user/message' || o.type === 'assistant/message') m++
    }
    turns = t
    messages = m
  } catch { /* 解压失败就不给数字 */ }

  return {
    sessionId: sid,
    exists: true,
    cwdDir: c.cwdDir,
    sizeBytes: c.size,
    sizeMB: mb(c.size),
    mtime: c.mtime,
    ageMin: ageMin(c.mtime),
    turns, messages, lastTurnAt,
    rotatedBy: bodyJson.rotatedBy || null,
    startedAt: bodyJson.startedAt || null,
    personaHash: bodyJson.personaHash || null,
  }
}

// ── 4. 记忆（日记/rules）───────────────────────────────────────────
function inspectMemory() {
  const dir = path.join(DSH, 'whale-work')
  const files = {}
  for (const name of ['whale-diary.md', 'whale-diary-private.md', 'whale-rules.md']) {
    const p = path.join(dir, name)
    const st = stat(p)
    const text = readText(p)
    files[name] = {
      exists: !!st,
      sizeBytes: st ? st.size : 0,
      mtime: st ? st.mtimeMs : null,
      ageMin: st ? ageMin(st.mtimeMs) : null,
      lines: text ? text.split('\n').filter((x) => x.trim()).length : 0,
      entries: text ? text.split('\n').filter((x) => /^\s*[-*]\s+/.test(x)).length : 0,
    }
  }
  // 人设
  const personaPath = path.join(DSH, '.bili-ai', 'persona.md')
  const pst = stat(personaPath)
  const ptext = readText(personaPath)
  return {
    files,
    persona: {
      exists: !!pst,
      sizeBytes: pst ? pst.size : 0,
      chars: ptext.length,
      mtime: pst ? pst.mtimeMs : null,
    },
  }
}

// ── 5. 回复管线（待审/回话文件）────────────────────────────────────
function inspectPipeline() {
  const pending = readJson(path.join(DSH, 'whale-channels', 'qq-pending-replies.json'), { items: [] })
  const items = Array.isArray(pending?.items) ? pending.items : []
  const replyFile = path.join(DSH, 'whale-work', 'dm-reply-qq.txt')
  const rst = stat(replyFile)
  const replyText = readText(replyFile)
  const wakeErr = path.join(DSH, 'whale-channels', 'qq-wake-error.txt')
  const west = stat(wakeErr)
  return {
    pending: { count: items.length, oldest: items.length ? items[0].at : null },
    replyFile: {
      exists: !!rst,
      sizeBytes: rst ? rst.size : 0,
      ageMin: rst ? ageMin(rst.mtimeMs) : null,
      hasUnsent: replyText.trim().length > 0,
    },
    wakeLog: { exists: !!west, sizeBytes: west ? west.size : 0, ageMin: west ? ageMin(west.mtimeMs) : null },
  }
}

// ── 6. 记忆备份 ────────────────────────────────────────────────────
function inspectBackup() {
  const root = path.join(DSH, 'backups')
  const st = stat(root)
  if (!st) return { exists: false }
  let dirs = []
  try {
    dirs = fs.readdirSync(root).map((d) => {
      const p = path.join(root, d)
      const s = stat(p)
      if (!s || !s.isDirectory()) return null
      let size = 0
      try {
        const walk = (dir) => {
          for (const x of fs.readdirSync(dir, { withFileTypes: true })) {
            const q = path.join(dir, x.name)
            if (x.isDirectory()) walk(q)
            else { try { size += fs.statSync(q).size } catch { /* */ } }
          }
        }
        walk(p)
      } catch { /* */ }
      return { name: d, mtime: s.mtimeMs, ageMin: ageMin(s.mtimeMs), sizeBytes: size }
    }).filter(Boolean)
  } catch { /* */ }
  dirs.sort((a, b) => b.mtime - a.mtime)
  return { exists: true, count: dirs.length, latest: dirs[0] || null, all: dirs.slice(0, 5) }
}

// ── 组装 ───────────────────────────────────────────────────────────
const dsh = checkDsh()
const [ob, nc] = await Promise.all([onebotAlive(), napcatState()])
const session = inspectSession()
const memory = inspectMemory()
const pipeline = inspectPipeline()
const backup = inspectBackup()

// ── 健康评分（0-100）────────────────────────────────────────────────
const checks = []
const add = (name, ok, weight, detail) => checks.push({ name, ok: !!ok, weight, detail })

add('DSH 进程', dsh.running, 10, dsh.running ? `PID ${dsh.pid}` : '没在跑')
add('NapCat WebUI', nc.webui, 10, nc.webui ? (nc.authed ? '可认证' : '认证失败') : '连不上')
add('QQ 登录', nc.isLogin, 15, nc.isLogin ? `${nc.nick}（${nc.uin}）` : `未登录（${nc.phase || '?'}）`)
add('QQ 内核', nc.coreReady, 10, nc.coreReady ? '就绪' : '未就绪')
add('OneBot', ob.ok, 15, ob.ok ? `${ob.nick} / ${ob.uin}` : '端口不通')
add('通道连接', qqState.connected === true, 15, qqState.connected ? '正常' : `失败 ${qqState.failures ?? '?'} 次`)
add('通道开关', indexJson.channels?.qq?.enabled === true, 5, indexJson.channels?.qq?.enabled ? '已开' : '关着')
add('人设文件', memory.persona.exists && memory.persona.chars > 100, 5, `${memory.persona.chars} 字符`)
add('日记文件', memory.files['whale-diary.md'].exists, 5, `${memory.files['whale-diary.md'].entries} 条记录`)
add('回复管线', !pipeline.replyFile.hasUnsent, 10, pipeline.replyFile.hasUnsent ? '有未发出的回话' : '空闲')

const totalW = checks.reduce((s, c) => s + c.weight, 0)
const gotW = checks.reduce((s, c) => s + (c.ok ? c.weight : 0), 0)
const score = Math.round((gotW / totalW) * 100)

// ── 告警 ───────────────────────────────────────────────────────────
const alerts = []
if (!dsh.running) alerts.push({ level: 'error', text: 'DSH 没在运行 —— 她收不到任何消息' })
if (!nc.isLogin) alerts.push({ level: 'error', text: `QQ 掉线了（${nc.phase || '未知'}）—— 需要重新扫码` })
if (!ob.ok) alerts.push({ level: 'error', text: 'OneBot 3000 不通 —— 收不了消息' })
if (qqState.connected !== true) alerts.push({ level: 'error', text: `通道断开（失败 ${qqState.failures ?? 0} 次）—— ${qqState.lastError || ''}` })
if (session.exists && session.sizeMB > 5) alerts.push({ level: 'warn', text: `上下文已 ${session.sizeMB} MB，偏大，考虑换会话` })
if (session.exists && session.ageMin > 60 * 24) alerts.push({ level: 'warn', text: `上下文 ${Math.round(session.ageMin / 60)} 小时没动过` })
if (pipeline.replyFile.hasUnsent) alerts.push({ level: 'warn', text: `回话文件有未发出的内容（${pipeline.replyFile.sizeBytes} 字节）` })
if (pipeline.pending.count > 0) alerts.push({ level: 'info', text: `待审队列有 ${pipeline.pending.count} 条` })
if (memory.files['whale-diary.md'].ageMin > 60 * 24 * 3) alerts.push({ level: 'warn', text: '日记 3 天没更新了' })
if (!backup.exists || !backup.latest) alerts.push({ level: 'info', text: '还没做过备份' })
else if (backup.latest.ageMin > 60 * 24 * 7) alerts.push({ level: 'warn', text: `备份 ${Math.round(backup.latest.ageMin / 60 / 24)} 天没更新` })

// ── 输出 ───────────────────────────────────────────────────────────
const payload = {
  generatedAt: now,
  generatedAtISO: iso(now),
  score,
  verdict: score >= 90 ? '健康' : score >= 70 ? '基本正常' : score >= 50 ? '有隐患' : '出问题了',
  alerts,
  checks,
  runtime: { dsh, napcat: nc, onebot: ob, channel: qqState, risk: riskJson },
  session,
  memory,
  pipeline,
  backup,
  config: {
    owner: qqCfg.owner?.uin || null,
    self: qqCfg.self?.uin || null,
    allowAllFriends: qqCfg.chat?.allowAllFriends === true,
    allowedUsers: qqCfg.chat?.allowedUsers || [],
    groups: (qqCfg.group?.groups || []).map((g) => ({ id: g.id, name: g.name })),
    needAt: qqCfg.group?.needAt === true,
    proactive: qqCfg.proactive || null,
    quietHours: qqCfg.quietHours || [],
  },
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n', 'utf8')

console.log(`健康分：${score}（${payload.verdict}）`)
console.log(`告警：${alerts.length} 条`)
for (const a of alerts) console.log(`  [${a.level}] ${a.text}`)
console.log(`\n已写入：${OUT}`)
