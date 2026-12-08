/**
 * crop-shot.mjs —— 只截页面某个区域（用来看清顶栏图标细节）
 * 用法：node tools/crop-shot.mjs <输出png> <x> <y> <w> <h> [scale]
 */
import { writeFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';

async function findPage() {
  const r = await fetch(`${CDP}/json/list`);
  const list = await r.json();
  const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1:3\d+/.test(String(t.url)));
  if (!page) throw new Error('没找到工作台页面');
  return page;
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
          setTimeout(() => { if (pending.has(myId)) { pending.delete(myId); rej(new Error(`超时 ${method}`)); } }, 20000);
        });
      },
      close() { try { ws.close(); } catch {} },
    });
    ws.onerror = (e) => reject(new Error('CDP 连接失败'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
      }
    };
  });
}

const [out, x, y, w, h, scale] = process.argv.slice(2);
const page = await findPage();
const c = await connect(page.webSocketDebuggerUrl);
try {
  const r = await c.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: +x, y: +y, width: +w, height: +h, scale: +(scale || 4) },
    captureBeyondViewport: false,
  });
  writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log('已保存', out);
} finally {
  c.close();
}
process.exit(0);
