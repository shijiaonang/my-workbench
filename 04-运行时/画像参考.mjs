#!/usr/bin/env node
/**
 * 画像参考.mjs —— 各场景往「画像参考」里追加观察
 *
 * 为什么要它（2026-11-13，借鉴「淋雨家」的双轨画像）：
 *   主画像（01-共享层/所有者画像.md）只有复盘场景和控制台能改，
 *   其他场景没出口 → 观察白白流失。
 *   这里给一个标准入口：追加一行，自动归到自己的场景名下。
 *
 * 用法：
 *   node 04-运行时/画像参考.mjs add --scene 养鱼 --text "主人喜欢一眼看清状态的面板"
 *   node 04-运行时/画像参考.mjs list                    看全部参考
 *   node 04-运行时/画像参考.mjs list --scene 养鱼        只看一个场景的
 *   node 04-运行时/画像参考.mjs mine                    看自己场景的（读 DSH_SCENE_ID 或 cwd 猜）
 *   node 04-运行时/画像参考.mjs --json                 机器可读
 *
 * 设计约束：
 *   · 只往文件**追加**，不删不改别人写的条目（主权分明）
 *   · 同一场景的条目归到自己的 ### 区块下
 *   · 每条自动带日期，方便复盘时看「什么时候观察到的」
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const FILE = join(ROOT, '01-共享层', '画像参考.md');
const MAIN = join(ROOT, '01-共享层', '所有者画像.md');

const argv = process.argv.slice(2);
const cmd = argv[0] || 'list';
const asJson = argv.includes('--json');

function val(flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function read() {
  try { return readFileSync(FILE, 'utf8'); } catch { return ''; }
}

/** 解析出 { 场景名: [条目...] } */
function parse(md) {
  const out = {};
  let cur = null;
  for (const ln of md.split(/\r?\n/)) {
    const m = ln.match(/^###\s*(.+?)\s*$/);
    if (m) { cur = m[1]; if (!out[cur]) out[cur] = []; continue; }
    const item = ln.match(/^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*(.+)$/);
    if (item && cur) out[cur].push({ date: item[1], text: item[2].trim() });
  }
  return out;
}

// ---------- add ----------
function cmdAdd() {
  const scene = val('--scene');
  const text = val('--text');

  if (!scene || !text) {
    console.error('✗ 用法：node 04-运行时/画像参考.mjs add --scene <场景id> --text "<观察>"');
    process.exit(2);
  }
  if (text.length > 200) {
    console.error('✗ 一条别超过 200 字。画像参考要短，长篇大论写进你自己的场景记忆。');
    process.exit(2);
  }

  let md = read();
  if (!md) {
    console.error('✗ 找不到 ' + FILE);
    process.exit(1);
  }

  const line = `- [${today()}] ${text}`;
  const sceneHeader = `### ${scene}`;

  if (md.includes(sceneHeader)) {
    // 找到这个场景区块，插到它的最后一条之后
    const lines = md.split(/\r?\n/);
    const startIdx = lines.findIndex((l) => l.trim() === sceneHeader);
    if (startIdx < 0) { console.error('✗ 区块定位失败'); process.exit(1); }

    // 找该区块内最后一条 "- [" 行
    let lastItem = startIdx;
    for (let i = startIdx + 1; i < lines.length; i++) {
      if (/^###\s/.test(lines[i])) break;            // 到下一个区块了
      if (/^-\s*\[/.test(lines[i].trim())) lastItem = i;
      if (lines[i].trim() === '' && lastItem > startIdx) break;
    }

    // 如果区块是空的（只有标题），直接插在标题下一行
    if (lastItem === startIdx) {
      lines.splice(startIdx + 1, 0, '', line, '');
    } else {
      lines.splice(lastItem + 1, 0, line);
    }
    md = lines.join('\n');
  } else {
    // 新场景：追加到文件末尾
    md = md.trimEnd() + '\n\n' + sceneHeader + '\n' + line + '\n';
  }

  try {
    writeFileSync(FILE, md, 'utf8');
    if (asJson) emitJson({ ok: true, scene, added: text, file: FILE });
    else {
      console.log(`✓ 已追加到「${scene}」的画像参考`);
      console.log(`  [${today()}] ${text}`);
      console.log('');
      console.log('  复盘场景会定期把这些收口进 所有者画像.md');
    }
  } catch (e) {
    console.error('✗ 写入失败：' + e.message);
    process.exit(1);
  }
}

// ---------- list ----------
function cmdList() {
  const filter = val('--scene');
  const data = parse(read());

  const scenes = Object.keys(data).filter((s) => !filter || s === filter);

  if (asJson) {
    const obj = {};
    for (const s of scenes) obj[s] = data[s];
    emitJson({ ok: true, total: scenes.length, scenes: obj });
    return;
  }

  if (!scenes.length) {
    console.log(filter ? `「${filter}」还没有画像参考。` : '还没有任何画像参考。');
    return;
  }

  const count = scenes.reduce((a, s) => a + data[s].length, 0);
  console.log('');
  console.log(`  画像参考（${scenes.length} 个场景，共 ${count} 条）`);
  console.log('  ' + '─'.repeat(56));
  for (const s of scenes) {
    console.log(`\n  【${s}】`);
    for (const it of data[s]) {
      console.log(`    ${it.date}  ${it.text}`);
    }
  }
  console.log('');

  // 顺便提示主画像状态
  if (existsSync(MAIN)) {
    const main = readFileSync(MAIN, 'utf8');
    const m = main.match(/版本\*\*：(\S+)/);
    console.log(`  主画像：01-共享层/所有者画像.md${m ? '（' + m[1] + '）' : ''}`);
    console.log('  收口：由 self-review / console 场景把参考提炼进主画像');
    console.log('');
  }
}

// ---------- mine ----------
function cmdMine() {
  // 优先环境变量，其次 --scene
  const scene = process.env.DSH_SCENE_ID || val('--scene');
  if (!scene) {
    console.error('✗ 不知道你在哪个场景。用 --scene <id> 指定，或设 DSH_SCENE_ID。');
    process.exit(2);
  }
  const data = parse(read());
  const mine = data[scene] || [];
  if (asJson) { emitJson({ ok: true, scene, items: mine }); return; }
  if (!mine.length) { console.log(`「${scene}」还没有写过画像参考。`); return; }
  console.log(`\n  【${scene}】我写过 ${mine.length} 条：\n`);
  mine.forEach((it) => console.log(`    ${it.date}  ${it.text}`));
  console.log('');
}

// ---------- 分发 ----------
if (cmd === 'add') cmdAdd();
else if (cmd === 'list') cmdList();
else if (cmd === 'mine') cmdMine();
else {
  console.log(`用法：
  node 04-运行时/画像参考.mjs add --scene <场景id> --text "<观察>"   追加一条
  node 04-运行时/画像参考.mjs list [--scene <id>]                   看全部/某个
  node 04-运行时/画像参考.mjs mine --scene <id>                     看自己的
  node 04-运行时/画像参考.mjs --json                                机器可读`);
  process.exit(2);
}
