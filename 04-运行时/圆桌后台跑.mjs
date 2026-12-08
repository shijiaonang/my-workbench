#!/usr/bin/env node
/**
 * 圆桌后台跑.mjs —— 在后台把一整场圆桌讨论跑完
 *
 * 由 `圆桌.mjs start` 用 detached 方式拉起，跑完就退出。
 * 不依赖父进程，所以 AI 那边即使命令超时也不会中断讨论。
 *
 * 用法：node 04-运行时/圆桌后台跑.mjs <discussionId>
 *
 * 流程（和前端 renderer-roundtable.js 的 runMeeting 一致）：
 *   最多 3 轮：
 *     主持人开场（仅第 1 轮）→ 5 位专家依次发言 → 主持人总结 + 自判共识
 *     共识 → 跳出；否则下一轮
 *   主持人出结论 → 写进场景记忆 → 标记 concluded
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const RT_DIR = join(ROOT, '02-场景', 'data-model', '圆桌讨论');
const MEMBER_RUNNER = join(__dirname, '圆桌成员.mjs');
const MEMO_SCRIPT = join(__dirname, '圆桌结论落记忆.mjs');

const WB = process.env.WORKBENCH_BASE || 'http://127.0.0.1:31238';
const MAX_ROUNDS = 3;

const id = process.argv[2];
if (!id) {
  console.error('缺少 discussionId');
  process.exit(2);
}

const rtPath = join(RT_DIR, `${id}.json`);
function rtRead() {
  try { return JSON.parse(readFileSync(rtPath, 'utf8')); } catch { return null; }
}
function rtWrite(d) {
  writeFileSync(rtPath, JSON.stringify(d, null, 2) + '\n', 'utf8');
}

function log(s) {
  try { console.error(`[圆桌 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${s}`); } catch { /* 忽略 */ }
}

/** 调工作台的 speak 接口（它负责鉴权、调 AI、落盘） */
async function speak(memberId, mode) {
  const r = await fetch(`${WB}/api/roundtable/speak`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, memberId, mode }),
    signal: AbortSignal.timeout(200000),
  });
  return r.json();
}

async function main() {
  let d = rtRead();
  if (!d) { log('找不到讨论'); process.exit(1); }

  // 取成员表（工作台提供）
  let members = [];
  try {
    const r = await fetch(`${WB}/api/roundtable/list`, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    members = j.members || [];
  } catch (e) {
    log('取成员失败：' + e.message);
  }
  if (!members.length) { log('没有成员配置'); process.exit(1); }

  const host = members.find((m) => m.isHost) || members[0];
  const experts = members.filter((m) => !m.isHost);

  log(`开始讨论：${d.topic}`);
  log(`主持人=${host.name}，专家=${experts.map((m) => m.name).join('/')}`);

  const startRound = d.round || 0;

  for (let n = 1; n <= MAX_ROUNDS; n++) {
    const roundNo = startRound + n;

    // 轮次 +1
    try {
      const nr = await fetch(`${WB}/api/roundtable/nextround`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(15000),
      });
      const nj = await nr.json();
      if (nj.ok) d = nj.discussion;
    } catch { /* 忽略 */ }

    // ① 主持人开场（仅第 1 轮）
    if (n === 1) {
      log('主持人开场…');
      const r0 = await speak(host.id, 'open');
      if (!r0.ok) { log('开场失败：' + r0.error); finishWithError(r0.error); return; }
      d = rtRead();
    }

    // ② 专家依次发言
    for (const m of experts) {
      log(`${m.name}（${m.role}）发言…`);
      const r = await speak(m.id, 'speak');
      if (!r.ok) { log(`${m.name} 失败：${r.error}`); finishWithError(`${m.name} 发言失败：${r.error}`); return; }
      d = rtRead();
    }

    // ③ 主持人总结 + 自判共识
    log('主持人总结…');
    const r9 = await speak(host.id, 'summarize');
    if (!r9.ok) { log('总结失败：' + r9.error); finishWithError('总结失败：' + r9.error); return; }
    d = rtRead();

    const consensus = r9.consensus === true;
    log(`第 ${roundNo} 轮结束，共识=${consensus ? 'YES' : 'NO'}`);

    if (consensus) { log('达成共识，出结论'); break; }
    if (n === MAX_ROUNDS) { log(`已达 ${MAX_ROUNDS} 轮上限，强制收尾`); break; }
    log('有分歧，进入下一轮');
  }

  // ④ 出结论
  log('主持人出最终结论…');
  const rc = await speak(host.id, 'conclude');
  if (!rc.ok) { log('结论失败：' + rc.error); finishWithError('结论失败：' + rc.error); return; }
  d = rtRead();

  // ⑤ 写进场景记忆
  log('写进场景记忆…');
  try {
    await fetch(`${WB}/api/roundtable/memo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    log('写记忆失败：' + e.message);
  }

  // ⑥ 标记结束
  d = rtRead();
  if (d) {
    d.concluded = true;
    d.concludedAt = new Date().toISOString();
    rtWrite(d);
  }
  log('讨论完成 ✓');
}

function finishWithError(err) {
  const d = rtRead();
  if (d) {
    d.concluded = true;
    d.concludedAt = new Date().toISOString();
    d.error = err;
    rtWrite(d);
  }
}

main().catch((e) => {
  log('崩了：' + e.message);
  finishWithError(e.message);
});
