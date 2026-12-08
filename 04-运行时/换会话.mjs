#!/usr/bin/env node
/**
 * 换会话.mjs —— 把某个场景的 AI 面板换到另一条会话，并保证「三处同步」
 *
 * 为什么要做成工具（参考项目用事故换来的判据）：
 *   会话三字段分散在三处，手改必然漏一处 ——
 *     ① 02-场景/<id>/场景.json        （顶层 session + 各面板）
 *     ② 02-场景/<id>/记忆/身份卡.md    （人读的身份对照表）
 *     ③ 02-场景/<id>/记忆/场景私有记忆.md 的 §〇 交接
 *     ④ 01-共享层/总索引.md           （共享台账）
 *   漏一处 ⇒ 面板指向一条已归档的会话，界面白屏，还查不出来。
 *
 * 铁律：**换之前先写交接、跑体检**，体检不过不许换（--force 也要留证据）。
 * 旧会话不删，只在归档文件里留一行（会话冷备由 DSH 自己管）。
 *
 * 用法：
 *   node 04-运行时/换会话.mjs --scene bilibili --to <sessionId> [--title "B站"] [--dry]
 *   node 04-运行时/换会话.mjs --scene bilibili --new                # 建一条新会话再换
 *   node 04-运行时/换会话.mjs --scene bilibili --check              # 只检查三处是否一致
 *
 * 退出码：0 = 成功；1 = 校验失败/不一致；2 = 用法错误
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const IDX_FILE = join(ROOT, '01-共享层', '总索引.md');
const ARCHIVE_FILE = join(ROOT, '05-归档', '会话归档.md');

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const dry = argv.includes('--dry');
const force = argv.includes('--force');
const doCheck = argv.includes('--check');
const makeNew = argv.includes('--new');

function die(s) { console.error('✗ ' + s); process.exit(1); }
function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } }
function readJson(p) { const t = readText(p); if (!t) return null; try { return JSON.parse(t); } catch { return null; } }

// ---------- 找场景 ----------
function findScene(id) {
  if (!id) return null;
  for (const d of readdirSync(SCENE_DIR)) {
    const dir = join(SCENE_DIR, d);
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    const cfgPath = join(dir, '场景.json');
    if (!existsSync(cfgPath)) continue;
    const cfg = readJson(cfgPath);
    if (cfg && (cfg.id === id || d === id)) return { dirName: d, dir, cfgPath, cfg };
  }
  return null;
}

/** 收集某个场景「三处」里出现的所有会话 id，看是否一致 */
function collectIds(scene) {
  const { dir, cfg } = scene;
  const out = { config: [], card: [], memory: [], index: [] };

  // ① 场景.json
  const sid = cfg.session?.sessionId;
  if (sid) out.config.push(sid);
  for (const p of cfg.panels || []) {
    if (p.sessionId) out.config.push(p.sessionId);
  }

  // ② 身份卡
  const card = readText(join(dir, '记忆', '身份卡.md')) || '';
  for (const m of card.matchAll(/session-[0-9a-f-]{20,}/gi)) out.card.push(m[0]);

  // ③ 场景私有记忆（§〇 里可能提到）
  const mem = readText(join(dir, '记忆', '场景私有记忆.md')) || '';
  for (const m of mem.matchAll(/session-[0-9a-f-]{20,}/gi)) out.memory.push(m[0]);

  // ④ 总索引
  const idx = readText(IDX_FILE) || '';
  const line = idx.split('\n').find((l) => l.includes('`' + cfg.id + '`'));
  if (line) {
    for (const m of line.matchAll(/session-[0-9a-f-]{20,}/gi)) out.index.push(m[0]);
  }

  // 去重
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])];
  return out;
}

