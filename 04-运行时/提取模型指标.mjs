#!/usr/bin/env node
/**
 * 提取模型指标.mjs —— 把三个模型的指标统一成面板能读的格式
 *
 * 为什么要它（2026-11-13）：
 *   三个模型的原始 meta 结构差别很大：
 *     · 门模型 gate_meta.json       —— 二分类，看 AUC/PR-AUC/阈值下精确率召回率
 *     · 左支   left_meta_v4.json    —— 多分类，看准确率/macro 精确率召回率/Top-K
 *     · 金额   train_log_amt_v4.json—— 回归，看 E 尺度/RMSE/MAE/Spearman
 *   面板不该理解三套结构，所以在这里归一化。
 *
 * ⚠️ 关键设计（来自项目记忆的教训）：
 *   门模型的「准确率」不能用 —— 正样本率 0.0518%，全猜「不会买」准确率就有 99.948%，
 *   模型 99.941% 反而更低。准确率在这个场景没有决策意义。
 *   所以门模型的面板只展示：PR-AUC / Top-K 捕获 / 阈值下的精确率召回率 F1。
 *
 * 用法：
 *   node 04-运行时/提取模型指标.mjs           提取并写入 04-运行时/data-model/
 *   node 04-运行时/提取模型指标.mjs --json    只打印，不写文件
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from './_json输出.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DEST_DIR = join(ROOT, '04-运行时', 'data-model');

// 训练产物原始位置（不在工作台里，要先读出来再写到工作台内）
const SRC = 'D:\\Projects\\模型预测\\三层体系\\v4_团队工作区\\03_模型';
const GATE_META = join(SRC, '门模型', 'gate_meta.json');
const LEFT_META = join(SRC, '左支类别', 'left_meta_v4.json');
const AMT_META = join(SRC, '金额模型', 'train_log_amt_v4.json');

const argv = process.argv.slice(2);
const dryRun = argv.includes('--json');

function readJson(p) {
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

/** 四舍五入到 n 位小数（返回数字，不是字符串） */
function r(v, n = 4) {
  if (v == null || !Number.isFinite(Number(v))) return null;
  const m = Math.pow(10, n);
  return Math.round(Number(v) * m) / m;
}

// ============ 门模型（二分类）============
function buildGate() {
  const g = readJson(GATE_META);
  if (!g) return { error: '读不到 gate_meta.json' };

  const oof = g.oof_metrics || {};
  const test = g.test_report || {};
  const atThr = test.at_thr_f1 || {};
  const ci = test.auc_ci || {};
  const topk = test.topk || {};

  return {
    kind: 'classification',
    subtype: 'binary',
    id: 'gate',
    name: '门模型',
    desc: '判断用户 7 天内会不会付费',
    version: g.version || '?',
    created: g.created || null,

    // 主指标：分类看准召（不用准确率 —— 见文件头注释）
    primary: {
      label: 'F1（阈值下）',
      value: r(atThr.f1),
      unit: '',
      hint: `阈值 ${r(atThr.thr, 4)}`,
    },

    // 准召详情
    precisionRecall: {
      threshold: r(atThr.thr, 4),
      precision: r(atThr.precision),
      recall: r(atThr.recall),
      f1: r(atThr.f1),
      tp: atThr.tp ?? null,
      fp: atThr.fp ?? null,
      fn: atThr.fn ?? null,
      alerts: atThr.alert ?? null,
    },

    // 排序能力（这个场景真正的决策依据）
    ranking: {
      auc: r(test.auc),
      aucLo: r(ci.lo),
      aucHi: r(ci.hi),
      prAuc: r(test.pr_auc),
      prAucLo: r(test.pr_auc_ci?.lo),
      prAucHi: r(test.pr_auc_ci?.hi),
      prLift: r(test.pr_lift, 1),
      ece: r(test.ece, 6),
    },

    // Top-K 捕获率
    topk: Object.keys(topk).map((k) => ({
      ratio: k,
      k: topk[k].k,
      recall: r(topk[k].recall),
      precision: r(topk[k].precision),
    })),

    // 数据规模
    scale: {
      oofN: oof.n ?? null,
      oofPos: oof.pos ?? null,
      testN: test.n ?? null,
      testPos: test.pos ?? null,
      posRate: r(test.pos_rate, 6),
      train: g.training ? {
        nTrain: g.training.n_train,
        nVal: g.training.n_val,
        posTrain: g.training.pos_train,
        posVal: g.training.pos_val,
      } : null,
    },

    // 训练配置
    config: {
      bestIter: g.best_iter ?? null,
      foldIters: g.fold_iters || [],
      calibration: g.calibration?.method || null,
    },

    // 按月稳定性
    monthly: (test.monthly || []).map((m) => ({
      month: m.month,
      auc: r(m.auc),
      prAuc: r(m.pr_auc),
      n: m.n,
      pos: m.pos,
      noise: !!m.noise,
    })),

    // 注意：不提供 accuracy —— 见文件头
    note: '准确率在本场景无决策意义（正样本率 0.05%，全猜不买准确率就有 99.9%）',
  };
}

