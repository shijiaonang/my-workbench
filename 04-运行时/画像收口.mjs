#!/usr/bin/env node
/**
 * 画像收口.mjs —— 把「画像参考」里反复出现的观察，提炼进「所有者画像」
 *
 * 为什么做这个（2026-12-01）：
 *   主画像里写着「各场景写参考，由复盘场景统一收口」，
 *   但 画像参考.mjs 里那句「收口」只是一行 console.log —— 从来没有实现。
 *   结果：画像参考 18 天没变成主画像，两个文件互不相干。
 *
 * 这个工具把「纸面制度」变成「真代码」：
 *   1) 读 画像参考.md，按场景分组
 *   2) 找「同一主题被多个场景提到」或「同一场景反复提到」的观察
 *   3) 输出提案，让你点头
 *   4) 点头后写进 所有者画像.md 的「变更日志」
 *
 * 用法：
 *   node 04-运行时/画像收口.mjs              只看提案（不改）
 *   node 04-运行时/画像收口.mjs --apply 1,3  采纳第 1、3 条
 *   node 04-运行时/画像收口.mjs --list       列出所有画像参考
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const REF = join(ROOT, '01-共享层', '画像参考.md');
const MAIN = join(ROOT, '01-共享层', '所有者画像.md');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const applyArg = (() => { const i = argv.indexOf('--apply'); return i >= 0 ? argv[i + 1] : null; })();

const readText = (p) => { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 解析画像参考：{ scene: [{date, text}] } */
function parseRef() {
  const text = readText(REF);
  if (!text) return {};
  const out = {};
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^###\s*(.+?)\s*$/);
    if (h) { cur = h[1]; if (!out[cur]) out[cur] = []; continue; }
    const item = line.match(/^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*(.+)$/);
    if (item && cur) out[cur].push({ date: item[1], text: item[2].trim() });
  }
  return out;
}

/** 关键词（用于判断「是不是同一主题」） */
const THEMES = [
  { key: '界面布局', words: ['右上角', '左上角', '面板', '布局', '窗口', '大小', '高度'] },
  { key: '验证习惯', words: ['验证', '实测', '证据', '数据', '控制台'] },
  { key: '回滚容错', words: ['快照', '回滚', '备份', '还原'] },
  { key: '沟通风格', words: ['直接', '结论', '客套', '啰嗦'] },
  { key: '自动化偏好', words: ['自动', '自己长', '不用我', '别每次'] },
];

function themeOf(text) {
  for (const t of THEMES) {
    if (t.words.some((w) => text.includes(w))) return t.key;
  }
  return null;
}

/**
 * 生成提案
 *
 * ⚠️ 2026-12-01：初版摘要只是把「第一条原文」拼上去，质量很差
 *   （比如「验证习惯」摘要成了「**验证偏好**：不接受应该可以了」，还没写完）。
 *   现在改成：优先选**已经带加粗标签、写得像结论**的那条作代表，
 *   否则用「主题 + 多场景共同指向」重新组织一句。
 */
