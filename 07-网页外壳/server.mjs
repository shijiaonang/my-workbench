#!/usr/bin/env node
/**
 * server.mjs —— 我的工作台 · 网页外壳后端
 *
 * 零依赖，只用 Node 内置模块。
 *
 * 用法：
 *   node server.mjs                 # 默认端口 3210
 *   node server.mjs --port 3210
 *
 * 提供的接口：
 *   GET /                     主页面
 *   GET /api/scenarios        列出所有场景（读 02-场景/[场景名]/场景.json）
 *   GET /api/scenario/:id     读某个场景的配置
 *   GET /api/file?p=<path>    读本地文件（带白名单）
 *   GET /api/list?p=<dir>     列目录（带白名单）
 *   GET /api/pr/events        跑 github-pr.mjs poll，返回事件
 *   GET /api/health           健康检查
 *
 * 安全：
 *   - 只监听 127.0.0.1
 *   - 文件接口只允许读 WORKBENCH_ROOT 以内的路径
 */

import { createServer } from 'node:http';
import os from 'node:os';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, unlinkSync, mkdirSync, createReadStream, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, dirname, resolve, normalize, extname, sep, isAbsolute, basename, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  readBrowserSecret,
  mintCookie,
  detectTarget,
  invalidateTarget,
  proxyHttp,
  proxyUpgrade,
  isProxyPath,
  DSH_PROXY_PREFIX,
} from './dsh-proxy.mjs';
import { isHubPath, proxyHub } from './hub-proxy.mjs';
import { startMemoryGuard } from './记忆守护.mjs';
import { zstdDecompressSync } from 'node:zlib';
import { runCollect as fishRunCollect, state as fishState, startAutoRefresh as startFishAutoRefresh } from './fish-refresh.mjs';
import { startNapcatDaily, dailyState as napcatDailyState } from './napcat-daily.mjs';

/** 养鱼自动采集的停止函数（listen 时赋值） */
let stopFishRefresh = null;
/** NapCat 每日重启的停止函数 */
let stopNapcatDaily = null;
/** 自动记忆守护句柄（listen 时赋值） */
let memoryGuard = null;

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
// 工作台根 = 网页外壳的上一级（my-workbench）
const WORKBENCH_ROOT = resolve(__dirname, '..');

// ---------- 参数 ----------
const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const PORT = Number(argValue('--port', '3210'));
const HOST = '127.0.0.1';

// 微信小游戏场景：Python 引擎（ctypes + Win32，不依赖 pywin32）
const GAME_PY = process.env.GAME_PYTHON || 'D:\\Software\\Anaconda\\envs\\LiLi\\python.exe';
const GAME_ENGINE = join(WORKBENCH_ROOT, '04-运行时', '游戏操控.py');
const GAME_FRAME_FILE = join(__dirname, 'data', 'game-frame.jpg');
// 当前选中的小游戏窗口（用户/AI 在面板里选一次即可）
let gameHwnd = 0;
// 最新帧尺寸（stream 在跑时 frame/snapshot 只读文件不写，尺寸记在这里）
let gameFrameW = 0, gameFrameH = 0;
let gameFrameNo = 0;   // 最新帧号（前端据此跳过重复帧）
let gameFrameAt = 0;  // 最新帧时间戳
// === 常驻抓帧 + AI 动作回显（SSE） ===
let streamProc = null;
const gameEvents = [];   // SSE 客户端响应列表
function gameBroadcast(obj) {
  const data = `data: ${JSON.stringify(obj)}\n\n`;
  for (let i = gameEvents.length - 1; i >= 0; i--) {
    try { gameEvents[i].write(data); }
    catch { gameEvents.splice(i, 1); }
  }
}
function stopGameStream() {
  if (streamProc) {
    try { streamProc.kill(); } catch {}
    streamProc = null;
    gameBroadcast({ type: 'stream', on: false, fps: 0 });
  }
}

// === 明星整理师（tidyroom）：独立一套，和上面的微信小游戏零共享 ===
const TIDY_ENGINE = join(WORKBENCH_ROOT, '04-运行时', '整理师.py');
const TIDY_FRAME_FILE = join(__dirname, 'data', 'tidy-frame.png');
const TIDY_URL = 'https://game.wonderstar.net/tidyRoom/001003001/1.0.2/index.html';
let tidyStreamProc = null;
const tidyEvents = [];
let tidyFrameW = 0, tidyFrameH = 0, tidyFrameNo = 0, tidyFrameAt = 0;
function tidyBroadcast(obj) {
  const data = `data: ${JSON.stringify(obj)}\n\n`;
  for (let i = tidyEvents.length - 1; i >= 0; i--) {
    try { tidyEvents[i].write(data); }
    catch { tidyEvents.splice(i, 1); }
  }
}

// ---------- MIME ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
};

// ---------- 工具 ----------
function json(res, obj, status = 200) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function text(res, str, status = 200, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(str);
}

/**
 * 工作台之外、但允许【只读】的目录白名单。
 *
 * 为什么需要：胖胖鱼的记忆（whale-work / .bili-ai）和插件数据都在 DSH 家目录下，
 * 不在工作台里，但养鱼场景的面板要读它们。
 *
 * 安全约束：只对 /api/file 与 /api/list 的只读分支放行，且仅限明确列出的根，
 * 不做通配、不许穿越到父目录（/api/raw、/api/office2pdf、/api/open 不受影响）。
 */
const EXTRA_READ_ROOTS = [
  join(process.env.DSH_HOME || 'D:\\DSH-Home', 'bili-duty'),
  join(process.env.DSH_HOME || 'D:\\DSH-Home', 'whale-work'),
  join(process.env.DSH_HOME || 'D:\\DSH-Home', '.bili-ai'),
  // 2026-11-24：建模项目的外部目录。
  //   「数据建模」场景的「效果不好·原因清单」面板要读这里的报告与证据文件，
  //   原来不在白名单 → /api/file 返回 403 → 面板点开是空白。
  'D:\\赛几建模-最新版',
  'D:\\赛几建模-重训20261113',
];

/** 判断路径是否在工作台根目录内（防目录穿越） */
function isInsideWorkbench(p) {
  const abs = resolve(p);
  const root = resolve(WORKBENCH_ROOT);
  return abs === root || abs.startsWith(root + sep);
}

/** 判断路径是否可读（工作台内 或 白名单内） */
function isReadablePath(p) {
  if (isInsideWorkbench(p)) return true;
  const abs = resolve(p);
  return EXTRA_READ_ROOTS.some((r) => {
    const root = resolve(r);
    return abs === root || abs.startsWith(root + sep);
  });
}

/**
 * 跑一个 node 脚本，拿它的 JSON 输出。【Windows 专用的稳妥版】
 *
 * ⚠️ 为什么不直接 spawn + 收 stdout：
 *   Windows 上 `cp.on('close')` 有时**永远不触发**（管道句柄没释放），
 *   表现为「接口挂住不返回，但脚本其实早跑完了」。圆桌面板和记忆地图
 *   都踩过这个坑。
 *
 * 所以这里改成：让子进程把结果写进临时文件，父进程**轮询文件**，
 * 拿到就返回，不依赖 close 事件。
 *
 * @param {string} scriptPath  要跑的 .mjs 绝对路径
 * @param {string[]} args      传给脚本的参数
 * @param {object} opts        { timeoutMs, cwd }
 * @returns {Promise<{ok:boolean, data?:any, error?:string}>}
 */
async function runNodeJson(scriptPath, args = [], opts = {}) {
  const timeoutMs = opts.timeoutMs || 60000;
  const cwd = opts.cwd || WORKBENCH_ROOT;
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpOut = join(RUNTIME_ROOT, `.json-out-${stamp}.txt`);

  // 脚本通过环境变量知道该往哪儿写
  let child;
  try {
    child = spawn(process.execPath, [scriptPath, ...args], {
      cwd,
      windowsHide: true,
      stdio: 'ignore',                       // 完全断开发挥，避免管道阻塞
      // extraEnv：调用方想额外传的环境变量（如 CODE_INPUT）
      env: { ...process.env, DSH_JSON_OUT: tmpOut, ...(opts.extraEnv || {}) },
    });
  } catch (e) {
    return { ok: false, error: `起子进程失败：${e.message}` };
  }

  const started = Date.now();
  try {
    while (Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 180));
      if (!existsSync(tmpOut)) continue;
      let raw = '';
      try { raw = readFileSync(tmpOut, 'utf8'); } catch { continue; }
      if (!raw.trim()) continue;
      try {
        const data = JSON.parse(raw);
        return { ok: true, data };
      } catch { /* 还没写完，继续等 */ }
    }
    return { ok: false, error: `脚本超时（${Math.round(timeoutMs / 1000)} 秒未产出结果）` };
  } finally {
    try { child.kill(); } catch { /* 忽略 */ }
    try { unlinkSync(tmpOut); } catch { /* 忽略 */ }
  }
}

/**
 * 跑 Python 脚本并拿 JSON 输出（微信小游戏引擎专用）。
 * 与 runNodeJson 同一套「写文件 + 轮询」模式，避免 Windows 管道 close 不触发。
 */
async function runPyJson(scriptPath, args = [], opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpOut = join(RUNTIME_ROOT, `.py-out-${stamp}.txt`);
  let child;
  try {
    child = spawn(GAME_PY, [scriptPath, ...args], {
      cwd: opts.cwd || WORKBENCH_ROOT,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, DSH_JSON_OUT: tmpOut, ...(opts.extraEnv || {}) },
    });
  } catch (e) {
    return { ok: false, error: `起 Python 失败：${e.message}` };
  }
  const started = Date.now();
  try {
    while (Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 120));
      if (!existsSync(tmpOut)) continue;
      let raw = '';
      try { raw = readFileSync(tmpOut, 'utf8'); } catch { continue; }
      if (!raw.trim()) continue;
      try { return { ok: true, data: JSON.parse(raw) }; }
      catch { /* 还没写完 */ }
    }
    return { ok: false, error: `Python 超时（${Math.round(timeoutMs / 1000)} 秒）` };
  } finally {
    try { child.kill(); } catch {}
    try { unlinkSync(tmpOut); } catch {}
  }
}

/**
 * 把场景.json 里的相对路径（如 "02-场景/data-model/记忆/身份卡.md"）
 * 解析成绝对路径；已经是绝对路径的原样返回。
 * 这样配置可以跨机器/跨目录搬家，不用写死 D:\WorkSpaces\my-workbench。
 */
function resolveInWorkbench(p) {
  if (!p) return p;
  if (isAbsolute(p)) return resolve(p);
  return resolve(WORKBENCH_ROOT, p);
}

/** 静态文件服务 */
function serveStatic(res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = normalize(join(PUBLIC_DIR, rel));
  if (!full.startsWith(normalize(PUBLIC_DIR))) {
    return text(res, '403 forbidden', 403);
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    return text(res, '404 not found', 404);
  }
  const ext = extname(full).toLowerCase();
  const buf = readFileSync(full);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(buf);
}

// ---------- DSH token 管理 ----------
// DSH 的 web token 每次启动随机生成、只打印在它自己的控制台里，没有配置文件可读。
// 所以这里做「粘一次、存下来」：存到 .dsh-token 文件，之后一直复用。
const DSH_TOKEN_FILE = join(__dirname, '.dsh-token');
const DSH_DEFAULT_BASE = 'http://127.0.0.1:55792';

function readDshToken() {
  try {
    const raw = readFileSync(DSH_TOKEN_FILE, 'utf8');
    const j = JSON.parse(raw);
    return {
      base: j.base || DSH_DEFAULT_BASE,
      token: j.token || '',
      savedAt: j.savedAt || null,
    };
  } catch {
    return { base: DSH_DEFAULT_BASE, token: '', savedAt: null };
  }
}

