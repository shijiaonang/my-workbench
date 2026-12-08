#!/usr/bin/env node
/**
 * 记忆地图.mjs —— 采集「记忆神经元」图所需的数据
 *
 * 输出一张图：节点 = 场景 / 共享记忆 / 技能 / 项目，边走 = 关系。
 * 只读，不改任何文件。
 *
 * 用法：
 *   node 04-运行时/记忆地图.mjs          # 人读
 *   node 04-运行时/记忆地图.mjs --json   # 给前端
 */

import { readFileSync, readdirSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const SHARED_DIR = join(ROOT, '01-共享层');
const CONST_DIR = join(ROOT, '00-宪法');
const DSH_HOME = process.env.DSH_HOME || 'D:\\DSH-Home';
const SKILLS_DIR = join(DSH_HOME, 'skills');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');

// ---------- 工具 ----------
function readText(p) {
  try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}
function readJson(p) {
  const t = readText(p);
  if (t === null) return null;
  try { return JSON.parse(t); } catch { return null; }
}
function listDir(p) {
  try { return readdirSync(p); } catch { return []; }
}
function isDir(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

/** 从 md 里抓 §〇 的一句话 / 下一步，给节点做副标题 */
function sceneSummary(memPath) {
  const t = readText(memPath);
  if (!t) return '';
  const m = t.match(/###\s*4\)\s*下一步\s*\/\s*卡点\s*\n+([^\n]+)/);
  if (m && m[1]) return m[1].replace(/^[-*]\s*/, '').trim().slice(0, 80);
  const first = t.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('>'));
  return (first || '').trim().slice(0, 80);
}

// ---------- 采集 ----------
function collect() {
  const nodes = [];
  const edges = [];
  const missing = [];   // 声明了但不存在的路径 —— 界面上标红

  const addNode = (id, kind, label, extra = {}) => {
    if (nodes.some((n) => n.id === id)) return;
    nodes.push({ id, kind, label, ...extra });
  };
  const addEdge = (from, to, kind = 'contains') => {
    if (!nodes.some((n) => n.id === from) || !nodes.some((n) => n.id === to)) return;
    if (edges.some((e) => e.from === from && e.to === to)) return;
    edges.push({ from, to, kind });
  };

  // 1) 根：宪法 + 共享层
  addNode('root:constitution', 'layer', '宪法 L0', { path: '00-宪法', layer: 'L0' });
  for (const f of listDir(CONST_DIR)) {
    if (!f.endsWith('.md')) continue;
    const id = 'const:' + f.replace(/\.md$/, '');
    addNode(id, 'doc', f.replace(/\.md$/, ''), {
      path: `00-宪法/${f}`,
      layer: 'L0',
      exists: true,
    });
    addEdge('root:constitution', id);
  }

  addNode('root:shared', 'layer', '共享层 L1', { path: '01-共享层', layer: 'L1' });
  for (const f of listDir(SHARED_DIR)) {
    if (!f.endsWith('.md')) continue;
    const id = 'shared:' + f.replace(/\.md$/, '');
    addNode(id, 'doc', f.replace(/\.md$/, ''), {
      path: `01-共享层/${f}`,
      layer: 'L1',
      exists: true,
    });
    addEdge('root:shared', id);
  }

  // 2) 场景
  const scenes = [];
  for (const dirName of listDir(SCENE_DIR)) {
    const d = join(SCENE_DIR, dirName);
    if (!isDir(d)) continue;
    const cfg = readJson(join(d, '场景.json'));
    if (!cfg) continue;
    scenes.push({ dirName, cfg });

    const sid = 'scene:' + (cfg.id || dirName);
    const memDir = join(d, '记忆');
    const memFile = join(memDir, '场景私有记忆.md');
    const cardFile = join(memDir, '身份卡.md');
    const hasMem = existsSync(memFile);
    const hasCard = existsSync(cardFile);

    addNode(sid, 'scene', cfg.name || cfg.id, {
      path: `02-场景/${dirName}`,
      sceneId: cfg.id || dirName,
      summary: hasMem ? sceneSummary(memFile) : '（还没有场景记忆）',
      sessionId: cfg.session?.sessionId || '',
      sessionTitle: cfg.session?.sessionTitle || '',
      panels: (cfg.panels || []).length,
      hasMem,
      hasCard,
      exists: true,
    });

    if (hasMem) {
      const mid = 'mem:' + (cfg.id || dirName);
      addNode(mid, 'memory', '场景记忆', { path: `02-场景/${dirName}/记忆/场景私有记忆.md`, exists: true });
      addEdge(sid, mid, 'owns');
    } else {
      missing.push({ from: sid, path: `02-场景/${dirName}/记忆/场景私有记忆.md` });
    }
    if (hasCard) {
      const cid = 'card:' + (cfg.id || dirName);
      addNode(cid, 'card', '身份卡', { path: `02-场景/${dirName}/记忆/身份卡.md`, exists: true });
      addEdge(sid, cid, 'owns');
    }

    // 记忆目录里的其余 .md（变更历史 / 清理台账 / 圆桌纪要 / 交接附录 …）
    // 2026-12-01 新增：这些也是真实记忆，必须出现在图上。
    // 只扫「记忆/」这一层，跳过 项目记忆/ 子目录（它在下面单独处理）。
    {
      const KNOWN = new Set(['场景私有记忆.md', '身份卡.md']);
      const EXTRA_SKIP = new Set(['项目记忆']);
      for (const f of listDir(memDir)) {
        if (!f.endsWith('.md')) continue;
        if (KNOWN.has(f)) continue;
        if (EXTRA_SKIP.has(f)) continue;
        const p = join(memDir, f);
        if (isDir(p)) continue;
        const nameNoExt = f.replace(/\.md$/, '');
        const did = 'doc:' + (cfg.id || dirName) + ':' + nameNoExt;
        addNode(did, 'doc', nameNoExt, {
          path: `02-场景/${dirName}/记忆/${f}`,
          sceneId: cfg.id || dirName,
          memDoc: true,          // 标记：这是「场景记忆的附属文档」
          exists: true,
        });
        addEdge(sid, did, 'owns');
      }
    }

    // 项目记忆
    const projDir = join(memDir, '项目记忆');
    if (isDir(projDir)) {
      for (const f of listDir(projDir)) {
        if (!f.endsWith('.md')) continue;
        const pid = 'proj:' + (cfg.id || dirName) + ':' + f.replace(/\.md$/, '');
        addNode(pid, 'project', f.replace(/\.md$/, ''), {
          path: `02-场景/${dirName}/记忆/项目记忆/${f}`,
          exists: true,
        });
        addEdge(sid, pid, 'owns');
      }
    }

    // 场景引用的共享文档 → 连线（体现「跨场景依赖」）
    for (const p of cfg.panels || []) {
      for (const lk of (p.quickLinks || [])) {
        const path = lk.path || '';
        if (!path.startsWith('01-共享层/') && !path.startsWith('00-宪法/')) continue;
        const targetId = path.startsWith('01-共享层/')
          ? 'shared:' + basename(path).replace(/\.md$/, '')
          : 'const:' + basename(path).replace(/\.md$/, '');
        addEdge(sid, targetId, 'reads');
      }
    }
  }

  // 3) 技能（如果 DSH 里有）
  if (isDir(SKILLS_DIR)) {
    addNode('root:skills', 'layer', '技能', { path: 'skills', layer: 'L4' });
    for (const f of listDir(SKILLS_DIR)) {
      const p = join(SKILLS_DIR, f);
      if (!isDir(p)) continue;
      const id = 'skill:' + f;
      addNode(id, 'skill', f, { path: p, exists: true });
      addEdge('root:skills', id);
    }
  }

  const items = nodes.map((n) => ({
    ...n,
    exists: n.exists === undefined ? true : n.exists,
  }));

  return {
    nodes: items,
    edges,
    missing,
    stats: {
      scenes: scenes.length,
      nodes: items.length,
      edges: edges.length,
      byKind: items.reduce((m, n) => { m[n.kind] = (m[n.kind] || 0) + 1; return m; }, {}),
    },
    roots: {
      workbench: ROOT,
      dshHome: DSH_HOME,
    },
    at: Date.now(),
  };
}

// ---------- 输出 ----------
function print(g) {
  const KIND = {
    layer: '层', scene: '场景', memory: '记忆', card: '身份卡',
    project: '项目', doc: '文档', skill: '技能',
  };
  console.log('\n记忆地图\n');
  console.log(`  节点 ${g.stats.nodes} · 连线 ${g.stats.edges} · 场景 ${g.stats.scenes}\n`);

  console.log('  按类型：');
  for (const [k, v] of Object.entries(g.stats.byKind)) {
    console.log(`    ${(KIND[k] || k).padEnd(8)} ${v}`);
  }

  console.log('\n  场景：');
  for (const n of g.nodes.filter((x) => x.kind === 'scene')) {
    const flag = n.hasMem ? '✅' : '❌';
    console.log(`    ${flag} ${n.label.padEnd(10)} 面板 ${String(n.panels).padStart(2)}  ${n.summary || ''}`);
  }

  if (g.missing.length) {
    console.log('\n  ⚠️ 声明了但不存在的文件：');
    for (const m of g.missing) console.log(`    ${m.path}`);
  }
  console.log('');
}

const g = collect();
if (asJson) {
  const json = JSON.stringify(g, null, 2);
  // 服务端用「文件轮询」拿结果（Windows 上 spawn 的 stdout 管道会卡住），
  // 所以它通过 DSH_JSON_OUT 指定一个文件，我们把结果写进去。
  const outFile = process.env.DSH_JSON_OUT;
  if (outFile) {
    try { writeFileSync(outFile, json, 'utf8'); } catch { /* 写不了就退回 stdout */ }
  }
  console.log(json);
} else {
  print(g);
}
