#!/usr/bin/env node
/**
 * 场景记忆.mjs —— 工作台"记忆体检"工具
 *
 * 解决一件事：铁律说"记忆在文件里，不写不许换会话"，但光靠自觉不靠谱。
 * 这个工具把规矩变成可执行的校验，跑一遍就知道哪里漏了。
 *
 * 用法：
 *   node 场景记忆.mjs check              # 体检全部场景
 *   node 场景记忆.mjs check data-model   # 只体检某一个
 *   node 场景记忆.mjs check --json       # 机器可读输出（给网页外壳调）
 *   node 场景记忆.mjs list               # 列出所有场景及其绑定会话
 *
 * 退出码：0 = 全部通过；1 = 有错误；2 = 用法错误
 *
 * 六类校验：
 *   [JSON]  场景.json 合法、必填字段齐全、面板布局不越界
 *   [SESS]  会话绑定三字段（sessionTitle / sessionId / pinTarget）齐全且不是占位符
 *   [MEM]   场景私有记忆.md 存在且含 §〇 交接
 *   [SIZE]  §〇 交接 ≤ 4 KB（超了就是没压缩，换会话必丢上下文）
 *   [SEC]   §〇 下 5 个小节齐全（上次交接 / 当前项目 / 私有记忆变更 / 下一步卡点 / 全貌）
 *   [PROJ]  项目记忆每份都要有 6 个固定字段
 *   [CARD]  身份卡.md 存在且含会话三字段表格
 *   [REAL]  sessionId 在 DSH 会话库里真实存在（查不到只警告，不算错误）
 */

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve, basename } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WORKBENCH_ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(WORKBENCH_ROOT, '02-场景');
const DSK_HOME = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');
const PROJCACHE_DIR = join(DSK_HOME, 'storages', 'session_projcache', 'sessions');

