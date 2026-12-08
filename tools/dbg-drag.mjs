/**
 * dbg-drag.mjs —— 直接在浏览器里跑完整拖拽流程并打印每步状态
 */
const CDP = 'http://127.0.0.1:9222';
const list = await (await fetch(`${CDP}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1:3\d+/.test(String(t.url)));
if (!page) throw new Error('没找到工作台页面');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id);
    if (m.error) rej(new Error(m.error.message)); else res(m.result);
  }
};
function send(method, params = {}) {
  const my = ++id;
  return new Promise((res, rej) => {
    pending.set(my, { res, rej });
    ws.send(JSON.stringify({ id: my, method, params }));
    setTimeout(() => { if (pending.has(my)) { pending.delete(my); rej(new Error('timeout')); } }, 15000);
  });
}
async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
}

const pid = process.argv[2] || 'pc-junk';
const dir = process.argv[3] || 's';
const move = Number(process.argv[4] || 250);

const out = await js(`
(() => {
  const log = [];
  const panel = document.querySelector('.panel[data-panel-id="${pid}"]');
  if (!panel) return { error: 'NO_PANEL' };
  const edge = panel.querySelector('.panel-edge.${dir}');
  if (!edge) return { error: 'NO_EDGE' };

  const gc = () => panel.style.gridColumn + ' | ' + panel.style.gridRow;
  log.push('before: ' + gc());

  // 监听 pointerdown 是否真的到 edge
  let downFired = false, moveFired = false, upFired = false;
  edge.addEventListener('pointerdown', () => { downFired = true; }, true);
  edge.addEventListener('pointermove', () => { moveFired = true; }, true);
  edge.addEventListener('pointerup', () => { upFired = true; }, true);

  const r = edge.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const opts = (cx, cy) => ({ clientX: cx, clientY: cy, bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0, buttons: 1 });

  try { edge.setPointerCapture(1); } catch (e) { log.push('setPointerCapture threw: ' + e.message); }

  edge.dispatchEvent(new PointerEvent('pointerdown', opts(x, y)));
  log.push('after down: ' + gc());

  edge.dispatchEvent(new PointerEvent('pointermove', opts(x, y + ${move})));
  log.push('after move: ' + gc());

  edge.dispatchEvent(new PointerEvent('pointerup', opts(x, y + ${move})));
  log.push('after up: ' + gc());

  return {
    pid: '${pid}', dir: '${dir}',
    events: { downFired, moveFired, upFired },
    log,
    finalGrid: gc(),
    saved: localStorage.getItem('workbench.layout2.' + document.querySelector('.scenario').dataset.id) || 'NONE',
  };
})()`);

console.log(JSON.stringify(out, null, 2));
ws.close();
