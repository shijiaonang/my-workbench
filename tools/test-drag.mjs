/**
 * test-drag.mjs —— 用 CDP 实测拖拽 / 折叠（避免 PowerShell 引号转义问题）
 */
const CDP = 'http://127.0.0.1:9222';

async function findPage() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const p = list.find((t) => t.type === 'page' && /127\.0\.0\.1:3\d+/.test(String(t.url)));
  if (!p) throw new Error('没找到工作台页面');
  return p;
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0; const pending = new Map();
    ws.onopen = () => resolve({
      send(method, params = {}) {
        const my = ++id;
        return new Promise((res, rej) => {
          pending.set(my, { res, rej });
          ws.send(JSON.stringify({ id: my, method, params }));
          setTimeout(() => { if (pending.has(my)) { pending.delete(my); rej(new Error('超时 ' + method)); } }, 20000);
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
        if (m.error) rej(new Error(m.error.message)); else res(m.result);
      }
    };
  });
}

async function evalJs(c, expr) {
  const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
}

const page = await findPage();
const c = await connect(page.webSocketDebuggerUrl);
await c.send('Runtime.enable');

const panel = process.argv[2] || 'pc-drives';
const dir = process.argv[3] || 'e';
const dx = Number(process.argv[4] || 120);
const dy = Number(process.argv[5] || 0);

const result = await evalJs(c, `
(() => {
  const panel = document.querySelector('.panel[data-panel-id="${panel}"]');
  if (!panel) return { error: 'NO_PANEL', ids: [...document.querySelectorAll('.panel')].map(p => p.dataset.panelId) };
  const edge = panel.querySelector('.panel-edge.${dir}');
  if (!edge) return { error: 'NO_EDGE', dirs: [...panel.querySelectorAll('.panel-edge')].map(e => e.className) };

  const er = edge.getBoundingClientRect();
  const pr = panel.getBoundingClientRect();
  const x = er.left + er.width / 2;
  const y = er.top + er.height / 2;

  const fire = (type, cx, cy) => edge.dispatchEvent(new PointerEvent(type, {
    clientX: cx, clientY: cy, bubbles: true, cancelable: true, pointerId: 1, isPrimary: true,
  }));

  fire('pointerdown', x, y);
  fire('pointermove', x + ${dx}, y + ${dy});
  fire('pointerup', x + ${dx}, y + ${dy});

  const container = document.querySelector('.scenario');
  const after = panel.getBoundingClientRect();
  return {
    panelId: panel.dataset.panelId,
    before: { w: Math.round(pr.width), h: Math.round(pr.height) },
    after: { w: Math.round(after.width), h: Math.round(after.height) },
    trackCols: container.style.gridTemplateColumns,
    trackRows: container.style.gridTemplateRows,
    saved: localStorage.getItem('workbench.tracks.' + container.dataset.id) ? 'YES' : 'NO',
  };
})()`);

console.log(JSON.stringify(result, null, 2));
c.close();