function writeDshToken(base, token) {
  const data = { base, token, savedAt: new Date().toISOString() };
  writeFileSync(DSH_TOKEN_FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return data;
}

/** 验证 token 是否能访问 DSH */
async function verifyDshToken(base, token) {
  try {
    const r = await fetch(`${base}/?token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(6000),
    });
    return { ok: r.ok, status: r.status };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

// ---------- DSH 反代上下文 ----------
// 复用 dsh-proxy.mjs：读持久化的 secret 自签 cookie，再把 /dsh/* 隧道到 DSH。
let _proxyCtx = null;
let _proxyCtxAt = 0;
const PROXY_CTX_TTL = 3000;   // 2026-12-02：30s → 3s，配合 dsh-proxy 的 401 自愈

async function dshProxyContext(force = false) {
  if (!force && _proxyCtx && Date.now() - _proxyCtxAt < PROXY_CTX_TTL) return _proxyCtx;
  const s = readBrowserSecret();
  if (!s.ok) {
    _proxyCtx = { ok: false, error: s.error };
    _proxyCtxAt = Date.now();
    return _proxyCtx;
  }
  if (force) invalidateTarget();
  const target = await detectTarget(s.secret);
  if (!target) {
    _proxyCtx = { ok: false, error: '找不到运行中的 DSH Web（试过 3080–3083 / 62508–62512 / 8326）' };
    _proxyCtxAt = Date.now();
    return _proxyCtx;
  }
  _proxyCtx = { ok: true, secret: s.secret, target };
  _proxyCtxAt = Date.now();
  return _proxyCtx;
}

// ---------- 系统负载（顶栏 CPU / GPU / 内存 胶囊）----------
// CPU：拿 os.cpus() 的累计时间做两次采样相减，得到「这段时间里忙的比例」。
//      不是瞬时曲线，但每秒刷一次已经足够准，且零依赖、不 spawn 进程。
let _cpuPrev = null;      // { idle, total, at }
const CPU_MIN_GAP = 500;  // 两次采样至少隔 500ms，否则差值全是噪点

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total, at: Date.now() };
}

/** 返回 0~100 的 CPU 占用率；第一次调用或上次数值太旧时会现场补一次 120ms 采样 */
async function sampleCpuPercent() {
  const now = cpuTimes();
  const prev = _cpuPrev;
  if (prev && now.at - prev.at >= CPU_MIN_GAP && now.at - prev.at < 5000) {
    _cpuPrev = now;
    return diffPercent(prev, now);
  }
  _cpuPrev = now;
  await new Promise((r) => setTimeout(r, 120));
  const next = cpuTimes();
  _cpuPrev = next;
  return diffPercent(now, next);
}

function diffPercent(prev, now) {
  const dt = now.total - prev.total;
  const di = now.idle - prev.idle;
  if (dt <= 0) return 0;
  return Math.max(0, Math.min(100, (1 - di / dt) * 100));
}

// GPU：只能问 nvidia-smi（约 45ms）。缓存 900ms，避免手动刷新时重复起进程。
let _gpuCache = { at: 0, value: null };
const GPU_CACHE_MS = 900;

function queryGpu() {
  if (_gpuCache.value && Date.now() - _gpuCache.at < GPU_CACHE_MS) return Promise.resolve(_gpuCache.value);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      _gpuCache = { at: Date.now(), value: v };
      resolve(v);
    };
    let cp;
    try {
      cp = spawn('nvidia-smi', [
        '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,name',
        '--format=csv,noheader,nounits',
      ], { windowsHide: true, timeout: 4000 });
    } catch (e) {
      return finish({ available: false, error: `起不了 nvidia-smi：${e.message}` });
    }
    let buf = '';
    cp.stdout.on('data', (d) => { buf += d; });
    cp.on('error', () => finish({ available: false, error: '这台机器没有 nvidia-smi' }));
    cp.on('close', () => {
      const line = String(buf).trim().split(/\r?\n/)[0] || '';
      if (!line) return finish({ available: false, error: 'nvidia-smi 没有输出' });
      const parts = line.split(',').map((s) => s.trim());
      const util = Number(parts[0]);
      const used = Number(parts[1]);
      const total = Number(parts[2]);
      const temp = Number(parts[3]);
      if (!Number.isFinite(util) || !Number.isFinite(total) || total <= 0) {
        return finish({ available: false, error: `nvidia-smi 输出无法解析：${line}` });
      }
      return finish({
        available: true,
        util,
        memUsedMB: used,
        memTotalMB: total,
        temp: Number.isFinite(temp) ? temp : null,
        name: parts.slice(4).join(', ') || 'GPU',
      });
    });
    setTimeout(() => finish({ available: false, error: 'nvidia-smi 超时' }), 4500);
  });
}

// ---------- 场景 ----------
const SCENARIO_ROOT = join(WORKBENCH_ROOT, '02-场景');
const RUNTIME_ROOT = join(WORKBENCH_ROOT, '04-运行时');

/** 惰性加载 04-运行时/场景记忆.mjs（记忆体检） */
let _memMod = null;
async function memMod() {
  if (_memMod) return _memMod;
  const p = join(RUNTIME_ROOT, '场景记忆.mjs');
  if (!existsSync(p)) throw new Error('找不到 04-运行时/场景记忆.mjs');
  _memMod = await import(pathToFileURL(p).href);
  return _memMod;
}

function listScenarios() {
  if (!existsSync(SCENARIO_ROOT)) return [];
  const out = [];
  for (const name of readdirSync(SCENARIO_ROOT)) {
    const dir = join(SCENARIO_ROOT, name);
    let st;
    try { st = statSync(dir); } catch { continue; }
    if (!st.isDirectory()) continue;
    const cfg = join(dir, '场景.json');
    if (!existsSync(cfg)) continue;
    try {
      // 2026-12-01：外面用 PowerShell / 记事本存过的 JSON 可能带 UTF-8 BOM，
      // 直接 JSON.parse 会抛错 → 整个场景缺 config → 前端整页空白。
      // 这里统一剥掉 BOM 再解析。
      const rawCfg = readFileSync(cfg, 'utf8').replace(/^\uFEFF/, '');
      const j = JSON.parse(rawCfg);
      out.push({
        id: j.id || name,
        name: j.name || name,
        icon: j.icon || '',        // 顶栏图标；场景.json 里写 "icon": "📺"
        description: j.description || '',
        dir: `02-场景/${name}`,
        file: `02-场景/${name}/场景.json`,
        config: j,
      });
    } catch (e) {
      out.push({ id: name, name: name, description: `（配置解析失败：${e.message}）`, error: true });
    }
  }
  return out;
}

// ---------- PR 事件 ----------
// 不在服务器里 spawn 子进程（受限环境会 EPERM），
// 而是直接读 github-pr 的 config/state，自己调 GitHub API。
const PR_DIR = join(WORKBENCH_ROOT, '04-运行时', 'github-pr');
const PR_CONFIG = join(PR_DIR, 'config.json');
const PR_STATE = join(PR_DIR, 'state.json');

function readJsonSafe(p, fallback) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; }
}

/** 调 GitHub API 列出 open PR（只读，不改状态） */
async function ghPulls(token, repo) {
  const [owner, name] = repo.split('/');
  const url = `https://api.github.com/repos/${owner}/${name}/pulls?state=open&per_page=50&sort=updated&direction=desc`;
  const r = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'my-workbench-web',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`GitHub ${r.status}: ${body.slice(0, 200)}`);
  }
  return r.json();
}

async function runPrPoll() {
  const cfg = readJsonSafe(PR_CONFIG, null);
  if (!cfg) return { ok: false, error: '找不到 config.json' };
  if (!cfg.token || cfg.token.startsWith('ghp_xxx')) {
    return { ok: false, error: 'config.json 里还没有有效的 token' };
  }

  const repos = Array.isArray(cfg.repos) ? cfg.repos : [];
  const state = readJsonSafe(PR_STATE, { seen: {} });
  const results = [];
  const errors = [];

  for (const repo of repos) {
    try {
      const pulls = await ghPulls(cfg.token, repo);
      const tracked = (state.seen && state.seen[repo] && state.seen[repo].prs) || {};
      const isBaseline = !(state.seen && state.seen[repo] && state.seen[repo].initialized);

      const items = pulls.map((pr) => {
        const prev = tracked[String(pr.number)];
        const changes = [];
        if (!prev) {
          changes.push(isBaseline ? '基线新增' : '🆕 新 PR');
        } else {
          if (prev.headSha && prev.headSha !== (pr.head && pr.head.sha)) changes.push('📝 新提交');
          if (prev.conflict !== true && (pr.mergeable === false || pr.mergeable_state === 'dirty')) changes.push('⚠️ 冲突');
        }
        return {
          number: pr.number,
          title: pr.title,
          url: pr.html_url,
          author: pr.user && pr.user.login,
          draft: !!pr.draft,
          mergeable: pr.mergeable,
          headSha: (pr.head && pr.head.sha) || '',
          updatedAt: pr.updated_at,
          changes,
        };
      });

      results.push({ repo, count: items.length, isBaseline, items });
    } catch (e) {
      errors.push({ repo, error: e.message });
    }
  }

  return { ok: true, results, errors, polledAt: new Date().toISOString() };
}

// ---------- 路由 ----------
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const path = url.pathname;

  try {
    // --- API ---
    if (path === '/api/health') {
      return json(res, {
        ok: true,
        workbenchRoot: WORKBENCH_ROOT,
        node: process.version,
        time: new Date().toISOString(),
      });
    }

    if (path === '/api/scenarios') {
      return json(res, { ok: true, root: WORKBENCH_ROOT, scenarios: listScenarios() });
    }

    // 顶栏胶囊：CPU / GPU / 内存，每秒被前端拉一次
    if (path === '/api/sys/load') {
      const [cpu, gpu] = await Promise.all([sampleCpuPercent(), queryGpu()]);
      const totalMB = Math.round(os.totalmem() / 1048576);
      const usedMB = totalMB - Math.round(os.freemem() / 1048576);
      return json(res, {
        ok: true,
        at: Date.now(),
        cpu: { percent: Math.round(cpu * 10) / 10, cores: os.cpus().length },
        mem: {
          percent: Math.round((usedMB / totalMB) * 1000) / 10,
          usedMB,
          totalMB,
        },
        gpu,
      });
    }

    // --- DSH token ---
    if (path === '/api/dsh/token' && req.method === 'GET') {
      const ctx = await dshProxyContext();
      if (ctx.ok) {
        // 反代可用：不需要用户粘任何 token
        return json(res, {
          ok: true,
          configured: true,
          mode: 'proxy',
          base: ctx.target.base,
          url: `${DSH_PROXY_PREFIX}/`,
          tokenTail: '(自签 cookie)',
          savedAt: null,
          verified: { ok: true, status: 200 },
        });
      }
      const t = readDshToken();
      let verified = null;
      if (t.token) verified = await verifyDshToken(t.base, t.token);
      return json(res, {
        ok: true,
        configured: !!t.token,
        mode: 'token',
        base: t.base,
        tokenTail: t.token ? t.token.slice(-6) : '',
        savedAt: t.savedAt,
        verified,
        proxyError: ctx.error,
      });
    }

    if (path === '/api/dsh/token' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload;
      try { payload = JSON.parse(body); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const token = String(payload.token || '').trim();
      const base = String(payload.base || DSH_DEFAULT_BASE).trim();
      if (!token) return json(res, { ok: false, error: 'token 不能为空' }, 400);
      const v = await verifyDshToken(base, token);
      if (!v.ok) {
        return json(res, {
          ok: false,
          error: `token 验证失败（HTTP ${v.status}）${v.error ? '：' + v.error : ''}`,
          verified: v,
        }, 400);
      }
      const saved = writeDshToken(base, token);
      return json(res, { ok: true, verified: v, savedAt: saved.savedAt });
    }

    if (path === '/api/dsh/token' && req.method === 'DELETE') {
      try { unlinkSync(DSH_TOKEN_FILE); } catch {}
      return json(res, { ok: true, deleted: true });
    }

    /** 给前端拿「可以直接嵌的地址」 */
    if (path === '/api/dsh/embed') {
      const ctx = await dshProxyContext();
      if (ctx.ok) {
        // 同源反代：ifrme 里 localStorage 与工作台同源 → 钉会话直接生效
        return json(res, { ok: true, mode: 'proxy', url: `${DSH_PROXY_PREFIX}/` });
      }
      const t = readDshToken();
      if (!t.token) {
        return json(res, { ok: false, error: `反代不可用（${ctx.error}）且还没配置 token` }, 400);
      }
      return json(res, {
        ok: true,
        mode: 'token',
        url: `${t.base}/?token=${encodeURIComponent(t.token)}`,
      });
    }

    /** 反代状态（前端显示"已连接/未连接"用） */
    if (path === '/api/dsh/status') {
      const ctx = await dshProxyContext(url.searchParams.has('refresh'));
      if (!ctx.ok) return json(res, { ok: true, connected: false, error: ctx.error });
      return json(res, {
        ok: true,
        connected: true,
        mode: 'proxy',
        target: ctx.target.base,
        mount: DSH_PROXY_PREFIX,
        url: `${DSH_PROXY_PREFIX}/`,
      });
    }

    if (path.startsWith('/api/scenario/')) {
      const id = decodeURIComponent(path.slice('/api/scenario/'.length));
      const all = listScenarios();
      const hit = all.find((s) => s.id === id);
      if (!hit) return json(res, { ok: false, error: `没有场景 ${id}` }, 404);
      return json(res, { ok: true, scenario: hit });
    }

    // ============ 圆桌讨论（赛几建模专家团）============
    // 记录存放：02-场景/data-model/圆桌讨论/<讨论id>.json（场景私有）
    //
    // 会议流程（2026-11-09 改）：
    //   ① 主持人开场 → ② 5 位专家依次发言（可互相反驳）
    //   → ③ 主持人总结并询问异议 → ④ 有异议则再来一轮，无异议则出结论
    const RT_DIR = join(SCENARIO_ROOT, 'data-model', '圆桌讨论');
    const MEM_FILE_FOR_RT = join(SCENARIO_ROOT, 'data-model', '记忆', '场景私有记忆.md');
    const RT_HOST_ID = 'he';   // 贺统之担任主持人
    const RT_MEMBERS = [
      { id: 'he',   name: '贺统之', avatar: '🧑‍💼', role: '主持人',   model: 'deepseek-v4-pro', isHost: true },
      { id: 'fang', name: '方定策', avatar: '📐',  role: '方案设计', model: 'mimo-v2.6-pro' },
      { id: 'pei',  name: '裴洗净', avatar: '🧹',  role: '数据工程', model: 'minimax-m3.1-flash' },
      { id: 'ke',   name: '柯匠心', avatar: '🔧',  role: '特征工程', model: 'glm-5.3' },
      { id: 'yue',  name: '岳拟合', avatar: '📈',  role: '建模',     model: 'deepseek-v4-pro' },
      { id: 'yan',  name: '严守关', avatar: '🛡️', role: '评估',     model: 'kimi-k3.1-pro' },
    ];
    // 参与讨论的专家（不含主持人）
    const RT_EXPERTS = RT_MEMBERS.filter((m) => !m.isHost);

    const rtFilePath = (id) => join(RT_DIR, `${String(id).replace(/[^\w-]/g, '')}.json`);
    const rtRead = (id) => {
      try { return JSON.parse(readFileSync(rtFilePath(id), 'utf8')); } catch { return null; }
    };
    const rtWrite = (id, data) => {
      if (!existsSync(RT_DIR)) mkdirSync(RT_DIR, { recursive: true });
      writeFileSync(rtFilePath(id), JSON.stringify(data, null, 2) + '\n', 'utf8');
    };

    /** 列出所有讨论（按更新时间倒序） */
    if (path === '/api/roundtable/list') {
      const out = [];
      if (existsSync(RT_DIR)) {
        for (const f of readdirSync(RT_DIR)) {
          if (!f.endsWith('.json') || f.startsWith('_')) continue;
          try {
            const o = JSON.parse(readFileSync(join(RT_DIR, f), 'utf8'));
            out.push({
              id: o.id,
              topic: o.topic,
              round: o.round || 0,
              updatedAt: o.updatedAt || null,
              count: (o.messages || []).length,
            });
          } catch { /* 跳过坏文件 */ }
        }
      }
      out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return json(res, { ok: true, discussions: out, members: RT_MEMBERS });
    }

    /** 读某个讨论；没给 id 就返回最近一个 */
    if (path === '/api/roundtable/get') {
      let id = url.searchParams.get('id');
      if (!id) {
        const out = [];
        if (existsSync(RT_DIR)) {
          for (const f of readdirSync(RT_DIR)) {
            if (!f.endsWith('.json') || f.startsWith('_')) continue;
            try {
              const o = JSON.parse(readFileSync(join(RT_DIR, f), 'utf8'));
              out.push({ id: o.id, updatedAt: o.updatedAt });
            } catch { /* skip */ }
          }
        }
        out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
        id = out[0]?.id;
      }
      if (!id) return json(res, { ok: true, discussion: null, members: RT_MEMBERS });
      const d = rtRead(id);
      return json(res, { ok: true, discussion: d, members: RT_MEMBERS });
    }

    /** 新建讨论 */
    if (path === '/api/roundtable/new' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* 用默认 */ }
      const id = 'rt-' + Date.now().toString(36);
      const topic = String(payload.topic || '未命名议题');
      const data = {
        id,
        topic,
        round: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [],
      };
      rtWrite(id, data);
      return json(res, { ok: true, discussion: data, members: RT_MEMBERS });
    }

    /** 让下一位成员发言（前端循环调用，一次一位，能显示进度） */
    if (path === '/api/roundtable/speak' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch {
        return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400);
      }

      const id = String(payload.id || '');
      const memberId = String(payload.memberId || '');
      const mode = String(payload.mode || 'speak');   // speak | open | summarize
      const d = rtRead(id);
      if (!d) return json(res, { ok: false, error: `没有讨论 ${id}` }, 404);

      const member = RT_MEMBERS.find((m) => m.id === memberId);
      if (!member) return json(res, { ok: false, error: `没有成员 ${memberId}` }, 404);

      // 历史：本次讨论里已经发过言的人（按顺序），喂给成员做上下文
      const history = (d.messages || [])
        .filter((m) => m.role === 'member')
        .slice(-14)
        .map((m) => ({ name: m.name, role: m.roleName || '', text: m.text }));

      const script = join(RUNTIME_ROOT, '圆桌成员.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/圆桌成员.mjs' }, 500);

      const inputJson = JSON.stringify({
        member,
        topic: d.topic,
        history,
        round: (d.round || 0) + 1,
        mode,
        expertCount: RT_EXPERTS.length,
      });

      // ⚠️ 传参方式：写临时文件。stdin 在 Windows 上偶发收不到；
      //    环境变量在内容长时会被截断；临时文件最稳。
      const tmpIn = join(RUNTIME_ROOT, '.rt-in.json');
      try { writeFileSync(tmpIn, inputJson, 'utf8'); } catch (e) {
        return json(res, { ok: false, error: '写临时参数失败：' + e.message }, 500);
      }
      const tmpOut = join(RUNTIME_ROOT, '.rt-out.json');
      try { writeFileSync(tmpOut, '', 'utf8'); } catch { /* 忽略 */ }

      // ⚠️ 关键：不让子进程继承 stdout 管道。
      //   之前用 stdio:['ignore','pipe','pipe']，在 Windows 上子进程写完就挂在
      //   等待管道 flush，父进程永远等不到 close —— 表现为「接口卡住 120 秒，
      //   但记录已经写进去了」。改成让子进程自己写结果文件，父进程轮询文件。
      const out = await new Promise((resolveP) => {
        let child;
        try {
          child = spawn(process.execPath, [script], {
            windowsHide: true,
            cwd: WORKBENCH_ROOT,
            stdio: 'ignore',           // 完全断开发挥
          });
        } catch (e) {
          return resolveP({ ok: false, error: '起子进程失败：' + e.message });
        }

        const started = Date.now();
        const TIMEOUT = 180000;
        let settled = false;

        const settle = (v) => {
          if (settled) return;
          settled = true;
          try { child.kill(); } catch { /* 忽略 */ }
          resolveP(v);
        };

        // 轮询结果文件（子进程把 JSON 写进去）
        const timer = setInterval(() => {
          try {
            const raw = readFileSync(tmpOut, 'utf8');
            if (raw.trim()) {
              const last = raw.trim().split('\n').filter(Boolean).pop();
              let r = null;
              try { r = JSON.parse(last); } catch { /* 还没写完 */ }
              if (r) {
                clearInterval(timer);
                settle(r);
                return;
              }
            }
          } catch { /* 文件还没生成 */ }

          if (Date.now() - started > TIMEOUT) {
            clearInterval(timer);
            settle({ ok: false, error: '成员发言超时（180 秒）' });
          }
        }, 500);

        child.on('error', (e) => {
          clearInterval(timer);
          settle({ ok: false, error: e.message });
        });
      });

      try { unlinkSync(tmpIn); } catch { /* 忽略 */ }
      try { unlinkSync(tmpOut); } catch { /* 忽略 */ }

      if (!out.ok) return json(res, { ok: false, error: out.error || '发言失败' }, 500);

      const msg = {
        role: 'member',
        memberId: member.id,
        name: member.name,
        avatar: member.avatar,
        roleName: member.role,
        model: member.model,
        text: out.text,
        mode: mode,                 // open / speak / summarize / conclude
        isHost: !!member.isHost,
        at: new Date().toISOString(),
      };
      d.messages = d.messages || [];
      d.messages.push(msg);
      d.updatedAt = msg.at;

      // summarize 模式会带回「是否达成共识」，存进讨论里方便前端/后续读取
      if (mode === 'summarize' && typeof out.consensus === 'boolean') {
        d.lastConsensus = out.consensus;
        d.lastSummaryAt = msg.at;
        msg.consensus = out.consensus;
      }

      rtWrite(id, d);

      return json(res, {
        ok: true,
        message: msg,
        discussion: d,
        consensus: typeof out.consensus === 'boolean' ? out.consensus : null,
      });
    }

    /**
     * 把圆桌结论写进场景记忆（供数据建模 AI 助手读取）
     * 前端在主持人出完结论后调用
     */
    if (path === '/api/roundtable/memo' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* 空 body */ }

      const id = String(payload.id || '');
      const d = rtRead(id);
      if (!d) return json(res, { ok: false, error: `没有讨论 ${id}` }, 404);

      // 取最后一条「主持人出的结论」（conclude 模式写入的）
      const msgs = (d.messages || []).filter((m) => m.role === 'member');
      const lastHost = [...msgs].reverse().find((m) => m.isHostConclude || m.mode === 'conclude');
      const conclusion = lastHost ? lastHost.text : (payload.text || '');
      if (!String(conclusion).trim()) {
        return json(res, { ok: false, error: '这条讨论还没有结论' }, 400);
      }

      const script = join(RUNTIME_ROOT, '圆桌结论落记忆.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/圆桌结论落记忆.mjs' }, 500);

      // ⚠️ 不等待子进程 close。
      //   Windows 上 spawn 的 close 事件有时不触发（管道句柄没释放），
      //   之前就因为这个让接口卡 60 秒。这里改成：
      //     spawn → 轮询记忆文件是否被改（最多 8 秒）→ 立即返回
      let before = 0;
      try { before = statSync(MEM_FILE_FOR_RT).mtimeMs; } catch { /* 文件不存在 */ }

      try {
        spawn(process.execPath, [script], {
          windowsHide: true,
          cwd: WORKBENCH_ROOT,
          stdio: 'ignore',
          env: {
            ...process.env,
            RT_MEMO_TITLE: d.topic || '（未命名议题）',
            RT_MEMO_TEXT: conclusion,
            RT_MEMO_ROUNDS: String(d.round || '?'),
            RT_MEMO_CONSENSUS: d.lastConsensus ? '1' : '0',
          },
        });
      } catch (e) {
        return json(res, { ok: false, error: '起子进程失败：' + e.message }, 500);
      }

      // 轮询文件变化
      let written = false;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const after = statSync(MEM_FILE_FOR_RT).mtimeMs;
          if (after > before) { written = true; break; }
        } catch { /* 还没写 */ }
      }

      if (written) {
        d.memoWrittenAt = new Date().toISOString();
        rtWrite(id, d);
      }

      return json(res, {
        ok: written,
        error: written ? null : '写入超时（8 秒内记忆文件未变化）',
        memoWrittenAt: d.memoWrittenAt || null,
      });
    }

    /** 用户插话（记进讨论，下一轮会作为上下文） */
    if (path === '/api/roundtable/say' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* */ }
      const d = rtRead(String(payload.id || ''));
      if (!d) return json(res, { ok: false, error: '没有这个讨论' }, 404);
      const text = String(payload.text || '').trim();
      if (!text) return json(res, { ok: false, error: '内容为空' }, 400);
      const msg = { role: 'user', name: '我', text, at: new Date().toISOString() };
      d.messages = d.messages || [];
      d.messages.push(msg);
      d.updatedAt = msg.at;
      rtWrite(d.id, d);
      return json(res, { ok: true, message: msg, discussion: d });
    }

    /** 推进一轮（记录轮次号） */
    if (path === '/api/roundtable/nextround' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* */ }
      const d = rtRead(String(payload.id || ''));
      if (!d) return json(res, { ok: false, error: '没有这个讨论' }, 404);
      d.round = (d.round || 0) + 1;
      d.updatedAt = new Date().toISOString();
      const sys = { role: 'system', text: `— 第 ${d.round} 轮 —`, at: d.updatedAt };
      d.messages.push(sys);
      rtWrite(d.id, d);
      return json(res, { ok: true, discussion: d });
    }

    /** 改议题 */
    if (path === '/api/roundtable/topic' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* */ }
      const d = rtRead(String(payload.id || ''));
      if (!d) return json(res, { ok: false, error: '没有这个讨论' }, 404);
      d.topic = String(payload.topic || d.topic);
      d.round = 0;
      d.updatedAt = new Date().toISOString();
      d.messages.push({ role: 'system', text: `— 新议题：${d.topic} —`, at: d.updatedAt });
      rtWrite(d.id, d);
      return json(res, { ok: true, discussion: d });
    }

    // ============ 代码面板（2026-11-23）============
    //
    // GET  /api/code/tree?dir=<相对路径>   列目录（只列可读文件）
    // GET  /api/code/read?p=<相对路径>     读文件
    // POST /api/code/save                  保存（自动备份）
    // POST /api/code/run                   运行（走 04-运行时/代码运行.mjs 的白名单）
    //
    // ★ 安全：所有路径都必须落在工作台内；运行只走白名单脚本，
    //   不接受任意命令行（见 代码运行.mjs 头部说明）。

    /** 允许在文件树里显示的扩展名 */
    const CODE_EXTS = new Set(['.py', '.mjs', '.js', '.json', '.md', '.txt', '.yml', '.yaml', '.css', '.html']);
    /** 文件树里要跳过的目录 */
    const CODE_SKIP_DIRS = new Set([
      'node_modules', '.git', '__pycache__', '.venv', 'dist', 'build',
      'vendor', '备份', '.acl-recovery', '.pnpm-store',
    ]);

    /**
     * 代码面板允许访问的根目录（2026-11-23 改）。
     *
     * 原来只能访问工作台内 —— 但建模项目的代码在 D:\赛几建模-重训20261113，
     * 用户要求在同一个面板里也能看/跑那边的脚本。
     *
     * 边界：**整个 D 盘**（用户明确选的），C 盘与其它盘一律拒绝。
     * 这不是「任意路径」——盘符白名单仍在，`..` 穿越也会被 resolve 归一后再判断。
     */
    const CODE_ALLOWED_ROOTS = [
      resolve(WORKBENCH_ROOT),
      'D:\\',
    ].map((p) => resolve(p));

    /** 判断绝对路径是否落在允许的根里 */
    const isCodeAllowed = (abs) => {
      const a = resolve(abs);
      return CODE_ALLOWED_ROOTS.some((root) => {
        if (root === resolve('D:\\')) {
          // D 盘：允许 D:\ 下所有（但要求真的以 D:\ 开头，防大小写/短名绕过）
          return a.toUpperCase().startsWith('D:\\');
        }
        return a === root || a.startsWith(root + sep);
      });
    };

    /** 把任意路径解析成绝对路径；越界返回 null */
    const codeAbs = (rel) => {
      const s = String(rel || '').trim();
      if (!s) return null;
      // 绝对路径直接用；相对路径按工作台根解析（兼容老的调用方式）
      const a = isAbsolute(s) ? resolve(s) : resolve(WORKBENCH_ROOT, s);
      return isCodeAllowed(a) ? a : null;
    };

    // ---- 列目录 ----
    // 参数：dir = 绝对路径（如 D:\赛几建模-重训20261113）或相对工作台的路径
    if (path === '/api/code/tree') {
      const rel = url.searchParams.get('dir') || WORKBENCH_ROOT;
      const abs = codeAbs(rel);
      if (!abs) return json(res, { ok: false, error: '拒绝：不在允许的目录内' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '目录不存在：' + abs }, 404);

      let st;
      try { st = statSync(abs); } catch { return json(res, { ok: false, error: '读不到' }, 500); }
      if (!st.isDirectory()) return json(res, { ok: false, error: '不是目录' }, 400);

      const dirs = [];
      const files = [];
      try {
        for (const e of readdirSync(abs, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          const full = join(abs, e.name);
          // ★ 统一用绝对路径做 id（前端原样回传），避免相对/绝对两种形态混用
          const absPath = full;

          if (e.isDirectory()) {
            if (CODE_SKIP_DIRS.has(e.name)) continue;
            dirs.push({ name: e.name, path: absPath, type: 'dir' });
          } else if (e.isFile()) {
            const ext = extname(e.name).toLowerCase();
            if (!CODE_EXTS.has(ext)) continue;
            let size = 0;
            try { size = statSync(full).size; } catch { /* 忽略 */ }
            files.push({ name: e.name, path: absPath, type: 'file', ext, size });
          }
        }
      } catch (e) {
        return json(res, { ok: false, error: '列目录失败：' + e.message }, 500);
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
      files.sort((a, b) => a.name.localeCompare(b.name, 'zh'));

      // 上一级：必须还在允许范围内才给（否则前端不该能往上跳）
      const parentAbs = dirname(abs);
      const parent = (parentAbs !== abs && isCodeAllowed(parentAbs)) ? parentAbs : null;

      return json(res, {
        ok: true,
        dir: abs,
        parent,
        dirs,
        files,
        // 给前端判断「是不是在工作台内」，用于显示不同的默认位置
        inWorkbench: abs === resolve(WORKBENCH_ROOT) || abs.startsWith(resolve(WORKBENCH_ROOT) + sep),
      });
    }

    // ---- 读文件 ----
    if (path === '/api/code/read') {
      const rel = url.searchParams.get('p') || '';
      const abs = codeAbs(rel);
      if (!abs) return json(res, { ok: false, error: '拒绝：不在允许的目录内' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在：' + abs }, 404);

      let st;
      try { st = statSync(abs); } catch { return json(res, { ok: false, error: '读不到' }, 500); }
      if (!st.isFile()) return json(res, { ok: false, error: '不是文件' }, 400);
      if (st.size > 2 * 1024 * 1024) {
        return json(res, { ok: false, error: `文件太大（${(st.size / 1024 / 1024).toFixed(1)} MB），面板不支持` }, 413);
      }

      const ext = extname(abs).toLowerCase();
      if (!CODE_EXTS.has(ext)) {
        return json(res, { ok: false, error: `不支持的扩展名：${ext}` }, 400);
      }

      let content = '';
      try { content = readFileSync(abs, 'utf8'); }
      catch (e) { return json(res, { ok: false, error: '读取失败：' + e.message }, 500); }

      return json(res, {
        ok: true,
        path: abs,            // ★ 绝对路径，前端原样回传
        name: basename(abs),
        ext,
        size: st.size,
        mtime: st.mtimeMs,
        content,
        // 能不能跑（前端据此决定是否显示「运行」按钮）
        runnable: ['.py', '.mjs', '.js'].includes(ext),
      });
    }

    // ---- 保存 ----
    if (path === '/api/code/save' && req.method === 'POST') {
      let body = '';
      for await (const ch of req) body += ch;
      let p = {};
      try { p = JSON.parse(body); } catch { return json(res, { ok: false, error: 'body 不是 JSON' }, 400); }

      const rel = String(p.path || '').trim();
      const content = typeof p.content === 'string' ? p.content : null;
      if (!rel || content === null) return json(res, { ok: false, error: '缺少 path 或 content' }, 400);

      const abs = codeAbs(rel);
      if (!abs) return json(res, { ok: false, error: '拒绝：不在允许的目录内' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在（不支持新建）' }, 404);

      const ext = extname(abs).toLowerCase();
      if (!CODE_EXTS.has(ext)) return json(res, { ok: false, error: `不支持的扩展名：${ext}` }, 400);

      // 保存前备份
      let backupPath = null;
      try {
        const backupDir = join(WORKBENCH_ROOT, '05-归档', '代码备份');
        if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeName = basename(abs).replace(/[^\w\u4e00-\u9fa5.-]/g, '_');
        backupPath = join(backupDir, `${stamp}__${safeName}`);
        copyFileSync(abs, backupPath);
      } catch (e) {
        // 备份失败就不允许保存（宁可不让改，也不能无备份覆盖）
        return json(res, { ok: false, error: '备份失败，已拒绝保存：' + e.message }, 500);
      }

      try {
        writeFileSync(abs, content, 'utf8');
      } catch (e) {
        return json(res, { ok: false, error: '写入失败：' + e.message }, 500);
      }

      let mtime = 0;
      try { mtime = statSync(abs).mtimeMs; } catch { /* 忽略 */ }

      return json(res, {
        ok: true,
        path: abs,
        mtime,
        backup: backupPath,
      });
    }

    // ---- 运行 ----
    if (path === '/api/code/run' && req.method === 'POST') {
      let body = '';
      for await (const ch of req) body += ch;
      let p = {};
      try { p = JSON.parse(body); } catch { return json(res, { ok: false, error: 'body 不是 JSON' }, 400); }

      const rel = String(p.path || '').trim();
      if (!rel) return json(res, { ok: false, error: '缺少 path' }, 400);

      const abs = codeAbs(rel);
      if (!abs) return json(res, { ok: false, error: '拒绝：不在允许的目录内' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在：' + abs }, 404);

      const script = join(RUNTIME_ROOT, '代码运行.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/代码运行.mjs' }, 500);

      const inputJson = JSON.stringify({
        path: abs,            // ★ 传绝对路径，让运行器按同一套白名单校验
        args: Array.isArray(p.args) ? p.args.map(String) : [],
        timeoutMs: p.timeoutMs,
      });

      // ★ 2026-11-23：原来是 spawn + 收 stdout —— 在 Windows 上 close 事件
      //   **不触发**（和圆桌/记忆地图踩的同一个坑），接口直接挂死 75 秒。
      //   改成 runNodeJson：脚本自己把结果写文件，这里轮询文件。
      const result = await runNodeJson(script, [], {
        timeoutMs: 75000,
        extraEnv: { CODE_INPUT: inputJson },
      });

      if (!result.ok) {
        return json(res, { ok: false, error: result.error || '运行失败' }, 200);
      }
      // 运行失败（脚本返回 ok:false）也算 HTTP 200 —— 前端要看 stdout/stderr
      return json(res, result.data, 200);
    }

    // --- 工作台体检三件套：快照 / 铁律 / 身份卡指纹 ---
    //
    // GET  /api/ops/check           跑铁律检查 + 身份卡指纹（返回两者结果）
    // GET  /api/ops/snapshots       列出所有快照
    // POST /api/ops/snapshot        存一份快照（可传 { note }）
    // POST /api/ops/rollback        回滚到指定快照（{ index }）
    // POST /api/ops/accept-persona  身份卡指纹存为新基线
    //
    // 这三个脚本本身是命令行的（AI 可以直接跑），这里包一层是为了能在面板上点。
    if (path === '/api/ops/check') {
      const [rules, persona, receipt, profile] = await Promise.all([
        runNodeJson(join(RUNTIME_ROOT, '铁律检查.mjs'), ['--json'], { timeoutMs: 30000 }),
        runNodeJson(join(RUNTIME_ROOT, '身份卡指纹.mjs'), ['--json'], { timeoutMs: 30000 }),
        runNodeJson(join(RUNTIME_ROOT, '回执哨兵.mjs'), ['--json'], { timeoutMs: 30000 }),
        runNodeJson(join(RUNTIME_ROOT, '画像参考.mjs'), ['list', '--json'], { timeoutMs: 30000 }),
      ]);
      return json(res, {
        ok: true,
        rules: rules.ok ? rules.data : { error: rules.error },
        persona: persona.ok ? persona.data : { error: persona.error },
        receipt: receipt.ok ? receipt.data : { error: receipt.error },
        profile: profile.ok ? profile.data : { error: profile.error },
      });
    }

    // 画像参考：追加一条（各场景观察主人的出口）
    if (path === '/api/ops/profile-add' && req.method === 'POST') {
      let b = '';
      for await (const ch of req) b += ch;
      let p = {};
      try { p = JSON.parse(b); } catch { /* 忽略 */ }
      const scene = String(p.scene || '').trim();
      const text = String(p.text || '').trim();
      if (!scene || !text) return json(res, { ok: false, error: '缺少 scene 或 text' }, 400);
      const r = await runNodeJson(
        join(RUNTIME_ROOT, '画像参考.mjs'),
        ['add', '--scene', scene, '--text', text],
        { timeoutMs: 30000 },
      );
      return json(res, { ok: r.ok, error: r.error || null }, r.ok ? 200 : 500);
    }

    if (path === '/api/ops/snapshots') {
      const r = await runNodeJson(join(RUNTIME_ROOT, '快照.mjs'), ['list', '--json'], { timeoutMs: 30000 });
      if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
      return json(res, { ok: true, ...r.data });
    }

    if (path === '/api/ops/snapshot' && req.method === 'POST') {
      let b = '';
      for await (const ch of req) b += ch;
      let p = {};
      try { p = JSON.parse(b); } catch { /* 忽略 */ }
      const note = String(p.note || '').trim();
      const r = await runNodeJson(join(RUNTIME_ROOT, '快照.mjs'), ['save', note], { timeoutMs: 120000 });
      return json(res, { ok: r.ok, error: r.error || null }, r.ok ? 200 : 500);
    }

    if (path === '/api/ops/rollback' && req.method === 'POST') {
      let b = '';
      for await (const ch of req) b += ch;
      let p = {};
      try { p = JSON.parse(b); } catch { /* 忽略 */ }
      const idx = String(Number(p.index) || 0);
      if (!idx || idx === '0') return json(res, { ok: false, error: '缺少 index' }, 400);
      const r = await runNodeJson(join(RUNTIME_ROOT, '快照.mjs'), ['rollback', idx], { timeoutMs: 120000 });
      return json(res, { ok: r.ok, error: r.error || null }, r.ok ? 200 : 500);
    }

    if (path === '/api/ops/accept-persona' && req.method === 'POST') {
      const r = await runNodeJson(join(RUNTIME_ROOT, '身份卡指纹.mjs'), ['--accept'], { timeoutMs: 30000 });
      return json(res, { ok: r.ok, error: r.error || null }, r.ok ? 200 : 500);
    }

    // --- 养鱼健康数据 ---
    //
    // GET  /api/fish/health         读当前数据 + 采集器状态（面板每 20 秒轮询）
    // POST /api/fish/refresh        立刻采一次（面板上的「立即刷新」用）
    //
    // 数据由 server 启动时挂的定时器每 60 秒后台采集一次（见 fish-refresh.mjs）。
    if (path === '/api/fish/health') {
      const dataFile = join(SCENARIO_ROOT, '养鱼', '健康数据.json');
      let data = null;
      try {
        data = JSON.parse(readFileSync(dataFile, 'utf8'));
      } catch (e) {
        return json(res, {
          ok: false,
          error: `读不到健康数据：${e.message}`,
          collector: { ...fishState },
        }, 500);
      }
      return json(res, {
        ok: true,
        data,
        collector: {
          lastRunAt: fishState.lastRunAt || null,
          lastOkAt: fishState.lastOkAt || null,
          lastError: fishState.lastError,
          running: fishState.running,
          runs: fishState.runs,
          intervalSec: 60,
        },
      });
    }

    if (path === '/api/fish/refresh' && req.method === 'POST') {
      const r = await fishRunCollect({
        workbenchRoot: WORKBENCH_ROOT,
        scriptPath: join(SCENARIO_ROOT, '养鱼', '健康数据.mjs'),
        dataPath: join(SCENARIO_ROOT, '养鱼', '健康数据.json'),
      });
      return json(res, { ok: r.ok, error: r.error || null, collector: { ...fishState } }, r.ok ? 200 : 500);
    }

    // --- 记忆体检 ---
    if (path === '/api/memory/check') {
      const scene = url.searchParams.get('scene');
      let mod;
      try { mod = await memMod(); } catch (e) {
        return json(res, { ok: false, error: e.message }, 500);
      }
      if (scene) {
        const dir = join(SCENARIO_ROOT, scene);
        if (!existsSync(dir)) return json(res, { ok: false, error: `找不到场景 ${scene}` }, 404);
        const one = mod.checkScene(dir);
        return json(res, {
          ok: true,
          scenes: [one],
          errors: one.checks.filter((c) => c.level === 'error').length,
          warnings: one.checks.filter((c) => c.level === 'warn').length,
        });
      }
      return json(res, { ok: true, ...mod.checkAll() });
    }

    if (path === '/api/memory/list') {
      let mod;
      try { mod = await memMod(); } catch (e) {
        return json(res, { ok: false, error: e.message }, 500);
      }
      return json(res, { ok: true, scenes: mod.listScenes() });
    }

    if (path === '/api/file') {
      const p = url.searchParams.get('p');
      if (!p) return json(res, { ok: false, error: '缺少参数 p' }, 400);
      const abs = resolveInWorkbench(p);
      if (!isReadablePath(abs)) {
        return json(res, { ok: false, error: '禁止访问工作台以外的路径' }, 403);
      }
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在' }, 404);
      const st = statSync(abs);
      if (st.isDirectory()) return json(res, { ok: false, error: '这是一个目录，请用 /api/list' }, 400);
      if (st.size > 5 * 1024 * 1024) {
        return json(res, { ok: false, error: `文件太大（${(st.size / 1048576).toFixed(1)} MB）` }, 413);
      }
      const content = readFileSync(abs, 'utf8');
      return json(res, {
        ok: true,
        path: abs,
        rel: abs.slice(WORKBENCH_ROOT.length + 1),
        size: st.size,
        mtime: Math.floor(st.mtimeMs / 1000),
        content,
      });
    }

    if (path === '/api/list') {
      const p = url.searchParams.get('p') || WORKBENCH_ROOT;
      const abs = resolveInWorkbench(p);
      if (!isReadablePath(abs)) {
        return json(res, { ok: false, error: '禁止访问工作台以外的路径' }, 403);
      }
      if (!existsSync(abs)) return json(res, { ok: false, error: '目录不存在' }, 404);
      const st = statSync(abs);
      if (!st.isDirectory()) return json(res, { ok: false, error: '不是目录' }, 400);
      const entries = readdirSync(abs).map((name) => {
        const full = join(abs, name);
        let s;
        try { s = statSync(full); } catch { return null; }
        return {
          name,
          isDir: s.isDirectory(),
          size: s.size,
          mtime: Math.floor(s.mtimeMs / 1000),
        };
      }).filter(Boolean);
      return json(res, {
        ok: true,
        path: abs,
        rel: abs === WORKBENCH_ROOT ? '' : abs.slice(WORKBENCH_ROOT.length + 1),
        parent: abs === WORKBENCH_ROOT ? null : dirname(abs),
        entries,
      });
    }

    if (path === '/api/pr/events') {
      const result = await runPrPoll();
      return json(res, result);
    }

    // ---------- 记忆地图（神经元图数据）----------
    //
    // 2026-12-01：加了 activity 字段，让前端能给「正在工作的节点」亮灯。
    //   数据来源全部是真实信号，不靠猜：
    //     · 记忆守护状态文件里的 `at`  → 该场景会话最后一次活动的时间
    //     · 场景私有记忆里自动条目的时间戳 → 最近一次「干了什么」
    //     · 场景记忆/身份卡/项目记忆的文件 mtime → 文档是否刚被改
    //
    //   前端据此算「热力等级」：
    //     活跃 < 2 分钟   → level 3（亮）
    //     活跃 < 30 分钟  → level 2（温）
    //     活跃 < 6 小时   → level 1（暗）
    //     更久            → level 0（静）
    // ============ 明星整理师（tidyroom）：独立 Chrome + CDP ============
    // 与微信小游戏完全独立：自己的引擎、自己的帧文件、自己的 SSE 频道、自己的日志。
    // 原理：headless Chrome 常驻跑页面，CDP 截图 / 派发鼠标事件，全程不碰真实鼠标。

    /** 整理师：帧文件（PNG，由常驻 stream 进程写） */
    if (path === '/api/tidy/frame') {
      const f = TIDY_FRAME_FILE;
      if (!existsSync(f)) return json(res, { ok: false, error: '还没有画面，先点「启动」' }, 404);
      const st = statSync(f);
      const cur = Math.round(st.mtimeMs);
      if (tidyFrameAt !== cur) { tidyFrameAt = cur; tidyFrameNo++; }
      if (req.headers['if-none-match'] === '"' + cur + '"') {
        res.writeHead(304, { 'Cache-Control': 'no-store', ETag: '"' + cur + '"' });
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': st.size,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Tidy-Width': String(tidyFrameW || 0),
        'X-Tidy-Height': String(tidyFrameH || 0),
        'X-Tidy-At': String(tidyFrameAt),
        ETag: '"' + cur + '"',
      });
      return createReadStream(f).pipe(res);
    }

    /** 整理师：Screenshot base64（给 AI 看图） */
    if (path === '/api/tidy/snapshot') {
      const f = TIDY_FRAME_FILE;
      if (!existsSync(f)) return json(res, { ok: false, error: '还没有画面，先点「启动」' }, 404);
      const buf = readFileSync(f);
      return json(res, { ok: true, width: tidyFrameW || 0, height: tidyFrameH || 0, base64: buf.toString('base64'), mime: 'image/png' });
    }

    /** 整理师：当前状态 */
    if (path === '/api/tidy/current') {
      return json(res, {
        ok: true,
        running: !!tidyStreamProc,
        streamOn: !!tidyStreamProc,
        url: TIDY_URL,
        width: tidyFrameW || 0,
        height: tidyFrameH || 0,
      });
    }

    /** 整理师：启动（Chrome + 常驻抓帧） */
    if (path === '/api/tidy/start' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch {}
      const url = String(p.url || TIDY_URL);
      const r0 = await runPyJson(TIDY_ENGINE, ['start', '--url', url], { timeoutMs: 60000 });
      if (!r0.ok || !r0.data || !r0.data.ok) {
        return json(res, { ok: false, error: (r0.data && r0.data.error) || r0.error || '启动失败' }, 500);
      }
      tidyFrameW = r0.data.w || 0; tidyFrameH = r0.data.h || 0;
      if (!tidyStreamProc) {
        try {
          tidyStreamProc = spawn(GAME_PY, [TIDY_ENGINE, 'stream', '--fps', '8', '--out', TIDY_FRAME_FILE], {
            cwd: WORKBENCH_ROOT, windowsHide: true, stdio: 'ignore',
          });
          tidyStreamProc.__fps = 8;
          tidyStreamProc.on('exit', () => {
            tidyStreamProc = null;
            tidyBroadcast({ type: 'stream', on: false });
          });
          tidyStreamProc.unref();
          tidyBroadcast({ type: 'stream', on: true });
        } catch { /* 起不来就退回单帧 */ }
      }
      return json(res, { ok: true, ...(r0.data || {}) });
    }

    /** 整理师：停止 */
    if (path === '/api/tidy/stop' && req.method === 'POST') {
      if (tidyStreamProc) { try { tidyStreamProc.kill(); } catch {} tidyStreamProc = null; }
      const r = await runPyJson(TIDY_ENGINE, ['stop'], { timeoutMs: 15000 });
      tidyBroadcast({ type: 'stream', on: false });
      return json(res, { ok: true });
    }

    /** 整理师：发动作（点击 / 拖拽），并广播给面板画虚拟鼠标 */
    if (path === '/api/tidy/action' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const op = String(p.op || 'click');
      let args, note;
      if (op === 'drag') {
        args = ['drag', '--x1', String(p.x1), '--y1', String(p.y1), '--x2', String(p.x2), '--y2', String(p.y2)];
        note = { op: 'drag', xy: [Number(p.x1), Number(p.y1)], to: [Number(p.x2), Number(p.y2)] };
      } else {
        args = ['click', '--x', String(p.x), '--y', String(p.y)];
        note = { op: 'click', xy: [Number(p.x), Number(p.y)] };
      }
      const r = await runPyJson(TIDY_ENGINE, args, { timeoutMs: 15000 });
      if (r.ok && r.data && r.data.ok) tidyBroadcast({ type: 'ai-action', ...note });
      return json(res, r.ok ? r.data : { ok: false, error: r.error }, r.ok ? 200 : 500);
    }

    /** 整理师：SSE（AI 动作回显） */
    if (path === '/api/tidy/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write('retry: 2000\n\n');
      tidyEvents.push(res);
      if (tidyStreamProc) tidyBroadcast({ type: 'stream', on: true });
      req.on('close', () => {
        const i = tidyEvents.indexOf(res);
        if (i >= 0) tidyEvents.splice(i, 1);
      });
      return;
    }

    /** 整理师：读/写闯关日志（独立文件，tidy 前缀） */
    if (path === '/api/tidy/log') {
      const file = join(WORKBENCH_ROOT, '02-场景', 'game', '记忆', 'tidy闯关日志.md');
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        let p = {};
        try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
        const line = String(p.line || '').trim();
        if (!line) return json(res, { ok: false, error: '缺少 line' }, 400);
        try {
          mkdirSync(dirname(file), { recursive: true });
          const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
          const prev = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '# 明星整理师 · 闯关日志\n\n';
          writeFileSync(file, prev + `- ${stamp}｜${line}\n`, 'utf8');
          return json(res, { ok: true, file: '02-场景/game/记忆/tidy闯关日志.md' });
        } catch (e) {
          return json(res, { ok: false, error: '写日志失败：' + e.message }, 500);
        }
      }
      try {
        const txt = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '';
        return json(res, { ok: true, text: txt, file: '02-场景/game/记忆/tidy闯关日志.md' });
      } catch (e) {
        return json(res, { ok: false, error: e.message }, 500);
      }
    }

    // ============ 微信小游戏场景（game）============
    // 三个接口：列窗口 / 抓帧 / 发虚拟鼠标动作。
    // 全部走 04-运行时/游戏操控.py（ctypes + Win32，无需 pywin32）。

    /**
     * 校验 hwnd 是否属于「个人微信小游戏」白名单。
     * 2026-12-02：用户要求只投射微信小程序，不接受任意 hwnd。
     * 每次操作前重新拉一次窗口列表，命中才放行。
     */
    // 2026-12-03：列窗口要 spawn Python（~1s），高频拉帧每次都做会把画面拖垮。
    // 缓存 3 秒，命中直接返回；窗口列表变化时由 /api/game/windows 主动清缓存。
    let _winCache = null, _winCacheAt = 0;
    const WIN_CACHE_TTL = 3000;
    async function gameWindowAllowed(h) {
      const n = Number(h) || 0;
      if (!n) return false;
      if (_winCache && Date.now() - _winCacheAt < WIN_CACHE_TTL) {
        return _winCache.some((w) => Number(w.hwnd) === n);
      }
      const r = await runPyJson(GAME_ENGINE, ["list"], { timeoutMs: 12000 });
      if (!r.ok || !r.data || !r.data.ok) return false;
      _winCache = r.data.windows || [];
      _winCacheAt = Date.now();
      return _winCache.some((w) => Number(w.hwnd) === n);
    }

    /** 列出可选窗口（小游戏窗口排前面） */
    if (path === '/api/game/windows') {
      _winCache = null; _winCacheAt = 0;   // 主动刷新 → 清缓存，保证拿到最新窗口
      const r = await runPyJson(GAME_ENGINE, ['list'], { timeoutMs: 12000 });
      if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
      return json(res, r.data);
    }

    /** 选择窗口（存到服务端内存，之后抓帧/动作都用它） */
    if (path === '/api/game/select' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const h = Number(p.hwnd) || 0;
      if (!h) return json(res, { ok: false, error: '缺少 hwnd' }, 400);
      if (!(await gameWindowAllowed(h))) {
        return json(res, { ok: false, error: '只允许投射个人微信的微信小程序/小游戏窗口' }, 403);
      }
      gameHwnd = h;
      // 窗口变了：常驻抓帧要跟着换窗口（重启）
      if (streamProc) {
        stopGameStream();
        try {
          streamProc = spawn(GAME_PY, [GAME_ENGINE, 'stream', '--hwnd', String(h), '--fps', String(streamProc.__fps || 6)], {
            cwd: WORKBENCH_ROOT, windowsHide: true, stdio: 'ignore',
            env: { ...process.env, GAME_FRAME_FILE },
          });
          streamProc.__fps = fps;
          streamProc.on('exit', () => { if (streamProc) { streamProc = null; gameBroadcast({ type: 'stream', on: false, fps: 0 }); } });
          streamProc.unref();
          gameBroadcast({ type: 'stream', on: true, fps: streamProc.__fps });
        } catch { /* 重启失败就算了，前端会退回逐帧模式 */ }
      }
      return json(res, { ok: true, hwnd: h, title: String(p.title || '') });
    }

    /** 当前选中的窗口 */
    if (path === '/api/game/current') {
      return json(res, { ok: true, hwnd: gameHwnd });
    }

    /** 抓一帧，返回 PNG 二进制（前端 <img> 直接用）
     *
     * ★ 2026-12-02 修「保存帧失败」：常驻 stream 进程在 8fps 写 game-frame.png，
     *   单次 frame 请求如果也跑引擎写**同一个文件**，两个 os.replace 互相撞
     *   （Windows 不允许替换正被另一进程写的文件）→ 面板 500。
     *   修法：stream 在跑时，frame 请求**直接返回现成文件**，不再启动引擎；
     *   顺带从文件时间戳推帧尺寸（stream 心跳没暴露尺寸时用最后已知值）。
     */
    if (path === '/api/game/frame') {
      const hwnd = Number(url.searchParams.get('hwnd')) || gameHwnd;
      if (!hwnd) return json(res, { ok: false, error: '还没选择游戏窗口' }, 400);
      // 2026-12-03：白名单只在「选择窗口 / 发动作」时校验（那才可能换 hwnd）。
      // 高频拉帧每秒十几次，若每次都校验（哪怕缓存 3 秒）仍会周期性 spawn
      // 一个 Python 列窗口（~200ms）→ 画面周期性顿一下。
      // frame 只读「已经选中」的窗口产物，stream 在跑时连 hwnd 都不看。
      if (!(streamProc && existsSync(GAME_FRAME_FILE)) && !(await gameWindowAllowed(hwnd))) {
        return json(res, { ok: false, error: '目标窗口不是个人微信小游戏，已拒绝' }, 403);
      }
      // 常驻抓帧在跑：直接发最新帧，绝不自己写文件（避免撞锁）
      if (streamProc && existsSync(GAME_FRAME_FILE)) {
        const st = statSync(GAME_FRAME_FILE);
        const cur = Math.round(st.mtimeMs);
        if (cur !== gameFrameAt) { gameFrameAt = cur; gameFrameNo++; }
        // 帧没变（运动自适应跳帧）→ 直接 304，连 59KB 都不传
        if (req.headers['if-none-match'] === '"' + cur + '"') {
          res.writeHead(304, { 'Cache-Control': 'no-store', ETag: '"' + cur + '"' });
          return res.end();
        }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': st.size,
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Game-Width': String(gameFrameW || 0),
          'X-Game-Height': String(gameFrameH || 0),
          'X-Game-Frame': String(gameFrameNo),
          'X-Game-At': String(gameFrameAt),
          ETag: '"' + gameFrameAt + '"',
        });
        return createReadStream(GAME_FRAME_FILE).pipe(res);
      }
      const r = await runPyJson(GAME_ENGINE, ['frame', '--hwnd', String(hwnd)], {
        timeoutMs: 15000,
        extraEnv: { GAME_FRAME_FILE },
      });
      if (!r.ok || !r.data || !r.data.ok) {
        return json(res, { ok: false, error: (r.data && r.data.error) || r.error || '抓帧失败' }, 500);
      }
      gameFrameW = r.data.width; gameFrameH = r.data.height;
      if (!existsSync(GAME_FRAME_FILE)) return json(res, { ok: false, error: '帧文件没生成' }, 500);
      const st = statSync(GAME_FRAME_FILE);
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': st.size,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Game-Width': String(r.data.width),
        'X-Game-Height': String(r.data.height),
        'X-Game-Frame': String(++gameFrameNo),
        'X-Game-At': String(r.data.at),
        ETag: '"' + r.data.at + '"',
      });
      return createReadStream(GAME_FRAME_FILE).pipe(res);
    }

    /** 抓帧并返回 JSON（含 base64，方便 AI 直接看图）。stream 在跑时同样只读不写 */
    if (path === '/api/game/snapshot') {
      const hwnd = Number(url.searchParams.get('hwnd')) || gameHwnd;
      if (!hwnd) return json(res, { ok: false, error: '还没选择游戏窗口' }, 400);
      if (!(await gameWindowAllowed(hwnd))) {
        return json(res, { ok: false, error: '目标窗口不是个人微信小游戏，已拒绝' }, 403);
      }
      if (streamProc && existsSync(GAME_FRAME_FILE)) {
        const buf = readFileSync(GAME_FRAME_FILE);
        const st = statSync(GAME_FRAME_FILE);
        return json(res, {
          ok: true,
          hwnd,
          width: gameFrameW || 0,
          height: gameFrameH || 0,
          base64: buf.toString('base64'),
          mime: 'image/jpeg',
          at: st.mtimeMs,
        });
      }
      const r = await runPyJson(GAME_ENGINE, ['frame', '--hwnd', String(hwnd)], {
        timeoutMs: 15000,
        extraEnv: { GAME_FRAME_FILE },
      });
      if (!r.ok || !r.data || !r.data.ok) {
        return json(res, { ok: false, error: (r.data && r.data.error) || r.error || '抓帧失败' }, 500);
      }
      gameFrameW = r.data.width; gameFrameH = r.data.height;
      const buf = readFileSync(GAME_FRAME_FILE);
      return json(res, {
        ok: true,
        hwnd,
        width: r.data.width,
        height: r.data.height,
        base64: buf.toString('base64'),
        mime: 'image/jpeg',
        at: r.data.at,
      });
    }

    /** SSE：面板订阅 AI 动作回显 + 抓帧状态 */
    if (path === '/api/game/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write('retry: 2000\n\n');
      gameEvents.push(res);
      if (streamProc) gameBroadcast({ type: 'stream', on: true }); // 新客户端补发当前状态
      req.on('close', () => {
        const i = gameEvents.indexOf(res);
        if (i >= 0) gameEvents.splice(i, 1);
      });
      return;
    }

    /** 开/关常驻抓帧进程（画面连续的关键：不再每次冷启动 Python） */
    if (path === '/api/game/stream' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const wantOn = p.on !== false;
      const fps = Math.min(15, Math.max(2, Number(p.fps) || 10));
      if (!wantOn) {
        stopGameStream();
        return json(res, { ok: true, streaming: false });
      }
      if (!gameHwnd) return json(res, { ok: false, error: '还没选择游戏窗口' }, 400);
      // 已在跑且 fps 没变 → 不重启
      if (streamProc && (streamProc.__fps || 0) === fps) {
        return json(res, { ok: true, streaming: true, fps });
      }
      stopGameStream();
      try {
        streamProc = spawn(GAME_PY, [GAME_ENGINE, 'stream', '--hwnd', String(gameHwnd), '--fps', String(fps)], {
          cwd: WORKBENCH_ROOT,
          windowsHide: true,
          stdio: 'ignore',
          env: { ...process.env, GAME_FRAME_FILE },
        });
        streamProc.__fps = fps;
        streamProc.on('exit', () => { if (streamProc) { streamProc = null; gameBroadcast({ type: 'stream', on: false, fps: 0 }); } });
        streamProc.unref();
      } catch (e) {
        return json(res, { ok: false, error: '起常驻抓帧失败：' + e.message }, 500);
      }
      gameBroadcast({ type: 'stream', on: true, fps });
      return json(res, { ok: true, streaming: true, fps });
    }

    /** AI 动作：带来源标记，广播给面板画「AI 虚拟鼠标」涟漪 */
    if (path === '/api/game/ai-action' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const hwnd = Number(payload.hwnd) || gameHwnd;
      if (!hwnd) return json(res, { ok: false, error: '还没选择游戏窗口' }, 400);
      if (!(await gameWindowAllowed(hwnd))) {
        return json(res, { ok: false, error: '目标窗口不是个人微信小游戏，已拒绝' }, 403);
      }
      const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const pf = join(RUNTIME_ROOT, `.game-action-${stamp}.json`);
      try { writeFileSync(pf, JSON.stringify(payload), 'utf8'); }
      catch (e) { return json(res, { ok: false, error: '写动作文件失败：' + e.message }, 500); }
      let result = null;
      try {
        const r = await runPyJson(GAME_ENGINE, ['action', '--hwnd', String(hwnd), '--payload-file', pf], { timeoutMs: 12000 });
        result = r.ok ? r.data : { ok: false, error: r.error };
      } finally {
        try { unlinkSync(pf); } catch {}
      }
      // 广播给面板：AI 点了哪（拖拽带 from/to）
      if (result && result.ok) {
        gameBroadcast({
          type: 'ai-action',
          op: result.op || payload.op,
          xy: payload.x != null && payload.y != null ? [Number(payload.x), Number(payload.y)] : null,
          to: payload.x2 != null && payload.y2 != null ? [Number(payload.x2), Number(payload.y2)] : null,
        });
      }
      return json(res, result || { ok: false, error: '动作失败' });
    }

    /** 发一个虚拟鼠标动作 */
    if (path === '/api/game/action' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const hwnd = Number(payload.hwnd) || gameHwnd;
      if (!hwnd) return json(res, { ok: false, error: '还没选择游戏窗口' }, 400);
      if (!(await gameWindowAllowed(hwnd))) {
        return json(res, { ok: false, error: '目标窗口不是个人微信小游戏，已拒绝' }, 403);
      }
      // Windows 命令行会吞 JSON 双引号 → 用临时文件传参
      const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const pf = join(RUNTIME_ROOT, `.game-action-${stamp}.json`);
      try { writeFileSync(pf, JSON.stringify(payload), 'utf8'); }
      catch (e) { return json(res, { ok: false, error: '写动作文件失败：' + e.message }, 500); }
      try {
        const r = await runPyJson(GAME_ENGINE, ['action', '--hwnd', String(hwnd), '--payload-file', pf], { timeoutMs: 12000 });
        if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
        return json(res, r.data);
      } finally {
        try { unlinkSync(pf); } catch {}
      }
    }

    /** 把规则理解 / 闯关记录写到场景记忆（供 AI 与用户查看） */
    if (path === '/api/game/log' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const file = join(WORKBENCH_ROOT, '02-场景', 'game', '记忆', '闯关日志.md');
      const line = String(p.line || '').trim().slice(0, 500);
      if (!line) return json(res, { ok: false, error: '缺少 line' }, 400);
      try {
        mkdirSync(join(WORKBENCH_ROOT, '02-场景', 'game', '记忆'), { recursive: true });
        const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
        const prev = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '# 闯关日志\n\n';
        writeFileSync(file, prev + `- ${stamp}｜${line}\n`, 'utf8');
        return json(res, { ok: true, file: '02-场景/game/记忆/闯关日志.md' });
      } catch (e) {
        return json(res, { ok: false, error: '写日志失败：' + e.message }, 500);
      }
    }

    /**
     * 场景上下文：一次性把「这个场景有哪些面板、能调哪些接口、当前选中谁」交给 AI。
     * 2026-12-02：用户要求 AI 助手完完全全了解整个场景，能发指令、整合信息。
     */
    if (path === '/api/game/context') {
      const cfgPath = join(WORKBENCH_ROOT, '02-场景', 'game', '场景.json');
      let cfg = null;
      try { cfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')); } catch {}
      const panels = (cfg && cfg.panels || []).map((p) => ({
        id: p.id, title: p.title, sub: p.sub, type: p.type,
        col: p.col, row: p.row, w: p.w, h: p.h,
        sessionTitle: p.sessionTitle || (cfg && cfg.session && cfg.session.sessionTitle) || '',
        quickLinks: (p.quickLinks || []).map((l) => l.path || l.file || l.href),
      }));
      let wins = [];
      try {
        const wr = await runPyJson(GAME_ENGINE, ['list'], { timeoutMs: 12000 });
        if (wr.ok && wr.data && wr.data.ok) wins = wr.data.windows || [];
      } catch {}
      let logTail = '';
      try {
        const lf = join(WORKBENCH_ROOT, '02-场景', 'game', '记忆', '闯关日志.md');
        if (existsSync(lf)) {
          const lines = readFileSync(lf, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
          logTail = lines.slice(-12).join('\n');
        }
      } catch {}
      return json(res, {
        ok: true,
        scene: {
          id: 'game', name: (cfg && cfg.name) || '小游戏',
          description: (cfg && cfg.description) || '',
          cols: (cfg && cfg.cols) || 4,
          session: (cfg && cfg.session) || {},
        },
        panels,
        currentWindow: wins.find((w) => Number(w.hwnd) === Number(gameHwnd)) || null,
        availableWindows: wins,
        apis: [
          'GET  /api/game/context      ← 本接口：场景全貌（面板/接口/当前状态/最近日志）',
          'GET  /api/game/windows      只列个人微信的小游戏窗口',
          'POST /api/game/select      {"hwnd":...,"title":...} 选中窗口',
          'GET  /api/game/current    当前选中的 hwnd',
          'GET  /api/game/frame      PNG 画面（可直接看）',
          'GET  /api/game/snapshot   base64 画面 + 尺寸',
          'POST /api/game/action     {"op":"click","x":100,"y":200} 发虚拟鼠标',
          'GET  /api/game/log        读闯关日志',
          'GET  /api/game/context   一次性拿到面板/接口/状态/最近日志',
          'POST /api/game/rule       {"section":"confirmed|pending|excluded","text":"..."} 记一条游戏规则',
          'POST /api/game/log        {"line":"..."} 写闯关日志',
        ],
        actionOps: ['click', 'dblclick', 'right', 'drag(x2,y2)', 'scroll(delta)', 'move', 'key(白名单)'],
        mode: 'message',
        modeNote: '动作走 PostMessage 到游戏渲染子窗口，不移动真实鼠标、不前置窗口、不影响用户操作电脑。',
        recentLog: logTail,
        memoryFiles: [
          '02-场景/game/记忆/身份卡.md',
          '02-场景/game/记忆/场景私有记忆.md',
          '02-场景/game/记忆/闯关日志.md',
          '02-场景/game/README.md',
        ],
      });
    }
    /**
     * 规则笔记：AI 在玩 / 看玩的过程中逐步记录游戏规则。
     * POST body: { section: 'confirmed'|'pending'|'excluded', text: '...' }
     * 会追加到 02-场景/game/记忆/游戏规则.md 的对应小节下。
     */
    if (path === '/api/game/rule' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let p = {};
      try { p = JSON.parse(body || '{}'); } catch { return json(res, { ok: false, error: 'body 不是合法 JSON' }, 400); }
      const text = String(p.text || '').trim().slice(0, 500);
      if (!text) return json(res, { ok: false, error: '缺少 text' }, 400);
      const sec = String(p.section || 'pending').toLowerCase();
      const head = sec === 'confirmed' ? '## 已确认 ✅'
        : sec === 'excluded' ? '## 已排除 ❌' : '## 待验证 ❓';
      const mark = sec === 'confirmed' ? '✅' : sec === 'excluded' ? '❌' : '❓';
      const file = join(WORKBENCH_ROOT, '02-场景', 'game', '记忆', '游戏规则.md');
      try {
        mkdirSync(join(WORKBENCH_ROOT, '02-场景', 'game', '记忆'), { recursive: true });
        let t = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
          : '# 游戏规则\n\n## 已确认 ✅\n\n## 待验证 ❓\n\n## 已排除 ❌\n';
        const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
        const line = `- ${stamp}｜${mark} ${text}\n`;
        if (t.includes(head)) {
          // 插到该小节末尾（下一个 ## 之前）
          const at = t.indexOf(head) + head.length;
          const next = t.indexOf('\n## ', at);
          const pos = next < 0 ? t.length : next;
          t = t.slice(0, pos) + '\n' + line + t.slice(pos);
        } else {
          t = t.trimEnd() + '\n\n' + head + '\n\n' + line;
        }
        writeFileSync(file, t, 'utf8');
        return json(res, { ok: true, file: '02-场景/game/记忆/游戏规则.md', section: sec });
      } catch (e) {
        return json(res, { ok: false, error: '写规则失败：' + e.message }, 500);
      }
    }
    /** 读闯关日志 */
    if (path === '/api/game/log') {
      const file = join(WORKBENCH_ROOT, '02-场景', 'game', '记忆', '闯关日志.md');
      if (!existsSync(file)) return json(res, { ok: true, content: '' });
      return json(res, { ok: true, content: readFileSync(file, 'utf8').replace(/^\uFEFF/, '') });
    }
    if (path === '/api/memory/map') {
      const script = join(RUNTIME_ROOT, '记忆地图.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/记忆地图.mjs' }, 500);
      const r = await runNodeJson(script, ['--json'], { timeoutMs: 30000 });
      if (!r.ok) return json(res, { ok: false, error: `记忆地图采集失败：${r.error}` }, 500);

      const data = r.data;

      // --- 收集活动信号 ---
      const guardState = (() => {
        try {
          const p = join(WORKBENCH_ROOT, '05-归档', '记忆守护状态.json');
          if (!existsSync(p)) return {};
          return JSON.parse(readFileSync(p, 'utf8')).sessions || {};
        } catch { return {}; }
      })();

      const now = Date.now();
      /**
       * 活跃度分级
       *
       * 2026-12-01 修：原来 6 小时长尾导致「工作完了灯还一直亮」。
       *   旧：<2min→3, <30min→2, <6h→1, 否则 0
       *   问题：75 分钟前活动过的场景仍是 level 1（微亮），看着像还在干活。
       *
       * 新语义：
       *   busy=true      → level 3（强亮，正在干活）
       *   停了 < 60 秒    → level 2（微光残留，表示「刚完事」）
       *   更久           → level 0（完全熄灭）
       *
       * 即：**工作一停，60 秒内熄灭。**
       */
      const levelOf = (ms) => {
        if (ms == null) return 0;
        const age = (now - ms) / 1000;
        if (age < 60) return 2;
        return 0;
      };

      /**
       * 判断「此刻是否正在干活」——读会话日志最新的几条记录类型。
       *
       * 2026-12-01：只按时间判活跃不够准（刚聊完 10 秒也算 level 3，
       * 但其实 AI 已经停了）。真正的「工作中」信号是：
       *   最近记录是 step/start / tool/call / job/registered / assistant/message
       * 而 turn/end / step/end 表示这一轮结束了。
       */
      /**
       * 判断「此刻是否正在干活」
       *
       * 2026-12-01 重写。原来只看最后 6 条记录的类型，两个坑：
       *   ① job/* 记录很密，6 条窗口里可能完全没有 turn/end → 恒判「在跑」
       *   ② 日志有缓冲，turn/end 可能晚几秒落盘
       *
       * 现在三道判据：
       *   ① **文件必须 90 秒内被写过** —— 这是最硬的信号，没写入就是没在跑
       *   ② 往回 60 条里找第一个「决定性」记录，turn/end → 停
       *   ③ turn/start / tool/call 等 → 在跑
       */
      const isBusy = (sessionId) => {
        const p = findSessionLogPath(sessionId);
        if (!p) return false;
        try {
          // 判据 1：文件必须刚被写过
          const st = statSync(p);
          if (Date.now() - st.mtimeMs > 90 * 1000) return false;

          const buf = readFileSync(p);
          const text = p.endsWith('.zstd') ? zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
          const lines = text.trim().split('\n');

          // 判据 2+3：往回看最多 60 条，找第一个决定性记录
          const decisive = new Set([
            'turn/end', 'turn/start',
            'step/start', 'tool/call', 'job/registered',
            'assistant/message', 'session/end-seed',
          ]);
          for (let i = lines.length - 1, n = 0; i >= 0 && n < 60; i--, n++) {
            let o;
            try { o = JSON.parse(lines[i]); } catch { continue; }
            if (!decisive.has(o.type)) continue;
            if (o.type === 'turn/end' || o.type === 'session/end-seed') return false;
            return true;   // turn/start / step/start / tool/call / job/registered / assistant/message
          }
          return false;
        } catch { return false; }
      };

      /** 找会话日志文件（server 侧用的版本） */
      function findSessionLogPath(sessionId) {
        const root = join(process.env.DSH_HOME || 'D:\\DSH-Home', 'sessions');
        if (!existsSync(root)) return null;
        try {
          for (const ws of readdirSync(root)) {
            const dir = join(root, ws, sessionId);
            if (!existsSync(dir)) continue;
            for (const f of readdirSync(dir)) {
              if (f.endsWith('.zstd') || f.endsWith('.jsonl')) return join(dir, f);
            }
          }
        } catch { /* 忽略 */ }
        return null;
      }

      /** 场景 id → 活跃信息 */
      const sceneActivity = {};

      // ① 会话活动（来自守护状态）
      for (const node of (data.nodes || [])) {
        if (node.kind !== 'scene' || !node.sessionId) continue;
        const st = guardState[node.sessionId];
        if (!st || !st.at) continue;
        const ms = Date.parse(st.at);
        if (Number.isNaN(ms)) continue;
        sceneActivity[node.sceneId] = {
          lastActiveMs: ms,
          level: levelOf(ms),
          busy: isBusy(node.sessionId),   // ★ 此刻是否真在跑
          source: 'session',
        };
      }

      // ② 补充：读各场景记忆里最后一条自动条目的时间（比守护状态更贴近「真的干了活」）
      for (const node of (data.nodes || [])) {
        if (node.kind !== 'scene' || !node.sceneId) continue;
        const memPath = join(WORKBENCH_ROOT, '02-场景', node.sceneId, '记忆', '场景私有记忆.md');
        if (!existsSync(memPath)) continue;
        try {
          const txt = readFileSync(memPath, 'utf8');
          const stamps = [...txt.matchAll(/^-\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})｜/gm)];
          if (!stamps.length) continue;
          const last = stamps[stamps.length - 1];
          const ms = Date.parse(`${last[1]}T${last[2]}:00`);
          if (Number.isNaN(ms)) continue;
          const prev = sceneActivity[node.sceneId];
          if (!prev || ms > prev.lastActiveMs) {
            sceneActivity[node.sceneId] = {
              lastActiveMs: ms,
              level: levelOf(ms),
              source: 'memory-entry',
            };
          }
        } catch { /* 忽略 */ }
      }

      // ③ 给每个节点标注 activity（场景节点带 level；从属节点继承父场景的 level）
      const sceneOfNode = (node) => {
        if (!node) return null;
        if (node.kind === 'scene') return node.sceneId;
        const id = String(node.id || '');
        // mem:<scene> / card:<scene> / proj:<scene>:<name>
        const m = id.match(/^(?:mem|card|proj):([^:]+)/);
        return m ? m[1] : null;
      };

      for (const node of (data.nodes || [])) {
        const sid = sceneOfNode(node);
        const act = sid ? sceneActivity[sid] : null;
        node.activity = act
          ? { level: act.level, lastActiveMs: act.lastActiveMs, busy: !!act.busy, source: act.source }
          : { level: 0, lastActiveMs: null, busy: false, source: null };
      }

      data.sceneActivity = sceneActivity;
      data.activityAt = now;

      return json(res, { ok: true, data });
    }

    // ---------- 磁盘体检 ----------
    // 直接调 04-运行时/磁盘体检.mjs（子进程），结果原样返回。
    // 大户扫描很慢（本机实测 41 秒），所以前端不要阻塞等它：
    // 先拿 drives/junk，toplarge 走缓存 + 后台刷新。
    if (path === '/api/pc/check') {
      const what = url.searchParams.get('what') || 'drives';
      const allow = new Set(['drives', 'junk', 'toplarge', 'all']);
      if (!allow.has(what)) return json(res, { ok: false, error: `不认识的体检项：${what}` }, 400);
      const script = join(RUNTIME_ROOT, '磁盘体检.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/磁盘体检.mjs' }, 500);

      const args = [what, '--json'];
      if (url.searchParams.has('refresh')) args.push('--refresh');

      const r = await runNodeJson(script, args, { timeoutMs: 180000 });
      if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
      return json(res, { ok: true, what, data: r.data });
    }

    // ---------- 清理可释放项 ----------
    //
    // POST /api/pc/clean  body: { keys: ['temp','edge-cache'], confirm?: true }
    //
    // ★ 安全设计：只认 key，不认路径。
    //   路径一律由 04-运行时/清理.mjs 里的白名单决定，前端传 path 会被忽略。
    //   这样即使有人伪造请求，也删不到白名单以外的东西。
    if (path === '/api/pc/clean' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload = {};
      try { payload = JSON.parse(body); } catch { /* 空体 */ }

      const keys = Array.isArray(payload.keys)
        ? payload.keys.map((k) => String(k || '').trim()).filter(Boolean)
        : [];
      if (!keys.length) return json(res, { ok: false, error: '没有指定要清理的 key' }, 400);

      // 防止一次删太多：最多 9 个（就是白名单总数）
      if (keys.length > 9) return json(res, { ok: false, error: '一次最多清理 9 项' }, 400);

      const script = join(RUNTIME_ROOT, '清理.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/清理.mjs' }, 500);

      const args = ['--keys', keys.join(','), '--json'];
      if (payload.confirm === true) args.push('--confirm');

      const r = await runNodeJson(script, args, { timeoutMs: 300000 });
      if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
      return json(res, { ok: true, ...r.data });
    }

    // GET /api/pc/clean-list  可清理项清单（含 risk / 是否存在）
    if (path === '/api/pc/clean-list') {
      const script = join(RUNTIME_ROOT, '清理.mjs');
      if (!existsSync(script)) return json(res, { ok: false, error: '找不到 04-运行时/清理.mjs' }, 500);
      const r = await runNodeJson(script, ['--list', '--json'], { timeoutMs: 30000 });
      if (!r.ok) return json(res, { ok: false, error: r.error }, 500);
      return json(res, { ok: true, ...r.data });
    }

    // ---------- Office / 任意格式预览 ----------
    // PDF 与图片直接吐字节（前端 <img> / <embed> 用）
    if (path === '/api/raw') {
      const p = url.searchParams.get('p');
      if (!p) return json(res, { ok: false, error: '缺少参数 p' }, 400);
      const abs = resolveInWorkbench(p);
      if (!isInsideWorkbench(abs)) return json(res, { ok: false, error: '禁止访问工作台以外的路径' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在' }, 404);
      const st = statSync(abs);
      if (st.isDirectory()) return json(res, { ok: false, error: '这是目录' }, 400);
      if (st.size > 200 * 1024 * 1024) return json(res, { ok: false, error: '文件太大' }, 413);
      const ext = extname(abs).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-cache',
      });
      return createReadStream(abs).pipe(res);
    }

    // Office → PDF（Word / Excel / PPT），转完把 PDF 缓存在 data/office-pdf 下
    if (path === '/api/office2pdf') {
      const p = url.searchParams.get('p');
      if (!p) return json(res, { ok: false, error: '缺少参数 p' }, 400);
      const abs = resolveInWorkbench(p);
      if (!isInsideWorkbench(abs)) return json(res, { ok: false, error: '禁止访问工作台以外的路径' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在' }, 404);

      const ext = extname(abs).toLowerCase();
      const kindMap = {
        '.doc': 'word', '.docx': 'word',
        '.xls': 'excel', '.xlsx': 'excel',
        '.ppt': 'ppt', '.pptx': 'ppt',
      };
      const kind = kindMap[ext];
      if (!kind) return json(res, { ok: false, error: `不支持的格式：${ext}` }, 400);

      const ps1 = join(RUNTIME_ROOT, 'office2pdf.ps1');
      if (!existsSync(ps1)) return json(res, { ok: false, error: '找不到 office2pdf.ps1' }, 500);

      // 缓存目录：按源文件 mtime+size 命中，避免每次重转
      const cacheDir = join(__dirname, 'data', 'office-pdf');
      if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
      const st = statSync(abs);
      const stamp = `${st.size}-${Math.floor(st.mtimeMs)}`;
      const key = createHash('sha1').update(abs + '|' + stamp).digest('hex').slice(0, 16);
      const outPdf = join(cacheDir, key + '.pdf');

      if (!existsSync(outPdf)) {
        const out = await new Promise((resolve) => {
          const cp = spawn('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-File', ps1, '-In', abs, '-Out', outPdf, '-Kind', kind,
          ], { windowsHide: true, timeout: 120000 });
          let buf = '';
          cp.stdout.on('data', (d) => { buf += d; });
          cp.stderr.on('data', (d) => { buf += d; });
          cp.on('error', (e) => resolve({ code: -1, out: e.message }));
          cp.on('close', (code) => resolve({ code, out: buf }));
        });
        if (!existsSync(outPdf) || statSync(outPdf).size === 0) {
          return json(res, { ok: false, error: `转换失败：${String(out.out || '').trim().slice(0, 300)}` }, 500);
        }
      }
      return json(res, { ok: true, pdf: outPdf, url: `/api/raw?p=${encodeURIComponent(outPdf)}` });
    }

    // 用系统默认程序打开（仅本地使用；路径仍限制在工作台内）
    if (path === '/api/open') {
      const p = url.searchParams.get('p');
      if (!p) return json(res, { ok: false, error: '缺少参数 p' }, 400);
      const abs = resolveInWorkbench(p);
      if (!isInsideWorkbench(abs)) return json(res, { ok: false, error: '禁止访问工作台以外的路径' }, 403);
      if (!existsSync(abs)) return json(res, { ok: false, error: '文件不存在' }, 404);
      try {
        spawn('cmd.exe', ['/c', 'start', '', abs], { windowsHide: true, detached: true }).unref();
        return json(res, { ok: true, opened: abs });
      } catch (e) {
        return json(res, { ok: false, error: e.message }, 500);
      }
    }

    // --- DSH 反代：/dsh/* → 本机 DSH Web（自动注入自签 cookie）---
    if (isProxyPath(path)) {
      const ctx = await dshProxyContext();
      if (!ctx.ok) {
        return text(res, `DSH 反代不可用：${ctx.error}`, 502, 'text/plain; charset=utf-8');
      }
      // 第 5 个参数：401 时让 proxyHttp 能强制重新探测 DSH 端口并重试一次
      return proxyHttp(req, res, ctx, req.url, (force) => dshProxyContext(force));
    }

    // --- 插件市场反代：/dsh-plugin-hub/* → DSH ---
    // 插件市场的浏览器端写死了绝对路径 /dsh-plugin-hub/...，它以为自己在 DSH 根下。
    // 但本工作台把 DSH 挂在 /dsh/ 后面 ⇒ 这些请求打不到 DSH、界面报「插件数据加载失败」。
    // 这里把它们原样转发到 DSH。（见 hub-proxy.mjs 顶部说明）
    if (isHubPath(path)) {
      const ctx = await dshProxyContext();
      if (!ctx.ok) {
        return json(res, { ok: false, error: `插件市场反代不可用：${ctx.error}` }, 502);
      }
      return proxyHub(req, res, ctx, req.url);
    }

    // === 兜底：DSH 的「根路径」资源 → 转给 DSH ===
    //
    // ★★ 2026-11-13：这是「插件全 404 / AI 面板被挤」的真凶修复。
    //
    //   问题：之前只显式代理了 /dsh/* 和 /dsh-plugin-hub/*。
    //   但 DSH 的插件会在**根路径**下请求一堆东西：
    //     /plugins/??xxx/client.js   ← 插件客户端 bundle（DSH 用它加载所有插件 UI）
    //     /api/bili-duty/*           ← B站插件自己的接口
    //   这些被工作台当「静态文件」处理 → 404 → 插件 UI 加载失败
    //   → AI 面板的槽位注册不上 → DSH 界面渲染异常（面板被挤/被盖）。
    //
    //   修法：明确列出属于 DSH 的根路径前缀，命中就转发。
    //   不用「除了工作台的全转发」——那样太危险，会把拼错的静态资源也送走。
    const DSH_ROOT_PREFIXES = [
      '/plugins/',        // ★ 插件客户端 bundle（combo 加载器）
      '/assets/',         // DSH 主前端静态资源
      '/locales/',        // 语言包
    ];

    /**
     * 插件自建的宿主 RPC 路径（2026-11-30 新增）。
     *
     * 有些插件（如 dsh-voice-prompt-enhancer）会在 host 侧用
     *   ctx.get('webServer').register({ kind: 'exact', path: '/<plugin-id>/rpc' })
     * 注册自己的 POST RPC 端点，client 侧用**相对路径** fetch('/<plugin-id>/rpc')。
     *
     * 面板嵌在工作台代理（31238）里时，这个相对路径也走代理 —— 但白名单里没有，
     * 于是 404，插件只能报「优化失败：网络不通」。
     *
     * 判据：直连 3080 该路径返回 405（路由在，只认 POST），而 31238 返回 404。
     *
     * ⚠️ 只放行「形如 /<插件id>/rpc」且确实存在于 DSH 的路径；
     *    非法的仍然落回 404，不会变成开放代理。
     */
    const DSH_PLUGIN_RPC_RE = /^\/[A-Za-z0-9._-]+\/rpc(?:\?|$)/;

    // 工作台**自己**的 /api/* 前缀（其余的 /api/* 都当 DSH 插件的）
    const WORKBENCH_API_PREFIXES = [
      '/api/scenarios', '/api/health', '/api/sys/', '/api/file', '/api/list',
      '/api/raw', '/api/open', '/api/office2pdf', '/api/pr/',
      '/api/memory/', '/api/pc/', '/api/dsh/',
      '/api/roundtable/', '/api/fish/', '/api/game/', '/api/tidy/',
      '/api/game/events', '/api/tidy/events',
    ];

    const isDshRootPath = DSH_ROOT_PREFIXES.some((p) => path.startsWith(p))
      || (path.startsWith('/api/') && !WORKBENCH_API_PREFIXES.some((p) => path.startsWith(p)))
      // 插件自建 RPC：形如 /<plugin-id>/rpc，转发给 DSH 由插件自己处理
      || DSH_PLUGIN_RPC_RE.test(path);

    if (isDshRootPath) {
      const ctx = await dshProxyContext();
      if (ctx.ok) return proxyHub(req, res, ctx, req.url);
      // DSH 不可用就落到静态文件/404，跟原来一样
    }

    // --- 静态文件 ---
    if (path === '/' || !path.startsWith('/api/')) {
      return serveStatic(res, path);
    }

    return json(res, { ok: false, error: '未知接口' }, 404);
  } catch (e) {
    console.error('[error]', path, e.message);
    return json(res, { ok: false, error: e.message }, 500);
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  李李的工作台 · 网页外壳');
  console.log('  ────────────────────────────────');
  console.log(`  地址:   http://${HOST}:${PORT}`);
  console.log(`  工作台: ${WORKBENCH_ROOT}`);
  console.log(`  场景:   ${listScenarios().map((s) => s.name).join(' / ') || '(无)'}`);
  console.log(`  DSH:    ${HOST}:${PORT}${DSH_PROXY_PREFIX}/  （反代，自动签 cookie）`);

  // ---- 养鱼健康数据：每 60 秒后台采集一次 ----
  // 面板每 20 秒来拉 /api/fish/health，发现 generatedAt 变了就重绘。
  try {
    stopFishRefresh = startFishAutoRefresh({
      workbenchRoot: WORKBENCH_ROOT,
      scriptPath: join(SCENARIO_ROOT, '养鱼', '健康数据.mjs'),
      dataPath: join(SCENARIO_ROOT, '养鱼', '健康数据.json'),
    });
    console.log('  养鱼:   每 60 秒自动采集健康数据');
  } catch (e) {
    console.log(`  养鱼:   自动采集启动失败（${e.message}）`);
  }

  // ---- 自动记忆守护：每 60 秒扫会话日志，把新对话写进场景记忆与画像 ----
  // 2026-12-01：用户要求「记忆自己长大」。独立进程方案在这台机器上都会被回收
  //（Start-Process 被杀 / schtasks 无权限 / wscript 仍被回收），
  // 所以挂在本来就常驻的工作台服务里 —— 和工作台同生共死。
  try {
    memoryGuard = startMemoryGuard({
      sceneRoot: SCENARIO_ROOT,
      sessionsRoot: join(process.env.DSH_HOME || 'D:\\DSH-Home', 'sessions'),
      stateFile: join(WORKBENCH_ROOT, '05-归档', '记忆守护状态.json'),
      profileRef: join(WORKBENCH_ROOT, '01-共享层', '画像参考.md'),
      mainProfile: join(WORKBENCH_ROOT, '01-共享层', '所有者画像.md'),
      intervalMs: 60000,
      log: (s) => console.log('  ' + s),
    });
    console.log('  记忆:   每 60 秒自动检查会话，有更新就写进记忆');
  } catch (e) {
    console.log(`  记忆:   自动守护启动失败（${e.message}）`);
  }

  // ---- NapCat 每日重启（防长时间运行僵死）----
  // 为什么挂在这儿：这台机器的中等完整性令牌建不了 Windows 任务计划（Access denied），
  // 而工作台本来就是常驻进程，顺手挂个定时器最省事。
  // 重启是无感的：NapCat 带 -q <QQ号> 会用本地登录态自动登录（实测 5 秒恢复）。
  try {
    const napcatUin = (() => {
      try {
        const qq = JSON.parse(readFileSync(join(process.env.DSH_HOME || 'D:\\DSH-Home', 'whale-channels', 'channels', 'qq.json'), 'utf8'));
        return String(qq?.self?.uin ?? '').trim() || '2244844657';
      } catch { return '2244844657'; }
    })();
    stopNapcatDaily = startNapcatDaily({
      workbenchRoot: WORKBENCH_ROOT,
      at: process.env.NAPCAT_RESTART_AT || '04:30',
      uin: napcatUin,
    });
  } catch (e) {
    console.log(`  NapCat: 每日重启启动失败（${e.message}）`);
  }

  console.log('');
  console.log('  Ctrl+C 停止');
  console.log('');
});

// DSH 的实时通道是 WebSocket（/api/remote.mux），必须走 upgrade 事件手工打通
server.on('upgrade', async (req, socket, head) => {
  let pathname = '/';
  try { pathname = new URL(req.url, `http://${HOST}:${PORT}`).pathname; } catch {}
  if (!isProxyPath(pathname)) {
    try { socket.destroy(); } catch {}
    return;
  }
  const ctx = await dshProxyContext();
  if (!ctx.ok) {
    try {
      socket.write('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
    } catch {}
    return;
  }
  proxyUpgrade(req, socket, head, ctx, req.url);
});