function buildProposals() {
  const ref = parseRef();
  const byTheme = {};   // theme → [{scene, date, text}]

  for (const [scene, items] of Object.entries(ref)) {
    for (const it of items) {
      const th = themeOf(it.text);
      if (!th) continue;
      (byTheme[th] ||= []).push({ scene, ...it });
    }
  }

  const proposals = [];
  for (const [theme, items] of Object.entries(byTheme)) {
    // 去重（同样内容只算一次）
    const uniq = new Map();
    for (const it of items) {
      const k = it.text.slice(0, 40);
      if (!uniq.has(k)) uniq.set(k, it);
    }
    const list = [...uniq.values()];

    const scenes = new Set(list.map((x) => x.scene));
    if (scenes.size < 2 && list.length < 2) continue;

    // 选一条「写得最像结论」的作代表：
    //   ① 带 **加粗标签** 的优先（人工写的画像条目）
    //   ② 其次是最长的（信息更多）
    const scored = list.map((x) => ({
      ...x,
      score: (/\*\*[^*]+\*\*/.test(x.text) ? 100 : 0) + Math.min(x.text.length, 80),
    })).sort((a, b) => b.score - a.score);

    const best = scored[0];
    // 把代表条目拆成「标签 + 正文」；标签已经有的就复用它的正文
    let summary;
    const tagMatch = best.text.match(/^\*\*([^*]+)\*\*[：:]\s*([\s\S]+)$/);
    if (tagMatch) {
      // 原文已有标签 → 用原文的正文，前面挂主题（避免出现「**A**：**B**：内容」）
      summary = `**${theme}**：${tagMatch[2].trim()}`;
    } else {
      summary = `**${theme}**：${best.text.slice(0, 60)}`;
    }
    if (scenes.size > 1) summary += `（${scenes.size} 个场景印证）`;

    proposals.push({
      theme,
      scenes: [...scenes],
      count: list.length,
      samples: list.slice(0, 3).map((x) => `[${x.scene}] ${x.text.slice(0, 60)}`),
      summary,
    });
  }

  return proposals;
}

/** 写进主画像的变更日志 */
function applyProposal(p) {
  const text = readText(MAIN);
  if (!text) return { ok: false, error: '主画像不存在' };

  const marker = '## 五、变更日志';
  const idx = text.indexOf(marker);
  if (idx < 0) return { ok: false, error: '主画像里找不到「五、变更日志」' };

  // 找表格最后一行
  const after = text.slice(idx);
  const lines = after.split(/\r?\n/);
  let lastTableRow = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\|/.test(lines[i])) lastTableRow = i;
  }
  const newRow = `| ${today()} | 从画像参考收口：${p.summary.replace(/\|/g, '｜')} | 画像收口.mjs（${p.scenes.join('/')}） |`;

  if (lastTableRow >= 0) lines.splice(lastTableRow + 1, 0, newRow);
  else lines.push('', newRow);

  const newText = text.slice(0, idx) + lines.join('\n');
  writeFileSync(MAIN, newText, 'utf8');
  return { ok: true };
}

// ---------- 主流程 ----------
const proposals = buildProposals();

if (applyArg) {
  const idxs = applyArg.split(',').map((s) => Number(s.trim())).filter((n) => n > 0 && n <= proposals.length);
  if (!idxs.length) {
    console.error('✗ 没有有效的提案编号。先跑一次不带 --apply 看看有哪些。');
    process.exit(2);
  }
  const applied = [];
  for (const i of idxs) {
    const r = applyProposal(proposals[i - 1]);
    applied.push({ index: i, theme: proposals[i - 1].theme, ...r });
  }
  if (asJson) { emitJson({ ok: true, applied }); }
  else {
    console.log('');
    console.log('  已收口');
    console.log('  ' + '─'.repeat(50));
    for (const a of applied) {
      console.log(`  ${a.ok ? '✓' : '✗'} [${a.index}] ${a.theme}${a.error ? ' — ' + a.error : ''}`);
    }
    console.log('');
  }
} else {
  if (asJson) {
    emitJson({ ok: true, total: proposals.length, proposals });
  } else {
    console.log('');
    console.log('  画像收口 · 提案');
    console.log('  ' + '─'.repeat(56));
    if (!proposals.length) {
      console.log('  暂无足够证据的提案（需要同一主题在 2 个场景或 2 次以上出现）');
    } else {
      proposals.forEach((p, i) => {
        console.log(`  [${i + 1}] ${p.theme}（${p.count} 条，来自 ${p.scenes.join('、')}）`);
        p.samples.forEach((s) => console.log(`       ${s}`));
        console.log(`       → 建议写入：${p.summary}`);
        console.log('');
      });
      console.log('  采纳：node 04-运行时/画像收口.mjs --apply 1,2');
    }
    console.log('  ' + '─'.repeat(56));
    console.log('');
  }
}
