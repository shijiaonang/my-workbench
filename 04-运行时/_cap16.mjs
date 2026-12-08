const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.find((t) => t.type === 'page');
if (!page) { console.log('NO_PAGE'); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const errs = [];
function send(m, p = {}) { return new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); }); }
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    errs.push((m.params.exceptionDetails?.text || '') + ' :: ' + ((m.params.exceptionDetails?.exception?.description) || '').slice(0, 220));
  }
};
await new Promise((r) => { ws.onopen = r; });
await send('Runtime.enable', {});
const js = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.exceptionDetails ? { __err: r.exceptionDetails.text } : r.result?.value; };

await send('Page.reload', { ignoreCache: true });
await new Promise(r => setTimeout(r, 4000));
await js(`(() => {
  const t = [...document.querySelectorAll('#tabs .tab')].find(x => x.dataset.id === 'command');
  if (t) t.click();
})()`);
await new Promise(r => setTimeout(r, 13000));

console.log('ERRORS=' + JSON.stringify(errs.slice(0, 4)));

const box = await js(`(() => {
  const p = [...document.querySelectorAll('.panel')].find(x => x.dataset.panelId === 'cmd-mem');
  if (!p) return null;
  const b = p.getBoundingClientRect();
  return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
})()`);
console.log('BOX=' + JSON.stringify(box));

if (box && box.w > 0) {
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 2 },
  });
  if (shot && shot.data) {
    const fs = await import('node:fs');
    fs.writeFileSync('D:\\WorkSpaces\\my-workbench\\07-网页外壳\\data\\neuron-v16.png', Buffer.from(shot.data, 'base64'));
    console.log('SAVED');
  } else console.log('SHOT_FAIL');
}
ws.close();
process.exit(0);
