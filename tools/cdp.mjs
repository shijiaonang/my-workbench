/**
 * cdp.mjs —— 用 Chrome DevTools Protocol 精确控制工作台页面
 *
 * 为什么需要：截屏 + 模拟鼠标点标签既不准（窗口位置会变）又容易被别的窗口挡住。
 * 直接走 CDP 可以：切场景、读 DOM、抓控制台报错、截图（只截窗口内容，不管遮挡）。
 *
 * 用法：
 *   node tools/cdp.mjs eval "document.title"
 *   node tools/cdp.mjs js  "<表达式>"
 *   node tools/cdp.mjs scene command
 *   node tools/cdp.mjs shot  D:\Temp\x.png
 *   node tools/cdp.mjs errors
 */

import { writeFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';

async function findPage() {
  const r = await fetch(`${CDP}/json/list`);
  const list = await r.json();
  // 不锁端口：端口让路（31238 被占时工作台会用 31239 等）后 URL 会变
  const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1:3\d+/.test(String(t.url)) && String(t.url).includes('127.0.0.1:3'));
  if (!page) throw new Error('没找到工作台页面（Electron 是否带 --remote-debugging-port=9222 启动？）');
  return page;
}

/** 极简 CDP 客户端（只用 WebSocket 发命令、收结果） */
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = [];

    ws.onopen = () => {
      resolve({
        send(method, params = {}) {
          const myId = ++id;
          return new Promise((res, rej) => {
            pending.set(myId, { res, rej });
            ws.send(JSON.stringify({ id: myId, method, params }));
            setTimeout(() => {
              if (pending.has(myId)) {
                pending.delete(myId);
                rej(new Error(`CDP 超时：${method}`));
              }
            }, 60000);
          });
        },
        on(fn) { listeners.push(fn); },
        close() { try { ws.close(); } catch { /* ignore */ } },
      });
    };
    ws.onerror = (e) => reject(new Error('CDP 连接失败：' + (e.message || 'unknown')));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
        return;
      }
      for (const fn of listeners) fn(msg);
    };
  });
}

async function evaluate(client, expression, awaitPromise = true) {
  const r = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(d.exception?.description || d.text || '脚本执行出错');
  }
  return r.result?.value;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const page = await findPage();
  const client = await connect(page.webSocketDebuggerUrl);

  try {
    await client.send('Runtime.enable');

    if (cmd === 'eval' || cmd === 'js') {
      const expr = rest.join(' ');
      const v = await evaluate(client, expr);
      console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
      return;
    }

    if (cmd === 'scene') {
      const id = rest[0];
      if (!id) throw new Error('用法：node tools/cdp.mjs scene <场景id>');
      const v = await evaluate(client, `(() => {
        const tab = document.querySelector('#tabs .tab[data-id="${id}"]');
        if (!tab) return 'NO_TAB:' + [...document.querySelectorAll('#tabs .tab')].map(b=>b.dataset.id).join(',');
        tab.click();
        return 'OK';
      })()`);
      console.log('切场景：', v);
      await new Promise((r) => setTimeout(r, 2500));
      return;
    }

    if (cmd === 'shot') {
      const out = rest[0] || 'D:\\Temp\\shot.png';
      const r = await client.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(out, Buffer.from(r.data, 'base64'));
      console.log('已保存', out);
      return;
    }

    if (cmd === 'errors') {
      // 重新加载并收集控制台错误
      const errs = [];
      client.on((msg) => {
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails;
          errs.push(d.exception?.description || d.text || '(未知)');
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          errs.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
        }
      });
      await client.send('Page.enable');
      await client.send('Page.reload', { ignoreCache: true });
      await new Promise((r) => setTimeout(r, 6000));
      if (errs.length === 0) console.log('✅ 没有控制台错误');
      else { console.log(`❌ ${errs.length} 条错误：`); errs.forEach((e, i) => console.log(`  ${i + 1}. ${e}`)); }
      return;
    }

    throw new Error(`未知命令：${cmd}（可用：eval | js | scene | shot | errors）`);
  } finally {
    client.close();
  }
}

main().catch((e) => { console.error('出错：', e.message); process.exit(1); });
