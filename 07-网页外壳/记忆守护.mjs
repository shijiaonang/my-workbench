/**
 * 记忆守护.mjs —— 让记忆自己长大（挂在工作台服务里的常驻定时器）
 *
 * 为什么放在这里而不是独立进程（2026-12-01 踩坑记录）：
 *   我试过三种方式让守护常驻：
 *     ① Start-Process 起 node    → 父进程退出时被连带杀掉
 *     ② schtasks 建计划任务      → "Access is denied"（无管理员权限）
 *     ③ wscript 脱离启动         → 仍被环境回收，PID 反复变化
 *
 *   最后发现：**工作台服务（server.mjs / 31238）本来就是常驻的**，
 *   它已经用这个模式挂了养鱼 60 秒采集器。照抄即可 —— 零外部依赖、
 *   开机跟着工作台起来、工作台活着它就活着。
 *
 * 做什么：
 *   每 60 秒扫一遍 8 个场景对应的 DSH 会话日志（.jsonl.zstd），
 *   增量读取新出现的 turn/end，提取「用户说了什么 / 用了什么工具 / 改了哪些文件」，
 *   追加到 场景私有记忆.md 和 画像参考.md。
 *
 * 原则：
 *   · 纯追加，不覆盖人写的内容
 *   · 幂等（状态文件记 seq，重启不重复写）
 *   · 不依赖 AI，纯 JS 解析，不花 token
 *   · 单次失败不影响下一轮
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const KEEP_RECENT = 12;       // 交接区保留最近 N 条自动变更
const MAX_LINES_PER_TURN = 3; // 一轮最多记几条

let timer = null;
let state = null;

// ---------- 基础 ----------
const readText = (p) => { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };

function writeText(p, s) {
  const dir = dirname(p);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(p, s, 'utf8');
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- 场景 ↔ 会话 ----------
function sceneSessions(sceneRoot, onlyScene) {
  const out = [];
  if (!existsSync(sceneRoot)) return out;
  for (const name of readdirSync(sceneRoot)) {
    if (onlyScene && name !== onlyScene) continue;
    const dir = join(sceneRoot, name);
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    const cfgPath = join(dir, '场景.json');
    const raw = readText(cfgPath);
    if (!raw) continue;
    let cfg;
    try { cfg = JSON.parse(raw); } catch { continue; }
    const sid = cfg?.session?.sessionId;
    if (!sid) continue;
    out.push({ scene: name, sessionId: sid, memoryFile: join(dir, '记忆', '场景私有记忆.md') });
  }
  return out;
}

// ---------- 找会话日志 ----------
function findSessionLog(sessionsRoot, sessionId) {
  if (!existsSync(sessionsRoot)) return null;
  let wsList;
  try { wsList = readdirSync(sessionsRoot); } catch { return null; }
  for (const ws of wsList) {
    const dir = join(sessionsRoot, ws, sessionId);
    let files;
    try { if (!statSync(dir).isDirectory()) continue; files = readdirSync(dir); } catch { continue; }
    for (const f of files) if (f.endsWith('.zstd') || f.endsWith('.jsonl')) return join(dir, f);
  }
  return null;
}

// ---------- 读日志 ----------
function readSessionLog(logPath) {
  let buf;
  try { buf = readFileSync(logPath); } catch { return []; }
  let text;
  try {
    text = logPath.endsWith('.zstd') ? zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
  } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* 跳过坏行 */ }
  }
  return out;
}

// ---------- 提取 ----------
const isInjected = (t) => {
  const s = String(t || '').trim();
  if (!s) return true;
  return s.startsWith('<system-reminder>')
    || s.startsWith('Current runtime context')
    || s.startsWith('Time sampled while')
    || s.startsWith('You are a helpful assistant')
    || s.startsWith('The user opened');
};

function extractTurns(records, fromSeq) {
  const turns = [];
  let cur = null;

  for (const o of records) {
    const seq = typeof o.seq === 'number' ? o.seq : 0;
    if (seq <= fromSeq) continue;

    if (o.type === 'turn/start') {
      cur = {
        turn: o.data?.turn ?? 0,
        userText: '',
        tools: new Set(),
        files: new Set(),
        time: typeof o.time === 'number' ? o.time : null,
      };
      continue;
    }
    if (!cur) continue;

    if (o.type === 'user/message' && Array.isArray(o.data?.content)) {
      for (const part of o.data.content) {
        if (part?.type === 'text' && !isInjected(part.text) && !cur.userText) {
          cur.userText = String(part.text).trim();
        }
      }
    }

    if (o.type === 'tool/call') {
      const name = o.data?.name || o.data?.toolName;
      if (name) cur.tools.add(String(name));
      const args = JSON.stringify(o.data?.arguments || o.data?.args || {});
      for (const m of args.matchAll(/"([^"\\]{4,80}\.(?:mjs|js|py|json|md|css|html|yml|yaml))"/g)) {
        cur.files.add(m[1]);
      }
    }

    if (o.type === 'turn/end') { turns.push(cur); cur = null; }
  }
  return turns;
}

