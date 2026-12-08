#!/usr/bin/env node
/**
 * 交接瘦身2.mjs —— 把 §〇 里剩余的「非摘要」内容也移出去
 *
 * 上一轮把圆桌结论移走了，但 data-model 的 §〇 仍有 5464 B（超 4KB 1368 B）。
 * 原因：§〇 是文件最后一个 ##，所以它后面所有内容都算交接区 ——
 *   · 两处孤立的 --> 垃圾行
 *   · 「1) 上次交接」堆了 4 条带详细说明
 *   · 「5) 全貌」的代码块
 *   · 「6) 12 条核心纪律」全文（本该在知识文档里）
 *
 * 本脚本：
 *   ① 删掉 --> 垃圾行
 *   ② 把「全貌代码块」+「12 条核心纪律」移到 交接附录.md
 *   ③ 把「1) 上次交接」压缩成一句摘要（保留最近一条，其余移进附录）
 *
 * 幂等：认 <!-- MOVED:appendix --> 标记。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const dry = process.argv.includes('--dry');

const memDir = join(ROOT, '02-场景', 'data-model', '记忆');
const main = join(memDir, '场景私有记忆.md');
const target = join(memDir, '交接附录.md');

function read(p) { try { return readFileSync(p, 'utf8'); } catch { return null; } }
function write(p, s) { writeFileSync(p, s, 'utf8'); }
function bytes(s) { return Buffer.byteLength(s, 'utf8'); }

let text = read(main);
if (!text) { console.error('读不到 ' + main); process.exit(1); }
if (text.includes('<!-- MOVED:appendix -->')) {
  console.log('已处理过，跳过。');
  process.exit(0);
}

const before = bytes(text);
const appendix = [];

// ① 删掉 -- 垃圾行（只删 §〇 之后、单独成行的 -->）
text = text.replace(/^-->\s*$/gm, '');

// ② 移走「### 6) 12 条核心纪律」整段（到文件末尾）
const h6 = text.match(/^###\s*6\)\s*12 条核心纪律[^\n]*$/m);
if (h6) {
  const block = text.slice(h6.index);
  appendix.push('## 12 条核心纪律（全文）\n\n' + block.trim());
  text = text.slice(0, h6.index).trimEnd() + '\n';
}

// ③ 移走「### 5) 全貌」里的代码块（保留小节标题 + 一句摘要）
const h5 = text.match(/^###\s*5\)\s*全貌\s*$/m);
if (h5) {
  const segStart = h5.index;
  // 找下一个 ### 或文件末尾
  const rest = text.slice(segStart + h5[0].length);
  const nextH3 = rest.search(/^###\s/m);
  const segEnd = nextH3 >= 0 ? segStart + h5[0].length + nextH3 : text.length;
  const seg = text.slice(segStart, segEnd);
  const code = seg.match(/```text[\s\S]*?```/);
  if (code) {
    appendix.push('## 项目全貌（结构图）\n\n' + code[0]);
    const newSeg = seg.replace(code[0],
      '> 全貌结构图移到 [`交接附录.md`](交接附录.md)。一句话：v3 放行 / v4 未达标，短板在右支金额尾部；独立重训项目 r4 校准复刻成功、融合层待对齐。');
    text = text.slice(0, segStart) + newSeg + text.slice(segEnd);
  }
}

// ④ 压缩「### 1) 上次交接」：保留标题 + 最近一条，其余移进附录
const h1 = text.match(/^###\s*1\)\s*上次交接\s*$/m);
if (h1) {
  const h2 = text.match(/^###\s*2\)\s*当前项目/m);
  const start = h1.index + h1[0].length;
  const end = h2 ? h2.index : text.length;
  const seg = text.slice(start, end);
  const lines = seg.split(/\r?\n/).filter((l) => l.trim());
  const bullets = lines.filter((l) => /^-\s/.test(l.trim()));
  // 保留最后一条（最近的），其余进附录
  if (bullets.length > 1) {
    appendix.push('## 上次交接（历史明细）\n\n' + bullets.slice(0, -1).join('\n'));
    const kept = bullets[bullets.length - 1];
    const newSeg = '\n\n' + kept
      + '\n\n> 更早的交接明细 → [`交接附录.md`](交接附录.md)（本区只留最近一条，控制 ≤ 4KB）。\n\n';
    text = text.slice(0, start) + newSeg + text.slice(end);
  }
}

// ⑤ 插入标记
text = text.replace(/(^##\s*§〇[^\n]*$)/m, '$1\n\n<!-- MOVED:appendix -->');

// 写附录
let targetText = read(target);
if (!targetText) {
  targetText = '# 交接附录（从 §〇 移出的细节）\n\n'
    + '> 2026-11-16：交接区要 ≤ 4KB，这里放全貌图、核心纪律全文、历史交接明细。\n'
    + '> 开工只扫 场景私有记忆.md 的 §〇；需要细节再来这里翻。\n\n---\n\n';
} else {
  targetText = targetText.trimEnd() + '\n\n---\n\n';
}
targetText += appendix.reverse().join('\n\n---\n\n') + '\n';

const after = bytes(text);
console.log('');
console.log(dry ? '  交接瘦身 2（预览）' : '  交接瘦身 2');
console.log('  ' + '─'.repeat(56));
console.log(`  §〇 相关区域：${before} B → ${after} B（-${before - after} B）`);
console.log(`  移出内容：${appendix.length} 块 → 交接附录.md`);
if (!dry) {
  write(main, text);
  write(target, targetText);
  console.log('  ✓ 已写入');
}
console.log('  ' + '─'.repeat(56));
console.log('');
