#!/usr/bin/env node
/**
 * 清理.mjs —— 按 key 清理磁盘体检识别出的可清理项
 *
 * 为什么单独成脚本（2026-11-16）：
 *   原来 pc-junk 面板只统计不删除（注释写着「要清理请明确告诉我」）。
 *   用户希望能直接点——但不能让浏览器随便删任意路径，否则面板被注入就是灾难。
 *
 *   所以：**只认 key，不认路径**。
 *   路径一律由 磁盘体检.mjs 里的 JUNK_ITEMS 定义（代码里写死），
 *   前端传什么 path 都不理会，杜绝「改个请求删 C:\Windows」这种风险。
 *
 * 用法：
 *   node 04-运行时/清理.mjs --key temp [--dry]
 *   node 04-运行时/清理.mjs --keys temp,npm-cache-d [--dry]
 *   node 04-运行时/清理.mjs --list          列出所有可清理项的 key / risk
 *
 * 输出（--json）：
 *   { ok, key, name, risk, path, freedBytes, freedText, deleted, failed[] }
 *
 * 退出码：0 = 成功；1 = 全部失败；2 = 用法错误
 *
 * ★ 安全设计：
 *   · 只接受 JUNK_ITEMS 里白名单的 key
 *   · 只删该项 path 下的**内容**，不删根目录本身
 *   · 逐项 try/catch：删不掉的（占用中）记为 failed，不中断整批
 *   · risk=careful 的项需要显式 --confirm，否则拒绝
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const json = argv.includes('--json');
const confirmed = argv.includes('--confirm');

function val(k) { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; }

// 和 磁盘体检.mjs 里的定义保持一致（那边是单一事实来源，这里必须同步）
// ⚠️ 加新项时两边都要改
const HOME = process.env.USERPROFILE || 'C:\\Users\\Administrator';
const LOCAL = join(HOME, 'AppData', 'Local');

const JUNK_ITEMS = [
  { key: 'temp', name: '临时文件', path: join('D:\\', 'Temp'), risk: 'safe' },
  { key: 'npm-cache', name: 'npm 缓存', path: join(HOME, 'AppData', 'Roaming', 'npm-cache'), risk: 'safe' },
  { key: 'npm-cache-d', name: 'npm 缓存（D盘）', path: 'D:\\npm-cache', risk: 'safe' },
  { key: 'electron-cache', name: 'Electron 下载缓存', path: join(LOCAL, 'electron'), risk: 'safe' },
  { key: 'chrome-cache', name: 'Chrome 缓存', path: join(LOCAL, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'), risk: 'safe' },
  { key: 'edge-cache', name: 'Edge 缓存', path: join(LOCAL, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'), risk: 'safe' },
  { key: 'win-temp', name: 'Windows 临时目录', path: 'C:\\Windows\\Temp', risk: 'careful' },
  { key: 'recycle', name: '回收站', path: 'C:\\$Recycle.Bin', risk: 'careful' },
  { key: 'downloads', name: '下载文件夹', path: join(HOME, 'Downloads'), risk: 'manual' },
];

function fmtBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 ** 2) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1024 ** 3) return (b / 1024 ** 2).toFixed(1) + ' MB';
  return (b / 1024 ** 3).toFixed(2) + ' GB';
}

/** 递归算目录大小（删之前统计） */
function sizeOf(p) {
  let total = 0;
  let st;
  try { st = statSync(p); } catch { return 0; }
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;

  let entries;
  try { entries = readdirSync(p, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = join(p, e.name);
    try {
      if (e.isDirectory()) total += sizeOf(full);
      else if (e.isFile()) total += statSync(full).size;
    } catch { /* 跳过无权限的 */ }
  }
  return total;
}

/** 删除目录下的内容（保留根目录）；文件则直接删 */
function purge(p) {
  const result = { deleted: 0, failed: [] };
  let st;
  try { st = statSync(p); } catch { return result; }

  if (st.isFile()) {
    try { rmSync(p, { force: true }); result.deleted = 1; }
    catch (e) { result.failed.push({ path: p, error: e.message }); }
    return result;
  }

  let entries;
  try { entries = readdirSync(p, { withFileTypes: true }); }
  catch (e) { result.failed.push({ path: p, error: e.message }); return result; }

  for (const e of entries) {
    const full = join(p, e.name);
    try {
      rmSync(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
      result.deleted += 1;
    } catch (err) {
      // 占用中的文件很常见（浏览器开着），记下来但不中断
      result.failed.push({ path: full, error: err.code || err.message });
    }
  }
  return result;
}

// ---------- --list ----------
if (argv.includes('--list')) {
  const list = JUNK_ITEMS.map((it) => ({
    key: it.key, name: it.name, risk: it.risk,
    path: it.path,
    exists: existsSync(it.path),
  }));
  if (json) emitJson({ ok: true, items: list });
  else {
    console.log('');
    list.forEach((x) => {
      console.log(`  ${x.exists ? '✓' : '✗'} ${x.key.padEnd(16)} ${x.risk.padEnd(8)} ${x.name}`);
      console.log(`      ${x.path}`);
    });
    console.log('');
  }
  process.exit(0);
}

// ---------- 清理 ----------
const keyArg = val('--key');
const keysArg = val('--keys');
const keys = keysArg
  ? keysArg.split(',').map((s) => s.trim()).filter(Boolean)
  : (keyArg ? [keyArg] : []);

if (!keys.length) {
  console.error('用法：node 04-运行时/清理.mjs --key <key> [--dry] [--confirm] [--json]');
  console.error('      node 04-运行时/清理.mjs --keys a,b,c');
  console.error('      node 04-运行时/清理.mjs --list');
  process.exit(2);
}

const results = [];

for (const key of keys) {
  const item = JUNK_ITEMS.find((x) => x.key === key);
  if (!item) {
    results.push({ key, ok: false, error: '不认识的 key（只接受白名单里的）' });
    continue;
  }

  // careful 项必须显式确认
  if (item.risk === 'careful' && !confirmed) {
    results.push({
      key, ok: false, risk: item.risk, name: item.name,
      error: 'risk=careful，需要 --confirm 才允许清理',
    });
    continue;
  }

  // manual 项永远不给自动清（下载文件夹里有用户资料）
  if (item.risk === 'manual') {
    results.push({
      key, ok: false, risk: item.risk, name: item.name,
      error: 'risk=manual，脚本不代删，请手动处理',
    });
    continue;
  }

  if (!existsSync(item.path)) {
    results.push({ key, ok: false, name: item.name, path: item.path, error: '路径不存在' });
    continue;
  }

  const before = sizeOf(item.path);

  if (dry) {
    results.push({
      key, ok: true, dry: true, name: item.name, risk: item.risk,
      path: item.path, freedBytes: before, freedText: fmtBytes(before),
      deleted: 0, failed: [],
    });
    continue;
  }

  const r = purge(item.path);
  const after = existsSync(item.path) ? sizeOf(item.path) : 0;
  const freed = Math.max(0, before - after);

  results.push({
    key, ok: r.failed.length === 0 || freed > 0,
    name: item.name, risk: item.risk, path: item.path,
    freedBytes: freed, freedText: fmtBytes(freed),
    deleted: r.deleted,
    failed: r.failed.slice(0, 20),      // 只回前 20 条，避免刷屏
    failedCount: r.failed.length,
  });
}

const totalFreed = results.reduce((n, r) => n + (r.freedBytes || 0), 0);
const anyOk = results.some((r) => r.ok);

if (json) {
  emitJson({
    ok: anyOk,
    dry,
    totalFreedBytes: totalFreed,
    totalFreedText: fmtBytes(totalFreed),
    results,
  });
} else {
  console.log('');
  console.log(dry ? '  清理预览（--dry，未真删）' : '  清理结果');
  console.log('  ' + '─'.repeat(52));
  for (const r of results) {
    if (!r.ok && r.error) {
      console.log(`  ✗ ${r.key.padEnd(16)} ${r.error}`);
      continue;
    }
    console.log(`  ${r.ok ? '✓' : '!'} ${r.key.padEnd(16)} ${r.freedText.padEnd(10)} 删除 ${r.deleted} 项`);
    if (r.failedCount) console.log(`      跳过 ${r.failedCount} 个（占用中）`);
  }
  console.log('  ' + '─'.repeat(52));
  console.log(`  ${dry ? '可释放' : '共释放'}：${fmtBytes(totalFreed)}`);
  console.log('');
}

process.exit(anyOk ? 0 : 1);