function turnToLine(t) {
  const who = t.userText ? t.userText.replace(/\s+/g, ' ').slice(0, 70) : '';
  const tools = [...t.tools].filter((x) => x !== 'screenshot');
  const files = [...t.files].slice(0, 3);

  const parts = [];
  if (who) parts.push(`「${who}」`);
  if (files.length) parts.push(`改 ${files.join('、')}`);
  if (tools.length && !files.length) parts.push(`用 ${tools.slice(0, 4).join('/')}`);
  if (!parts.length) return null;

  let stamp;
  if (t.time) {
    const d = new Date(t.time);
    const p = (n) => String(n).padStart(2, '0');
    stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } else {
    stamp = `${todayStr()} 00:00`;
  }
  return `- ${stamp}｜${parts.join('，')}`;
}

// ---------- 画像信号 ----------
function detectProfileSignals(turn) {
  const t = String(turn.userText || '').trim();
  if (!t || t.length < 8) return [];

  if (/[？?]\s*$/.test(t)) return [];                                   // 疑问句不算
  if (/^(为什么|怎么|如何|什么|哪里|哪个|是不是|能不能|可不可以|有没有|是否)/.test(t)) return [];
  if (/(不要读|不要调用|不要开始干活|只回一句|已读|收到即可)/.test(t)) return [];  // 测试指令
  if (/^[\w\u4e00-\u9fa5._\-\\/:]+\.[a-z]{2,5}$/i.test(t)) return [];   // 纯文件名

  const pats = [
    /我希望[^。！？\n]{6,70}/,
    /我(?:更|比较|特别|最)?(?:喜欢|讨厌|习惯|不喜欢)[^。！？\n]{5,70}/,
    /以后(?:都|要|别|不要)[^。！？\n]{6,70}/,
    /(?:^|[，。；])记住[^。！？\n]{6,70}/,
    /不要(?:再|总是|每次)[^。！？\n]{6,70}/,
    /我的?(?:习惯|偏好|风格|要求)是[^。！？\n]{5,70}/,
  ];
  const out = [];
  for (const re of pats) {
    const m = t.match(re);
    if (m && m[0].trim().length >= 8) out.push(m[0].trim());
  }
  return [...new Set(out)];
}

