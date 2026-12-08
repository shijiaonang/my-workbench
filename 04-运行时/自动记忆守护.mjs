#!/usr/bin/env node
/**
 * 自动记忆守护.mjs —— 让记忆自己长大
 *
 * 设计（2026-12-01）：
 *   用户要求「自动记忆系统，记忆会自己长大」。
 *   原来所有记忆更新都靠手动跑 写回.mjs，实际上 6/8 场景 15 天没更新。
 *
 * 本守护做三件事，全部基于**真实的会话日志**，不靠 AI 自觉：
 *
 *   1) 监听每个场景对应的 DSH 会话日志（.jsonl.zstd），增量读取
 *      发现有新的 turn/end（一轮对话结束）→ 提取「用户说了什么 / 用了什么工具 / 改了哪些文件」
 *
 *   2) 把这一轮摘要追加到 场景私有记忆.md 的「§〇 当前交接 → 3) 私有记忆变更」
 *      同时更新「4) 下一步 / 卡点」里能推断的部分（保留人工写的）
 *
 *   3) 处理画像：把本轮出现的关键信号追加到 画像参考.md
 *      （只写明显是「用户偏好/习惯」的句子，不乱猜）
 *
 * 关键设计原则：
 *   · **纯追加，不覆盖人写的内容**（主权分明）
 *   · **幂等**：记住已处理到哪个 seq，重启不会重复写
 *   · **不依赖 AI**：纯 JS 解析日志，不花 token，不会「忘记」
 *   · **失败不影响 DSH**：守护挂了自己退出，记忆文件不受损
 *
 * 用法：
 *   node 04-运行时/自动记忆守护.mjs            跑一轮（适合定时任务）
 *   node 04-运行时/自动记忆守护.mjs --watch    常驻监听（每 60 秒扫一次）
 *   node 04-运行时/自动记忆守护.mjs --dry      只报告不写入
 *   node 04-运行时/自动记忆守护.mjs --scene X  只处理一个场景
 *   node 04-运行时/自动记忆守护.mjs --backfill 回溯处理所有历史（首次用）
 *
 * 状态文件：05-归档/记忆守护状态.json （记录每个会话处理到哪个 seq）
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const STATE_FILE = join(ROOT, '05-归档', '记忆守护状态.json');
const PROFILE_REF = join(ROOT, '01-共享层', '画像参考.md');
const SESSIONS_ROOT = join(process.env.DSH_HOME || 'D:\\DSH-Home', 'sessions');

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const WATCH = argv.includes('--watch');
const asJson = argv.includes('--json');
const onlyScene = (() => { const i = argv.indexOf('--scene'); return i >= 0 ? argv[i + 1] : null; })();

const MAX_LINES_PER_TURN = 3;      // 一次最多记几条变更（防刷屏）
const KEEP_RECENT = 12;            // 交接区保留最近 N 条变更

// ---------------- 工具 ----------------
function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } }
function writeText(p, s) {
  const dir = dirname(p);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(p, s, 'utf8');
}
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nowHM() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 读状态 */
function loadState() {
  const raw = readText(STATE_FILE);
  if (!raw) return { version: 1, sessions: {} };
  try { return JSON.parse(raw); } catch { return { version: 1, sessions: {} }; }
}
function saveState(s) {
  if (DRY) return;
  writeText(STATE_FILE, JSON.stringify(s, null, 2));
}

/** 场景 → sessionId 映射 */
function sceneSessions() {
  const out = [];
  if (!existsSync(SCENE_DIR)) return out;
  for (const name of readdirSync(SCENE_DIR)) {
    const dir = join(SCENE_DIR, name);
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    const cfgPath = join(dir, '场景.json');
    if (!existsSync(cfgPath)) continue;
    let cfg;
    try { cfg = JSON.parse(readText(cfgPath)); } catch { continue; }
    const sid = cfg?.session?.sessionId;
    if (!sid) continue;
    if (onlyScene && name !== onlyScene) continue;
    const memDir = join(dir, '记忆');
    out.push({
      scene: name,
      sessionId: sid,
      memoryFile: join(memDir, '场景私有记忆.md'),
      memDir,
    });
  }
  return out;
}

