/**
 * _json输出.mjs —— 工作台脚本的 JSON 输出出口（公共依赖）
 *
 * 为什么单独抽出来：
 *   07-网页外壳/server.mjs 的 runNodeJson() 靠子进程往 $DSH_JSON_OUT 文件里写 JSON 来收结果，
 *   而命令行直接跑 `node xxx.mjs --json` 时又希望直接打到 stdout。
 *   所以 emitJson 做两件事：
 *     1. 有 $DSH_JSON_OUT 环境变量 → 把 JSON 写进那个文件（server 轮询它）
 *     2. 否则 → console.log(JSON.stringify(obj))
 *
 * 注意：
 *   - 只负责「输出」，不负责 process.exit（退出码由调用方自己控制，见 铁律检查.mjs）
 *   - 写文件是一次性同步写全（writeFileSync），避免 server 读到半截 JSON
 *
 * 历史：本文件在 2026-12-01「自动记忆」改造期间被误删，导致 11 个脚本
 *       import 失败、/api/ops/check 超时。2026-12-02 重建。
 */

import { writeFileSync } from 'node:fs';

export function emitJson(obj) {
  const out = JSON.stringify(obj, null, 2);
  const dest = process.env.DSH_JSON_OUT;
  if (dest) {
    try {
      writeFileSync(dest, out, 'utf8');
      return;
    } catch {
      // 写文件失败就退回 stdout
    }
  }
  console.log(out);
}
