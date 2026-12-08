/**
 * wb-send.mjs —— 用 CDP 原生输入把文字打进 WorkBuddy 并发送
 * 用法：node tools/wb-send.mjs "要发送的文字"
 */
const CDP = 'http://127.0.0.1:9223';

async function findPage() {
  const r = await fetch(`${CDP}/json/list`);
  const list = await r.json();
  const pages = list.filter((t) => t.type === 'page');
  if (!pages.length) throw new Error('没找到 WorkBuddy 页面');
  return pages[0];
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
          setTimeout(() => { if (pending.has(myId)) { pending.delete(myId); rej(new Error(`超时 ${method}`)); } }, 30000);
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = process.argv.slice(2).join(' ');
if (!TEXT) { console.error('用法：node tools/wb-send.mjs "文字"'); process.exit(2); }

const page = await findPage();
const c = await connect(page.webSocketDebuggerUrl);

const evalJs = async (expr) => {
  const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};

try {
  // 1) 清空输入框（全选 + 删除，走真实键盘）
  await evalJs(`(() => {
    const box = document.querySelector('div[contenteditable="true"]._editable_1cxd2_1');
    if (!box) return 'NO_BOX';
    box.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    const r = document.createRange();
    r.selectNodeContents(box);
    sel.addRange(r);
    return 'SELECTED';
  })()`);
  await sleep(200);
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
  await sleep(400);

  // 2) 聚焦输入框末尾
  await evalJs(`(() => {
    const box = document.querySelector('div[contenteditable="true"]._editable_1cxd2_1');
    box.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    const r = document.createRange();
    r.selectNodeContents(box);
    r.collapse(false);
    sel.addRange(r);
    return 'FOCUSED';
  })()`);
  await sleep(300);

  // 3) CDP 原生插入文字 —— 这会让 React/Slate 收到真实的 input 事件
  await c.send('Input.insertText', { text: TEXT });
  await sleep(900);

  const state = await evalJs(`(() => {
    const box = document.querySelector('div[contenteditable="true"]._editable_1cxd2_1');
    const btn = document.querySelector('.cr-send-button');
    return {
      boxText: (box.innerText || '').trim().slice(0, 70),
      btnDisabled: btn ? btn.disabled : 'NO_BTN',
    };
  })()`);
  console.log('输入后状态:', JSON.stringify(state, null, 2));

  // 4) 如果按钮可用，回车发送
  if (state && state.btnDisabled === false) {
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    console.log('已按回车发送');
  } else {
    console.log('发送按钮仍是禁用态，先不发送');
  }
  await sleep(2500);

  const after = await evalJs(`(() => {
    const t = (document.body.innerText || '').replace(/\\s+/g, ' ');
    return { len: t.length, tail: t.slice(-500) };
  })()`);
  console.log('发送后:', JSON.stringify(after, null, 2).slice(0, 900));
} finally {
  c.close();
}
process.exit(0);
