#!/usr/bin/env node
/**
 * 圆桌成员.mjs —— 让一位圆桌成员就当前议题发言
 *
 * 为什么独立成脚本：工作台服务端（server.mjs）是纯 HTTP 层，
 * 不该直接塞 DSH RPC 的鉴权逻辑；这里封装好，服务端只 spawn 它。
 *
 * 用法（由 server.mjs 调用）：
 *   node 04-运行时/圆桌成员.mjs --json '<JSON参数>'
 *
 * 参数（stdin 传 JSON 更安全，避免命令行引号问题）：
 *   {
 *     "member": { "id","name","avatar","role","model" },
 *     "topic": "当前议题",
 *     "history": [{ "name","role","text" }, ...],   // 之前的发言，按时间顺序
 *     "round": 2                                     // 第几轮
 *   }
 *
 * 输出：{ ok: true, text: "发言内容", sessionId: "..." }
 *
 * 设计要点：
 *   - 每位成员用**独立会话**（按 role 命名），这样它有自己的记忆，越聊越懂行
 *   - 把历史发言全部塞进 prompt，成员才能针对别人反驳
 *   - 会话按 <成员id> 复用，不每次新建（省 token、有连续性）
 */

import { readBrowserSecret, mintCookie } from '../07-网页外壳/dsh-proxy.mjs';
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MEMBER_STATE = join(ROOT, '02-场景', 'data-model', '圆桌讨论', '_成员会话.json');

const BASE = process.env.DSH_GUI_BASE || 'http://127.0.0.1:3080';

// ---------- 读参数 ----------
// 三种来源，按优先级：
//   ① 工作台服务端写的临时文件 04-运行时/.rt-in.json（最稳，无时序问题）
//   ② 环境变量 RT_INPUT
//   ③ stdin（手动测试用）
const INPUT_FILE = join(dirname(fileURLToPath(import.meta.url)), '.rt-in.json');

function readInput() {
  // ① 临时文件
  if (existsSync(INPUT_FILE)) {
    try {
      const raw = readFileSync(INPUT_FILE, 'utf8');
      return Promise.resolve(JSON.parse(raw));
    } catch (e) {
      return Promise.reject(new Error('参数文件不是合法 JSON：' + e.message));
    }
  }

  // ② 环境变量
  const fromEnv = process.env.RT_INPUT;
  if (fromEnv) {
    try { return Promise.resolve(JSON.parse(fromEnv)); }
    catch (e) { return Promise.reject(new Error('RT_INPUT 不是合法 JSON：' + e.message)); }
  }

  // ③ stdin
  return new Promise((resolvePromise, reject) => {
    let buf = '';
    let done = false;
    const finish = (val) => { if (done) return; done = true; resolvePromise(val); };

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { buf += c; });
    process.stdin.on('end', () => {
      try { finish(JSON.parse(buf)); }
      catch (e) { reject(new Error('stdin 不是合法 JSON：' + e.message)); }
    });
    process.stdin.on('error', () => finish({}));
  });
}

// ---------- DSH RPC ----------
function authCookie() {
  const s = readBrowserSecret();
  if (!s.ok) throw new Error(`读不到 DSH 密钥：${s.error}`);
  const ck = mintCookie(s.secret, new URL(BASE).host);
  return `${ck.name}=${ck.value}`;
}