/** 找会话日志文件（可能在任意 workspace 子目录下） */
function findSessionLog(sessionId) {
  if (!existsSync(SESSIONS_ROOT)) return null;
  let dirs;
  try { dirs = readdirSync(SESSIONS_ROOT); } catch { return null; }
  for (const ws of dirs) {
    const candidate = join(SESSIONS_ROOT, ws, sessionId);
    if (!existsSync(candidate)) continue;
    let files;
    try { files = readdirSync(candidate).filter((f) => f.endsWith('.zstd') || f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      return join(candidate, f);
    }
  }
  return null;
}

/** 解压读日志，返回记录数组 */
function readSessionLog(path) {
  let buf;
  try { buf = readFileSync(path); } catch { return []; }
  let text;
  try {
    text = path.endsWith('.zstd') ? zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* 跳过坏行 */ }
  }
  return out;
}

/** 从一批记录里抽出「轮次摘要」 */
function extractTurns(records, fromSeq) {
  const turns = [];
  let cur = null;

  const isInjected = (t) => {
    const s = String(t || '').trim();
    if (!s) return true;
    if (s.startsWith('<system-reminder>')) return true;
    if (s.startsWith('Current runtime context')) return true;
    if (s.startsWith('Time sampled while')) return true;
    if (s.startsWith('You are a helpful assistant')) return true;
    if (s.startsWith('The user opened')) return true;
    return false;
  };

  for (const o of records) {
    const seq = typeof o.seq === 'number' ? o.seq : 0;
    if (seq <= fromSeq) continue;

    if (o.type === 'turn/start') {
      // 记下这一轮发生的真实时间（日志里有 time 毫秒），供后面写记忆用
      cur = {
        turn: o.data?.turn ?? 0,
        userText: '',
        tools: new Set(),
        files: new Set(),
        seq,
        time: typeof o.time === 'number' ? o.time : null,
      };
      continue;
    }
    if (!cur) continue;

    if (o.type === 'user/message') {
      const c = o.data?.content;
      if (Array.isArray(c)) {
        for (const part of c) {
          if (part?.type === 'text' && !isInjected(part.text) && !cur.userText) {
            cur.userText = String(part.text).trim();
          }
        }
      }
    }

    if (o.type === 'tool/call') {
      const name = o.data?.name || o.data?.toolName;
      if (name) cur.tools.add(String(name));
      // 从工具参数里捡出改过的文件
      const args = JSON.stringify(o.data?.arguments || o.data?.args || {});
      for (const m of args.matchAll(/"([^"\\]{4,80}\.(?:mjs|js|py|json|md|css|html|yml|yaml))"/g)) {
        cur.files.add(m[1]);
      }
    }

    if (o.type === 'turn/end') {
      cur.endSeq = seq;
      turns.push(cur);
      cur = null;
    }
  }
  return turns;
}

/**
 * 把一轮摘要转成一行记忆
 *
 * ⚠️ 日期用**这一轮发生的真实时间**（日志里的 time 毫秒），
 *    不是「现在」。否则回溯历史时会全写成今天，那是假记忆。
 */
function turnToLine(t) {
  const who = t.userText ? t.userText.replace(/\s+/g, ' ').slice(0, 70) : '';
  const toolList = [...t.tools].filter((x) => x !== 'screenshot');
  const fileList = [...t.files].slice(0, 3);

  const parts = [];
  if (who) parts.push(`「${who}」`);
  if (fileList.length) parts.push(`改 ${fileList.join('、')}`);
  if (toolList.length && !fileList.length) parts.push(`用 ${toolList.slice(0, 4).join('/')}`);

  if (!parts.length) return null;

  // 用真实时间
  let stamp;
  if (t.time) {
    const d = new Date(t.time);
    const p = (n) => String(n).padStart(2, '0');
    stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } else {
    stamp = `${today()} ${nowHM()}`;
  }

  return `- ${stamp}｜${parts.join('，')}`;
}

