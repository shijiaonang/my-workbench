#!/usr/bin/env node
/**
 * 铁律检查.mjs —— 把「全局铁律」变成可执行的检查器
 *
 * 为什么要它（2026-11-12，借鉴「淋雨家」视频的「规矩变代码」）：
 *   铁律原来只是 00-宪法/全局铁律.md 里的一段文字，AI 每次要读、还要「自觉遵守」。
 *   读一遍要花 token，自觉靠不住。变成代码后：
 *     · 一条命令就得到确定结论，不花 token
 *     · 场景可以拿它当闸门（不合规就不许交付）
 *     · 加规则就是加一个 check 函数
 *
 * 用法：
 *   node 04-运行时/铁律检查.mjs                      检查全部场景
 *   node 04-运行时/铁律检查.mjs --scene 养鱼          只查一个场景
 *   node 04-运行时/铁律检查.mjs --json               机器可读（给 AI / 面板用）
 *   node 04-运行时/铁律检查.mjs --report <文件>      检查一份报告是否满足铁律 4
 *
 * 退出码：0 = 全过；1 = 有违规；2 = 用法错误
 *
 * 目前实现 4 条铁律（对应 全局铁律.md）：
 *   ① 记忆在文件里      —— 场景必须有「§〇 当前交接」且有内容
 *   ② 主权分明          —— 场景只能写自己的记忆（检查是否有越界写别人记忆的痕迹）
 *   ③ 派单 = 回执       —— 通知看板里的派单要有对应回执
 *   ④ 先验证再交付      —— 交付类文档（报告/结论）要写清「验证了什么」
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');
const SHARED = join(ROOT, '01-共享层');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const sceneFilter = (() => {
  const i = argv.indexOf('--scene');
  return i >= 0 ? argv[i + 1] : null;
})();
const reportPath = (() => {
  const i = argv.indexOf('--report');
  return i >= 0 ? argv[i + 1] : null;
})();

// ---------- 结果收集 ----------
const results = [];   // { scene, rule, ok, level, detail }

function add(scene, rule, ok, detail, level = 'error') {
  results.push({ scene, rule, ok, detail, level });
}

function readText(p) {
  try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}

/** 找每个场景的目录 */
function listScenes() {
  if (!existsSync(SCENE_DIR)) return [];
  return readdirSync(SCENE_DIR)
    .filter((d) => {
      const p = join(SCENE_DIR, d);
      return statSync(p).isDirectory() && existsSync(join(p, '场景.json'));
    })
    .filter((d) => !sceneFilter || d === sceneFilter);
}

// ---------- 铁律 ① 记忆在文件里 ----------
function checkRule1(scene) {
  const memPath = join(SCENE_DIR, scene, '记忆', '场景私有记忆.md');
  const txt = readText(memPath);

  if (!txt) {
    add(scene, '①记忆在文件里', false, '没有 记忆/场景私有记忆.md');
    return;
  }

  // 必须有「当前交接」区块
  const hasHandoff = /^#{2,3}\s*§〇|当前交接/.test(txt);
  if (!hasHandoff) {
    add(scene, '①记忆在文件里', false, '记忆文件里没有「§〇 当前交接」区块', 'warn');
    return;
  }

  // 交接区块不能是空的（抽出来看有没有实际内容）
  const idx = txt.search(/§〇|当前交接/);
  const section = txt.slice(idx, idx + 1500);
  // 去掉标题行和空行后，至少要有 60 个字符才算"有内容"
  const body = section.split('\n').slice(1).join('\n').replace(/\s/g, '');
  if (body.length < 60) {
    add(scene, '①记忆在文件里', false, `「当前交接」几乎是空的（${body.length} 字）`, 'warn');
    return;
  }

  add(scene, '①记忆在文件里', true, `交接 ${body.length} 字`);
}

