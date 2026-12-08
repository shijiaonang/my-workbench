#!/usr/bin/env node
/**
 * 圆桌.mjs —— 供 AI 助手调用的圆桌讨论命令行工具
 *
 * 设计目标：AI 给一条命令，自动开完圆桌、拿回结论，不需要人点任何东西。
 *
 * 用法：
 *   node 04-运行时/圆桌.mjs start "议题"      → 发起讨论，返回 discussionId（立即返回）
 *   node 04-运行时/圆桌.mjs status <id>       → 查进度（跑第几轮、当前谁在说）
 *   node 04-运行时/圆桌.mjs wait <id>         → 等到结束，返回完整结论
 *   node 04-运行时/圆桌.mjs run "议题"        → 一条命令跑到底（start + wait）
 *
 * 为什么要 start / wait 分开：
 *   完整讨论要跑 3-5 分钟（最多 3 轮 × 6 次 AI 调用）。
 *   大多数命令执行器有 2-3 分钟超时，直接 `run` 可能被掐断。
 *   AI 可以 start → 干别的 / 等一会 → status 轮询 → 好了再 wait 取结论。
 *
 * 输出：始终是一行 JSON（方便 AI 解析）
 */

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const RT_DIR = join(ROOT, '02-场景', 'data-model', '圆桌讨论');
const MEM_FILE = join(ROOT, '02-场景', 'data-model', '记忆', '场景私有记忆.md');
const BASE = process.env.DSH_GUI_BASE || 'http://127.0.0.1:3080';

const argv = process.argv.slice(2);
const cmd = argv[0];

function out(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function rtPath(id) {
  return join(RT_DIR, `${String(id).replace(/[^\w-]/g, '')}.json`);
}

function rtRead(id) {
  try { return JSON.parse(readFileSync(rtPath(id), 'utf8')); } catch { return null; }
}

async function api(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  return r.json();
}

// ============ start ============
async function doStart(topic) {
  if (!topic) { out({ ok: false, error: '缺少议题' }); return; }

  // 通过工作台的 API 建讨论（它负责鉴权和落盘）
  const WB = process.env.WORKBENCH_BASE || 'http://127.0.0.1:31238';
  let created;
  try {
    const r = await fetch(`${WB}/api/roundtable/new`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic }),
      signal: AbortSignal.timeout(15000),
    });
    created = await r.json();
  } catch (e) {
    out({ ok: false, error: '连不上工作台服务：' + e.message });
    return;
  }
  if (!created.ok) { out({ ok: false, error: created.error || '创建失败' }); return; }

  const id = created.discussion.id;

  // 起一个后台进程跑完整会议
  const runner = join(__dirname, '圆桌后台跑.mjs');
  try {
    const child = spawn(process.execPath, [runner, id], {
      detached: true,
      stdio: 'ignore',
      cwd: ROOT,
      windowsHide: true,
    });
    child.unref();
  } catch (e) {
    out({ ok: false, error: '起后台讨论失败：' + e.message });
    return;
  }

  out({
    ok: true,
    discussionId: id,
    topic,
    message: '讨论已在后台开始。用 `node 04-运行时/圆桌.mjs status ' + id + '` 查进度，`... wait ' + id + '` 等结论。',
    next: { status: `node 04-运行时/圆桌.mjs status ${id}`, wait: `node 04-运行时/圆桌.mjs wait ${id}` },
  });
}

// ============ status ============
function doStatus(id) {
  const d = rtRead(id);
  if (!d) { out({ ok: false, error: `没有讨论 ${id}` }); return; }

  const msgs = d.messages || [];
  const last = msgs[msgs.length - 1];
  const done = Array.isArray(d.messages) && d.concluded === true;

  out({
    ok: true,
    discussionId: id,
    topic: d.topic,
    round: d.round || 0,
    messageCount: msgs.length,
    concluded: !!d.concluded,
    lastSpeaker: last ? last.name : null,
    lastMode: last ? last.mode : null,
    lastConsensus: d.lastConsensus ?? null,
    memoWrittenAt: d.memoWrittenAt || null,
    finished: !!d.concluded,
  });
}

// ============ wait ============
async function doWait(id, maxSec) {
  const limit = Number(maxSec || 300);
  const started = Date.now();

  while (Date.now() - started < limit * 1000) {
    const d = rtRead(id);
    if (!d) { out({ ok: false, error: `没有讨论 ${id}` }); return; }

    if (d.concluded) {
      // 取出结论正文
      const msgs = (d.messages || []).filter((m) => m.role === 'member' && m.mode === 'conclude');
      const conclusion = msgs.length ? msgs[msgs.length - 1].text : '';
      out({
        ok: true,
        discussionId: id,
        topic: d.topic,
        rounds: d.round || 0,
        consensus: d.lastConsensus === true,
        conclusion,
        memoWrittenAt: d.memoWrittenAt || null,
      });
      return;
    }

    await new Promise((r) => setTimeout(r, 2000));
  }

  const d = rtRead(id);
  out({
    ok: false,
    error: `等待超过 ${limit} 秒仍未完成`,
    discussionId: id,
    round: d?.round || 0,
    messageCount: (d?.messages || []).length,
  });
}

// ============ run（start + wait）============
async function doRun(topic) {
  if (!topic) { out({ ok: false, error: '缺少议题' }); return; }

  const WB = process.env.WORKBENCH_BASE || 'http://127.0.0.1:31238';
  let created;
  try {
    const r = await fetch(`${WB}/api/roundtable/new`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic }),
      signal: AbortSignal.timeout(15000),
    });
    created = await r.json();
  } catch (e) {
    out({ ok: false, error: '连不上工作台服务：' + e.message });
    return;
  }
  if (!created.ok) { out({ ok: false, error: created.error || '创建失败' }); return; }

  const id = created.discussion.id;

  const runner = join(__dirname, '圆桌后台跑.mjs');
  const child = spawn(process.execPath, [runner, id], {
    detached: true,
    stdio: 'ignore',
    cwd: ROOT,
    windowsHide: true,
  });
  child.unref();

  // 在这里同步等待（最多 5 分钟）
  await doWait(id, 300);
}

// ============ 分发 ============
if (cmd === 'start') {
  await doStart(argv.slice(1).join(' '));
} else if (cmd === 'status') {
  doStatus(argv[1]);
} else if (cmd === 'wait') {
  await doWait(argv[1], argv[2]);
} else if (cmd === 'run') {
  await doRun(argv.slice(1).join(' '));
} else {
  out({
    ok: false,
    error: '用法：node 04-运行时/圆桌.mjs start|status|wait|run "议题"',
    commands: {
      start: 'node 04-运行时/圆桌.mjs start "议题"   立即返回 discussionId',
      status: 'node 04-运行时/圆桌.mjs status <id>    查进度',
      wait: 'node 04-运行时/圆桌.mjs wait <id>        等结论',
      run: 'node 04-运行时/圆桌.mjs run "议题"       一次跑完',
    },
  });
}
