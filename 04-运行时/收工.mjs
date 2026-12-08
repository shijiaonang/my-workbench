#!/usr/bin/env node
/**
 * 收工.mjs —— 一条命令完成「写回 → 体检 → 换会话 → 归档」
 *
 * 为什么要它（2026-11-16）：
 *   原来换会话要手动跑两条命令（写回 + 换会话），而且全局铁律只是文档、
 *   AI 不一定照做 → 用户经常只换会话不写回，进度就丢了。
 *
 *   把「写回 + 体检 + 换会话」串成一条命令，AI 只需跑这一条，
 *   用户说「换会话」就行。
 *
 * 用法：
 *   node 04-运行时/收工.mjs --scene data-model \
 *        --handoff "今天把模型表现面板改成三模型分类展示" \
 *        --next "验证门模型 PR-AUC 面板是否正常" \
 *        [--pit "症状|根因|怎么修"] [--new] [--dry] [--force]
 *
 *   必填：--scene --handoff
 *   可选：
 *     --next   下一步（不填就保留原有）
 *     --pit    新踩的坑（可多次）
 *     --new    换一个全新会话（默认 true；不想换就加 --no-switch）
 *     --to <sessionId>  换到指定会话
 *     --dry    只演练，不真改
 *     --force  体检不过也继续（会在归档留痕）
 *
 * 退出码：0 = 全部成功；1 = 某步失败；2 = 用法错误
 *
 * ★ 设计原则：**任何一步失败就停**，绝不「写回成功但换会话失败」这种半残状态。
 *   如果写回失败 → 直接退出，不动会话；
 *   如果体检失败 → 不换会话（除非 --force）；
 *   如果换会话失败 → 明确报错，告诉用户现在是什么状态。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const sceneId = val('--scene', '');
const handoff = val('--handoff', '');
const next = val('--next', '');
const toSession = val('--to', '');
const dry = argv.includes('--dry');
const force = argv.includes('--force');
const noSwitch = argv.includes('--no-switch');

// --pit 可以多次
const pits = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--pit' && argv[i + 1]) pits.push(argv[i + 1]);
}

function die(s, code = 1) {
  console.error('');
  console.error('  ✗ ' + s);
  console.error('');
  process.exit(code);
}

function run(script, args, label) {
  console.log('');
  console.log('  ── ' + label + ' ──');
  const r = spawnSync(process.execPath, [join(ROOT, '04-运行时', script), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
  });
  return r.status === 0;
}

// ---------- 参数校验 ----------
if (!sceneId) die('缺少 --scene <场景id>\n  例：--scene data-model', 2);
if (!handoff) die('缺少 --handoff "<今天做了什么>"\n  这是交接的核心，必须写', 2);

// 场景存在性
const sceneJson = join(ROOT, '02-场景', sceneId, '场景.json');
if (!existsSync(sceneJson)) die(`找不到场景：${sceneId}（${sceneJson} 不存在）`, 2);

console.log('');
console.log('  收工流程');
console.log('  ' + '═'.repeat(56));
console.log(`  场景：${sceneId}`);
console.log(`  交接：${handoff.slice(0, 70)}${handoff.length > 70 ? '…' : ''}`);
if (next) console.log(`  下一步：${next.slice(0, 70)}${next.length > 70 ? '…' : ''}`);
if (pits.length) console.log(`  踩坑：${pits.length} 条`);
else console.log('  踩坑：（无）');
console.log(`  换会话：${noSwitch ? '不换（只写回）' : (toSession ? '换到 ' + toSession : '新建一条')}`);
if (dry) console.log('  ⚠️ DRY RUN：只演练，不改任何文件');
console.log('');

// ---------- 第 1 步：写回 ----------
const args1 = ['--scene', sceneId, '--handoff', handoff];
if (next) args1.push('--next', next);
pits.forEach((p) => args1.push('--pit', p));
if (dry) args1.push('--dry');

if (!run('写回.mjs', args1, '第 1 步 / 3 · 写回进度')) {
  die('写回失败 —— 已停止，没有动会话。\n  修好后再跑一次收工。');
}

if (noSwitch) {
  console.log('');
  console.log('  ✅ 已写回（按 --no-switch，不换会话）');
  console.log('');
  process.exit(0);
}

// ---------- 第 2 步：换会话 ----------
const args2 = ['--scene', sceneId];
if (toSession) {
  args2.push('--to', toSession);
} else {
  args2.push('--new');
}
if (dry) args2.push('--dry');
if (force) args2.push('--force');

// 换会话.mjs 会自己跑体检
if (!run('换会话.mjs', args2, '第 2 步 / 3 · 换会话（含记忆体检）')) {
  console.log('');
  console.log('  ⚠️ 换会话没成功，但**进度已经写回了**，不会丢。');
  console.log('     常见原因：记忆体检没过（三处不一致 / §〇 残缺）。');
  console.log('     查一下：node 04-运行时/场景记忆.mjs --scene ' + sceneId);
  console.log('     确认可以强换：node 04-运行时/换会话.mjs --scene ' + sceneId + ' --new --force');
  console.log('');
  process.exit(1);
}

// ---------- 第 3 步：跑铁律检查 ----------
console.log('');
const rulesOk = run('铁律检查.mjs', ['--scene', sceneId], '第 3 步 / 3 · 铁律检查');

// ---------- 总结 ----------
console.log('');
console.log('  ' + '═'.repeat(56));
if (rulesOk) {
  console.log('  ✅ 收工完成：已写回 → 已换会话 → 铁律全过');
} else {
  console.log('  ⚠️ 收工完成，但有铁律没通过（见上面第 3 步）');
  console.log('     不影响换会话，但建议下次开工先修。');
}
console.log('');
console.log('  下一步开工时，新会话读的是刚写好的 §〇 交接。');
console.log('');
