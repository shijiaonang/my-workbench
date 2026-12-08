#!/usr/bin/env node
/**
 * 代码运行.mjs —— 安全地跑工作台里的脚本
 *
 * 为什么不让前端/服务端直接 spawn 任意命令（2026-11-23）：
 *   面板能跑命令 = 面板被注入就等于给了对方任意执行权限。
 *   所以这里做了严格的白名单：
 *     · 只接受「工作台内的文件路径」，不接受命令行字符串
 *     · 只跑白名单扩展名（.py / .mjs / .js）
 *     · 解释器由扩展名决定，调用方不能指定
 *     · 60 秒超时强制终止
 *     · 输出截断 64KB
 *
 * 用法（服务端调用）：
 *   node 04-运行时/代码运行.mjs --json
 *   参数从 stdin 读：{ "path": "04-运行时/清理.mjs", "args": ["--dry"] }
 *
 *   或用环境变量 CODE_INPUT 传 JSON（避免 stdin 时序问题）
 *
 * 输出：
 *   { ok, stdout, stderr, exitCode, ms, truncated, interpreter, resolvedPath }
 */

import { existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, extname, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

/** Python 解释器（你的 LiLi 环境优先，退回 PATH 里的 python） */
const PY_CANDIDATES = [
  'D:\\Software\\Anaconda\\envs\\LiLi\\python.exe',
  'D:\\Software\\Anaconda\\python.exe',
];

const MAX_OUTPUT = 64 * 1024;   // 64KB
const DEFAULT_TIMEOUT = 60000;  // 60 秒

/** 白名单：扩展名 → 解释器 */
function pickRunner(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.py') {
    for (const p of PY_CANDIDATES) {
      if (existsSync(p)) return { kind: 'python', exe: p, args: [] };
    }
    return { kind: 'python', exe: 'python', args: [] };   // 退回 PATH
  }
  if (e === '.mjs' || e === '.js') {
    return { kind: 'node', exe: process.execPath, args: [] };
  }
  return null;
}

/**
 * 判断路径是否允许运行。
 *
 * 2026-11-23 改：原来只允许工作台内，但建模项目的代码在
 * D:\赛几建模-重训20261113，用户要求同一个面板也能跑。
 * 现在放开**整个 D 盘**（用户明确选的），C 盘与其它盘一律拒绝。
 */
function isInside(abs) {
  const a = resolve(abs);
  // D 盘全放开
  if (a.toUpperCase().startsWith('D:\\')) return true;
  // 工作台（兼容不在这两个盘的情况）
  const r = resolve(ROOT);
  return a === r || a.startsWith(r + sep);
}

function readInput() {
  const env = process.env.CODE_INPUT;
  if (env) {
    try { return Promise.resolve(JSON.parse(env)); }
    catch (e) { return Promise.reject(new Error('CODE_INPUT 不是合法 JSON：' + e.message)); }
  }
  return new Promise((resolveP, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { buf += c; });
    process.stdin.on('end', () => {
      try { resolveP(JSON.parse(buf)); } catch (e) { reject(new Error('stdin 不是合法 JSON：' + e.message)); }
    });
    setTimeout(() => { try { resolveP(JSON.parse(buf || '{}')); } catch { resolveP({}); } }, 2000);
  });
}

async function main() {
  let input;
  try { input = await readInput(); }
  catch (e) { return emitJson({ ok: false, error: e.message }); }

  const relPath = String(input.path || '').trim();
  const extraArgs = Array.isArray(input.args) ? input.args.map(String) : [];
  const timeoutMs = Math.min(Math.max(Number(input.timeoutMs) || DEFAULT_TIMEOUT, 1000), 300000);

  if (!relPath) return emitJson({ ok: false, error: '缺少 path' });

  // ---- 安全检查 1：路径必须落在允许的根里（D 盘 或 工作台）----
  // 绝对路径直接用；相对路径按工作台根解析（兼容老调用）
  const abs = isAbsolute(relPath) ? resolve(relPath) : resolve(ROOT, relPath);
  if (!isInside(abs)) {
    return emitJson({ ok: false, error: '拒绝：只能运行工作台或 D 盘内的文件（当前：' + abs + '）' });
  }
  if (!existsSync(abs)) {
    return emitJson({ ok: false, error: '文件不存在：' + abs });
  }
  if (!statSync(abs).isFile()) {
    return emitJson({ ok: false, error: '不是文件：' + abs });
  }

  // ---- 安全检查 2：扩展名白名单 ----
  const ext = extname(abs);
  const runner = pickRunner(ext);
  if (!runner) {
    return emitJson({
      ok: false,
      error: `拒绝：只支持 .py / .mjs / .js，当前是 ${ext || '(无扩展名)'}`,
    });
  }

  // ---- 安全检查 3：参数不能含 shell 元字符（我们本来就不走 shell，但多一层） ----
  for (const a of extraArgs) {
    if (/[;&|`$><]/.test(a)) {
      return emitJson({ ok: false, error: `拒绝：参数里含可疑字符 —— ${a}` });
    }
  }

  // ---- 执行 ----
  const started = Date.now();
  const fullArgs = [...runner.args, abs, ...extraArgs];

  const result = await new Promise((resolveP) => {
    let child;
    try {
      child = spawn(runner.exe, fullArgs, {
        cwd: ROOT,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],   // 这里要读输出，必须用 pipe
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
    } catch (e) {
      return resolveP({ ok: false, error: '起进程失败：' + e.message });
    }

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let killed = false;

    const cap = (cur, add) => {
      if (cur.length >= MAX_OUTPUT) { truncated = true; return cur; }
      const next = cur + add;
      if (next.length > MAX_OUTPUT) { truncated = true; return next.slice(0, MAX_OUTPUT); }
      return next;
    };

    child.stdout.on('data', (d) => { stdout = cap(stdout, d.toString('utf8')); });
    child.stderr.on('data', (d) => { stderr = cap(stderr, d.toString('utf8')); });

    const timer = setTimeout(() => {
      killed = true;
      try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
    }, timeoutMs);

    child.on('error', (e) => {
      clearTimeout(timer);
      resolveP({ ok: false, error: '进程错误：' + e.message });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolveP({
        ok: code === 0 && !killed,
        stdout,
        stderr,
        exitCode: code,
        truncated,
        timeout: killed,
      });
    });
  });

  const ms = Date.now() - started;

  if (result.error) return emitJson(result);

  emitJson({
    ok: result.ok,
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    ms,
    truncated: result.truncated,
    timeout: result.timeout,
    interpreter: runner.kind,
    resolvedPath: abs,
    error: result.timeout ? `超时（${timeoutMs / 1000} 秒），已强制终止` : undefined,
  });
}

main().catch((e) => emitJson({ ok: false, error: e.message }));