// ---------- 铁律 ② 主权分明 ----------
function checkRule2(scene) {
  // 检查：自己的记忆文件里，有没有出现"我改了 XX 场景的记忆"这种越界自述
  const memPath = join(SCENE_DIR, scene, '记忆', '场景私有记忆.md');
  const txt = readText(memPath);
  if (!txt) return;   // ①已经报过了

  // 找别场景名，看有没有「写/改/覆盖 + 别人记忆」的痕迹
  const others = listScenes().filter((s) => s !== scene);
  const violations = [];

  for (const other of others) {
    // 形如「写进 养鱼场景的记忆」「修改了 B站 的 场景私有记忆」
    const re = new RegExp(`(写|改|覆盖|更新)了?\\s*[「"']?${other}[」"']?\\s*(场景)?的?\\s*记忆`);
    if (re.test(txt)) violations.push(other);
  }

  if (violations.length) {
    add(scene, '②主权分明', false, `疑似越界写了别的场景记忆：${violations.join('、')}`, 'warn');
  } else {
    add(scene, '②主权分明', true, '没有越界痕迹');
  }
}

// ---------- 铁律 ③ 派单 = 回执 ----------
function checkRule3() {
  const board = readText(join(SHARED, '通知看板.md'));
  if (!board) {
    add('共享层', '③派单=回执', true, '没有通知看板（视为无派单）');
    return;
  }

  // 粗略解析：找所有「派单」行和「回执」行
  const lines = board.split(/\r?\n/);
  const dispatches = [];
  let receipts = 0;

  for (const ln of lines) {
    if (/派单/.test(ln)) dispatches.push(ln.trim().slice(0, 80));
    if (/回执/.test(ln)) receipts += 1;
  }

  if (dispatches.length === 0) {
    add('共享层', '③派单=回执', true, '没有派单记录');
    return;
  }

  // 粗判：派单数 > 回执数 说明可能有没闭环的
  if (dispatches.length > receipts) {
    add('共享层', '③派单=回执', false,
      `${dispatches.length} 条派单，只有 ${receipts} 条回执（可能未闭环）`, 'warn');
  } else {
    add('共享层', '③派单=回执', true, `${dispatches.length} 派单 / ${receipts} 回执`);
  }
}

// ---------- 铁律 ④ 先验证再交付 ----------
function checkReport(p) {
  const abs = resolve(ROOT, p);
  const txt = readText(abs);
  if (!txt) {
    add('报告', '④先验证再交付', false, `读不到文件：${p}`);
    return;
  }

  // 交付类文档必须能说清「验证了什么」
  const patterns = [
    /验证/, /复跑/, /实测/, /核对/, /证据/, /口径/,
    /\[\d+\]/,             // 引用序号
    /证据链/, /怎么验证/,
  ];
  const hit = patterns.filter((re) => re.test(txt)).length;

  if (hit === 0) {
    add('报告', '④先验证再交付', false,
      '报告里没有任何"验证/实测/证据/口径"这类字眼，说不清为什么可信');
  } else {
    add('报告', '④先验证再交付', true, `命中 ${hit} 类验证表述`);
  }
}

// ---------- 主流程 ----------
function main() {
  const scenes = listScenes();

  if (sceneFilter && scenes.length === 0) {
    console.error(`✗ 找不到场景：${sceneFilter}`);
    process.exit(2);
  }

  // 逐场景跑 ① ②
  for (const s of scenes) {
    checkRule1(s);
    checkRule2(s);
  }

  // ③ 是共享层的，跑一次
  if (!sceneFilter) checkRule3();

  // ④ 只有指定报告时跑
  if (reportPath) checkReport(reportPath);

  // ---- 输出 ----
  const fails = results.filter((r) => !r.ok);
  const warns = fails.filter((r) => r.level === 'warn');
  const errors = fails.filter((r) => r.level === 'error');

  if (asJson) {
    emitJson({
      ok: fails.length === 0,
      total: results.length,
      errors: errors.length,
      warnings: warns.length,
      results,
    });
    process.exit(fails.length ? 1 : 0);
  }

  console.log('');
  console.log('  全局铁律检查');
  console.log('  ' + '─'.repeat(52));

  for (const r of results) {
    const mark = r.ok ? '✓' : (r.level === 'error' ? '✗' : '!');
    const line = `  ${mark} [${r.scene}] ${r.rule}  ${r.detail}`;
    console.log(line);
  }

  console.log('  ' + '─'.repeat(52));
  if (fails.length === 0) {
    console.log(`  ✅ 全部通过（${results.length} 项检查）`);
  } else {
    console.log(`  ${errors.length} 项错误 / ${warns.length} 项警告，共 ${fails.length} 处需要处理`);
  }
  console.log('');

  process.exit(fails.length ? 1 : 0);
}

main();

