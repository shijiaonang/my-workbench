#!/usr/bin/env node
/**
 * 建会话.mjs —— 给每个场景建一条 AI 会话，并把 sessionId 写回 场景.json
 *
 * 为什么需要：AI 面板必须钉在一条确定的会话上，手抄 id 既慢又容易错。
 * 这个脚本调 DSH 的 RPC 建会话 → 改名 → 把 id 写回配置，一条龙。
 *
 * 用法：
 *   node 04-运行时/建会话.mjs --title "命令"          # 建一条叫「命令」的会话
 *   node 04-运行时/建会话.mjs --scene command        # 按场景建（标题取场景的 name）
 *   node 04-运行时/建会话.mjs --all                  # 给所有还没绑会话的场景建
 *   node 04-运行时/建会话.mjs --all --dry            # 只看看会做什么
 *
 * 关键：DSH 的 RPC 参数形状是 `payload.args` 必须是**一个**普通对象，
 *       写成数组会报 "must contain exactly one plain-object args field"。
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBrowserSecret, mintCookie } from '../07-网页外壳/dsh-proxy.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const BASE = process.env.DSH_GUI_BASE || 'http://127.0.0.1:3080';

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const dry = argv.includes('--dry');
const seedIt = !argv.includes('--no-seed');

// ---------- 连 DSH ----------
function authCookie() {
  const s = readBrowserSecret();
  if (!s.ok) throw new Error(`读不到 DSH 密钥：${s.error}`);
  const ck = mintCookie(s.secret, new URL(BASE).host);
  return `${ck.name}=${ck.value}`;
}

function makeRpc(cookie) {
  return async function rpc(method, args) {
    const r = await fetch(`${BASE}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', cookie },
      body: JSON.stringify({
        type: 'client-request', rpcId: 'r1', method, payload: { args },
      }),
      signal: AbortSignal.timeout(30000),
    });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: r.status, j, text };
  };
}

/** 建一条会话并改名，返回 sessionId */
async function createSession(rpc, title, cwd) {
  const c = await rpc('session/create', { request: { cwd } });
  const id = c.j?.result?.value?.sessionId;
  if (!id) {
    throw new Error(`建会话失败：HTTP ${c.status} ${String(c.text).slice(0, 300)}`);
  }
  const rn = await rpc('session/rename', { request: { sessionId: id, title } });
  if (rn.status !== 200 || rn.j?.result?.ok === false) {
    throw new Error(`改名失败（HTTP ${rn.status}）：${String(rn.text).slice(0, 300)}`);
  }
  return id;
}

/**
 * 给会话塞一句开场白。
 *
 * 为什么必须做：DSH 里 blank=true 的空会话，面板打开时显示的是「探索未至之境」新建页，
 * 而不是这条会话 —— 看起来就像「钉会话失效」。塞一句之后会话才算真正存在，
 * 也才会进 DSH 侧边栏（参考项目文档里同样写了这条）。
 */
async function seedSession(rpc, sessionId, title) {
  const text = `你是「${title}」场景的 AI 助手。现在只回一句「已读」即可——`
    + '不要读任何文件、不要调用任何工具、不要开始干活，等用户下一条指令。';
  const r = await rpc('session/prompt', {
    request: {
      requestId: (globalThis.crypto?.randomUUID?.() || String(Date.now())),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text }],
    },
  });
  return r;
}

// ---------- 场景读写 ----------
function loadScenes() {
  if (!existsSync(SCENE_DIR)) return [];
  return readdirSync(SCENE_DIR)
    .map((n) => ({ dirName: n, path: join(SCENE_DIR, n, '场景.json') }))
    .filter((s) => existsSync(s.path))
    .map((s) => {
      try {
        return { ...s, cfg: JSON.parse(readFileSync(s.path, 'utf8')) };
      } catch { return null; }
    })
    .filter(Boolean);
}

