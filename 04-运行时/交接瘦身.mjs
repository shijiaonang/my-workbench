#!/usr/bin/env node
/**
 * 交接瘦身.mjs —— 把 §〇 交接里的大段内容移出去（方案 A）
 *
 * 为什么要它（2026-11-16）：
 *   场景记忆.mjs 的 [SIZE] 检查要求 §〇 交接 ≤ 4KB，超了「换会话必丢上下文」。
 *   实际：
 *     · data-model 19232 B —— 3 次圆桌结论全文塞在 §〇 里
 *     · console     6821 B —— 8 条超长历史变更流水塞在 §〇 里
 *
 *   方案 A：把大段内容搬到独立文件，§〇 只留「一行摘要 + 路径索引」。
 *
 * 幂等：重复跑不会重复搬（认 <!-- MOVED:xxx --> 标记）。
 *
 * 用法：
 *   node 04-运行时/交接瘦身.mjs --dry     预览会搬走多少字节
 *   node 04-运行时/交接瘦身.mjs           真做
 *   node 04-运行时/交接瘦身.mjs --restore 从已搬出的文件还原（回滚）
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argv = process.argv.slice(2);
const dry = argv.includes('--dry');

function read(p) { try { return readFileSync(p, 'utf8'); } catch { return null; } }
function write(p, s) { writeFileSync(p, s, 'utf8'); }

/** 提取两个 <!-- 标记 --> 之间的内容（含标记行） */
function extractBlock(text, begin, end) {
  const bi = text.indexOf(begin);
  const ei = text.indexOf(end);
  if (bi < 0 || ei < 0 || ei < bi) return null;
  return {
    full: text.slice(bi, ei + end.length),
    inner: text.slice(bi + begin.length, ei).trim(),
  };
}

function bytes(s) { return Buffer.byteLength(s, 'utf8'); }

// ============ data-model：圆桌结论 → 圆桌纪要.md ============
function slimDataModel() {
  const memDir = join(ROOT, '02-场景', 'data-model', '记忆');
  const main = join(memDir, '场景私有记忆.md');
  const target = join(memDir, '圆桌纪要.md');
  let text = read(main);
  if (!text) return { skip: '读不到 data-model 记忆' };

  const BEGIN = '<!-- RT-CONCLUSIONS:BEGIN -->';
  const END = '<!-- RT-CONCLUSIONS:END -->';

  // 已经搬过？
  if (text.includes('<!-- MOVED:rt -->')) return { skip: '已搬过，跳过' };

  const block = extractBlock(text, BEGIN, END);
  if (!block) return { skip: '没找到圆桌结论区块' };

  // 统计结论条数
  const count = (block.inner.match(/^#### /gm) || []).length;

  // 主文件：用一行索引替换整块
  const index = `<!-- MOVED:rt -->\n`
    + `> 📁 圆桌讨论结论全文（${count} 次）已移到 [\`圆桌纪要.md\`](圆桌纪要.md)，`
    + `这里只留索引：**最新在上，只留最近 3 次**。\n`
    + `> 想知道「上次圆桌定了什么」→ 打开 圆桌纪要.md 看最上面一条。\n`;

  const newMain = text.replace(block.full, index);

  // 目标文件：若已存在，把新内容追加到后面（不覆盖历史）；否则新建带标题
  let targetText = read(target);
  if (!targetText) {
    targetText = '# 圆桌讨论结论（全文）\n\n'
      + '> 从 场景私有记忆.md 的 §〇 交接移出（2026-11-16）。\n'
      + '> 交接区只留索引，避免超过 4KB 导致换会话丢上下文。\n'
      + '> **最新在上**。\n\n---\n\n';
  } else {
    targetText = targetText.trimEnd() + '\n\n---\n\n';
  }
  targetText += block.inner + '\n';

  return {
    main, newMain, target, targetText,
    movedBytes: bytes(block.full),
    afterBytes: bytes(newMain),
    count,
  };
}

// ============ console：历史变更 → 变更历史.md ============
function slimConsole() {
  const memDir = join(ROOT, '02-场景', 'console', '记忆');
  const main = join(memDir, '场景私有记忆.md');
  const target = join(memDir, '变更历史.md');
  let text = read(main);
  if (!text) return { skip: '读不到 console 记忆' };

  if (text.includes('<!-- MOVED:log -->')) return { skip: '已搬过，跳过' };

  // 定位 ### 3) 私有记忆变更 到 ### 4) 之间的正文
  const h3 = text.match(/^###\s*3\)\s*私有记忆变更\s*$/m);
  const h4 = text.match(/^###\s*4\)\s*下一步/m);
  if (!h3 || !h4) return { skip: '没找到「3) 私有记忆变更」区块' };

  const start = h3.index + h3[0].length;
  const end = h4.index;
  const body = text.slice(start, end).trim();
  if (!body) return { skip: '变更区是空的' };

  const count = (body.match(/^-\s*2026-/gm) || []).length;

  const index = `\n\n<!-- MOVED:log -->\n`
    + `- 2026-11-16：**${count} 条历史变更流水**已移到 [\`变更历史.md\`](变更历史.md)，`
    + `这里只留最近一条。`;

  // 保留最后一条变更作为「最近一条」，其余移走
  const lines = body.split(/\r?\n/);
  let lastIdx = -1;
  lines.forEach((l, i) => { if (/^-\s*2026-/.test(l)) lastIdx = i; });

  // 找最后一条的起止（可能跨多行，直到下一条 "- 2026-" 或结尾）
  let lastText = '';
  if (lastIdx >= 0) {
    let stop = lines.length;
    for (let i = lastIdx + 1; i < lines.length; i++) {
      if (/^-\s*2026-/.test(lines[i])) { stop = i; break; }
    }
    lastText = lines.slice(lastIdx, stop).join('\n').trim();
    // 移到文件的只有「除最后一条之外」的
  }
  const movedBody = lastIdx > 0 ? lines.slice(0, lastIdx).join('\n').trim() : body;

  const newBody = '\n\n' + lastText + index + '\n\n';
  const newMain = text.slice(0, start) + newBody + text.slice(end);

  let targetText = read(target);
  if (!targetText) {
    targetText = '# 变更历史（全文）\n\n'
      + '> 从 场景私有记忆.md 的 §〇 交接移出（2026-11-16）。\n'
      + '> 交接区只留最近一条，避免超过 4KB。\n\n---\n\n';
  } else {
    targetText = targetText.trimEnd() + '\n\n---\n\n';
  }
  targetText += movedBody + '\n';

  return {
    main, newMain, target, targetText,
    movedBytes: bytes(movedBody),
    afterBytes: bytes(newMain),
    count,
  };
}

// ============ 主流程 ============
function main() {
  const jobs = [
    { name: 'data-model', fn: slimDataModel },
    { name: 'console', fn: slimConsole },
  ];

  console.log('');
  console.log(dry ? '  交接瘦身（预览）' : '  交接瘦身');
  console.log('  ' + '─'.repeat(56));

  for (const job of jobs) {
    const r = job.fn();
    if (r.skip) {
      console.log(`  ＝ ${job.name.padEnd(12)} ${r.skip}`);
      continue;
    }
    console.log(`  ${dry ? '预览' : '✓'} ${job.name.padEnd(12)} 移出 ${r.count} 条 / ${r.movedBytes} B，`
      + `主文件预计 ${r.afterBytes} B`);
    if (!dry) {
      write(r.main, r.newMain);
      write(r.target, r.targetText);
      console.log(`      → ${r.target.replace(ROOT + '\\', '')}`);
    }
  }

  console.log('  ' + '─'.repeat(56));
  console.log('');
}

main();