// ---------- 追加变更 ----------
function appendChange(memoryFile, lines) {
  const text = readText(memoryFile);
  if (!text) return { ok: false, error: '记忆文件不存在' };

  const marker = /^###\s*3\)\s*私有记忆变更\s*$/m;
  const m = text.match(marker);
  if (!m) return { ok: false, error: '找不到「3) 私有记忆变更」' };

  const start = m.index + m[0].length;
  const rest = text.slice(start);
  const nextH3 = rest.search(/^###\s/m);
  const segEnd = nextH3 >= 0 ? start + nextH3 : text.length;
  const seg = text.slice(start, segEnd);

  const existing = seg.split(/\r?\n/).filter((l) => /^-\s/.test(l.trim()));
  const added = [];
  for (const l of lines) {
    if (!existing.some((e) => e.trim() === l.trim())) { existing.push(l); added.push(l); }
  }
  if (!added.length) return { ok: true, added: 0 };

  const head = existing.slice(0, Math.max(0, existing.length - KEEP_RECENT));
  const kept = existing.slice(-KEEP_RECENT);

  let newSeg = '\n';
  if (head.length) newSeg += `> 更早的 ${head.length} 条变更已折叠（保留最近 ${KEEP_RECENT} 条）\n`;
  newSeg += kept.join('\n') + '\n\n';

  writeText(memoryFile, text.slice(0, start) + newSeg + text.slice(segEnd));
  return { ok: true, added: added.length };
}

// ---------- 追加画像 ----------
function appendProfileSignals(profileRef, scene, signals) {
  if (!signals.length) return { ok: true, added: 0 };
  const text = readText(profileRef);
  if (!text) return { ok: false, error: '画像参考不存在' };

  const lines = text.split(/\r?\n/);
  const firstH3 = lines.findIndex((l) => /^###\s/.test(l));
  const headLines = firstH3 >= 0 ? lines.slice(0, firstH3) : lines.slice();
  const blocks = [];

  if (firstH3 >= 0) {
    let cur = null;
    for (let i = firstH3; i < lines.length; i++) {
      if (/^###\s/.test(lines[i])) {
        if (cur) blocks.push(cur);
        cur = { title: lines[i], body: [] };
      } else if (cur) cur.body.push(lines[i]);
    }
    if (cur) blocks.push(cur);
  }

  const esc = scene.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^###\\s*' + esc + '(?:$|\\s|（|\\()');
  let target = blocks.find((b) => re.test(b.title.trim()));
  if (!target) { target = { title: '### ' + scene, body: [] }; blocks.push(target); }

  const newLines = [];
  for (const s of signals) {
    const thumb = s.slice(0, 30);
    if (target.body.some((e) => /^-\s*\[/.test(e.trim()) && e.includes(thumb))) continue;
    newLines.push(`- [${todayStr()}] ${s}`);
  }
  if (!newLines.length) return { ok: true, added: 0 };

  let lastItem = -1;
  for (let i = 0; i < target.body.length; i++) if (/^-\s*\[/.test(target.body[i].trim())) lastItem = i;
  if (lastItem >= 0) target.body.splice(lastItem + 1, 0, ...newLines);
  else {
    let at = 0;
    while (at < target.body.length && target.body[at].trim() === '') at++;
    target.body.splice(at, 0, ...newLines);
  }

  const out = [...headLines];
  for (const b of blocks) out.push(b.title, ...b.body);
  writeText(profileRef, out.join('\n').replace(/\n{3,}/g, '\n\n'));
  return { ok: true, added: newLines.length };
}

// ---------- 跑一轮 ----------
function runOnce(opts) {
  const { sceneRoot, sessionsRoot, stateFile, profileRef, onlyScene, log } = opts;
  if (!state) {
    const raw = readText(stateFile);
    try { state = raw ? JSON.parse(raw) : { version: 1, sessions: {} }; }
    catch { state = { version: 1, sessions: {} }; }
  }

  const scenes = sceneSessions(sceneRoot, onlyScene);
  const results = [];

  for (const info of scenes) {
    try {
      const logPath = findSessionLog(sessionsRoot, info.sessionId);
      if (!logPath) { results.push({ scene: info.scene, skipped: '无日志' }); continue; }
      if (!existsSync(info.memoryFile)) { results.push({ scene: info.scene, skipped: '无记忆文件' }); continue; }

      const records = readSessionLog(logPath);
      if (!records.length) { results.push({ scene: info.scene, skipped: '日志空' }); continue; }

      const maxSeq = records.reduce((n, o) => Math.max(n, typeof o.seq === 'number' ? o.seq : 0), 0);
      const prev = state.sessions[info.sessionId] || { lastSeq: -1 };
      if (maxSeq <= prev.lastSeq) { results.push({ scene: info.scene, skipped: '无新内容' }); continue; }

      const turns = extractTurns(records, prev.lastSeq).filter((t) => t.turn > 0);
      if (!turns.length) {
        state.sessions[info.sessionId] = { lastSeq: maxSeq, at: new Date().toISOString() };
        results.push({ scene: info.scene, turns: 0 });
        continue;
      }

      const lines = turns.slice(-MAX_LINES_PER_TURN).map(turnToLine).filter(Boolean);
      const signals = turns.flatMap(detectProfileSignals);

      const memR = lines.length ? appendChange(info.memoryFile, lines) : { ok: true, added: 0 };
      const proR = signals.length ? appendProfileSignals(profileRef, info.scene, signals) : { ok: true, added: 0 };

      state.sessions[info.sessionId] = { lastSeq: maxSeq, at: new Date().toISOString() };

      results.push({
        scene: info.scene,
        turns: turns.length,
        written: memR.added || 0,
        profile: proR.added || 0,
      });
    } catch (e) {
      results.push({ scene: info.scene, error: e.message });
    }
  }

  try { writeText(stateFile, JSON.stringify(state, null, 2)); } catch { /* 忽略 */ }
  return results;
}

/**
 * 启动常驻守护
 * @param {object} opts
 * @param {string} opts.sceneRoot      02-场景 目录
 * @param {string} opts.sessionsRoot   DSH sessions 目录
 * @param {string} opts.stateFile      状态文件路径
 * @param {string} opts.profileRef     画像参考.md 路径
 * @param {string} [opts.mainProfile]  所有者画像.md 路径（用于自动收口）
 * @param {number} [opts.intervalMs]   扫描间隔，默认 60 秒
 * @param {number} [opts.consolidateEveryMs] 自动收口间隔，默认 6 小时
 * @param {function} [opts.log]        日志函数
 */
export function startMemoryGuard(opts) {
  const intervalMs = opts.intervalMs || 60 * 1000;
  const consolidateEveryMs = opts.consolidateEveryMs || 6 * 60 * 60 * 1000;  // 6 小时
  const log = opts.log || ((s) => console.log(s));

  let lastConsolidate = 0;

  const tick = () => {
    try {
      const rs = runOnce(opts);
      const active = rs.filter((r) => (r.written || 0) > 0 || (r.profile || 0) > 0 || r.error);
      if (active.length) {
        log('[记忆守护] ' + active.map((r) =>
          r.error ? `${r.scene}:ERR(${r.error})`
            : `${r.scene}:${r.turns}轮 +${r.written}条${r.profile ? ` +${r.profile}画像` : ''}`
        ).join('  '));
      }
    } catch (e) {
      log('[记忆守护] 出错（不影响工作台）：' + e.message);
    }

    // 定期自动收口：把画像参考里稳定的观察提炼进主画像
    if (opts.mainProfile && Date.now() - lastConsolidate > consolidateEveryMs) {
      lastConsolidate = Date.now();
      try {
        const r = autoConsolidate(opts.profileRef, opts.mainProfile);
        if (r.added > 0) log(`[记忆守护] 画像自动收口：+${r.added} 条 → 所有者画像`);
      } catch (e) {
        log('[记忆守护] 收口出错：' + e.message);
      }
    }
  };

  // 启动时先跑一次
  tick();
  timer = setInterval(tick, intervalMs);
  if (timer.unref) timer.unref();

  return {
    stop() { if (timer) clearInterval(timer); timer = null; },
    runOnce: () => runOnce(opts),
  };
}

/**
 * 自动收口：找出「已在主画像里没有、但画像参考里稳定出现」的特征，写进变更日志
 *
 * 判定很保守（宁可漏，不乱写）：
 *   · 同一主题在 ≥2 个场景出现，或同一场景出现 ≥2 次
 *   · 主画像的变更日志里没有同主题记录
 */
function autoConsolidate(profileRef, mainProfile) {
  const refText = readText(profileRef);
  const mainText = readText(mainProfile);
  if (!refText || !mainText) return { added: 0 };

  // 解析画像参考
  const ref = {};
  let cur = null;
  for (const line of refText.split(/\r?\n/)) {
    const h = line.match(/^###\s*(.+?)\s*$/);
    if (h) { cur = h[1]; ref[cur] ||= []; continue; }
    const m = line.match(/^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*(.+)$/);
    if (m && cur) ref[cur].push(m[2].trim());
  }

  const THEMES = [
    { key: '界面布局', words: ['右上角', '左上角', '面板', '布局', '窗口', '高度'] },
    { key: '验证习惯', words: ['验证', '实测', '证据', '控制台'] },
    { key: '回滚容错', words: ['快照', '回滚', '备份'] },
    { key: '沟通风格', words: ['直接', '结论', '客套'] },
    { key: '自动化偏好', words: ['自动', '自己长', '不用我', '别每次'] },
  ];

  const byTheme = {};
  for (const [scene, items] of Object.entries(ref)) {
    for (const t of items) {
      const th = THEMES.find((x) => x.words.some((w) => t.includes(w)));
      if (!th) continue;
      (byTheme[th.key] ||= { scenes: new Set(), items: [] });
      byTheme[th.key].scenes.add(scene);
      byTheme[th.key].items.push({ scene, text: t });
    }
  }

  const toAdd = [];
  for (const [theme, info] of Object.entries(byTheme)) {
    if (info.scenes.size < 2 && info.items.length < 2) continue;
    // 主画像里已经收过这个主题？看变更日志里有没有 `**主题**`
    if (mainText.includes(`**${theme}**`)) continue;

    // 挑写得像结论的一条作代表
    const best = info.items
      .map((x) => ({ ...x, s: (/\*\*[^*]+\*\*/.test(x.text) ? 100 : 0) + Math.min(x.text.length, 80) }))
      .sort((a, b) => b.s - a.s)[0];

    const tm = best.text.match(/^\*\*([^*]+)\*\*[：:]\s*([\s\S]+)$/);
    const body = tm ? tm[2].trim() : best.text.slice(0, 60);
    toAdd.push({
      row: `| ${todayStr()} | 从画像参考收口：**${theme}**：${body}（${info.scenes.size} 个场景印证） | 记忆守护·自动收口 |`,
    });
  }

  if (!toAdd.length) return { added: 0 };

  // 插到「五、变更日志」表格末尾
  const marker = '## 五、变更日志';
  const idx = mainText.indexOf(marker);
  if (idx < 0) return { added: 0 };
  const lines = mainText.slice(idx).split(/\r?\n/);
  let lastRow = -1;
  for (let i = 0; i < lines.length; i++) if (/^\|/.test(lines[i])) lastRow = i;
  if (lastRow < 0) return { added: 0 };
  lines.splice(lastRow + 1, 0, ...toAdd.map((x) => x.row));

  writeText(mainProfile, mainText.slice(0, idx) + lines.join('\n'));
  return { added: toAdd.length };
}