const MAX_HANDOFF_BYTES = 4096;
const REQUIRED_HANDOFF_SECTIONS = [
  ['上次交接', /^###\s*1\)\s*上次交接/m],
  ['当前项目', /^###\s*2\)\s*当前项目/m],
  ['私有记忆变更', /^###\s*3\)\s*私有记忆变更/m],
  ['下一步 / 卡点', /^###\s*4\)\s*下一步\s*\/\s*卡点/m],
  ['全貌', /^###\s*5\)\s*全貌/m],
];
const REQUIRED_PROJECT_FIELDS = ['状态', '一句话', '成果证据', '下一步', '坑', '已有档案'];
const PLACEHOLDER_HINTS = ['替换成你的真实', 'xxxx', 'TODO', '填你的真实', '<', 'example'];

/**
 * 已注册的面板类型。
 * 2026-11-04 加：type 写错时界面只显示一行灰字、不报错，最难查。
 * 这里跟 public/app.js + renderers-extra.js + renderer-neuron.js 里的
 * `renderers.xxx =` 保持一致；加新渲染器时记得同步这张表。
 */
const KNOWN_PANEL_TYPES = new Set([
  // app.js
  'view', 'files', 'harness', 'pr', 'text', 'url',
  // renderers-extra.js
  'pc-drives', 'pc-toplarge', 'pc-junk', 'pc-ledger',
  'review-doc', 'review-files', 'embed',
  // renderer-neuron.js
  'neuron',
  // renderer-dsh-full.js
  'dsh-full',
  // renderer-stack.js
  'stack',
  // renderer-roundtable.js
  'roundtable',
  // renderer-modelchart.js
  'modelchart',
  // renderer-bilidaily.js
  'bilidaily',
  // renderer-fish.js（2026-11-11 养鱼场景）
  'fishhealth',
  // renderer-ops.js（2026-11-13 工作台体检：快照/铁律/身份卡/回执/画像）
  'ops',
  // renderer-game.js（2026-12-02 微信小游戏：实时画面 + 虚拟鼠标）
  'game', 'game-notes',
]);

function readText(p) {
  try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}
function readJson(p) {
  const t = readText(p);
  if (t === null) return null;
  try { return JSON.parse(t); } catch { return null; }
}
function byteLen(s) { return Buffer.byteLength(s, 'utf8'); }
function isPlaceholder(v) {
  if (typeof v !== 'string' || !v.trim()) return true;
  return PLACEHOLDER_HINTS.some((h) => v.includes(h));
}

/** 从 §〇 标题到下一个同级 ## 之前的内容 */
function handoffSection(text) {
  const m = text.match(/^##\s*§〇[^\n]*$/m);
  if (!m) return null;
  const start = m.index;
  const rest = text.slice(start + m[0].length);
  const nextH2 = rest.search(/^##\s/m);
  return rest.slice(0, nextH2 >= 0 ? nextH2 : rest.length);
}

/** 读 DSH 会话库里的会话 id 集合（读不到就返回 null，跳过 REAL 校验） */
function knownSessionIds() {
  if (!existsSync(PROJCACHE_DIR)) return null;
  const ids = new Set();
  try {
    for (const f of readdirSync(PROJCACHE_DIR)) {
      if (/^session-.*\.json$/.test(f)) ids.add(f.replace(/\.json$/, ''));
    }
  } catch { return null; }
  // 磁盘上的会话目录也算数
  const sessRoot = join(DSK_HOME, 'sessions');
  if (existsSync(sessRoot)) {
    try {
      for (const ws of readdirSync(sessRoot)) {
        const d = join(sessRoot, ws);
        if (!statSync(d, { throwIfNoEntry: false })?.isDirectory()) continue;
        for (const s of readdirSync(d)) if (s.startsWith('session-')) ids.add(s);
      }
    } catch {}
  }
  return ids;
}

/** 体检单个场景，返回 {sceneId, checks:[{code,level,msg}]} */
export function checkScene(sceneDir, opts = {}) {
  const checks = [];
  const add = (code, level, msg) => checks.push({ code, level, msg });
  const dirName = basename(sceneDir);
  const cfgPath = join(sceneDir, '场景.json');
  const cfg = readJson(cfgPath);

  // ---- JSON ----
  if (!cfg) { add('JSON', 'error', `场景.json 不存在或不是合法 JSON：${cfgPath}`); return { sceneId: dirName, name: dirName, checks }; }
  const sceneId = cfg.id || dirName;
  for (const f of ['id', 'name', 'cols', 'panels']) {
    if (cfg[f] === undefined || cfg[f] === null || cfg[f] === '') add('JSON', 'error', `少了必填字段 ${f}`);
  }
  if (cfg.id && cfg.id !== dirName) add('JSON', 'warn', `场景.json 的 id（${cfg.id}）与目录名（${dirName}）不一致`);
  if (!Array.isArray(cfg.panels) || cfg.panels.length === 0) {
    add('JSON', 'error', 'panels 为空');
  } else {
    const cols = Number(cfg.cols) || 4;
    const ids = new Set();
    for (const p of cfg.panels) {
      if (!p.id) add('JSON', 'error', '有面板缺少 id');
      else if (ids.has(p.id)) add('JSON', 'error', `面板 id 重复：${p.id}`);
      else ids.add(p.id);
      if (!p.type) add('JSON', 'error', `面板 ${p.id || '?'} 缺少 type`);
      else if (!KNOWN_PANEL_TYPES.has(p.type)) {
        add('JSON', 'error', `面板 ${p.id || '?'} 的 type「${p.type}」没有对应渲染器`
          + '（界面只会显示一行灰字「未知面板类型」，不会报错）');
      }
      const c = Number(p.col) || 1, w = Number(p.w) || 1;
      if (c + w - 1 > cols) add('JSON', 'error', `面板 ${p.id || '?'} 横向越界（col ${c} + w ${w} > cols ${cols}）`);
      if (Number(p.row) < 1 || Number(p.col) < 1) add('JSON', 'warn', `面板 ${p.id || '?'} 的 col/row 应从 1 开始`);
    }
  }

  // ---- SESS ----
  const sess = cfg.session || {};
  for (const f of ['sessionTitle', 'sessionId', 'pinTarget']) {
    if (sess[f] === undefined) add('SESS', 'error', `顶层 session 缺少 ${f}`);
  }
  if (isPlaceholder(sess.sessionId)) add('SESS', 'error', `session.sessionId 还是占位符：「${sess.sessionId ?? ''}」`);
  if (Array.isArray(sess.pinTarget) && sess.pinTarget.length === 0) add('SESS', 'error', 'session.pinTarget 是空数组');
  for (const p of cfg.panels || []) {
    if (p.type !== 'harness') continue;
    for (const f of ['sessionTitle', 'sessionId']) {
      if (p[f] === undefined) add('SESS', 'warn', `harness 面板 ${p.id} 缺少 ${f}（它会退化成"嵌整个 DSH"，不钉会话）`);
      else if (f === 'sessionId' && isPlaceholder(p.sessionId)) add('SESS', 'error', `harness 面板 ${p.id} 的 sessionId 是占位符`);
    }
  }

  // ---- REAL ----
  // 2026-11-04 收紧：会话 id 查不到从 warn 改成 error。
  // 理由（反例验收发现的）：这是最致命的一种坏法 —— 面板指向一条已归档/已删除的会话，
  // 界面上表现为「AI 面板空白」，而体检却报"通过"，等于工具在骗人。
  // 若确实是刚落盘还没写进缓存，把 --no-real 传给 check 即可跳过这一项。
  const ids = opts.knownIds === undefined ? knownSessionIds() : opts.knownIds;
  if (!opts.skipReal && ids && sess.sessionId && !isPlaceholder(sess.sessionId) && !ids.has(sess.sessionId)) {
    add('REAL', 'error', `sessionId 在 DSH 会话库里查不到：${sess.sessionId}`
      + '（面板会白屏。确认会话还在；刚落盘的话可加 --no-real 跳过本项）');
  } else if (!opts.skipReal && ids && sess.sessionId && !isPlaceholder(sess.sessionId)) {
    add('REAL', 'ok', `sessionId 在会话库里存在`);
  }

  // ---- 记忆文件 ----
  const memDir = join(sceneDir, '记忆');
  const memPath = join(memDir, '场景私有记忆.md');
  const mem = readText(memPath);

  // [MEM]
  if (!mem) add('MEM', 'error', `缺少 记忆/场景私有记忆.md`);

  if (mem) {
    const handoff = handoffSection(mem);
    if (handoff === null) add('MEM', 'error', '场景私有记忆.md 里没有「## §〇 当前交接」段落');

    // [SIZE]
    if (handoff !== null) {
      const bytes = byteLen(handoff);
      if (bytes > MAX_HANDOFF_BYTES) {
        add('SIZE', 'error', `§〇 交接 ${bytes} B，超过 ${MAX_HANDOFF_BYTES} B（超 4KB 说明没压缩，换会话必丢上下文）`);
      } else {
        add('SIZE', 'ok', `§〇 交接 ${bytes} B / ${MAX_HANDOFF_BYTES} B`);
      }

      // [SEC]
      for (const [label, re] of REQUIRED_HANDOFF_SECTIONS) {
        if (!re.test(handoff)) add('SEC', 'error', `§〇 里缺少小节「${label}」`);
      }
    }
  }

  // [CARD]
  const card = readText(join(memDir, '身份卡.md'));
  if (!card) add('CARD', 'warn', '缺少 记忆/身份卡.md（AI 认领身份用，建议补）');
  else {
    for (const f of ['sessionTitle', 'sessionId', 'pinTarget']) {
      if (!card.includes(f)) add('CARD', 'warn', `身份卡.md 里没提到 ${f}`);
    }
  }

  // [PROJ]
  const projDir = join(memDir, '项目记忆');
  if (existsSync(projDir)) {
    const files = readdirSync(projDir).filter((f) => f.endsWith('.md'));
    if (files.length === 0) add('PROJ', 'warn', '项目记忆/ 目录是空的');
    for (const f of files) {
      const t = readText(join(projDir, f)) || '';
      const missing = REQUIRED_PROJECT_FIELDS.filter((k) => !new RegExp(`\\|\\s*\\**${k}\\**\\s*\\|`).test(t));
      if (missing.length) add('PROJ', 'error', `${f} 缺少固定字段：${missing.join('、')}`);
      else add('PROJ', 'ok', `${f} 六个字段齐全`);
    }
  } else {
    add('PROJ', 'warn', '没有 记忆/项目记忆/ 目录（可先不建）');
  }

  return { sceneId, name: cfg.name || sceneId, checks };
}

/** 体检所有场景 */
export function checkAll(opts = {}) {
  if (!existsSync(SCENE_DIR)) return { scenes: [], errors: 1, warnings: 0 };
  const dirs = readdirSync(SCENE_DIR)
    .map((n) => join(SCENE_DIR, n))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory() && existsSync(join(d, '场景.json')));
  const knownIds = knownSessionIds();
  const scenes = dirs.map((d) => checkScene(d, { ...opts, knownIds }));
  const errors = scenes.reduce((n, s) => n + s.checks.filter((c) => c.level === 'error').length, 0);
  const warnings = scenes.reduce((n, s) => n + s.checks.filter((c) => c.level === 'warn').length, 0);
  return { scenes, errors, warnings };
}

/** 列出场景与绑定会话 */
export function listScenes() {
  if (!existsSync(SCENE_DIR)) return [];
  return readdirSync(SCENE_DIR)
    .map((n) => join(SCENE_DIR, n, '场景.json'))
    .filter((p) => existsSync(p))
    .map((p) => {
      const c = readJson(p) || {};
      return {
        id: c.id, name: c.name,
        sessionTitle: c.session?.sessionTitle || '',
        sessionId: c.session?.sessionId || '',
        panels: (c.panels || []).length,
      };
    });
}

// ---------- CLI ----------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'check';
  const asJson = args.includes('--json');
  const skipReal = args.includes('--no-real');
  const target = args.find((a) => !a.startsWith('--') && a !== cmd);

  if (cmd === 'list') {
    const rows = listScenes();
    if (asJson) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
    if (rows.length === 0) { console.log('（还没有场景）'); process.exit(0); }
    console.log('场景'.padEnd(16) + '名称'.padEnd(12) + '面板'.padEnd(6) + '绑定会话');
    for (const r of rows) {
      console.log(String(r.id).padEnd(16) + String(r.name).padEnd(12) + String(r.panels).padEnd(6) + (r.sessionId || '（未绑定）'));
    }
    process.exit(0);
  }

  if (cmd === 'check') {
    let result;
    if (target) {
      const d = join(SCENE_DIR, target);
      if (!existsSync(d)) { console.error(`找不到场景：${target}`); process.exit(2); }
      const one = checkScene(d, { skipReal });
      result = {
        scenes: [one],
        errors: one.checks.filter((c) => c.level === 'error').length,
        warnings: one.checks.filter((c) => c.level === 'warn').length,
      };
    } else {
      result = checkAll({ skipReal });
    }

    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.errors > 0 ? 1 : 0);
    }

    if (result.scenes.length === 0) { console.log('（02-场景/ 下还没有任何场景）'); process.exit(0); }

    const icon = (lv) => (lv === 'error' ? '❌' : lv === 'warn' ? '⚠️ ' : '✅');
    for (const s of result.scenes) {
      const bad = s.checks.filter((c) => c.level !== 'ok').length;
      console.log(`\n=== ${s.sceneId}  ${bad === 0 ? '（全部通过）' : `（${bad} 项待处理）`}`);
      for (const c of s.checks) {
        if (c.level === 'ok' && !process.argv.includes('--verbose')) continue;
        console.log(`  ${icon(c.level)} [${c.code}] ${c.msg}`);
      }
    }
    console.log(`\n合计：${result.errors} 个错误，${result.warnings} 个警告。`);
    if (result.errors === 0) console.log('✅ 记忆体检通过：三字段齐全、§〇 未超 4KB、必填小节都在。');
    process.exit(result.errors > 0 ? 1 : 0);
  }

  console.error('用法: node 场景记忆.mjs <check|list> [场景id] [--json] [--verbose]');
  process.exit(2);
}
