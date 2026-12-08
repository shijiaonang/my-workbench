#!/usr/bin/env node
/**
 * 身份卡指纹.mjs —— 防人设漂移
 *
 * 为什么要它（2026-11-12，借鉴「淋雨家」视频的「身份卡 = 工具，定下来的」）：
 *   身份卡回答「我是谁、我管什么」。它被改了，AI 的行为就变了 ——
 *   可能是有意优化，也可能是误改/被别的场景带跑。
 *   光看文件看不出来「变没变」，所以给它算个指纹。
 *
 * 做法：
 *   ① 给每张身份卡算 sha256，存到 05-归档/身份指纹.json
 *   ② 再跑一次时对比：变了就报「漂移」，并给出变了多少字符
 *   ③ 确认是有意改的，就 `--accept` 更新基线
 *
 * 用法：
 *   node 04-运行时/身份卡指纹.mjs                检查所有场景（有漂移则退出码 1）
 *   node 04-运行时/身份卡指纹.mjs --accept       把当前状态存为新基线
 *   node 04-运行时/身份卡指纹.mjs --scene 养鱼   只检查一个
 *   node 04-运行时/身份卡指纹.mjs --json         机器可读
 *   node 04-运行时/身份卡指纹.mjs --diff 养鱼    显示某场景身份卡的具体差异
 */

import { existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const BASELINE = join(ROOT, '05-归档', '身份指纹.json');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const doAccept = argv.includes('--accept');
const sceneFilter = (() => { const i = argv.indexOf('--scene'); return i >= 0 ? argv[i + 1] : null; })();
const diffScene = (() => { const i = argv.indexOf('--diff'); return i >= 0 ? argv[i + 1] : null; })();

function readText(p) {
  try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}
function sha256(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
}

/** 列出有身份卡的场景 */
function listScenes() {
  if (!existsSync(SCENE_DIR)) return [];
  return readdirSync(SCENE_DIR)
    .filter((d) => {
      const p = join(SCENE_DIR, d);
      return statSync(p).isDirectory() && existsSync(join(p, '记忆', '身份卡.md'));
    })
    .filter((d) => !sceneFilter || d === sceneFilter);
}

function loadBaseline() {
  try { return JSON.parse(readFileSync(BASELINE, 'utf8')); } catch { return {}; }
}
function saveBaseline(obj) {
  mkdirSync(dirname(BASELINE), { recursive: true });
  writeFileSync(BASELINE, JSON.stringify(obj, null, 2), 'utf8');
}

/** 逐行比较，返回变化摘要 */
function lineDiff(oldTxt, newTxt) {
  const a = String(oldTxt || '').split(/\r?\n/);
  const b = String(newTxt || '').split(/\r?\n/);
  const aSet = new Set(a);
  const bSet = new Set(b);
  const removed = a.filter((x) => !bSet.has(x) && x.trim());
  const added = b.filter((x) => !aSet.has(x) && x.trim());
  return { removed, added, oldLen: a.length, newLen: b.length };
}

function main() {
  const scenes = listScenes();
  if (!scenes.length) {
    console.error(sceneFilter ? `✗ 找不到场景 ${sceneFilter} 的身份卡` : '✗ 没有任何身份卡');
    process.exit(2);
  }

  const base = loadBaseline();
  const now = {};

  // 纯展示差异模式
  if (diffScene) {
    const p = join(SCENE_DIR, diffScene, '记忆', '身份卡.md');
    const cur = readText(p);
    if (!cur) { console.error(`✗ 读不到 ${p}`); process.exit(2); }
    const b = base[diffScene];
    if (!b) { console.log(`${diffScene} 还没有基线，先跑一次 --accept。`); process.exit(0); }
    const d = lineDiff(b.text, cur);
    console.log(`${diffScene} 身份卡与基线（${b.at}）的差异：\n`);
    if (!d.removed.length && !d.added.length) { console.log('  完全一致。'); process.exit(0); }
    d.removed.forEach((l) => console.log('  - ' + l.slice(0, 100)));
    d.added.forEach((l) => console.log('  + ' + l.slice(0, 100)));
    console.log(`\n  行数 ${d.oldLen} → ${d.newLen}`);
    process.exit(0);
  }

  const rows = [];
  for (const s of scenes) {
    const p = join(SCENE_DIR, s, '记忆', '身份卡.md');
    const txt = readText(p) || '';
    const hash = sha256(txt);
    const chars = txt.replace(/\s/g, '').length;
    const lines = txt.split(/\r?\n/).length;

    const prev = base[s];
    let status = 'new';
    let detail = '首次记录';

    if (prev) {
      if (prev.hash === hash) {
        status = 'same';
        detail = '未变';
      } else {
        status = 'drift';
        const d = lineDiff(prev.text, txt);
        const grew = chars - (prev.chars || 0);
        detail = `指纹变了（${prev.hash} → ${hash}），字符 ${grew >= 0 ? '+' : ''}${grew}`;
        if (d.removed.length || d.added.length) {
          detail += `，-${d.removed.length} 行 / +${d.added.length} 行`;
        }
      }
    }

    now[s] = { hash, chars, lines, at: new Date().toISOString(), text: txt };
    rows.push({ scene: s, hash, chars, lines, status, detail });
  }

  const drift = rows.filter((r) => r.status === 'drift');

  // --accept：更新基线
  if (doAccept) {
    // 保留没被检查到的场景的旧基线
    const merged = { ...base };
    for (const [k, v] of Object.entries(now)) merged[k] = v;
    saveBaseline(merged);
    if (asJson) {
      emitJson({ ok: true, accepted: Object.keys(now).length });
    } else {
      console.log(`✓ 已把 ${Object.keys(now).length} 个场景的身份卡存为新基线`);
      if (drift.length) console.log(`  （覆盖了 ${drift.length} 处漂移）`);
      console.log(`  基线文件：${BASELINE}`);
    }
    process.exit(0);
  }

  // 首次运行（没有基线文件）→ 自动建基线
  if (!existsSync(BASELINE)) {
    saveBaseline(now);
    if (asJson) {
      emitJson({ ok: true, initialized: true, scenes: rows });
    } else {
      console.log('');
      console.log('  首次运行，已建立身份卡基线');
      console.log('  ' + '─'.repeat(52));
      rows.forEach((r) => console.log(`  ✓ [${r.scene}] ${r.hash}  ${r.chars} 字 / ${r.lines} 行`));
      console.log('');
      console.log(`  基线：${BASELINE}`);
      console.log('  以后身份卡被改会在这里报出来。');
      console.log('');
    }
    process.exit(0);
  }

  // 常规检查
  if (asJson) {
    emitJson({
      ok: drift.length === 0,
      total: rows.length,
      drifted: drift.length,
      rows,
    });
    process.exit(drift.length ? 1 : 0);
  }

  console.log('');
  console.log('  身份卡指纹检查');
  console.log('  ' + '─'.repeat(52));
  for (const r of rows) {
    const mark = r.status === 'same' ? '✓' : (r.status === 'new' ? '+' : '!');
    console.log(`  ${mark} [${r.scene}] ${r.hash}  ${r.chars} 字  ${r.detail}`);
  }
  console.log('  ' + '─'.repeat(52));

  if (drift.length === 0) {
    console.log(`  ✅ 全部稳定（${rows.length} 张身份卡）`);
  } else {
    console.log(`  ⚠️ ${drift.length} 张身份卡发生漂移：${drift.map((r) => r.scene).join('、')}`);
    console.log('');
    console.log('  想看清楚改了什么：node 04-运行时/身份卡指纹.mjs --diff <场景>');
    console.log('  确认是有意改的：node 04-运行时/身份卡指纹.mjs --accept');
  }
  console.log('');

  process.exit(drift.length ? 1 : 0);
}

main();

