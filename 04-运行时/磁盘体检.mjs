#!/usr/bin/env node
/**
 * 磁盘体检.mjs —— 采集磁盘分区、大户目录、可清理项
 *
 * 设计原则（照参考项目「本地电脑」场景）：
 *   · **只读**：只统计和列清单，绝不删任何东西
 *   · **可缓存**：大户扫描慢，结果写盘缓存，界面先出快照再后台更新
 *   · **有上限**：扫描有深度和时间上限，不会把机器扫卡
 *
 * 用法：
 *   node 04-运行时/磁盘体检.mjs drives          # 各盘容量（快，几百毫秒）
 *   node 04-运行时/磁盘体检.mjs toplarge        # 大户排行（慢，用缓存）
 *   node 04-运行时/磁盘体检.mjs toplarge --refresh   # 强制重扫
 *   node 04-运行时/磁盘体检.mjs junk            # 可清理项
 *   node 04-运行时/磁盘体检.mjs all --json      # 全部，机器可读
 */

import { readdirSync, statSync, existsSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CACHE_DIR = join(ROOT, '04-运行时', 'cache');
const CACHE_TOP = join(CACHE_DIR, 'toplarge.json');
const CACHE_TTL = 6 * 3600 * 1000;   // 6 小时

const argv = process.argv.slice(2);
const cmd = argv[0] || 'all';
const asJson = argv.includes('--json');
const refresh = argv.includes('--refresh');

// ---------- 工具 ----------
function mkdirp(p) { try { mkdirSync(p, { recursive: true }); } catch { /* ignore */ } }

/** 递归算目录大小：有深度/数量上限，超了就标记截断 */
function dirSize(dir, opts = {}) {
  const maxDepth = opts.maxDepth ?? 6;
  const maxEntries = opts.maxEntries ?? 40000;
  let total = 0;
  let count = 0;
  let truncated = false;
  const stack = [{ p: dir, d: 0 }];

  while (stack.length) {
    const { p, d } = stack.pop();
    if (count > maxEntries) { truncated = true; break; }
    let entries;
    try { entries = readdirSync(p, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = join(p, e.name);
      try {
        if (e.isDirectory()) {
          if (d < maxDepth) stack.push({ p: full, d: d + 1 });
          else truncated = true;
        } else if (e.isFile()) {
          total += statSync(full).size;
          count++;
        }
      } catch { /* 权限不足的文件跳过 */ }
      if (count > maxEntries) { truncated = true; break; }
    }
  }
  return { size: total, count, truncated };
}

function fmt(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(0) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

// ---------- 1) 磁盘分区 ----------
function getDrives() {
  // 用 PowerShell 拿容量（比 Node 自己算准，且能拿到卷标和文件系统）
  const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out = @()
foreach ($d in Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3") {
  $out += [pscustomobject]@{
    letter = $d.DeviceID
    label  = $d.VolumeName
    fs     = $d.FileSystem
    total  = [int64]$d.Size
    free   = [int64]$d.FreeSpace
  }
}
$out | ConvertTo-Json -Compress
`;
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
    const arr = JSON.parse(raw);
    const list = Array.isArray(arr) ? arr : [arr];
    return list.map((d) => {
      const total = Number(d.total) || 0;
      const free = Number(d.free) || 0;
      const used = total - free;
      const pct = total > 0 ? (used / total) * 100 : 0;
      let level = 'ok';
      if (pct >= 93) level = 'critical';
      else if (pct >= 85) level = 'warn';
      return {
        letter: d.letter, label: d.label || '', fs: d.fs || '',
        total, free, used,
        pct: Math.round(pct * 10) / 10,
        level,
      };
    }).sort((a, b) => a.letter.localeCompare(b.letter));
  } catch (e) {
    return { error: e.message };
  }
}

// ---------- 2) 大户排行 ----------
/** 扫这些根下的「一级子目录」，各算大小 */
function getTopLarge(useCache = true) {
  if (useCache && !refresh && existsSync(CACHE_TOP)) {
    try {
      const c = JSON.parse(readFileSync(CACHE_TOP, 'utf8'));
      if (Date.now() - (c.at || 0) < CACHE_TTL) {
        return { ...c.data, fromCache: true, cachedAt: c.at };
      }
    } catch { /* 缓存坏了就重扫 */ }
  }

  const drives = getDrives();
  const roots = (Array.isArray(drives) ? drives : [])
    .filter((d) => d.letter && d.letter !== 'C:')   // C 盘慢且敏感，默认不扫
    .map((d) => d.letter + '\\');
  // 用户目录也扫一层（缓存/下载常在这）
  const home = process.env.USERPROFILE;
  if (home) roots.push(home + '\\');

  const rows = [];
  for (const r of roots) {
    if (!existsSync(r)) continue;
    let subs;
    try { subs = readdirSync(r, { withFileTypes: true }); } catch { continue; }
    for (const s of subs) {
      if (!s.isDirectory()) continue;
      if (s.name.startsWith('$') || s.name === 'System Volume Information') continue;
      const full = join(r, s.name);
      const { size, truncated } = dirSize(full);
      if (size <= 0) continue;
      rows.push({ path: full, name: s.name, root: r, size, truncated });
    }
  }
  rows.sort((a, b) => b.size - a.size);
  const top = rows.slice(0, 30);

  const data = { items: top, scannedAt: Date.now() };
  try {
    mkdirp(CACHE_DIR);
    writeFileSync(CACHE_TOP, JSON.stringify({ at: Date.now(), data }, null, 2), 'utf8');
  } catch { /* 缓存写失败不影响结果 */ }
  return { ...data, fromCache: false };
}

// ---------- 3) 可清理项 ----------
/** 只报「可以清」的候选，不删。每项给出路径、大小、风险说明 */
function getJunk() {
  const home = process.env.USERPROFILE || '';
  const local = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const temp = process.env.TEMP || join(local, 'Temp');

  const candidates = [
    { key: 'temp', name: '临时文件', path: temp, risk: 'safe', why: '系统/软件产生的临时文件，重启后大多可重建' },
    { key: 'npm-cache', name: 'npm 缓存', path: join(home, 'AppData', 'Roaming', 'npm-cache'), risk: 'safe', why: '删了下次装包会重新下载，只影响速度' },
    { key: 'npm-cache-d', name: 'npm 缓存（D盘）', path: 'D:\\npm-cache', risk: 'safe', why: '同上' },
    { key: 'electron-cache', name: 'Electron 下载缓存', path: join(local, 'electron'), risk: 'safe', why: '已装的 Electron 不受影响，只影响重装速度' },
    { key: 'chrome-cache', name: 'Chrome 缓存', path: join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'), risk: 'safe', why: '浏览器缓存，清后首次打开网站稍慢' },
    { key: 'edge-cache', name: 'Edge 缓存', path: join(local, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'), risk: 'safe', why: '同上' },
    { key: 'win-temp', name: 'Windows 临时目录', path: 'C:\\Windows\\Temp', risk: 'careful', why: '系统级临时文件，个别正在用的删不掉，正常' },
    { key: 'recycle', name: '回收站', path: 'C:\\$Recycle.Bin', risk: 'careful', why: '清空后无法恢复，清前自己确认' },
    { key: 'downloads', name: '下载文件夹', path: join(home, 'Downloads'), risk: 'manual', why: '里面可能有你要留的东西，只能你自己挑' },
  ];

  const out = [];
  for (const c of candidates) {
    if (!c.path || !existsSync(c.path)) continue;
    const { size, count, truncated } = dirSize(c.path, { maxDepth: 4, maxEntries: 20000 });
    if (size <= 0) continue;
    out.push({ ...c, size, count, truncated, sizeText: fmt(size) });
  }
  out.sort((a, b) => b.size - a.size);
  return { items: out, scannedAt: Date.now() };
}

// ---------- 输出 ----------
function printDrives(d) {
  if (d.error) { console.log('磁盘读取失败：' + d.error); return; }
  console.log('\n磁盘分区\n');
  console.log('  盘符   卷标            已用 / 总容量      使用率');
  console.log('  ' + '-'.repeat(56));
  for (const x of d) {
    const bar = '█'.repeat(Math.round(x.pct / 5)).padEnd(20, '·');
    const flag = x.level === 'critical' ? ' 🔴' : x.level === 'warn' ? ' 🟡' : '';
    console.log(`  ${x.letter.padEnd(6)} ${(x.label || '—').padEnd(15)} ${(fmt(x.used) + ' / ' + fmt(x.total)).padEnd(18)} ${bar} ${String(x.pct).padStart(5)}%${flag}`);
  }
}

function printTopLarge(t) {
  console.log(`\n磁盘大户排行${t.fromCache ? '（缓存，' + new Date(t.cachedAt).toLocaleString('zh-CN') + '）' : '（刚扫完）'}\n`);
  if (!t.items || t.items.length === 0) { console.log('  没有可显示的目录'); return; }
  t.items.forEach((x, i) => {
    console.log(`  ${String(i + 1).padStart(2)}. ${fmt(x.size).padStart(9)}  ${x.path}${x.truncated ? '  (扫描截断)' : ''}`);
  });
}

function printJunk(j) {
  console.log('\n可清理体检（只列清单，不删任何东西）\n');
  if (!j.items || j.items.length === 0) { console.log('  没找到可清理的项'); return; }
  const riskLabel = { safe: '✅ 安全', careful: '⚠️ 小心', manual: '👋 手动' };
  j.items.forEach((x, i) => {
    console.log(`  ${String(i + 1).padStart(2)}. ${riskLabel[x.risk] || x.risk}  ${x.sizeText.padStart(9)}  ${x.name}`);
    console.log(`      ${x.path}`);
    console.log(`      ${x.why}${x.truncated ? '（统计有截断，实际可能更大）' : ''}`);
    console.log('');
  });
  console.log('  ⚠️ 这个工具只做统计。要清理请自己动手，或让 AI 出方案后你点头。');
}

/**
 * 输出 JSON：同时写 stdout 和 DSH_JSON_OUT 指定的文件。
 * 服务端用「文件轮询」拿结果（Windows 上 spawn 的 stdout 管道会卡住）。
 */
function emitJson(obj) {
  const s = JSON.stringify(obj, null, 2);
  const f = process.env.DSH_JSON_OUT;
  if (f) {
    try { writeFileSync(f, s, 'utf8'); } catch { /* 写不了就只走 stdout */ }
  }
  console.log(s);
}

async function main() {
  if (cmd === 'drives') {
    const d = getDrives();
    if (asJson) emitJson(d); else printDrives(d);
    return;
  }
  if (cmd === 'toplarge') {
    const t = getTopLarge();
    if (asJson) emitJson(t); else printTopLarge(t);
    return;
  }
  if (cmd === 'junk') {
    const j = getJunk();
    if (asJson) emitJson(j); else printJunk(j);
    return;
  }
  if (cmd === 'all') {
    const d = getDrives();
    const j = getJunk();
    const t = getTopLarge();
    if (asJson) {
      emitJson({ drives: d, junk: j, toplarge: t });
    } else {
      printDrives(d); printJunk(j); printTopLarge(t);
    }
    return;
  }
  console.error('用法: node 磁盘体检.mjs <drives|toplarge|junk|all> [--json] [--refresh]');
  process.exit(2);
}

main();
