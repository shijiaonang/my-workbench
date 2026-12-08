#!/usr/bin/env node
/**
 * 圆桌结论落记忆.mjs —— 把主持人出的最终结论写进场景记忆
 *
 * 为什么需要这一步：
 *   圆桌讨论的结论原本只存在 `02-场景/data-model/圆桌讨论/<id>.json` 里，
 *   而数据建模场景的 AI 助手只读 `记忆/场景私有记忆.md` —— 两者不通，
 *   等于「开完会没人知道结论」。
 *
 * 这个脚本负责把结论搬进记忆文件，AI 助手下次开工读记忆就能看到。
 *
 * 用法（由 server.mjs 在主持人出结论后调用）：
 *   node 04-运行时/圆桌结论落记忆.mjs
 *
 * 参数从环境变量读：
 *   RT_MEMO_TITLE   议题
 *   RT_MEMO_TEXT    结论正文
 *   RT_MEMO_ROUNDS  跑了几轮
 *   RT_MEMO_CONSENSUS  "1" 表示达成共识，"0" 表示到达轮次上限
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MEM_FILE = join(ROOT, '02-场景', 'data-model', '记忆', '场景私有记忆.md');

const title = process.env.RT_MEMO_TITLE || '（未命名议题）';
const text = process.env.RT_MEMO_TEXT || '';
const rounds = process.env.RT_MEMO_ROUNDS || '?';
const consensus = process.env.RT_MEMO_CONSENSUS === '1';

/** 保留最近 N 次圆桌结论，防止记忆文件无限膨胀 */
const MAX_ENTRIES = 3;

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const BEGIN = '<!-- RT-CONCLUSIONS:BEGIN -->';
const END = '<!-- RT-CONCLUSIONS:END -->';

function buildEntry() {
  const tag = consensus ? '✅ 达成共识' : '⚠️ 到达轮次上限';
  const lines = [];
  lines.push(`#### ${stamp()} ｜ ${title}`);
  lines.push('');
  lines.push(`> ${tag} ｜ 共 ${rounds} 轮`);
  lines.push('');
  lines.push(text.trim());
  lines.push('');
  return lines.join('\n');
}

/** 从记忆文件里抽出旧的结论区块，拆成一条条 */
function extractEntries(section) {
  if (!section) return [];
  // 按 "#### " 开头切分（每条结论一个 ####）
  const parts = section.split(/\n#### /).filter((s) => s.trim());
  return parts.map((p, i) => (i === 0 && !section.startsWith('#### ') ? p : '#### ' + p));
}

function main() {
  if (!text.trim()) {
    console.log(JSON.stringify({ ok: false, error: '结论正文为空' }));
    return;
  }
  if (!existsSync(MEM_FILE)) {
    console.log(JSON.stringify({ ok: false, error: `找不到记忆文件：${MEM_FILE}` }));
    return;
  }

  let md = readFileSync(MEM_FILE, 'utf8');
  const newEntry = buildEntry();

  // 找已有的结论区块
  let existing = '';
  let hasSection = false;
  const bi = md.indexOf(BEGIN);
  const ei = md.indexOf(END);
  if (bi >= 0 && ei > bi) {
    existing = md.slice(bi + BEGIN.length, ei).trim();
    hasSection = true;
  }

  // 旧的条目（保留最近 MAX_ENTRIES-1 条，加上新的共 MAX_ENTRIES）
  let oldEntries = [];
  if (existing) {
    // 去掉标题行（「### 圆桌讨论结论」之类），只留 #### 条目
    const idx = existing.indexOf('#### ');
    const body = idx >= 0 ? existing.slice(idx) : '';
    oldEntries = body.split(/\n(?=#### )/).map((s) => s.trim()).filter(Boolean);
  }
  oldEntries = oldEntries.slice(0, MAX_ENTRIES - 1);

  const section = [
    BEGIN,
    '',
    '### 🗣 圆桌讨论结论（自动维护，最新在上，只留最近 ' + MAX_ENTRIES + ' 次）',
    '',
    newEntry,
    ...oldEntries.map((e) => e + '\n'),
    END,
  ].join('\n');

  if (hasSection) {
    md = md.slice(0, bi) + section + md.slice(ei + END.length);
  } else {
    // 插到「### 1) 上次交接」之前
    const anchor = '### 1) 上次交接';
    const ai = md.indexOf(anchor);
    if (ai >= 0) {
      md = md.slice(0, ai) + section + '\n\n' + md.slice(ai);
    } else {
      // 兜底：追加到文件末尾
      md = md.trimEnd() + '\n\n' + section + '\n';
    }
  }

  try {
    writeFileSync(MEM_FILE, md, 'utf8');
    console.log(JSON.stringify({ ok: true, file: MEM_FILE, kept: oldEntries.length + 1 }));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: '写记忆失败：' + e.message }));
  }
}

main();