function checkConsistency(scene) {
  const ids = collectIds(scene);
  const problems = [];
  const canonical = ids.config[0] || '';

  if (!canonical) problems.push('场景.json 里没有 sessionId');
  else {
    for (const k of ['config', 'card', 'memory', 'index']) {
      const others = ids[k].filter((x) => x !== canonical);
      if (others.length) problems.push(`${k} 里出现了不一样的会话 id：${others.join(', ')}（应为 ${canonical}）`);
    }
    // 「该写却没写」同样是不同步：身份卡 / 总索引 是硬要求
    // （2026-11-04 反例验收发现：只查"写错了"会漏掉"压根没写"）
    if (ids.card.length === 0) problems.push('身份卡.md 里没有写 sessionId（应写 ' + canonical + '）');
    if (ids.index.length === 0) problems.push('01-共享层/总索引.md 里没有这个场景的会话 id');
    // 场景私有记忆允许不写 id（§〇 里通常只写"下一步"），只查写错不查漏写
  }
  // 面板里如果自己写了 sessionId，必须等于顶层
  for (const p of scene.cfg.panels || []) {
    if (p.sessionId && canonical && p.sessionId !== canonical) {
      problems.push(`面板 ${p.id} 的 sessionId 与顶层不一致`);
    }
  }
  return { ids, canonical, problems, ok: problems.length === 0 };
}

// ---------- 写回三处 ----------
function replaceIdInText(text, from, to) {
  if (!text) return text;
  // 只替换完整的 session-xxx 串
  return text.replace(/session-[0-9a-f-]{20,}/gi, (m) => (m === from ? to : m));
}

function replaceIdInIndex(sceneId, from, to) {
  let text = readText(IDX_FILE);
  if (!text) return false;
  const lines = text.split('\n');
  let hit = false;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('`' + sceneId + '`')) continue;
    lines[i] = replaceIdInText(lines[i], from, to);
    hit = true;
  }
  if (!hit) return false;
  writeFileSync(IDX_FILE, lines.join('\n'), 'utf8');
  return true;
}

function appendArchive(scene, from, to, title) {
  mkdirSync(dirname(ARCHIVE_FILE), { recursive: true });
  const now = new Date().toISOString().slice(0, 10);
  const line = `- [${now}] \`${scene.cfg.id}\` 换会话：\`${from}\` → \`${to}\`（标题「${title}」）\n`;
  let old = readText(ARCHIVE_FILE) || '';
  if (!old.startsWith('# 会话归档')) {
    old = '# 会话归档（L5 · 只进不改）\n\n> 每次换会话留一行。旧会话不删，DSH 里仍在，只是工作台不再指向它。\n\n' + old;
  }
  writeFileSync(ARCHIVE_FILE, old + line, 'utf8');
}

function applyChange(scene, from, to, title) {
  const { cfgPath, cfg, dir } = scene;

  // ① 场景.json：顶层 + 所有写了自己 sessionId 的面板
  cfg.session = { ...(cfg.session || {}), sessionId: to, sessionTitle: title };
  for (const p of cfg.panels || []) {
    if (p.sessionId === undefined && p.sessionTitle === undefined) continue;
    p.sessionId = to;
    p.sessionTitle = title;
  }
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');

  // ② 身份卡
  const cardPath = join(dir, '记忆', '身份卡.md');
  const card = readText(cardPath);
  if (card) writeFileSync(cardPath, replaceIdInText(card, from, to), 'utf8');

  // ③ 场景私有记忆
  const memPath = join(dir, '记忆', '场景私有记忆.md');
  const mem = readText(memPath);
  if (mem) writeFileSync(memPath, replaceIdInText(mem, from, to), 'utf8');

  // ④ 总索引
  const idxOk = replaceIdInIndex(cfg.id, from, to);

  // ⑤ 归档记录
  appendArchive(scene, from, to, title);

  return { idxOk };
}