function isBound(cfg) {
  const id = cfg?.session?.sessionId;
  return typeof id === 'string' && /^session-[0-9a-f-]{20,}$/i.test(id);
}

/** 把 sessionId / sessionTitle 写回 场景.json 的顶层 session 和所有 harness 面板 */
function writeBack(scenePath, cfg, sessionId, title) {
  cfg.session = { ...(cfg.session || {}), sessionTitle: title, sessionId };
  for (const p of cfg.panels || []) {
    if (p.type !== 'harness' && p.type !== 'dsh-full') continue;
    // ★ 只更新「本来就有自己绑定」的面板。
    //   面板若不写 sessionId，app.js 会从顶层继承（{...sceneSession, ...p}）；
    //   要是给它塞个空字符串，反而会把继承来的值覆盖掉（2026-11-04 实测踩坑）。
    if (p.sessionId === undefined && p.sessionTitle === undefined) continue;
    p.sessionTitle = title;
    p.sessionId = sessionId;
  }
  writeFileSync(scenePath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

// ---------- 主流程 ----------
async function main() {
  const titleArg = val('--title', '');
  const sceneArg = val('--scene', '');
  const all = argv.includes('--all');

  const scenes = loadScenes();

  // 决定要建哪些
  let targets = [];
  if (titleArg) {
    targets = [{ title: titleArg, scene: null }];
  } else if (sceneArg) {
    const hit = scenes.find((s) => s.cfg.id === sceneArg || s.dirName === sceneArg);
    if (!hit) { console.error(`找不到场景：${sceneArg}`); process.exit(2); }
    // ★ 标题必须和 场景.json 里的 sessionTitle 逐字一致，
    //   否则 AI 面板按标题兜底匹配时会绑不上（参考项目反复强调的一条）。
    //   场景 name 可以叫「控制台」，会话标题却可以是「工作台管理」，别混用。
    const t = (hit.cfg.session && hit.cfg.session.sessionTitle) || hit.cfg.name || hit.cfg.id;
    targets = [{ title: t, scene: hit }];
  } else if (all) {
    targets = scenes.filter((s) => !isBound(s.cfg))
      .map((s) => ({
        title: (s.cfg.session && s.cfg.session.sessionTitle) || s.cfg.name || s.cfg.id,
        scene: s,
      }));
  } else {
    console.error('用法：node 04-运行时/建会话.mjs --title "名字" | --scene <id> | --all  [--dry]');
    process.exit(2);
  }

  if (targets.length === 0) {
    console.log('所有场景都已经绑好会话了。');
    return;
  }

  console.log(`准备建 ${targets.length} 条会话（${BASE}）：`);
  for (const t of targets) console.log(`  · 「${t.title}」${t.scene ? ' → ' + t.scene.dirName : ''}`);
  if (dry) { console.log('\n--dry：没有真的建。去掉 --dry 即执行。'); return; }

  const cookie = authCookie();
  const rpc = makeRpc(cookie);

  console.log('');
  for (const t of targets) {
    try {
      const id = await createSession(rpc, t.title, ROOT);
      console.log(`✓ 「${t.title}」 → ${id}`);

      let seeded = false;
      if (seedIt) {
        const pr = await seedSession(rpc, id, t.title);
        seeded = pr.status === 200 && pr.j?.result?.ok !== false;
        console.log(`  ${seeded ? '✓' : '✗'} 已塞开场白（空会话会显示新建页，导致看着像钉会话失效）`);
      }

      if (t.scene) {
        writeBack(t.scene.path, t.scene.cfg, id, t.title);
        console.log(`  已写回 ${t.scene.dirName}/场景.json`);
      }
    } catch (e) {
      console.error(`✗ 「${t.title}」失败：${e.message}`);
    }
  }

  console.log('\n完成。跑一遍体检确认：node 04-运行时/场景记忆.mjs check');
}

main().catch((e) => { console.error('出错：', e.message); process.exit(1); });
