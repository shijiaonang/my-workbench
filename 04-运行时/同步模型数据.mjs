#!/usr/bin/env node
/**
 * 同步模型数据.mjs —— 把训练产物复制进工作台
 *
 * 为什么需要这步：
 *   工作台的 /api/file 有路径白名单，只允许读工作台目录内的文件，
 *   读 D:\Projects\... 会返回 403。所以训练产物要先同步进来。
 *
 * 用法：
 *   node 04-运行时/同步模型数据.mjs
 *
 * 什么时候跑：
 *   · 重新训练后
 *   · 用 extract_loss_curves.py 重新提取曲线后
 */

import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DEST = join(ROOT, '04-运行时', 'data-model');

const SRC_BASE = 'D:\\Projects\\模型预测\\三层体系\\v4_团队工作区';

const FILES = [
  {
    src: join(SRC_BASE, '99_临时', 'out', 'loss_curves_v4.json'),
    dst: 'loss_curves_v4.json',
    label: 'loss 曲线',
  },
  {
    src: join(SRC_BASE, '03_模型', '金额模型', 'train_log_amt_v4.json'),
    dst: 'meta_amt_v4.json',
    label: '金额模型指标',
  },
  {
    src: join(SRC_BASE, '03_模型', 'left_meta_v4.json'),
    dst: 'meta_left_v4.json',
    label: '左支模型指标',
  },
  {
    src: join(SRC_BASE, '03_模型', 'gate_meta.json'),
    dst: 'meta_gate.json',
    label: '门模型指标',
  },
];

function main() {
  if (!existsSync(DEST)) mkdirSync(DEST, { recursive: true });

  const results = [];
  for (const f of FILES) {
    if (!existsSync(f.src)) {
      results.push({ label: f.label, ok: false, error: '源文件不存在' });
      continue;
    }
    try {
      copyFileSync(f.src, join(DEST, f.dst));
      const size = statSync(f.src).size;
      results.push({ label: f.label, ok: true, file: f.dst, size });
    } catch (e) {
      results.push({ label: f.label, ok: false, error: e.message });
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  console.log(JSON.stringify({ ok: okCount > 0, synced: okCount, total: FILES.length, results }, null, 2));
}

main();