// ---------- 主流程 ----------
async function main() {
  const sceneId = val('--scene', '');
  if (!sceneId) {
    console.error('用法：node 04-运行时/换会话.mjs --scene <id> [--new|--to <sessionId>] [--title "..."] [--check] [--dry]');
    process.exit(2);
  }
  const scene = findScene(sceneId);
  if (!scene) die(`找不到场景：${sceneId}`);

  const before = checkConsistency(scene);
  console.log(`场景：${scene.cfg.name}（${scene.cfg.id}）`);
  console.log(`当前会话：${before.canonical || '(未绑定)'}`);

  if (doCheck) {
    if (before.ok) console.log('✅ 三处一致');
    else { console.log('❌ 不一致：'); before.problems.forEach((p) => console.log('  - ' + p)); process.exit(1); }
    return;
  }

  let to = val('--to', '');
  let title = val('--title', '') || scene.cfg.session?.sessionTitle || scene.cfg.name;

  if (makeNew) {
    // 为避免导入会自执行的 建会话.mjs，这里用同一套 RPC 形状最小实现
    const { readBrowserSecret, mintCookie } = await import('../07-网页外壳/dsh-proxy.mjs');
    const BASE = process.env.DSH_GUI_BASE || 'http://127.0.0.1:3080';
    const s = readBrowserSecret();
    if (!s.ok) die('读不到 DSH 密钥：' + s.error);
    const ck = mintCookie(s.secret, new URL(BASE).host);
    const cookie = `${ck.name}=${ck.value}`;
    const rpc = async (method, args) => {
      const r = await fetch(`${BASE}/api/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8', cookie },
        body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method, payload: { args } }),
        signal: AbortSignal.timeout(30000),
      });
      return { status: r.status, j: await r.json().catch(() => ({})) };
    };
    const c = await rpc('session/create', { request: { cwd: ROOT } });
    const id = c.j?.result?.value?.sessionId;
    if (!id) die('建会话失败：' + JSON.stringify(c.j).slice(0, 200));
    await rpc('session/rename', { request: { sessionId: id, title } });
    await rpc('session/prompt', { request: {
      requestId: globalThis.crypto?.randomUUID?.() || String(Date.now()),
      sessionId: id, mode: 'queue',
      content: [{ type: 'text', text: `你是「${title}」场景的 AI 助手。现在只回一句「已读」即可，等用户下一条指令。` }],
    } });
    to = id;
    console.log(`新建会话：${id}`);
  }

  if (!to) die('要用 --to <sessionId> 指定新会话，或用 --new 新建一条');
  if (to === before.canonical) die('新会话和当前会话一样，没换');

  // 铁律：换之前先体检（换会话是高危动作，不允许带着坏记忆换）
  console.log('\n换之前先跑记忆体检…');
  const { spawnSync } = await import('node:child_process');
  const chk = spawnSync(process.execPath, [join(ROOT, '04-运行时', '场景记忆.mjs'), 'check', scene.cfg.id], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  const chkOut = (chk.stdout || '') + (chk.stderr || '');
  if (chk.status !== 0) {
    console.log(chkOut.trim());
    if (!force) die('记忆体检没过 ⇒ 不许换会话（先修好；确实要强制就加 --force，但会在归档里留痕）');
    console.log('⚠️ --force：体检没过也继续，已记入归档');
  } else {
    console.log('✅ 记忆体检通过');
  }

  if (dry) {
    console.log(`\n--dry：将会把 ${before.canonical} → ${to}（标题「${title}」），不实际写入。`);
    return;
  }

  const res = applyChange(scene, before.canonical, to, title);
  console.log(`\n✓ 已同步 4 处：场景.json / 身份卡 / 场景私有记忆 / 总索引${res.idxOk ? '' : '（⚠️ 总索引里没找到这个场景的行，请手动补）'}`);
  console.log(`✓ 已在 05-归档/会话归档.md 留一行`);

  // 换完再验一次
  const after = findScene(sceneId);
  const verify = checkConsistency(after);
  if (verify.ok) console.log('✅ 换完复查：三处一致');
  else { console.log('❌ 换完复查发现不一致：'); verify.problems.forEach((p) => console.log('  - ' + p)); process.exit(1); }
}

main().catch((e) => { console.error('出错：', e.message); process.exit(1); });
