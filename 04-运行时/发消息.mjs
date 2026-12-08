#!/usr/bin/env node
/**
 * 发消息.mjs —— 跨场景派单 / 通知 / 回执
 *
 * 参考项目总纲：「一次派单 = 一条回执 = 结束」，且
 * 「⛔ 只许请求，不许改对方记忆 —— 改谁的记忆，只归谁」。
 * 所以这个工具**只写共享层**的通知看板，永远不碰 02-场景/<别的场景>/记忆/。
 *
 * 为什么用纯文件：不依赖网络、不依赖引擎在跑、可审计、能被 diff。
 *
 * 用法：
 *   node 04-运行时/发消息.mjs --from command --to bilibili --kind 派单 --text "帮我看下这个视频讲了啥"
 *   node 04-运行时/发消息.mjs --from command --to all --kind 通知 --text "今晚重启工作台"
 *   node 04-运行时/发消息.mjs --from bilibili --to command --kind 回执 --text "看完了，结论在 xxx"
 *   node 04-运行时/发消息.mjs --list                     # 看最近 20 条
 *   node 04-运行时/发消息.mjs --list --to bilibili       # 只看发给 B站 的
 *
 * kind: 派单 / 通知 / 回执（默认 通知）
 *
 * 退出码：0 = 成功；1 = 校验失败；2 = 用法错误
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const BOARD = join(ROOT, '01-共享层', '通知看板.md');
const TODO = join(ROOT, '01-共享层', '待办板.md');

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

function die(s) { console.error('✗ ' + s); process.exit(1); }
function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } }
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 列出所有已知场景 id（含 all 这个特殊目标） */
function knownScenes() {
  const out = new Set();
  for (const d of readdirSync(SCENE_DIR)) {
    const f = join(SCENE_DIR, d, '场景.json');
    if (!existsSync(f)) continue;
    try {
      const j = JSON.parse(readFileSync(f, 'utf8'));
      if (j && j.id) out.add(j.id);
    } catch { /* skip */ }
  }
  return out;
}

/** 派单同时往待办板加一行（一次派单 = 一条待办，等回执销账） */
function addTodo(from, to, kind, text) {
  if (kind !== '派单') return;
  let old = readText(TODO) || '';
  if (!old.trim()) old = '# 待办板（L1 共享层）\n\n> 派单留一行，收到回执后把状态改成 ✅。\n\n| 日期 | 派给 | 内容 | 状态 |\n|---|---|---|---|\n';
  const line = `| ${stamp()} | ${to} | ${String(text).replace(/\|/g, '\\|')} | ⏳ 等回执 |\n`;
  // 插到表格最后一行之后（文件末尾）
  old = old.replace(/\s*$/, '') + '\n' + line;
  writeFileSync(TODO, old, 'utf8');
}

/**
 * 回执时把待办板里对应行标成已完成。
 *
 * 2026-11-04 修正：原来按「回执文本前 12 字」模糊匹配派单内容，
 * 实测回执措辞跟派单不一样就销不掉账（一次派单 = 一条回执 = 结束，没销账等于没闭环）。
 * 改成按「这条派单是派给当前来源场景的、且还挂着等回执」来匹配：
 *   回执的 from = 当初派单的 to，所以找 `| <from> |` 且状态是「等回执」的最旧一条。
 */
function settleTodo(from, text) {
  const old = readText(TODO);
  if (!old) return false;
  const lines = old.split('\n');
  let hit = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('⏳ 等回执')) continue;
    // 待办行格式：| 日期 | 派给 | 内容 | 状态 |
    const cols = lines[i].split('|').map((s) => s.trim());
    if (cols.length >= 5 && cols[2] === from) { hit = i; break; }
  }
  if (hit < 0) return false;
  lines[hit] = lines[hit].replace('⏳ 等回执', `✅ 已回执（${from}）`);
  writeFileSync(TODO, lines.join('\n'), 'utf8');
  return true;
}

function appendBoard(from, to, kind, text) {
  let old = readText(BOARD) || '';
  if (!old.trim()) {
    old = '# 通知看板（L1 共享层）\n\n> 发生了什么：跨场景公告 / 派单 / 回执。最新在上，每场景只在自己记忆里留 ≤5 条摘要。\n'
      + '> 格式：`- [YYYY-MM-DD] from → to · kind · 一句话 · 相关文件路径`\n';
  }
  const safe = String(text).replace(/\s+/g, ' ').trim();
  const line = `- [${stamp()}] \`${from}\` → \`${to}\` · **${kind}** · ${safe}\n`;
  // 最新在上：插到说明行之后、已有条目之前
  const lines = old.split('\n');
  let insertAt = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^-\s*\[/.test(lines[i])) { insertAt = i; break; }
  }
  lines.splice(insertAt, 0, line);
  writeFileSync(BOARD, lines.join('\n'), 'utf8');
}

function listRecent(filter, limit = 20) {
  const old = readText(BOARD) || '';
  const rows = old.split('\n').filter((l) => /^-\s*\[/.test(l));
  const picked = (filter ? rows.filter((r) => r.includes('→ `' + filter + '`')) : rows).slice(0, limit);
  if (picked.length === 0) { console.log('（没有消息）'); return; }
  picked.forEach((r) => console.log(r));
  console.log(`\n共 ${picked.length} 条（看板总计 ${rows.length} 条）`);
}

async function main() {
  if (argv.includes('--list')) {
    listRecent(val('--to', ''));
    return;
  }

  const from = val('--from', '');
  const to = val('--to', '');
  const kind = val('--kind', '通知');
  const text = val('--text', '');

  if (!from || !to || !text) {
    console.error('用法：node 04-运行时/发消息.mjs --from <场景id> --to <场景id|all> --kind <派单|通知|回执> --text "…"');
    console.error('     node 04-运行时/发消息.mjs --list [--to <场景id>]');
    process.exit(2);
  }

  const scenes = knownScenes();
  if (!scenes.has(from)) die(`未知来源场景：${from}（已知：${[...scenes].join(', ')}）`);
  if (to !== 'all' && !scenes.has(to)) die(`未知目标场景：${to}`);
  if (!['派单', '通知', '回执'].includes(kind)) die(`kind 只能是 派单 / 通知 / 回执，收到：${kind}`);
  if (from === to) die('不能给自己发（自己写自己的记忆就行，别绕共享层）');

  appendBoard(from, to, kind, text);

  let todoNote = '';
  if (kind === '派单') { addTodo(from, to, kind, text); todoNote = '，并已登记到待办板'; }
  if (kind === '回执') {
    const ok = settleTodo(from, text);
    todoNote = ok ? '，并已销掉对应待办' : '（待办板里没找到对应项，未销账）';
  }

  console.log(`✓ 已写入 01-共享层/通知看板.md：${from} → ${to} · ${kind}${todoNote}`);
  console.log(`  ${String(text).slice(0, 80)}`);
  console.log('\n⚠️ 这个工具只写共享层，不改任何场景的私有记忆（改谁的记忆只归谁）。');
}

main().catch((e) => { console.error('出错：', e.message); process.exit(1); });
