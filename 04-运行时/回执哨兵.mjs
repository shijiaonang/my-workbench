#!/usr/bin/env node
/**
 * 回执哨兵.mjs —— 发现「派单了但没回执」的任务
 *
 * 为什么要它（2026-11-13，借鉴「淋雨家」的回执哨兵 + 你自己的铁律③）：
 *   铁律③说「一次派单 = 一条回执」。但派单发出去，对方可能：
 *     · 正在忙别的，忘了
 *     · 做了一半没回
 *     · 根本没看到
 *   靠人盯着看板不现实。这个哨兵定期扫一遍，把没闭环的挑出来。
 *
 * 数据来源：
 *   01-共享层/通知看板.md    —— 派单 / 回执记录（格式见该文件头）
 *   01-共享层/待办板.md      —— 派单同时会加一条待办，销账时删掉
 *
 * 判定逻辑：
 *   一条派单算「已闭环」当且仅当看板里存在一条回执，且：
 *     · 回执的 from/to 与派单的 to/from 互换（谁派的谁收）
 *     · 或者回执正文里提到了派单的那句话（模糊匹配）
 *   找不到对应回执 → 报「未回执」，并按派单时间分档：
 *     < 2 小时：正常（不急，不提）
 *     ≥ 2 小时：提醒
 *     ≥ 24 小时：严重
 *
 * 用法：
 *   node 04-运行时/回执哨兵.mjs            扫描并报告（有未闭环则退出码 1）
 *   node 04-运行时/回执哨兵.mjs --all      连 2 小时内的也列出来
 *   node 04-运行时/回执哨兵.mjs --json     机器可读
 *   node 04-运行时/回执哨兵.mjs --hours 6  自定义「提醒」阈值
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const BOARD = join(ROOT, '01-共享层', '通知看板.md');
const TODO = join(ROOT, '01-共享层', '待办板.md');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const showAll = argv.includes('--all');
const remindHours = (() => {
  const i = argv.indexOf('--hours');
  return i >= 0 ? Math.max(0, Number(argv[i + 1]) || 2) : 2;
})();

const HOUR = 3600 * 1000;

function readText(p) {
  try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; }
}

/**
 * 解析看板里的一行
 * 格式：`- [YYYY-MM-DD] 场景id → 场景id · **派单** · 内容`
 *      `- [YYYY-MM-DD] 场景id → 场景id · **回执** · 内容`
 */
function parseBoard(md) {
  const items = [];
  const lines = md.split(/\r?\n/);

  for (const raw of lines) {
    const ln = raw.trim();
    if (!ln.startsWith('-')) continue;

    const m = ln.match(/^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*([^\s→]+)\s*→\s*([^\s·]+)\s*·\s*\*\*(派单|回执|通知)\*\*\s*·\s*(.*)$/);
    if (!m) continue;

    items.push({
      date: m[1],
      from: m[2].trim(),
      to: m[3].trim(),
      kind: m[4],
      text: m[5].trim(),
      raw: ln,
    });
  }
  return items;
}

/** 从待办板里找还没销的派单（作为补充信号） */
function parseTodo(md) {
  const out = [];
  for (const raw of md.split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln.startsWith('-')) continue;
    if (/\bDONE\b|✅|已完成|已销/i.test(ln)) continue;
    out.push(ln);
  }
  return out;
}

/** 粗判两条文本是不是同一件事：共享 2 个以上关键词 */
function related(a, b) {
  const clean = (s) => s.replace(/[\*\`\[\]（）()：:，,。.、·\-—\s]/g, '');
  const A = clean(a);
  const B = clean(b);
  if (!A || !B) return false;
  if (A === B) return true;

  // 取长度 ≥2 的中文片段做词
  const words = new Set();
  for (let i = 0; i + 2 <= A.length; i++) words.add(A.slice(i, i + 2));
  let hit = 0;
  for (const w of words) if (B.includes(w)) hit += 1;
  return hit >= 3;
}

function main() {
  const boardMd = readText(BOARD);
  if (!boardMd) {
    if (asJson) emitJson({ ok: true, total: 0, pending: [], note: '没有通知看板' });
    else console.log('没有通知看板，视为无派单。');
    process.exit(0);
  }

  const items = parseBoard(boardMd);
  const dispatches = items.filter((x) => x.kind === '派单');
  const receipts = items.filter((x) => x.kind === '回执');

  const now = Date.now();

  const pending = [];

  for (const d of dispatches) {
    // ① 找有没有 from/to 互换的回执
    const reversed = receipts.find((r) => r.from === d.to && r.to === d.from);
    if (reversed) continue;

    // ② 找有没有内容相关的回执（不严格要求方向，场景可能换个说法）
    const sameTopic = receipts.find((r) => related(d.text, r.text));
    if (sameTopic) continue;

    // ③ 没找到 → 这就是未闭环
    const dTime = new Date(d.date + 'T00:00:00').getTime();
    const ageH = Math.max(0, Math.round((now - dTime) / HOUR));

    pending.push({
      date: d.date,
      from: d.from,
      to: d.to,
      text: d.text,
      ageHours: ageH,
      level: ageH >= 24 ? '严重' : (ageH >= remindHours ? '提醒' : '正常'),
    });
  }

  pending.sort((a, b) => b.ageHours - a.ageHours);

  const toShow = showAll ? pending : pending.filter((p) => p.level !== '正常');
  const todoLeft = existsSync(TODO) ? parseTodo(readText(TODO)) : [];

  // ---- 输出 ----
  if (asJson) {
    emitJson({
      ok: toShow.length === 0,
      dispatchCount: dispatches.length,
      receiptCount: receipts.length,
      pendingCount: pending.length,
      remindHours,
      pending: toShow,
      todoUnclosed: todoLeft.length,
      todoItems: todoLeft.slice(0, 10),
    });
    process.exit(toShow.length ? 1 : 0);
  }

  console.log('');
  console.log('  回执哨兵');
  console.log('  ' + '─'.repeat(56));
  console.log(`  看板：${dispatches.length} 条派单 / ${receipts.length} 条回执`);

  if (!pending.length) {
    console.log('');
    console.log('  ✅ 所有派单都有回执，没有挂着的事。');
  } else {
    console.log(`  未闭环：${pending.length} 条（下表只列超过 ${remindHours} 小时的${showAll ? '，含全部' : ''}）`);
    console.log('');
    if (!toShow.length) {
      console.log('  ✓ 都在 2 小时内，正常。要全看加 --all');
    } else {
      for (const p of toShow) {
        const mark = p.level === '严重' ? '🔴' : (p.level === '提醒' ? '🟡' : '⚪');
        console.log(`  ${mark} [${p.level}] ${p.ageHours} 小时未回执`);
        console.log(`      ${p.date}  ${p.from} → ${p.to}`);
        console.log(`      ${p.text.slice(0, 100)}`);
        console.log('');
      }
    }
  }

  if (todoLeft.length) {
    console.log('  ─'.repeat(28));
    console.log(`  待办板还有 ${todoLeft.length} 条未销账：`);
    todoLeft.slice(0, 5).forEach((t) => console.log('    ' + t.slice(0, 90)));
    if (todoLeft.length > 5) console.log(`    …还有 ${todoLeft.length - 5} 条`);
  }

  console.log('');
  console.log('  提醒：一次派单 = 一条回执（铁律③）');
  console.log('  用 发消息.mjs --kind 回执 补一条即可销账。');
  console.log('');

  process.exit(toShow.length ? 1 : 0);
}

main();
