/**
 * wb.mjs —— 操作 WorkBuddy（通过 CDP）
 * 用法：
 *   node tools/wb.mjs targets
 *   node tools/wb.mjs js "<表达式>"
 *   node tools/wb.mjs shot <out.png>
 */
import { writeFileSync } from 'node:fs';

const CDP = process.env.WB_CDP || 'http://127.0.0.1:9223';

async function findPage() {
  const r = await fetch(`${CDP}/json/list`);
  const list = await r.json();
  const pages = list.filter((t) => t.type === 'page');
  if (!pages.length) throw new Error('没找到 WorkBuddy 页面');
  return pages.sort((a, b) => (b.url.includes('index.html') ? 1 : 0) - (a.url.includes('index.html') ? 1 : 0))[0];
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onopen = () => resolve({
      send(method, params = {}) {
        const myId = ++id;
        return new Promise((res, rej) => {
          pending.set(myId, { res, rej });
          ws.send(JSON.stringify({ id: myId, method, params }));
          setTimeout(() => {
            if (pending.has(myId)) { pending.delete(myId); rej(new Error(`超时 ${method}`)); }
          }, 45000);
        });
      },
      close() { try { ws.close(); } catch {} },
    });
    ws.onerror = () => reject(new Error('CDP 连接失败'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
  });
}

const [cmd, ...rest] = process.argv.slice(2);
const page = await findPage();
const c = await connect(page.webSocketDebuggerUrl);
try {
  if (cmd === 'targets') {
    const r = await fetch(`${CDP}/json/list`);
    console.log(JSON.stringify((await r.json()).map((t) => ({ type: t.type, title: t.title, url: t.url.slice(0, 80) })), null, 2));
  } else if (cmd === 'js') {
    const expr = rest.join(' ');
    const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    const v = r.result?.value;
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  } else if (cmd === 'shot') {
    const out = rest[0] || 'D:\\Temp\\wb.png';
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log('已保存', out);
  } else {
    throw new Error(`未知命令：${cmd}（可用 targets | js | shot）`);
  }
} finally {
  c.close();
}
process.exit(0);