/** 在记忆文件里追加/维护「3) 私有记忆变更」 */
function appendChange(memoryFile, lines) {
  let text = readText(memoryFile);
  if (!text) return { ok: false, error: '记忆文件不存在' };

  const marker = /^###\s*3\)\s*私有记忆变更\s*$/m;
  const m = text.match(marker);
  if (!m) return { ok: false, error: '找不到「3) 私有记忆变更」小节' };

  const start = m.index + m[0].length;
  const rest = text.slice(start);
  const nextH3 = rest.search(/^###\s/m);
  const segEnd = nextH3 >= 0 ? start + nextH3 : text.length;
  const seg = text.slice(start, segEnd);

  // 现有条目（保持原有顺序，新的追加到末尾）
  const existing = seg.split(/\r?\n/).filter((l) => /^-\s/.test(l.trim()));

  // 去重：完全相同的不重复加
  const added = [];
  for (const l of lines) {
    if (!existing.some((e) => e.trim() === l.trim())) {
      existing.push(l);
      added.push(l);
    }
  }
  if (!added.length) return { ok: true, added: 0 };

  // 只保留最近 KEEP_RECENT 条（防无限膨胀）
  const head = existing.slice(0, Math.max(0, existing.length - KEEP_RECENT));
  const kept = existing.slice(-KEEP_RECENT);

  let newSeg = '\n';
  if (head.length) {
    newSeg += `> 更早的 ${head.length} 条变更已折叠（保留最近 ${KEEP_RECENT} 条）\n`;
  }
  newSeg += kept.join('\n') + '\n\n';

  const out = text.slice(0, start) + newSeg + text.slice(segEnd);
  if (!DRY) writeText(memoryFile, out);
  return { ok: true, added: added.length, kept: kept.length, folded: head.length };
}

/**
 * 画像信号识别：只认真实的「偏好/习惯」表达
 *
 * ⚠️ 2026-12-01 质检后收紧。初版规则太松，把下面这些误判成画像信号：
 *     · "不要读任何文件、不要调用任何工具" ← 测试脚本指令，不是习惯
 *     · "别人某个插件怎么实现的"           ← 问问题，不是偏好
 *     · "别映射表_建模版.csv"              ← "别" 开头被误匹配
 *   现在加四道过滤：疑问句、测试指令、纯文件名、太短。
 */
function detectProfileSignals(turn) {
  const t = String(turn.userText || '').trim();
  if (!t || t.length < 8) return [];

  // 过滤 1：疑问句一律不算（问问题 ≠ 表达偏好）
  if (/[？?]\s*$/.test(t)) return [];
  if (/^(为什么|怎么|如何|什么|哪里|哪个|是不是|能不能|可不可以|有没有|是否)/.test(t)) return [];

  // 过滤 2：测试/自动化指令不算
  if (/(不要读|不要调用|不要开始干活|只回一句|已读|收到即可)/.test(t)) return [];

  // 过滤 3：纯文件名/路径不算
  if (/^[\w\u4e00-\u9fa5._\-\\/:]+\.[a-z]{2,5}$/i.test(t)) return [];

  const signals = [];

  const patterns = [
    /我希望[^。！？\n]{6,70}/,                                        // 需求表达
    /我(?:更|比较|特别|最)?(?:喜欢|讨厌|习惯|不喜欢)[^。！？\n]{5,70}/,
    /以后(?:都|要|别|不要)[^。！？\n]{6,70}/,                          // 长期约定
    /(?:^|[，。；])记住[^。！？\n]{6,70}/,                             // 显式记忆指令
    /不要(?:再|总是|每次)[^。！？\n]{6,70}/,
    /我的?(?:习惯|偏好|风格|要求)是[^。！？\n]{5,70}/,
  ];

  for (const re of patterns) {
    const m = t.match(re);
    if (!m) continue;
    const s = m[0].trim();
    if (s.length < 8) continue;
    signals.push(s);
  }

  return [...new Set(signals)];
}

/**
 * 把画像信号追加到 画像参考.md
 *
 * ⚠️ 2026-12-01 两次修 bug 的记录（都很重要，别再犯）：
 *
 *   ① 初版用 `lines.findIndex(l => l.trim() === header)` 精确匹配 `### console`，
 *      但真实标题是 `### console（控制台）` → 永久匹配失败 → 总走「新建区块」。
 *
 *   ② 改成前缀匹配后仍出事故：去重用了 `text.includes(line)`（**全文件范围**），
 *      插入点又用 `splice` 按可变行号计算；多个场景连续写入时行号漂移，
 *      结果把新条目插到了**文件第 1 行**（标题之前），整个文件结构被打乱。
 *
 *   现在的做法：**解析成「头部 + 区块数组」再整体重建**，
 *   每个场景的条目只在自己的区块里增删，绝不跨区、绝不改动头部。
 */
function appendProfileSignals(scene, signals) {
  if (!signals.length) return { ok: true, added: 0 };
  const text = readText(PROFILE_REF);
  if (!text) return { ok: false, error: '画像参考不存在' };

  // ---- 解析：头部（第一个 ### 之前）+ 各区块 ----
  const lines = text.split(/\r?\n/);
  const firstH3 = lines.findIndex((l) => /^###\s/.test(l));
  const headLines = firstH3 >= 0 ? lines.slice(0, firstH3) : lines.slice();
  const blocks = [];   // { title, bodyLines }

  if (firstH3 >= 0) {
    let curBlock = null;
    for (let i = firstH3; i < lines.length; i++) {
      const l = lines[i];
      if (/^###\s/.test(l)) {
        if (curBlock) blocks.push(curBlock);
        curBlock = { title: l, bodyLines: [] };
      } else if (curBlock) {
        curBlock.bodyLines.push(l);
      }
    }
    if (curBlock) blocks.push(curBlock);
  }

  // ---- 找目标区块（前缀匹配 ### <scene>）----
  const esc = scene.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^###\\s*' + esc + '(?:$|\\s|（|\\()');
  let target = blocks.find((b) => re.test(b.title.trim()));

  if (!target) {
    target = { title: '### ' + scene, bodyLines: [] };
    blocks.push(target);
  }

  // ---- 去重：只在**本区块**内判重（避免跨场景误杀）----
  const existing = target.bodyLines.filter((l) => /^-\s*\[/.test(l.trim()));
  const newLines = [];
  for (const s of signals) {
    const line = `- [${today()}] ${s}`;
    const thumb = s.slice(0, 30);   // 用内容前缀判重，容忍日期不同
    if (existing.some((e) => e.includes(thumb))) continue;
    newLines.push(line);
  }
  if (!newLines.length) return { ok: true, added: 0 };

  // ---- 插到本区块最后一条 - [ 之后；没有条目就紧跟标题 ----
  const body = target.bodyLines.slice();
  let lastItem = -1;
  for (let i = 0; i < body.length; i++) {
    if (/^-\s*\[/.test(body[i].trim())) lastItem = i;
  }
  if (lastItem >= 0) {
    body.splice(lastItem + 1, 0, ...newLines);
  } else {
    // 标题后可能紧跟空行，插在第一个非空行之前
    let insertAt = 0;
    while (insertAt < body.length && body[insertAt].trim() === '') insertAt++;
    body.splice(insertAt, 0, ...newLines);
  }
  target.bodyLines = body;

  // ---- 重建整个文件 ----
  const out = [];
  out.push(...headLines);
  for (const b of blocks) {
    out.push(b.title);
    out.push(...b.bodyLines);
  }
  let result = out.join('\n').replace(/\n{3,}/g, '\n\n');

  if (!DRY) writeText(PROFILE_REF, result);
  return { ok: true, added: newLines.length };
}

/** 处理一个场景 */
function processScene(state, info) {
  const logPath = findSessionLog(info.sessionId);
  if (!logPath) return { scene: info.scene, skipped: '找不到会话日志' };
  if (!existsSync(info.memoryFile)) return { scene: info.scene, skipped: '没有记忆文件' };

  const records = readSessionLog(logPath);
  if (!records.length) return { scene: info.scene, skipped: '日志为空或解压失败' };

  const maxSeq = records.reduce((n, o) => Math.max(n, typeof o.seq === 'number' ? o.seq : 0), 0);
  const prev = state.sessions[info.sessionId] || { lastSeq: -1 };
  const fromSeq = prev.lastSeq;

  if (maxSeq <= fromSeq) return { scene: info.scene, skipped: '没有新内容', lastSeq: maxSeq };

  const turns = extractTurns(records, fromSeq).filter((t) => t.turn > 0);
  if (!turns.length) {
    state.sessions[info.sessionId] = { lastSeq: maxSeq, at: new Date().toISOString() };
    return { scene: info.scene, turns: 0, lastSeq: maxSeq };
  }

  // 生成记忆行（最近的几轮）
  const recent = turns.slice(-MAX_LINES_PER_TURN);
  const lines = recent.map(turnToLine).filter(Boolean);

  // 画像信号（只从最近几轮抽）
  const allSignals = [];
  for (const t of turns) allSignals.push(...detectProfileSignals(t));

  const memResult = lines.length ? appendChange(info.memoryFile, lines) : { ok: true, added: 0 };
  const profResult = allSignals.length ? appendProfileSignals(info.scene, allSignals) : { ok: true, added: 0 };

  state.sessions[info.sessionId] = { lastSeq: maxSeq, at: new Date().toISOString() };

  return {
    scene: info.scene,
    turns: turns.length,
    written: memResult.added || 0,
    profile: profResult.added || 0,
    lastSeq: maxSeq,
    errors: [memResult.error, profResult.error].filter(Boolean),
  };
}

/** 跑一轮 */
function runOnce() {
  const state = loadState();
  const scenes = sceneSessions();
  const results = [];

  for (const info of scenes) {
    try {
      results.push(processScene(state, info));
    } catch (e) {
      results.push({ scene: info.scene, error: e.message });
    }
  }

  saveState(state);
  return results;
}

// ---------------- 主流程 ----------------
if (WATCH) {
  const INTERVAL = 60 * 1000;
  console.log('');
  console.log('  自动记忆守护 · 常驻模式');
  console.log('  ' + '─'.repeat(50));
  console.log('  每 60 秒扫描一次会话日志，有新对话就写进记忆');
  console.log('  状态文件：' + STATE_FILE);
  console.log('  Ctrl+C 退出');
  console.log('');

  const tick = () => {
    const t = new Date().toTimeString().slice(0, 8);
    try {
      const rs = runOnce();
      const active = rs.filter((r) => (r.written || 0) > 0 || (r.profile || 0) > 0 || r.error);
      if (active.length) {
        console.log(`[${t}] ${active.map((r) =>
          r.error ? `${r.scene}:ERR` : `${r.scene}:+${r.written}条/${r.turns}轮${r.profile ? `+${r.profile}画像` : ''}`
        ).join('  ')}`);
      } else {
        console.log(`[${t}] 无变化`);
      }
    } catch (e) {
      console.log(`[${t}] 出错（不影响 DSH）：${e.message}`);
    }
  };

  tick();
  setInterval(tick, INTERVAL);
} else {
  const results = runOnce();
  if (asJson) {
    emitJson({ ok: true, dry: DRY, results });
  } else {
    console.log('');
    console.log(DRY ? '  自动记忆守护（预览，不写入）' : '  自动记忆守护');
    console.log('  ' + '─'.repeat(56));
    for (const r of results) {
      if (r.error) { console.log(`  ✗ ${r.scene.padEnd(12)} 出错：${r.error}`); continue; }
      if (r.skipped) { console.log(`  ＝ ${r.scene.padEnd(12)} ${r.skipped}`); continue; }
      const bits = [`${r.turns} 轮`];
      if (r.written) bits.push(`写 ${r.written} 条`);
      if (r.profile) bits.push(`画像 +${r.profile}`);
      console.log(`  ✓ ${r.scene.padEnd(12)} ${bits.join('，')}（seq→${r.lastSeq}）`);
      if (r.errors?.length) console.log(`      警告：${r.errors.join('；')}`);
    }
    console.log('  ' + '─'.repeat(56));
    console.log('');
  }
}
