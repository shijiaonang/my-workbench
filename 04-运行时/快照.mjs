#!/usr/bin/env node
/**
 * 快照.mjs —— 工作台快照与回滚
 *
 * 为什么要它（2026-11-12，借鉴「淋雨家」视频的「回滚快照」）：
 *   改代码改坏的时候，用户只能等我一轮轮试。有了快照，一条命令就能回到
 *   改之前的样子，不用求人。
 *
 * 快照存什么：
 *   只有"改坏了会打不开工作台"的部分 —— 网页外壳的 js/css/html + 所有场景配置。
 *   不存 04-运行时（工具脚本坏了不影响打开），不存记忆（那是用户资产，不该回滚）。
 *
 * 用法：
 *   node 04-运行时/快照.mjs save [备注]     存一份快照
 *   node 04-运行时/快照.mjs list            列出所有快照
 *   node 04-运行时/快照.mjs rollback <序号>  回滚到指定快照
 *   node 04-运行时/快照.mjs diff <序号>      看快照与当前的差异（只列文件名）
 *   node 04-运行时/快照.mjs clean           只留最近 20 份
 *
 * 存放：05-归档/快照/<时间戳>/
 */

import {
  existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync,
  copyFileSync, rmSync, statSync,
} from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SNAP_ROOT = join(ROOT, '05-归档', '快照');

/** 要纳入快照的路径（相对工作台根） */
const INCLUDE = [
  '07-网页外壳/public',
  '07-网页外壳/*.mjs',
  '02-场景',            // 所有场景配置与记忆结构（不含大文件）
  '外壳/main.js',
  '外壳/preload.js',
  '00-宪法',
];

/** 排除（体积大 / 不该回滚 / 可重建） */
const EXCLUDE_DIRS = new Set([
  'node_modules', '.git', '__pycache__', '.venv',
  '记忆',              // 用户资产，不回滚（重要！）
  '圆桌讨论',          // 讨论记录，不回滚
  '快照',              // 自身
]);

const EXCLUDE_FILES = /\.(log|tmp|pyc|zip|7z|rar|tgz|gz)$/i;

const MAX_SNAPSHOTS = 20;

