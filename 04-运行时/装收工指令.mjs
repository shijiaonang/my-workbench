#!/usr/bin/env node
/**
 * 装收工指令.mjs —— 把「换会话 = 先写回」写进每个场景的记忆
 *
 * 为什么要它（2026-11-16）：
 *   全局铁律 00-宪法/全局铁律.md 只是文档，没有代码读它、AI 也不会主动读
 *   → 靠它约束「换会话必须先写回」不成立。
 *
 *   唯一可靠的位置是**每个场景自己的私有记忆**：
 *   AI 切到该场景时必读这份文件，读到就会照做。
 *
 *   这个脚本一次把 8 个场景都装好，统一格式、幂等（重复跑不会重复插）。
 *
 * 用法：
 *   node 04-运行时/装收工指令.mjs            装到所有场景
 *   node 04-运行时/装收工指令.mjs --scene X  只装一个
 *   node 04-运行时/装收工指令.mjs --dry      只看会改哪些
 *   node 04-运行时/装收工指令.mjs --remove   卸掉（回滚用）
 */

import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCENE_DIR = join(ROOT, '02-场景');

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const doRemove = argv.includes('--remove');
const onlyScene = (() => {
  const i = argv.indexOf('--scene');
  return i >= 0 ? argv[i + 1] : null;
})();

const BEGIN = '<!-- SHOUGONG:BEGIN -->';
const END = '<!-- SHOUGONG:END -->';

const BLOCK = `${BEGIN}
## 🏁 收工 / 换会话流程（重要）

**用户说「换会话」「收工」「上下文太长了」时，不要直接换，要跑这条命令：**

\`\`\`bash
node 04-运行时/收工.mjs --scene <本场景id> \\
  --handoff "<今天做完的事，一到两句>" \\
  --next "<下一步接着做什么>"
\`\`\`

它会一口气做三件事，**不需要你分步跑**：

| 步骤 | 做什么 | 失败会怎样 |
|---|---|---|
| 1 | 写回 §〇 交接（旧版自动归档） | 👉 **立即停止，不动会话** |
| 2 | 换会话（新建一条，含记忆体检） | 进度已写回，不会丢 |
| 3 | 跑铁律检查 | 只提示，不影响换会话 |

### 硬规矩

- ❌ **不许只换会话不写回** —— 用户会丢进度
- ❌ **不许自己手改 §〇** —— 走 \`写回.mjs\`，它才会归档旧版
- ✅ \`--handoff\` 必须填，这是交接的核心
- ✅ 不想换会话只想写回：加 \`--no-switch\`

### 用户没说「换会话」，但上下文已经很长时

**主动提醒一次**：「上下文比较长了，要不要跑收工换会话？我会先把进度写回。」
不要不问就自己换。

${END}`;

/** 列出目标场景 */
function listTargets() {
  if (!existsSync(SCENE_DIR)) return [];
  return readdirSync(SCENE_DIR)
    .filter((d) => statSync(join(SCENE_DIR, d)).isDirectory())
    .filter((d) => existsSync(join(SCENE_DIR, d, '记忆', '场景私有记忆.md')))
    .filter((d) => !onlyScene || d === onlyScene);
}

/** 找插入点：放在「核心职责」之后、其它 ## 之前；没有就放文件最前面（标题后） */
function insertBlock(md, block) {
  // 幂等：已经有标记就替换
  if (md.includes(BEGIN) && md.includes(END)) {
    const bi = md.indexOf(BEGIN);
    const ei = md.indexOf(END);
    return md.slice(0, bi) + block + md.slice(ei + END.length);
  }

  const lines = md.split(/\r?\n/);

  // 优先插在「## 核心职责」区块之后（找下一个 ## ）
  const coreIdx = lines.findIndex((l) => /^##\s*核心职责/.test(l));
  if (coreIdx >= 0) {
    let nextIdx = -1;
    for (let i = coreIdx + 1; i < lines.length; i++) {
      if (/^##\s/.test(lines[i])) { nextIdx = i; break; }
    }
    const at = nextIdx >= 0 ? nextIdx : lines.length;
    lines.splice(at, 0, block, '');
    return lines.join('\n');
  }

  // 没有核心职责 → 插在第一个 ## 之前（通常是「## §〇 当前交接」）
  const firstH2 = lines.findIndex((l) => /^##\s/.test(l));
  if (firstH2 >= 0) {
    lines.splice(firstH2, 0, block, '');
    return lines.join('\n');
  }

  // 兜底：追加到末尾
  return md.trimEnd() + '\n\n' + block + '\n';
}

function removeBlock(md) {
  if (!md.includes(BEGIN) || !md.includes(END)) return md;
  const bi = md.indexOf(BEGIN);
  const ei = md.indexOf(END);
  let out = md.slice(0, bi) + md.slice(ei + END.length);
  out = out.replace(/\n{3,}/g, '\n\n');
  return out;
}

function main() {
  const scenes = listTargets();
  if (!scenes.length) {
    console.error(onlyScene ? `✗ 找不到场景 ${onlyScene}` : '✗ 没有场景');
    process.exit(2);
  }

  console.log('');
  console.log(doRemove ? '  卸载收工指令' : '  安装收工指令');
  console.log('  ' + '─'.repeat(50));

  let changed = 0;
  let skipped = 0;

  for (const s of scenes) {
    const f = join(SCENE_DIR, s, '记忆', '场景私有记忆.md');
    const before = readFileSync(f, 'utf8');
    const after = doRemove ? removeBlock(before) : insertBlock(before, BLOCK);

    if (before === after) {
      console.log(`  ＝ ${s.padEnd(12)} 无变化`);
      skipped += 1;
      continue;
    }

    if (!dry) {
      writeFileSync(f, after, 'utf8');
    }
    const delta = after.length - before.length;
    console.log(`  ${dry ? '预览' : '✓'} ${s.padEnd(12)} ${delta >= 0 ? '+' : ''}${delta} 字节`);
    changed += 1;
  }

  console.log('  ' + '─'.repeat(50));
  console.log(`  ${dry ? '（dry：未写入）' : ''}改动 ${changed} 个，跳过 ${skipped} 个`);
  console.log('');
  if (changed && !dry) {
    console.log('  现在这些场景的 AI 读到「🏁 收工 / 换会话流程」，');
    console.log('  用户说「换会话」时就会自动跑 收工.mjs。');
    console.log('');
  }
}

main();