// ============ 左支类别（多分类，只用 5 类生产口径）============
function buildLeft() {
  const l = readJson(LEFT_META);
  if (!l) return { error: '读不到 left_meta_v4.json' };

  // 只取 5 类（生产口径 Q5）
  const m5 = l.final_models?.B_5cls;
  if (!m5) return { error: 'left_meta 里没有 B_5cls（5 类生产模型）' };

  const oof = m5.oof || {};
  const test = m5.test || {};
  const val = m5.val || {};
  const base = m5.baseline || {};

  // 各类别的精确率/召回率
  const perClass = [];
  if (oof.per_class && typeof oof.per_class === 'object') {
    for (const [cls, v] of Object.entries(oof.per_class)) {
      perClass.push({
        cls,
        precision: r(v.precision ?? v.p),
        recall: r(v.recall ?? v.r),
        f1: r(v.f1 ?? v.f),
        support: v.support ?? null,
      });
    }
  }

  return {
    kind: 'classification',
    subtype: 'multiclass',
    id: 'left',
    name: '左支 · 购买类别',
    desc: '预测买什么品类（5 类生产口径）',
    version: l.version || '?',
    created: l.created || null,
    classes: l.classes_5 || [],

    primary: {
      label: '宏 F1',
      value: r(oof.f_macro),
      hint: 'macro-F1（5 类）',
    },

    // 准召详情（多分类的「准召率」就是 macro P/R）
    precisionRecall: {
      accuracy: r(oof.acc),
      precision: r(oof.p_macro),
      recall: r(oof.r_macro),
      f1: r(oof.f_macro),
      fWeighted: r(oof.f_weighted),
      n: oof.n ?? null,
    },

    // Top-K 命中
    ranking: {
      top2: r(oof.top2),
      top3: r(oof.top3),
    },

    // 各类别明细
    perClass,

    // test 集（只报告一次）
    test: {
      accuracy: r(test.acc),
      precision: r(test.p_macro),
      recall: r(test.r_macro),
      f1: r(test.f_macro),
      fWeighted: r(test.f_weighted),
      n: test.n ?? null,
      top2: r(test.top2),
      top3: r(test.top3),
    },

    // val（sanity）
    val: {
      accuracy: r(val.acc),
      f1: r(val.f_macro),
      n: val.n ?? null,
    },

    // 基线（全猜最大类 C6）
    baseline: {
      accuracy: r(base.acc),
      f1: r(base.f_macro),
      majorClass: base.major_class || null,
    },

    config: {
      earlyStop: m5.config?.early_stop || null,
      weight: m5.config?.weight || null,
      leaves: m5.config?.leaves || null,
      trees: m5.trees ?? null,
      foldIters: m5.fold_iters || [],
    },

    note: l.disclosure || '',
  };
}

// ============ 金额（回归）============
function buildAmount() {
  const a = readJson(AMT_META);
  if (!a) return { error: '读不到 train_log_amt_v4.json' };

  const A = a.oof_A || {};
  const ci = a.oof_A_ci || {};
  const valA = a.val_sanity_A || {};

  return {
    kind: 'regression',
    id: 'amount',
    name: '金额模型',
    desc: '预测付费金额（右支）',
    version: 'v4',
    created: null,

    primary: {
      label: 'E 尺度',
      value: r(A.escale_row),
      hint: 'Σ预测 / Σ实际，达标区间 [0.8, 1.2]',
      target: [0.8, 1.2],
    },

    // 回归看误差
    errors: {
      log1pRmse: r(A.log1p_rmse),
      log1pMae: r(A.log1p_mae),
      rawMae: r(A.raw_mae, 2),
      rawMaeUnit: '元',
    },

    // 排序与捕获
    ranking: {
      spearman: r(A.spearman),
      top1pct: r(A.top1pct),
      top10pct: r(A.top10pct),
    },

    // E 尺度置信区间
    escaleCi: {
      mean: r(ci.mean),
      lo: r(ci.lo),
      hi: r(ci.hi),
      sd: r(ci.sd),
    },

    // val sanity
    val: {
      escale: r(valA.escale_row),
      spearman: r(valA.spearman),
      log1pRmse: r(valA.log1p_rmse),
    },

    // B 方案（并列披露）
    variantB: {
      escale: r(a.oof_B?.escale_row),
      spearman: r(a.oof_B?.spearman),
      log1pRmse: r(a.oof_B?.log1p_rmse),
    },

    config: {
      seed: a.seed ?? null,
      nTrain: a.n_train ?? null,
      nVal: a.n_val ?? null,
      muBestIters: a.mu_best_iters || [],
      muMedianIter: a.mu_median_iter ?? null,
      sigma2Global: r(a.sigma2_global),
      elapsedSec: a.elapsed_sec ?? null,
    },

    note: 'val 无尾部样本（max=998），不能用来证达标',
  };
}

// ============ 主流程 ============
function main() {
  const gate = buildGate();
  const left = buildLeft();
  const amount = buildAmount();

  const payload = {
    generatedAt: new Date().toISOString(),
    models: { gate, left, amount },
  };

  if (dryRun) {
    emitJson(payload);
    return;
  }

  mkdirSync(DEST_DIR, { recursive: true });
  const outFile = join(DEST_DIR, '模型指标.json');
  writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');

  // 也写一份给服务端 runNodeJson 用
  emitJson({ ok: true, file: outFile, models: Object.keys(payload.models) });

  console.log('');
  console.log('  模型指标已提取');
  console.log('  ' + '─'.repeat(50));
  for (const [k, v] of Object.entries(payload.models)) {
    if (v.error) { console.log(`  ✗ ${k}: ${v.error}`); continue; }
    const p = v.primary || {};
    console.log(`  ✓ ${v.name.padEnd(12)} ${p.label} = ${p.value}`);
  }
  console.log('');
  console.log(`  输出：${outFile}`);
  console.log('');
}

main();