// ---------- 工具 ----------
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 递归收集要备份的文件（绝对路径） */
function collectFiles() {
  const out = [];

  function walk(abs, rel) {
    let st;
    try { st = statSync(abs); } catch { return; }

    if (st.isFile()) {
      if (EXCLUDE_FILES.test(abs)) return;
      out.push({ abs, rel });
      return;
    }
    if (!st.isDirectory()) return;

    const base = abs.split(/[\\/]/).pop();
    if (EXCLUDE_DIRS.has(base)) return;

    let entries;
    try { entries = readdirSync(abs); } catch { return; }
    for (const e of entries) walk(join(abs, e), rel + '/' + e);
  }

  for (const pat of INCLUDE) {
    // 支持 "xxx/*.mjs" 这种一层通配
    if (pat.includes('*')) {
      const [dirPart, filePat] = pat.split('/');
      const dirAbs = join(ROOT, dirPart);
      if (!existsSync(dirAbs)) continue;
      const re = new RegExp('^' + filePat.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
      for (const e of readdirSync(dirAbs)) {
        const abs = join(dirAbs, e);
        if (!statSync(abs).isFile()) continue;
        if (!re.test(e)) continue;
        if (EXCLUDE_FILES.test(e)) continue;
        out.push({ abs, rel: dirPart + '/' + e });
      }
      continue;
    }

    const abs = join(ROOT, pat);
    if (existsSync(abs)) walk(abs, pat);
  }

  return out;
}

function listSnapshots() {
  if (!existsSync(SNAP_ROOT)) return [];
  return readdirSync(SNAP_ROOT)
    .filter((d) => /^\d{8}-\d{6}/.test(d))
    .sort()
    .map((d) => {
      const dir = join(SNAP_ROOT, d);
      let meta = null;
      try { meta = JSON.parse(readFileSync(join(dir, '_meta.json'), 'utf8')); } catch { /* 忽略 */ }
      return { name: d, dir, meta };
    });
}

/** 拷贝单个文件（自动建目录） */
function copyTo(src, dst) {
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

// ---------- 命令 ----------
function cmdSave(note) {
  const files = collectFiles();
  if (!files.length) {
    console.log('✗ 没收集到任何文件，检查 INCLUDE 配置');
    return 1;
  }

  const name = stamp() + (note ? '-' + note.replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 20) : '');
  const dir = join(SNAP_ROOT, name);
  mkdirSync(dir, { recursive: true });

  let bytes = 0;
  for (const f of files) {
    const dst = join(dir, f.rel);
    try {
      copyTo(f.abs, dst);
      bytes += statSync(f.abs).size;
    } catch (e) {
      console.log(`  ⚠ 跳过 ${f.rel}: ${e.message}`);
    }
  }

  const meta = {
    name,
    at: new Date().toISOString(),
    note: note || '',
    files: files.length,
    bytes,
    root: ROOT,
  };
  writeFileSync(join(dir, '_meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  // 自动清理超量
  const all = listSnapshots();
  if (all.length > MAX_SNAPSHOTS) {
    for (const old of all.slice(0, all.length - MAX_SNAPSHOTS)) {
      try { rmSync(old.dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
      console.log(`  清理旧快照 ${old.name}`);
    }
  }

  console.log(`✓ 快照已存：${name}`);
  console.log(`  ${files.length} 个文件，${(bytes / 1024).toFixed(1)} KB`);
  console.log(`  位置：${dir}`);
  return 0;
}

function cmdList(asJson) {
  const all = listSnapshots();

  // 机器可读模式（工作台面板 / AI 调用时用）
  if (asJson) {
    emitJson({
      ok: true,
      total: all.length,
      max: MAX_SNAPSHOTS,
      snapshots: all.map((s, i) => ({
        index: i + 1,
        name: s.name,
        at: s.meta?.at || null,
        files: s.meta?.files || null,
        bytes: s.meta?.bytes || null,
        note: s.meta?.note || '',
      })),
    });
    return 0;
  }

  if (!all.length) {
    console.log('还没有快照。跑 `node 04-运行时/快照.mjs save` 存一份。');
    return 0;
  }
  console.log(`共 ${all.length} 份快照（最多保留 ${MAX_SNAPSHOTS} 份）：\n`);
  all.forEach((s, i) => {
    const m = s.meta || {};
    const size = m.bytes ? `${(m.bytes / 1024).toFixed(0)} KB` : '?';
    console.log(`  [${i + 1}] ${s.name}`);
    console.log(`      ${m.at || '?'}  ${m.files || '?'} 个文件  ${size}${m.note ? '  备注: ' + m.note : ''}`);
  });
  console.log('');
  console.log('回滚：node 04-运行时/快照.mjs rollback <序号>');
  return 0;
}

function cmdRollback(idxStr, { force = false } = {}) {
  const all = listSnapshots();
  const n = Number(idxStr);
  if (!n || n < 1 || n > all.length) {
    console.log(`✗ 序号不对。可选 1~${all.length}（用 list 看）`);
    return 1;
  }
  const snap = all[n - 1];

  // 回滚前先自动存一份「回滚前」的快照，万一回滚错了还能回来
  console.log('先存一份当前状态的快照（防回滚错）…');
  cmdSave('回滚前自动');

  const dir = snap.dir;
  let restored = 0;
  let missing = 0;

  function walkRestore(abs, rel) {
    let st;
    try { st = statSync(abs); } catch { return; }
    if (st.isFile()) {
      if (rel.endsWith('_meta.json')) return;
      const dstAbs = join(ROOT, rel);
      try {
        copyTo(abs, dstAbs);
        restored += 1;
      } catch (e) {
        console.log(`  ⚠ 恢复失败 ${rel}: ${e.message}`);
      }
      return;
    }
    if (!st.isDirectory()) return;
    for (const e of readdirSync(abs)) walkRestore(join(abs, e), rel + '/' + e);
  }

  for (const e of readdirSync(dir)) {
    if (e === '_meta.json') continue;
    walkRestore(join(dir, e), e);
  }

  console.log('');
  console.log(`✓ 已回滚到快照 [${n}] ${snap.name}`);
  console.log(`  恢复 ${restored} 个文件`);
  console.log('');
  console.log('⚠️ 需要刷新工作台生效：Ctrl+Shift+R');
  console.log('   如果连界面都打不开，重启工作台（关掉窗口重开）。');
  return 0;
}

function cmdDiff(idxStr) {
  const all = listSnapshots();
  const n = Number(idxStr);
  if (!n || n < 1 || n > all.length) {
    console.log(`✗ 序号不对。可选 1~${all.length}`);
    return 1;
  }
  const snap = all[n - 1];

  const diffs = [];
  function walk(abs, rel) {
    let st;
    try { st = statSync(abs); } catch { return; }
    if (st.isFile()) {
      if (rel.endsWith('_meta.json')) return;
      const curAbs = join(ROOT, rel);
      if (!existsSync(curAbs)) { diffs.push('已删除  ' + rel); return; }
      try {
        const a = readFileSync(abs);
        const b = readFileSync(curAbs);
        if (!a.equals(b)) diffs.push('已改动  ' + rel);
      } catch { /* 忽略 */ }
      return;
    }
    if (!st.isDirectory()) return;
    for (const e of readdirSync(abs)) walk(join(abs, e), rel + '/' + e);
  }
  walk(snap.dir, '');

  console.log(`快照 [${n}] ${snap.name} 与当前对比：\n`);
  if (!diffs.length) { console.log('  完全一致，没改动。'); return 0; }
  diffs.forEach((d) => console.log('  ' + d));
  console.log('');
  console.log(`共 ${diffs.length} 处差异。回滚：node 04-运行时/快照.mjs rollback ${n}`);
  return 0;
}

function cmdClean() {
  const all = listSnapshots();
  if (all.length <= MAX_SNAPSHOTS) {
    console.log(`只有 ${all.length} 份，不用清理。`);
    return 0;
  }
  for (const old of all.slice(0, all.length - MAX_SNAPSHOTS)) {
    try { rmSync(old.dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
    console.log('清理 ' + old.name);
  }
  return 0;
}

// ---------- 分发 ----------
const argv = process.argv.slice(2);
const cmd = argv[0] || 'list';
const asJson = argv.includes('--json');

let code = 0;
if (cmd === 'save') {
  code = cmdSave(argv.slice(1).join(' '));
} else if (cmd === 'list') {
  code = cmdList(asJson);
} else if (cmd === 'rollback') {
  code = cmdRollback(argv[1]);
} else if (cmd === 'diff') {
  code = cmdDiff(argv[1]);
} else if (cmd === 'clean') {
  code = cmdClean();
} else {
  console.log(`用法：
  node 04-运行时/快照.mjs save [备注]      存一份快照
  node 04-运行时/快照.mjs list             列出所有快照
  node 04-运行时/快照.mjs rollback <序号>  回滚
  node 04-运行时/快照.mjs diff <序号>      看差异
  node 04-运行时/快照.mjs clean            清理旧快照`);
  code = 2;
}
process.exit(code);

