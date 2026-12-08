/**
 * napcat-daily.mjs —— 把「NapCat 每天定时重启」挂在 server 进程里
 *
 * 为什么不单起一个常驻进程 / 不用 Windows 任务计划：
 *   ① 这台机器的令牌是中等完整性，`schtasks /Create` 一律 Access denied（实测过）。
 *   ② 工作台本来就是一个常驻进程，顺手挂个定时器最省事：
 *      工作台开着就管，关了就停 —— 跟养鱼采集器的思路一致。
 *
 * 为什么重启是无感的：
 *   NapCat 带 `-q <QQ号>` 启动会用本地登录态**自动登录**，
 *   2026-11-26 实测重启后 5 秒恢复，不用扫码。
 *
 * 什么时候重启：
 *   默认每天 04:30。避开 23:30-07:00 的安静期活跃段，也避开白天聊天高峰。
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const dailyState = {
  enabled: false,
  at: null,            // 'HH:mm'
  nextAt: null,        // ms 时间戳
  lastRunAt: null,     // ms
  lastOk: null,
  lastError: null,
  running: false,
};

/** 计算下一次触发时间（本地时区） */
export function nextOccurrence(at, now = new Date()) {
  const [h, m] = String(at).split(':').map(Number);
  const t = new Date(now);
  t.setHours(Number.isFinite(h) ? h : 4, Number.isFinite(m) ? m : 30, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return t;
}

/**
 * 起定时器
 * @param {object} opts
 * @param {string} opts.workbenchRoot  工作台根（用来定位 04-运行时/napcat-restart.mjs）
 * @param {string} [opts.at]           每天几点重启，'HH:mm'
 * @param {string} [opts.uin]          QQ 号（默认读 qq.json 的 self.uin）
 * @param {Function} [opts.log]
 * @returns {Function} stop
 */
export function startNapcatDaily({ workbenchRoot, at = '04:30', uin = '2244844657', log = console.log } = {}) {
  const scriptPath = join(workbenchRoot, '04-运行时', 'napcat-restart.mjs');
  let stopRequested = false;
  let timer = null;

  dailyState.enabled = true;
  dailyState.at = at;
  dailyState.nextAt = nextOccurrence(at).getTime();

  // 只 sleep 1 小时再重算，避免机器休眠/改时间后定时器算错
  const tick = async () => {
    if (stopRequested) return;
    const now = Date.now();
    if (dailyState.nextAt && now >= dailyState.nextAt) {
      dailyState.running = true;
      dailyState.lastRunAt = now;
      log(`[napcat] 到点重启（每天 ${at}）…`);
      try {
        const mod = await import(pathToFileURL(scriptPath).href);
        const r = await mod.restart(`每日定时 ${at}`, { uin });
        dailyState.lastOk = !!r?.ok;
        dailyState.lastError = r?.ok ? null : (r?.error || '未知原因');
        log(dailyState.lastOk ? `[napcat] ✅ 重启完成（${r.seconds} 秒）` : `[napcat] ❌ 重启失败：${dailyState.lastError}`);
      } catch (e) {
        dailyState.lastOk = false;
        dailyState.lastError = String(e?.message ?? e);
        log(`[napcat] ❌ 重启抛错：${dailyState.lastError}`);
      } finally {
        dailyState.running = false;
        dailyState.nextAt = nextOccurrence(at).getTime();
      }
    }
    schedule();
  };

  const schedule = () => {
    if (stopRequested) return;
    // 睡到「下一次该跑」和「1 小时后」里更早的那个 —— 不能一律睡 1 小时，
    // 否则 04:30 的重启要等下一次整点轮询才触发，可能晚 20 多分钟。
    const wait = Math.max(1000, Math.min(3600_000, (dailyState.nextAt ?? Date.now()) - Date.now()));
    timer = setTimeout(() => { void tick(); }, wait);
    if (typeof timer.unref === 'function') timer.unref();
  };

  schedule();
  log(`[napcat] 每日 ${at} 自动重启（下一次：${new Date(dailyState.nextAt).toLocaleString('zh-CN', { hour12: false })}）`);

  return function stop() {
    stopRequested = true;
    dailyState.enabled = false;
    if (timer) clearTimeout(timer);
  };
}
