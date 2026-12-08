/**
 * fish-refresh.mjs —— 养鱼健康数据的「自动刷新」支持
 *
 * 背景：
 *   健康看板的数据靠 02-场景/养鱼/健康数据.mjs 采集（读 DSH/ NapCat 的真实文件）。
 *   原来只能手动在命令行跑，面板不会自己更新 —— 盯状态时很别扭。
 *
 * 做法：
 *   ① server.mjs 每 60 秒在**后台**跑一次采集脚本（不阻塞任何请求）
 *   ② 前端面板每 20 秒拉一次 /api/fish/health，比对 generatedAt 有没有变
 *      - 变了 → 重绘
 *      - 没变 → 什么都不做（省流量）
 *
 * 为什么后台跑而不是「请求时现跑」：
 *   采集要读好几个大文件（会话、日志），单次 ~0.7 秒。
 *   如果每个请求都现跑，两个人同时开着看板会把 CPU 顶起来。
 *   定时跑一次，谁看都是读同一个结果。
 */

import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const REFRESH_INTERVAL_MS = 60_000;   // 60 秒采一次
const SCRIPT_TIMEOUT_MS = 30_000;     // 单次采集最多 30 秒

/** 采集器状态（给 /api/fish/health 报告） */
export const state = {
  lastRunAt: 0,        // 上次尝试时间
  lastOkAt: 0,         // 上次成功时间
  lastError: null,     // 上次错误
  running: false,      // 是否正在跑
  runs: 0,             // 累计跑了多少次
};

/**
 * 起一次采集（不等待完成，避免卡住调用方）
 * @param {object} opts
 * @param {string} opts.workbenchRoot  工作台根
 * @param {string} opts.scriptPath     采集脚本绝对路径
 * @param {string} opts.dataPath       输出 JSON 绝对路径
 * @returns {Promise<{ok:boolean, error?:string}>} 采集完成时才 resolve
 */
export function runCollect({ workbenchRoot, scriptPath, dataPath }) {
  return new Promise((resolve) => {
    if (state.running) return resolve({ ok: false, error: '上一次还没跑完' });
    if (!existsSync(scriptPath)) return resolve({ ok: false, error: '找不到采集脚本' });

    state.running = true;
    state.lastRunAt = Date.now();
    state.runs += 1;

    let beforeMtime = 0;
    try { beforeMtime = statSync(dataPath).mtimeMs; } catch { /* 文件可能还没有 */ }

    let child;
    try {
      child = spawn(process.execPath, [scriptPath], {
        cwd: workbenchRoot,
        windowsHide: true,
        stdio: 'ignore',   // ★ 不给管道：Windows 上 spawn 的 close 事件偶尔不触发
      });
    } catch (e) {
      state.running = false;
      state.lastError = e.message;
      return resolve({ ok: false, error: e.message });
    }

    // 轮询输出文件的 mtime，变了就算成功（不依赖 close 事件）
    const started = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - started;

      let changed = false;
      try {
        const m = statSync(dataPath).mtimeMs;
        if (m > beforeMtime) changed = true;
      } catch { /* 还没写 */ }

      if (changed) {
        clearInterval(timer);
        state.running = false;
        state.lastOkAt = Date.now();
        state.lastError = null;
        try { child.kill(); } catch { /* 忽略 */ }
        return resolve({ ok: true });
      }

      if (elapsed > SCRIPT_TIMEOUT_MS) {
        clearInterval(timer);
        state.running = false;
        state.lastError = `采集超时（${SCRIPT_TIMEOUT_MS / 1000} 秒）`;
        try { child.kill(); } catch { /* 忽略 */ }
        return resolve({ ok: false, error: state.lastError });
      }
    }, 400);
  });
}

/** 起定时器；返回 stop() */
export function startAutoRefresh(opts) {
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    runCollect(opts).catch(() => { /* 已在内部记录 */ });
  };

  // 启动时先跑一次（不用等 60 秒）
  setTimeout(tick, 3000);

  const timer = setInterval(tick, REFRESH_INTERVAL_MS);

  return function stop() {
    stopped = true;
    clearInterval(timer);
  };
}