function makeRpc(cookie) {
  return async function rpc(method, args, timeoutMs = 180000) {
    const r = await fetch(`${BASE}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method, payload: { args } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: r.status, j, text };
  };
}

// ---------- 成员会话缓存 ----------
function loadMemberSessions() {
  try { return JSON.parse(readFileSync(MEMBER_STATE, 'utf8')); } catch { return {}; }
}
function saveMemberSessions(o) {
  try {
    mkdirSync(dirname(MEMBER_STATE), { recursive: true });
    writeFileSync(MEMBER_STATE, JSON.stringify(o, null, 2) + '\n', 'utf8');
  } catch { /* 忽略写失败 */ }
}

/** 确保成员有会话；没有就建一个（标题=角色名，方便在 DSH 里辨认） */
async function ensureSession(rpc, member) {
  const store = loadMemberSessions();
  const key = member.id;

  if (store[key]) {
    // 验证会话还在（可能被用户删了）
    const chk = await rpc('session/projections', { request: { sessionId: store[key] } }, 15000).catch(() => null);
    if (chk && chk.status === 200 && chk.j?.result?.ok) return store[key];
  }

  const c = await rpc('session/create', { request: { cwd: ROOT } });
  const sid = c.j?.result?.value?.sessionId;
  if (!sid) throw new Error(`建会话失败：HTTP ${c.status} ${String(c.text).slice(0, 200)}`);

  await rpc('session/rename', {
    request: { sessionId: sid, title: `${member.name}（${member.role}）` },
  }, 15000).catch(() => null);

  store[key] = sid;
  saveMemberSessions(store);
  return sid;
}

/**
 * 读会话最新一轮的**完整回答**
 *
 * ⚠️ 这里踩过一个坑：`session/projections` 的 `turnOutline[].response` 是**预览**，
 *    超过约 100 字会被截断成「…」。当年只看这个字段，导致主持人总结永远缺最后一句
 *    「各位还有异议吗」。
 *
 * 真正完整的文本在会话文件的 `assistant/message` 事件里：
 *   <sessionDir>/session.v4.jsonl.zstd   ← zstd 压缩的 JSONL
 *   事件 data.message.content[] 里 type==='text' 的部分拼起来就是完整回答。
 */
function sessionDirOf(sid) {
  // 会话按工作区分目录，这里两个候选都试（看扩展时可能会变）
  const roots = [
    join(ROOT, '..', 'DSH-Home', 'sessions'),
  ];
  // 更快：直接扫 DSH_HOME
  const home = process.env.DSH_HOME || 'D:\\DSH-Home';
  const base = join(home, 'sessions');
  try {
    for (const ws of readdirSync(base)) {
      const d = join(base, ws, sid);
      if (existsSync(d)) return d;
    }
  } catch { /* ignore */ }
  return null;
}

function readFullReplyFromDisk(sid) {
  try {
    const dir = sessionDirOf(sid);
    if (!dir) return null;
    const files = readdirSync(dir).filter((f) => f.endsWith('.zstd') || f.endsWith('.jsonl'));
    if (!files.length) return null;

    const f = files[0];
    const abs = join(dir, f);
    let text;
    if (f.endsWith('.zstd')) {
      text = zstdDecompressSync(readFileSync(abs)).toString('utf8');
    } else {
      text = readFileSync(abs, 'utf8');
    }

    const events = text.trim().split('\n')
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);

    // 取最后一个含 text 的 assistant/message
    const msgs = events.filter((e) => e.type === 'assistant/message');
    for (let i = msgs.length - 1; i >= 0; i--) {
      const content = msgs[i].data?.message?.content || [];
      const out = content.filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
      if (out) return out;
    }
    return null;
  } catch {
    return null;
  }
}

/** 读会话最新一轮的回答（先试磁盘完整版，退回 projections 预览版） */
async function readLastReply(rpc, sid, expectAfterSeq) {
  for (let i = 0; i < 40; i++) {
    const p = await rpc('session/projections', { request: { sessionId: sid } }, 20000);
    const v = p.j?.result?.value;
    if (v) {
      const turns = v.values?.turnOutline || [];
      const last = turns[turns.length - 1];
      // 有回答、且事件序号前进了，说明这轮完成了
      if (last && last.response && (!expectAfterSeq || (v.asOfSeq || 0) > expectAfterSeq)) {
        // 先等一小会儿让文件落盘，再读完整版
        await new Promise((r) => setTimeout(r, 800));
        const full = readFullReplyFromDisk(sid);
        return full || last.response;
      }
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return null;
}

// ---------- 组装 prompt ----------
//
// 三种模式：
//   open      —— 主持人开场：宣布议题、说明讨论方式、点第一位专家
//   speak     —— 专家发言：给立场、可反驳前面的人
//   summarize —— 主持人总结：归纳本轮要点、指出分歧、询问有无异议
function buildPrompt(member, topic, history, round, mode, expertCount) {
  const lines = [];
  const isHost = mode === 'open' || mode === 'summarize';

  lines.push(`你是「${member.name}」，角色：${member.role}。`);
  lines.push('');
  lines.push('> ⛔ **这是会议发言，不是任务执行。**');
  lines.push('> 不要调用任何工具（不要读文件、不要跑命令、不要搜索）。');
  lines.push('> 只凭你已经知道的信息和上面提供的会议记录发言，直接输出你的观点。');
  lines.push('> 需要数据支撑的地方，说"据我所知/我记得"，不要去查。');
  lines.push('');

  // ---- 角色定位 ----
  lines.push('## 你的角色定位');
  if (member.role === '主持人') {
    lines.push('你是这场专家会议的**主持人**。你的职责不是给技术方案，而是：');
    lines.push('- 把控讨论节奏，确保议题聚焦');
    lines.push('- 归纳各方观点，把「一致」和「分歧」分开说清楚');
    lines.push('- 在总结时明确「下一步做什么」，不要含糊');
    lines.push('- 保持中立，不站队，但要指出谁说得对、谁的理由不成立');
  } else {
    const roleHint = {
      '方案设计': '你负责设计技术方案：给出可执行的步骤、衡量标准、风险点。要具体到「怎么做」，不要空泛。',
      '数据工程': '你负责数据侧：标签构建、口径核实、数据质量。你最关心「这个数字可信吗」「口径对不对」。',
      '特征工程': '你负责特征与样本：防泄漏、切分方案、特征有效性。你会质疑「这个特征是不是用了未来信息」。',
      '建模': '你负责模型训练与调参：指标对比、过拟合、模型选型。你要用具体数字说话。',
      '评估': '你是评审官：负责挑毛病、找漏洞、卡验收标准。你的职责是**质疑**，不是附议。看到不严谨的地方必须指出。',
    };
    lines.push(roleHint[member.role] || `你负责${member.role}相关的工作。`);
  }
  lines.push('');

  // ---- 议题 ----
  lines.push('## 会议议题');
  lines.push(topic);
  lines.push('');

  // ---- 历史 ----
  const others = (history || []).filter((h) => h.name !== member.name);
  const selfSaid = (history || []).filter((h) => h.name === member.name);

  if (others.length > 0 || selfSaid.length > 0) {
    lines.push(`## 会议记录（第 ${round} 轮）`);
    if (others.length === 0) {
      lines.push('（还没有其他人发言）');
    } else {
      for (const h of others) {
        lines.push(`**${h.name}（${h.role}）**：${h.text}`);
        lines.push('');
      }
    }
    if (selfSaid.length > 0) {
      lines.push('（你自己之前说过的话，不要重复）');
      lines.push('');
    }
  }

  // ---- 任务 ----
  lines.push('## 你现在要做什么');

  if (mode === 'open') {
    lines.push(`这是会议开始。你要做**开场**：`);
    lines.push(`1. 用一两句话把议题说清楚——大家要解决的核心问题是什么`);
    lines.push(`2. 说明讨论方式：${expertCount} 位专家依次发言，可以互相反驳，最后你来总结`);
    lines.push('3. 点出这个议题最关键的 1~2 个待决点，让大家有话可接');
    lines.push('4. 控制在 120 字以内，然后请第一位专家发言');
    lines.push('');
    lines.push('**不要**自己给技术方案，那是专家的活。');
  } else if (mode === 'summarize') {
    lines.push('本轮专家发言结束。你要做**总结**，并**自己判断是否已达成共识**。');
    lines.push('');
    lines.push('先写正文，分三块，每块简短：');
    lines.push('- **共识**：一致同意的点（最多 3 条，每条一句话）');
    lines.push('- **分歧**：谁和谁意见不同、争什么（确实没有就写「无分歧」）');
    lines.push('- **下一步**：明确该做什么');
    lines.push('');
    lines.push('正文写完后，**最后必须单独输出一行机器可读的判断**，格式严格如下：');
    lines.push('');
    lines.push('    [CONSENSUS: YES]');
    lines.push('');
    lines.push('（就是方括号包起来的一行，不要加代码块标记，不要加别的字）');
    lines.push('');
    lines.push('判断规则：');
    lines.push('- 如果**没有任何实质分歧**（双方观点不冲突、或只是先后顺序不同），输出 `[CONSENSUS: YES]`');
    lines.push('- 如果**存在实质分歧**（对做什么/怎么做/验收标准有真正冲突），输出 `[CONSENSUS: NO]`');
    lines.push('- 「预防性提醒」「补充建议」不算分歧；只有**立场冲突**才算');
    lines.push('');
    lines.push('这一行必须出现且只能是 YES 或 NO。总长度控制在 280 字以内。');
  } else if (mode === 'conclude') {
    lines.push('会议结束。你要出**最终结论**。你现在的身份是**裁决人**，不是记录员：');
    lines.push('讨论中的分歧由你拍板，必须给出唯一可执行的方向，不允许「都保留、看情况」。');
    lines.push('');
    lines.push('格式：');
    lines.push('1. **最终决定**：一句话说清「做什么」。必须是单一方案，不许写「A 或 B 均可」');
    lines.push('2. **关键依据**：支撑这个决定的最重要 2~3 条理由（来自讨论中的具体论据/数字）');
    lines.push('3. **裁决**：逐个列出讨论中未被采纳的意见，格式为「否决 X 的意见（理由）→ 采用 Y，因为 Z」。');
    lines.push('   每条必须明确「否决了谁、依据什么、为什么他的理由在这件事上不成立或不优先」；');
    lines.push('   确实没有实质分歧时写「无实质分歧」。');
    lines.push('4. **下一步清单**：按顺序列出要做的 3~5 件事，每件要具体到「谁/做什么/验收标准」');
    lines.push('');
    lines.push('硬性要求：');
    lines.push('- 不允许出现「分歧保留」「待定」「视情况而定」这类不下判断的表述；');
    lines.push('- 如果某个分歧因**信息不足**无法裁决，那就在决定里写「先做最小验证来消除该不确定性」，');
    lines.push('  并把它写进下一步清单第 1 条 —— 这是唯一允许的「暂缓」形式，且必须有明确验证动作；');
    lines.push('- 你的决定会被直接执行，所以要敢于承担判断，不要把所有意见都摊给读者去选。');
    lines.push('');
    lines.push('控制在 400 字以内。不要客套，不要复述讨论过程。');
  } else {
    lines.push('就上面这个议题，用你的专业视角发言。要求：');
    lines.push('1. **直接给观点和理由**，不要复述议题、不要说「好的我来分析」这类客套话');
    lines.push('2. **可以反驳** —— 不同意谁就直接 @他 并说明理由；同意也要说清补充什么');
    lines.push('3. 用具体数字/事实支撑，别讲空话');
    lines.push('4. 控制在 150 字以内');
    lines.push('5. 如果你前面已经发过言，这次只补充新的、或针对别人的质疑回应');
  }

  return lines.join('\n');
}

// ---------- 输出 ----------
// 同时写 stdout 和结果文件。
// 为什么写文件：服务端用 stdio:'ignore' 起子进程（避免 Windows 管道阻塞），
// 所以它只能轮询结果文件拿结果。
const OUT_FILE = join(dirname(fileURLToPath(import.meta.url)), '.rt-out.json');

function emit(obj) {
  const line = JSON.stringify(obj);
  try { process.stdout.write(line + '\n'); } catch { /* 忽略 */ }
  try { writeFileSync(OUT_FILE, line + '\n', 'utf8'); } catch { /* 忽略 */ }
}

// ---------- 主流程 ----------
async function main() {
  const input = await readInput();
  const { member, topic, history = [], round = 1, mode = 'speak', expertCount = 5 } = input;

  if (!member || !topic) {
    emit({ ok: false, error: '缺少 member 或 topic' });
    return;
  }

  const cookie = authCookie();
  const rpc = makeRpc(cookie);

  const sid = await ensureSession(rpc, member);

  // 记下当前序号，用来判断新回复
  const before = await rpc('session/projections', { request: { sessionId: sid } }, 15000).catch(() => null);
  const beforeSeq = before?.j?.result?.value?.asOfSeq || 0;

  const prompt = buildPrompt(member, topic, history, round, mode, expertCount);

  const send = await rpc('session/prompt', {
    request: {
      requestId: 'rt-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      sessionId: sid,
      mode: 'queue',
      content: [{ type: 'text', text: prompt }],
    },
  });

  if (send.status !== 200 || send.j?.result?.ok === false) {
    emit({
      ok: false,
      error: `发送失败 HTTP ${send.status}：${String(send.text).slice(0, 300)}`,
    });
    return;
  }

  const reply = await readLastReply(rpc, sid, beforeSeq);
  if (!reply) {
    emit({ ok: false, error: '等待回复超时', sessionId: sid });
    return;
  }

  let text = String(reply).trim();
  let consensus = null;

  // summarize 模式：解析 [CONSENSUS: YES/NO]，并把标记行从展示文本里去掉
  if (mode === 'summarize') {
    const m = text.match(/\[CONSENSUS:\s*(YES|NO)\s*\]/i);
    if (m) {
      consensus = m[1].toUpperCase() === 'YES';
      // 去掉标记行（可能带 markdown 代码块包裹）
      text = text
        .replace(/```[^`]*\[CONSENSUS:\s*(?:YES|NO)\s*\][^`]*```/gi, '')
        .replace(/\[CONSENSUS:\s*(?:YES|NO)\s*\]/gi, '')
        .trim();
    }
    // 兜底：模型没给标记时，按关键词猜
    if (consensus === null) {
      const hasNoDiv = /无分歧|暂无重大分歧|没有实质分歧|无实质分歧/.test(text);
      consensus = hasNoDiv;
    }
  }

  emit({
    ok: true,
    text,
    consensus,          // summarize 时是 true/false；其它模式是 null
    sessionId: sid,
    memberId: member.id,
  });
}

main().catch((e) => {
  emit({ ok: false, error: e.message });
});
