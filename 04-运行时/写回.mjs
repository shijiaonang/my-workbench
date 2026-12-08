#!/usr/bin/env node
/**
 * 写回.mjs —— 把「今天干到哪」变成可执行的收工动作
 *
 * 参考项目总纲里的一句话：每天收工前做三件事（10 分钟）
 *   1) 进度写回 §〇（覆盖，不是追加）
 *   2) 新踩的坑 → 场景记忆的「坑」清单（一行一条：症状 / 根因 / 怎么修）
 *   3) 新流程 → 写进技能
 *
 * 光靠自觉不靠谱，所以做成工具。
 *
 * 用法：
 *   node 04-运行时/写回.mjs --scene command --handoff "今天把神经元图修好了" --next "接记忆地图 v2"
 *   node 04-运行时/写回.mjs --scene bilibili --pit "B站登录态丢了|partition 被重建|别改面板 id"
 *   node 04-运行时/写回.mjs --scene command --handoff "..." --pit "..." --dry
 *
 * 行为：
 *   · --handoff / --next 会**覆盖** §〇 的「上次交接」/「下一步 / 卡点」，并自动归档旧版
 *   · --pit 追加到「## 踩过的坑」一节（没有就自动建）
 *   · 写完自动跑一次体检，不过就报出来
 *
 * 退出码：0 = 成功；1 = 失败；2 = 用法错误
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const ARCHIVE_DIR = join(ROOT, '05-归档');

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const dry = argv.includes('--dry');

function die(s) { console.error('✗ ' + s); process.exit(1); }
function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } }

function findScene(id) {
  if (!id) return null;
  for (const d of readdirSync(SCENE_DIR)) {
    const dir = join(SCENE_DIR, d);
    const f = join(dir, '场景.json');
    if (!existsSync(f)) continue;
    try {
      const cfg = JSON.parse(readFileSync(f, 'utf8'));
      if (cfg && (cfg.id === id || d === id)) return { dirName: d, dir, cfg };
    } catch { /* skip */ }
  }
  return null;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 归档当前记忆文件旧版（只进不改） */
function archiveOld(scene, memPath, text) {
  mkdirSync(ARCHIVE_DIR, { recursive: true });
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const tag = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const name = `${scene.cfg.id}-场景私有记忆-${tag}.md`;
  const file = join(ARCHIVE_DIR, name);
  writeFileSync(file, `# 归档 · ${scene.cfg.id} · ${tag}\n\n> 写回前的旧版。只进不改，可恢复。\n\n${text}\n`, 'utf8');
  return name;
}

/** 替换 §〇 里某个 `### N) 标题` 下的正文（保留标题行） */
function replaceSection(mem, sectionRe, content) {
  const lines = mem.split('\n');
  const startIdx = lines.findIndex((l) => sectionRe.test(l));
  if (startIdx < 0) return { text: mem, ok: false };

  // 找到下一个 ### 或 ## 标题
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^#{2,3}\s/.test(lines[i])) { endIdx = i; break; }
  }

  const before = lines.slice(0, startIdx + 1);
  const after = lines.slice(endIdx);
  // content 可以是字符串或字符串数组；每行单独成项，绝不合并
  const items = Array.isArray(content) ? content : String(content).split('\n');
  const body = items
    .filter((l) => String(l).trim())
    .map((l) => {
      const t = String(l).trim();
      return (t.startsWith('- ') || t.startsWith('|')) ? t : '- ' + t;
    });
  return { text: [...before, ...body, '', ...after].join('\n'), ok: true };
}

/** 追加一条坑到「## 踩过的坑」 */
function appendPit(mem, pitText) {
  const parts = String(pitText).split('|').map((s) => s.trim());
  const [symptom, cause, fix] = [parts[0] || '（未填）', parts[1] || '（未填）', parts[2] || '（未填）'];
  const line = `- [${stamp()}] **${symptom}** · 根因：${cause} · 怎么修：${fix}`;

  const headerRe = /^##\s*踩过的坑\s*$/m;
  if (headerRe.test(mem)) {
    // 插到这一节的末尾（下一个 ## 之前），没有下一个就追加到文末
    const lines = mem.split('\n');
    const start = lines.findIndex((l) => headerRe.test(l));
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^##\s/.test(lines[i])) { end = i; break; }
    }
    lines.splice(end, 0, line);
    return lines.join('\n');
  }
  // 没有这一节 → 新建
  return mem.replace(/\s*$/, '') + `\n\n---\n\n## 踩过的坑\n\n` +
    `> 一行一条：症状 / 根因 / 怎么修。由 \`node 04-运行时/写回.mjs --pit\` 追加。\n\n` + line + '\n';
}

async function main() {
  const sceneId = val('--scene', '');
  const handoff = val('--handoff', '');
  const next = val('--next', '');
  const pit = val('--pit', '');
  const force = argv.includes('--force');

  if (!sceneId) {
    console.error('用法：node 04-运行时/写回.mjs --scene <id> [--handoff "…"] [--next "…"] [--pit "症状|根因|怎么修"] [--dry]');
    process.exit(2);
  }
  if (!handoff && !next && !pit) die('至少要给 --handoff / --next / --pit 之一');

  const scene = findScene(sceneId);
  if (!scene) die(`找不到场景：${sceneId}`);

  const memPath = join(scene.dir, '记忆', '场景私有记忆.md');
  const mem = readText(memPath);
  if (!mem) die(`缺少 ${memPath}`);

  console.log(`场景：${scene.cfg.name}（${scene.cfg.id}）`);

  // 归档旧版
  if (!dry) {
    const name = archiveOld(scene, memPath, mem);
    console.log(`✓ 旧版已归档 → 05-归档/${name}`);
  } else {
    console.log('（--dry：不归档）');
  }

  let out = mem;

  if (handoff) {
    const r = replaceSection(out, /^###\s*1\)\s*上次交接/, [handoff]);
    if (!r.ok) die('找不到「### 1) 上次交接」小节，没法写回进度');
    out = r.text;
    console.log(`✓ §〇 上次交接 ← ${handoff}`);
  }

  if (next) {
    const r = replaceSection(out, /^###\s*4\)\s*下一步\s*\/\s*卡点/, [`下一步：${next}`, '卡点：无。']);
    if (!r.ok) die('找不到「### 4) 下一步 / 卡点」小节');
    out = r.text;
    console.log(`✓ §〇 下一步 ← ${next}`);
  }

  if (pit) {
    out = appendPit(out, pit);
    console.log(`✓ 踩过的坑 ← ${pit}`);
  }

  if (dry) {
    console.log(`\n--dry：预览写入后的前 40 行：\n`);
    console.log(out.split('\n').slice(0, 40).join('\n'));
    return;
  }

  writeFileSync(memPath, out, 'utf8');
  console.log(`✓ 已写入 ${memPath}`);

  // 写完自动体检（参考项目判据：没验收标准的步骤等于没做）
  const chk = spawnSync(process.execPath, [join(ROOT, '04-运行时', '场景记忆.mjs'), 'check', scene.cfg.id], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  const tail = ((chk.stdout || '') + (chk.stderr || '')).trim().split('\n').slice(-3).join('\n');
  if (chk.status === 0) console.log(`✅ 写回后体检通过\n${tail}`);
  else {
    console.log(`❌ 写回后体检没过（§〇 可能超 4KB）：\n${tail}`);
    if (!force) { console.log('   提示：旧版已归档，可从 05-归档/ 恢复'); process.exit(1); }
  }
}

main().catch((e) => { console.error('出错：', e.message); process.exit(1); });
