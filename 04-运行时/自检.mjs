#!/usr/bin/env node
/**
 * 自检.mjs —— 工作台启动前的全身体检
 *
 * 参考项目第 5 步「装自检（这一步别省）」：
 *   入口哨兵 / 会话自检 / 面板重载 / 日志看门。
 *   判据：**故意改坏一处，自检必须报出来。报不出来 = 你装的是装饰品。**
 *
 * 检查项：
 *   [NODE]   Node 版本 ≥ 24.9
 *   [ENGINE] DSH 引擎在跑（端口可达），且自签 cookie 能访问
 *   [SHELL]  Electron 外壳文件齐全（main.js / preload.js / electron.exe）
 *   [SCENE]  每个 场景.json 合法、必填字段齐、面板 type 已注册、坐标不越界
 *   [RENDER] 注册过的面板类型在前端文件里真的有对应实现
 *   [SESS]   会话三字段齐全 + 三处一致（场景.json / 身份卡 / 总索引）
 *   [MEM]    §〇 交接存在、≤4KB、5 个小节齐全
 *   [LOG]    shell.log 里没有 FATAL / 启动失败
 *
 * 用法：
 *   node 04-运行时/自检.mjs              # 全量，人读
 *   node 04-运行时/自检.mjs --json       # 机器可读（给 /api/selftest 用）
 *   node 04-运行时/自检.mjs --only scene # 只跑某一类
 *
 * 退出码：0 = 全绿；1 = 有错误；2 = 用法错误
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SHELL_DIR = join(ROOT, '外壳');
const WEB_DIR = join(ROOT, '07-网页外壳');
const PUBLIC_DIR = join(WEB_DIR, 'public');
const SCENE_DIR = join(ROOT, '02-场景');
const IDX_FILE = join(ROOT, '01-共享层', '总索引.md');
const LOG_FILE = join(SHELL_DIR, 'data', 'shell.log');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const only = (() => { const i = argv.indexOf('--only'); return i >= 0 && argv[i + 1] ? argv[i + 1] : ''; })();

// 面板类型 → 实现所在文件（自检会真的去 grep 一遍）
// 与 场景记忆.mjs 的 KNOWN_PANEL_TYPES 保持一致；加新渲染器记得同步两张表。
const PANEL_IMPL = {
  'view': 'app.js', 'files': 'app.js', 'harness': 'app.js',
  'pr': 'app.js', 'text': 'app.js', 'url': 'app.js',
  'pc-drives': 'renderers-extra.js', 'pc-toplarge': 'renderers-extra.js',
  'pc-junk': 'renderers-extra.js', 'pc-ledger': 'renderers-extra.js',
  'review-doc': 'renderers-extra.js', 'review-files': 'renderers-extra.js',
  'embed': 'renderers-extra.js',
  'neuron': 'renderer-neuron.js',
  'dsh-full': 'renderer-dsh-full.js',
  'stack': 'renderer-stack.js',
  'roundtable': 'renderer-roundtable.js',
  'modelchart': 'renderer-modelchart.js',
  'bilidaily': 'renderer-bilidaily.js',
  'fishhealth': 'renderer-fish.js',
  'ops': 'renderer-ops.js',
  'code': 'renderer-code.js',
};

const result = { checks: [], errors: 0, warns: 0, at: new Date().toISOString() };
function add(code, level, msg, detail) {
  result.checks.push({ code, level, msg, ...(detail ? { detail } : {}) });
  if (level === 'error') result.errors++;
  else if (level === 'warn') result.warns++;
}
const ok = (code, msg) => add(code, 'ok', msg);
const bad = (code, msg, detail) => add(code, 'error', msg, detail);
const warn = (code, msg, detail) => add(code, 'warn', msg, detail);

function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } }
function readJson(p) { const t = readText(p); if (!t) return null; try { return JSON.parse(t); } catch { return null; } }
function should(group) { return !only || only === group; }

// ---------- [NODE] ----------
function checkNode() {
  if (!should('node')) return;
  const v = process.versions.node || '';
  const major = Number(v.split('.')[0]);
  if (major >= 25 || (major === 24 && Number(v.split('.')[1]) >= 9) || major > 24) {
    ok('NODE', `Node ${v} ≥ 24.9`);
  } else {
    bad('NODE', `Node ${v} 太低，引擎要求 ≥24.9`);
  }
}

// ---------- [SHELL] ----------
function checkShell() {
  if (!should('shell')) return;
  const need = [
    ['main.js', join(SHELL_DIR, 'main.js')],
    ['preload.js', join(SHELL_DIR, 'preload.js')],
    ['package.json', join(SHELL_DIR, 'package.json')],
    ['electron.exe', join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')],
    ['server.mjs', join(WEB_DIR, 'server.mjs')],
    ['dsh-proxy.mjs', join(WEB_DIR, 'dsh-proxy.mjs')],
    ['index.html', join(PUBLIC_DIR, 'index.html')],
    ['app.js', join(PUBLIC_DIR, 'app.js')],
  ];
  const missing = need.filter(([, p]) => !existsSync(p)).map(([n]) => n);
  if (missing.length) bad('SHELL', `外壳缺文件：${missing.join('、')}`);
  else ok('SHELL', `外壳文件齐全（${need.length} 项）`);

  // 前端脚本引用的文件都要在
  const html = readText(join(PUBLIC_DIR, 'index.html')) || '';
  // 去掉 ?v=N 这类缓存查询串，只留真实文件名（否则 existsSync 永远找不到）
  const refs = [...html.matchAll(/<script src="\/([^"]+)"/g)]
    .map((m) => m[1].split('?')[0]);
  const badRefs = refs.filter((r) => !existsSync(join(PUBLIC_DIR, r)));
  if (badRefs.length) bad('SHELL', `index.html 引用了不存在的脚本：${badRefs.join('、')}`);
  else ok('SHELL', `index.html 引用的 ${refs.length} 个脚本都在`);

  // 每个脚本都得能通过 node --check
  const { spawnSync } = requireShim();
  for (const r of refs) {
    const c = spawnSync(process.execPath, ['--check', join(PUBLIC_DIR, r)], { encoding: 'utf8', timeout: 15000 });
    if (c.status !== 0) bad('SYNTAX', `${r} 语法错误：${String(c.stderr || '').trim().slice(0, 200)}`);
  }
  if (!refs.some((r) => {
    const c = spawnSync(process.execPath, ['--check', join(PUBLIC_DIR, r)], { encoding: 'utf8', timeout: 15000 });
    return c.status !== 0;
  })) ok('SYNTAX', `${refs.length} 个前端脚本语法都通过`);
}

// 用动态 import 拿 child_process（保持 ESM 风格）
function requireShim() {
  // eslint-disable-next-line no-undef
  return { spawnSync: globalThis.__spawnSync };
}

// ---------- [RENDER] ----------
function checkRenderers() {
  if (!should('render')) return;
  const cache = {};
  for (const [type, file] of Object.entries(PANEL_IMPL)) {
    if (!cache[file]) cache[file] = readText(join(PUBLIC_DIR, file)) || '';
    const src = cache[file];
    // 形如 renderers.view = / renderers['pc-drives'] = / renderers.neuron =
    const re1 = new RegExp(`renderers\\.${type.replace(/-/g, '\\-')}\\s*=`);
    const re2 = new RegExp(`renderers\\[['"]${type}['"]\\]\\s*=`);
    if (!re1.test(src) && !re2.test(src)) {
      bad('RENDER', `面板类型「${type}」声明在 ${file}，但找不到实现`);
    }
  }
  ok('RENDER', `${Object.keys(PANEL_IMPL).length} 种面板类型都有实现`);
}

// ---------- [SCENE] / [SESS] / [MEM] ----------
const HANDOFF_RE = /^##\s*§〇[^\n]*$/m;
const SECTIONS = [
  /^###\s*1\)\s*上次交接/m,
  /^###\s*2\)\s*当前项目/m,
  /^###\s*3\)\s*私有记忆变更/m,
  /^###\s*4\)\s*下一步\s*\/\s*卡点/m,
  /^###\s*5\)\s*全貌/m,
];

function checkScenes() {
  if (!should('scene') && !should('sess') && !should('mem')) return;
  const dirs = readdirSync(SCENE_DIR)
    .map((d) => join(SCENE_DIR, d))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory() && existsSync(join(d, '场景.json')));

  if (dirs.length === 0) { bad('SCENE', '02-场景/ 下没有任何场景'); return; }

  const idxText = readText(IDX_FILE) || '';
  let sceneBad = 0, sessBad = 0, memBad = 0;

  for (const dir of dirs) {
    const name = basename(dir);
    const cfg = readJson(join(dir, '场景.json'));
    if (!cfg) { bad('SCENE', `${name}/场景.json 不是合法 JSON`); sceneBad++; continue; }

    if (should('scene')) {
      for (const f of ['id', 'name', 'cols', 'panels']) {
        if (cfg[f] === undefined || cfg[f] === null || cfg[f] === '') {
          bad('SCENE', `${name} 少了必填字段 ${f}`); sceneBad++;
        }
      }
      if (cfg.id !== name) { bad('SCENE', `${name} 的 id 与目录名不一致（${cfg.id}）`); sceneBad++; }
      const cols = Number(cfg.cols) || 4;
      const ids = new Set();
      for (const p of cfg.panels || []) {
        if (!p.id || ids.has(p.id)) { bad('SCENE', `${name} 面板 id 缺失或重复：${p.id}`); sceneBad++; }
        ids.add(p.id);
        if (!p.type) { bad('SCENE', `${name} 面板 ${p.id} 缺 type`); sceneBad++; }
        else if (!PANEL_IMPL[p.type]) {
          bad('SCENE', `${name} 面板 ${p.id} 的 type「${p.type}」没注册`); sceneBad++;
        }
        const c = Number(p.col) || 1, w = Number(p.w) || 1;
        if (c + w - 1 > cols) { bad('SCENE', `${name} 面板 ${p.id} 横向越界（col ${c}+w ${w}>cols ${cols}）`); sceneBad++; }
      }
    }

    if (should('sess')) {
      const sid = cfg.session?.sessionId || '';
      if (!/^session-[0-9a-f-]{20,}$/i.test(sid)) {
        bad('SESS', `${name} 的 sessionId 无效或还是占位符`); sessBad++;
      } else {
        // 三处一致：场景.json / 身份卡 / 总索引
        const card = readText(join(dir, '记忆', '身份卡.md')) || '';
        if (!card.includes(sid)) { bad('SESS', `${name} 身份卡里的 sessionId 与场景.json 不一致`); sessBad++; }
        const line = idxText.split('\n').find((l) => l.includes('`' + cfg.id + '`'));
        if (!line || !line.includes(sid)) { bad('SESS', `${name} 在总索引里没有对应会话 id`); sessBad++; }
        for (const p of cfg.panels || []) {
          if (p.sessionId && p.sessionId !== sid) { bad('SESS', `${name} 面板 ${p.id} 的 sessionId 与顶层不一致`); sessBad++; }
        }
      }
    }

    if (should('mem')) {
      const mem = readText(join(dir, '记忆', '场景私有记忆.md'));
      if (!mem) { bad('MEM', `${name} 缺 记忆/场景私有记忆.md`); memBad++; }
      else {
        const m = mem.match(HANDOFF_RE);
        if (!m) { bad('MEM', `${name} 里没有「## §〇 当前交接」`); memBad++; }
        else {
          const rest = mem.slice(m.index + m[0].length);
          const next = rest.search(/^##\s/m);
          const section = next >= 0 ? rest.slice(0, next) : rest;
          const bytes = Buffer.byteLength(section, 'utf8');
          if (bytes > 4096) { bad('MEM', `${name} §〇 交接 ${bytes} B > 4KB`); memBad++; }
          const miss = SECTIONS.filter((re) => !re.test(section)).length;
          if (miss) { bad('MEM', `${name} §〇 缺 ${miss} 个固定小节`); memBad++; }
        }
      }
    }
  }

  if (should('scene') && sceneBad === 0) ok('SCENE', `${dirs.length} 个场景配置全通过`);
  if (should('sess') && sessBad === 0) ok('SESS', `${dirs.length} 个场景三处会话 id 全一致`);
  if (should('mem') && memBad === 0) ok('MEM', `${dirs.length} 个场景 §〇 交接全通过`);
}

// ---------- [LOG] ----------
function checkLog() {
  if (!should('log')) return;
  if (!existsSync(LOG_FILE)) { warn('LOG', '还没有 shell.log（首次启动）'); return; }
  const t = readText(LOG_FILE) || '';
  const fatals = t.split('\n').filter((l) => /\[FATAL\]|启动失败|Engine failed/i.test(l));
  if (fatals.length) bad('LOG', `shell.log 里有 ${fatals.length} 条致命记录`, fatals.slice(-3));
  else ok('LOG', 'shell.log 没有 FATAL / 启动失败');

  // 乱码检测：UTF-8 中文被按 GBK 解会出现大量「鎴」「鍙」这类字
  const mojibake = (t.match(/[鎴鍙鏄鐨勪綔鍙]/g) || []).length;
  if (mojibake > 20) warn('LOG', `shell.log 疑似还有 ${mojibake} 处乱码字符（历史日志，新日志已按 UTF-8 写）`);
  else ok('LOG', '中文日志编码正常');
}

// ---------- [ENGINE] ----------
async function checkEngine() {
  if (!should('engine')) return;
  const BASE = process.env.DSH_GUI_BASE || 'http://127.0.0.1:3080';

  // 1) 裸探：连 401 都没有 = 进程不在（连接拒绝/超时）
  let plain;
  try {
    plain = await fetch(BASE + '/', { signal: AbortSignal.timeout(4000) });
  } catch (e) {
    // 引擎没在跑不算致命：工作台自己的服务仍能起，只是 AI 面板连不上
    warn('ENGINE', `DSH 引擎暂时不可达（${e.message}）— AI 面板会提示，工作台本体仍可用`);
    return;
  }

  // 2) 带自签 cookie 探：能 200 说明「引擎在跑 + 密钥有效 + 反代可用」三件事一次验证
  try {
    const { readBrowserSecret, mintCookie } = await import('../07-网页外壳/dsh-proxy.mjs');
    const s = readBrowserSecret();
    if (!s.ok) {
      warn('ENGINE', `引擎在跑（HTTP ${plain.status}），但读不到浏览器密钥：${s.error} — AI 面板可能连不上`);
      return;
    }
    const ck = mintCookie(s.secret, new URL(BASE).host);
    const r = await fetch(BASE + '/', {
      headers: { cookie: `${ck.name}=${ck.value}` },
      signal: AbortSignal.timeout(4000),
    });
    if (r.ok) ok('ENGINE', `DSH 引擎可达且自签 cookie 有效（${BASE}）`);
    else bad('ENGINE', `引擎在跑（HTTP ${plain.status}），但自签 cookie 被拒（HTTP ${r.status}）— 检查 DSH_HOME 与引擎是否同一套`);
  } catch (e) {
    warn('ENGINE', `引擎在跑（HTTP ${plain.status}），但密钥验证没完成：${e.message}`);
  }
}

async function main() {
  checkNode();
  checkShell();
  checkRenderers();
  checkScenes();
  checkLog();
  await checkEngine();

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const ICON = { ok: '✅', warn: '⚠️ ', error: '❌' };
    for (const c of result.checks) {
      if (c.level === 'ok' && !argv.includes('--verbose')) continue;
      console.log(`  ${ICON[c.level]} [${c.code}] ${c.msg}`);
      if (c.detail) c.detail.forEach((d) => console.log(`        ${String(d).slice(0, 160)}`));
    }
    const oks = result.checks.filter((c) => c.level === 'ok').length;
    console.log(`\n合计：${result.errors} 个错误，${result.warns} 个警告，${oks} 项通过。`);
    if (result.errors === 0) console.log('✅ 自检通过：配置 / 渲染器 / 会话 / 记忆 / 日志 全绿。');
  }
  process.exit(result.errors > 0 ? 1 : 0);
}

// ESM 里没有 require，这里用 createRequire 风格的等价物：直接 import child_process
import { createRequire } from 'node:module';
const require2 = createRequire(import.meta.url);
globalThis.__spawnSync = require2('node:child_process').spawnSync;

main().catch((e) => { console.error('自检脚本自身出错：', e.stack || e.message); process.exit(1); });
