/**
 * renderer-tidy.js —— 「明星整理师」网页游戏面板
 *
 * 与「贪吃小萌物」（renderer-game.js）**完全独立**：
 *   自己的接口前缀 /api/tidy/*、自己的帧文件 tidy-frame.png、自己的 SSE 频道。
 *
 * 原理：
 *   后端跑一个独立的 headless Chrome，用 CDP 截图 + 派发鼠标事件。
 *   前端只做三件事：显示画面、把点击换算成页面坐标、在画面里画虚拟鼠标。
 *
 * 接口：
 *   POST /api/tidy/start     启动 Chrome + 常驻抓帧
 *   POST /api/tidy/stop      停止
 *   GET  /api/tidy/current   状态
 *   GET  /api/tidy/frame     PNG 画面（带 ETag，画面没变回 304）
 *   GET  /api/tidy/snapshot  当前帧 base64（给 AI 看图）
 *   POST /api/tidy/action    {op:'click',x,y} / {op:'drag',x1,y1,x2,y2}
 *   GET  /api/tidy/events    SSE：AI 动作回显
 *   GET/POST /api/tidy/log   闯关日志
 */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[tidy] 需要先加载 app.js');
    return;
  }

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  renderers.tidy = (body, meta) => {
    body.classList.add('no-pad');
    body.style.position = 'relative';

    // ---------- 状态 ----------
    let running = false;
    let winW = 0, winH = 0;
    let disposed = false;
    let fetching = false;
    let lastEtag = '';
    let lastFrameUrl = '';
    let pendingUrl = '';
    let cursor = { x: 0, y: 0 };
    let dragging = false;
    let dragFrom = null;
    let es = null;
    let aiCursorTimer = null;

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;background:#0b0e14;';
    body.appendChild(wrap);

    const mk = (css, tag) => {
      const d = document.createElement(tag || 'div');
      d.style.cssText = css;
      return d;
    };

    // ---------- 顶部工具条 ----------
    const bar = mk('display:flex;align-items:center;gap:6px;flex-wrap:wrap;'
      + 'padding:7px 10px;border-bottom:1px solid #1e2735;flex-shrink:0;'
      + 'font-size:11px;color:#9fb2c9;');
    wrap.appendChild(bar);

    const mkBtn = (label, title, onClick, accent) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title || label;
      b.style.cssText = 'padding:3px 9px;border-radius:6px;font-size:11px;font-family:inherit;'
        + 'background:#121824;border:1px solid #2b3a4f;color:#9fb2c9;cursor:pointer;'
        + 'transition:all .15s;' + (accent ? 'border-color:#a855f7;color:#e9d5ff;' : '');
      b.onmouseenter = () => { b.style.borderColor = '#a855f7'; b.style.color = '#f3e8ff'; };
      b.onmouseleave = () => { b.style.borderColor = accent ? '#a855f7' : '#2b3a4f'; b.style.color = accent ? '#e9d5ff' : '#9fb2c9'; };
      b.onclick = onClick;
      bar.appendChild(b);
      return b;
    };

    const btnStart = mkBtn('▶ 启动', '启动后台 Chrome 并加载明星整理师', () => doStart(), true);
    mkBtn('⏹ 停止', '关闭后台 Chrome', () => doStop());
    mkBtn('📷 刷新', '立即抓一帧', () => refreshFrame());

    const statusEl = mk('margin-left:auto;display:flex;align-items:center;gap:6px;'
      + 'color:#6a829a;font-size:10.5px;');
    bar.appendChild(statusEl);
    const dot = mk('width:7px;height:7px;border-radius:50%;background:#ef4444;');
    const statusText = mk('');
    statusText.textContent = '未启动';
    statusEl.appendChild(dot);
    statusEl.appendChild(statusText);

    // ---------- 画面区 ----------
    const main = mk('display:flex;flex:1;min-height:0;');
    wrap.appendChild(main);

    const stageWrap = mk('flex:1;min-width:0;position:relative;display:flex;'
      + 'align-items:center;justify-content:center;background:#05070c;overflow:hidden;');
    main.appendChild(stageWrap);

    const img = document.createElement('img');
    img.alt = '整理师画面';
    img.draggable = false;
    img.style.cssText = 'display:block;cursor:crosshair;width:auto;height:auto;'
      + 'max-width:100%;max-height:100%;object-fit:contain;image-rendering:auto;';
    stageWrap.appendChild(img);

    function fitImage() {
      if (!winW || !winH) return;
      const box = stageWrap.getBoundingClientRect();
      if (box.width < 10 || box.height < 10) return;
      const availW = Math.max(10, box.width - 8);
      const availH = Math.max(10, box.height - 8);
      const scale = Math.min(availW / winW, availH / winH);
      const dw = Math.round(winW * scale);
      const dh = Math.round(winH * scale);
      img.style.width = dw + 'px';
      img.style.height = dh + 'px';
      img.dataset.dispW = String(dw);
      img.dataset.dispH = String(dh);
    }

    const empty = mk('position:absolute;inset:0;display:flex;flex-direction:column;'
      + 'align-items:center;justify-content:center;gap:10px;color:#4d6480;'
      + 'font-size:12px;text-align:center;padding:20px;');
    empty.innerHTML = '<div style="font-size:26px">🧹</div>'
      + '<div>点上方「▶ 启动」加载明星整理师<br>'
      + '<span style="font-size:10.5px;color:#3d5470">后台独立 Chrome 运行，不占用你的浏览器</span></div>';
    stageWrap.appendChild(empty);

    // 虚拟鼠标（跟随本机鼠标移动，纯视觉）
    const vcursor = mk('position:absolute;pointer-events:none;width:16px;height:16px;'
      + 'border:1.5px solid #38e1e6;border-radius:50%;transform:translate(-50%,-50%);'
      + 'box-shadow:0 0 8px #38e1e699;display:none;z-index:5;');
    const vdot = mk('position:absolute;left:50%;top:50%;width:3px;height:3px;'
      + 'background:#fff;border-radius:50%;transform:translate(-50%,-50%);');
    vcursor.appendChild(vdot);
    stageWrap.appendChild(vcursor);

    const rippleLayer = mk('position:absolute;inset:0;pointer-events:none;');
    stageWrap.appendChild(rippleLayer);

    // AI 虚拟光标（SSE 收到 ai-action 时出现：橙色指针 + 涟漪，1.2s 淡出）
    const aiCursor = mk('position:absolute;pointer-events:none;z-index:6;display:none;'
      + 'transform:translate(-3px,-3px);transition:opacity .3s;opacity:1;');
    aiCursor.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22">'
      + '<path d="M3 1 L3 17 L7.5 12.5 L10.5 19 L13.5 17.5 L10.5 11 L16.5 11 Z"'
      + ' fill="#fb923c" stroke="#7c2d12" stroke-width="1.2"/></svg>';
    const aiLabel = mk('position:absolute;pointer-events:none;z-index:6;display:none;'
      + 'padding:1px 5px;border-radius:4px;background:#7c2d12cc;color:#fed7aa;'
      + 'font-size:9.5px;font-family:inherit;white-space:nowrap;transform:translate(10px,-20px);');
    stageWrap.appendChild(aiCursor);
    stageWrap.appendChild(aiLabel);

    // 底部提示
    const hint = mk('padding:5px 10px;border-top:1px solid #1e2735;flex-shrink:0;'
      + 'font-size:10px;color:#4d6480;display:flex;gap:14px;flex-wrap:wrap;');
    hint.innerHTML = '<span>左键点 = 点击</span><span>拖 = 拖拽</span>'
      + '<span style="color:#6a829a">坐标 = 页面坐标（画布 500×629）</span>';
    wrap.appendChild(hint);

    // ---------- 工具 ----------
    function setStatus(ok, text) {
      dot.style.background = ok ? '#22c55e' : '#ef4444';
      dot.style.boxShadow = ok ? '0 0 6px #22c55e' : 'none';
      statusText.textContent = text;
    }

    async function api(path, opts) {
      const r = await fetch(path, opts);
      const ct = String(r.headers.get('content-type') || '');
      if (ct.includes('application/json')) return { ok: r.ok, data: await r.json() };
      return { ok: r.ok, data: null, text: await r.text(), status: r.status };
    }

    function displayScale() {
      const dw = Number(img.dataset.dispW) || 0;
      const dh = Number(img.dataset.dispH) || 0;
      if (dw > 0 && dh > 0 && winW > 0 && winH > 0) return { scale: dw / winW, dispW: dw, dispH: dh };
      const rect = img.getBoundingClientRect();
      const scale = Math.min(rect.width / winW, rect.height / winH);
      return { scale, dispW: winW * scale, dispH: winH * scale };
    }

    function toWindowXY(ev) {
      const rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height || !winW || !winH) return null;
      const { scale, dispW, dispH } = displayScale();
      const offX = rect.left + (rect.width - dispW) / 2;
      const offY = rect.top + (rect.height - dispH) / 2;
      const x = (ev.clientX - offX) / scale;
      const y = (ev.clientY - offY) / scale;
      if (x < 0 || y < 0 || x > winW || y > winH) return null;
      return { x: Math.round(x), y: Math.round(y) };
    }

    function toStageXY(x, y) {
      const rect = img.getBoundingClientRect();
      const stageRect = stageWrap.getBoundingClientRect();
      const { scale, dispW, dispH } = displayScale();
      const offX = rect.left + (rect.width - dispW) / 2 - stageRect.left;
      const offY = rect.top + (rect.height - dispH) / 2 - stageRect.top;
      return { sx: offX + x * scale, sy: offY + y * scale };
    }

    function ripple(x, y, color) {
      const p = toStageXY(x, y);
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${p.sx}px;top:${p.sy}px;`
        + `width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;`
        + `border:2px solid ${color || '#38e1e6'};pointer-events:none;`
        + `transition:all .45s ease-out;opacity:.9;`;
      rippleLayer.appendChild(el);
      requestAnimationFrame(() => {
        el.style.width = '42px';
        el.style.height = '42px';
        el.style.margin = '-21px 0 0 -21px';
        el.style.opacity = '0';
      });
      setTimeout(() => el.remove(), 480);
    }

    // ---------- 抓帧 ----------
    async function refreshFrame() {
      if (disposed || fetching) return;
      fetching = true;
      try {
        const headers = {};
        if (lastEtag) headers['If-None-Match'] = lastEtag;
        const r = await fetch('/api/tidy/frame', {
          cache: 'no-store', headers, signal: AbortSignal.timeout(8000),
        });
        if (r.status === 304) return;
        if (!r.ok) { setStatus(false, '没画面（先启动）'); return; }
        const et = r.headers.get('ETag') || '';
        if (et) lastEtag = et;
        const w = Number(r.headers.get('X-Tidy-Width')) || winW;
        const h = Number(r.headers.get('X-Tidy-Height')) || winH;
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        const pre = new Image();
        pre.onload = () => {
          if (disposed || url !== pendingUrl) { URL.revokeObjectURL(url); return; }
          // 首帧或尺寸变化时才用图片自身尺寸
          if (!winW || !winH) { winW = pre.naturalWidth; winH = pre.naturalHeight; }
          else if (w && h) { winW = w; winH = h; }
          if (lastFrameUrl) URL.revokeObjectURL(lastFrameUrl);
          lastFrameUrl = url;
          img.src = url;
          if (!img.dataset.dispW) { winW = pre.naturalWidth; winH = pre.naturalHeight; }
          fitImage();
          empty.style.display = 'none';
          setStatus(true, `${winW}×${winH}`);
        };
        pre.onerror = () => URL.revokeObjectURL(url);
        if (pendingUrl) URL.revokeObjectURL(pendingUrl);
        pendingUrl = url;
        pre.src = url;
      } catch (e) {
        if (!disposed) setStatus(false, '抓帧出错：' + e.message);
      } finally {
        fetching = false;
      }
    }

    // 常驻轮询（后端 stream 8fps 写文件，这里 12fps 拉取，ETag 去重基本零开销）
    let rafPending = false;
    function loop() {
      if (disposed) return;
      refreshFrame().finally(() => {
        if (disposed) return;
        setTimeout(() => {
          if (!rafPending) { rafPending = true; requestAnimationFrame(() => { rafPending = false; loop(); }); }
        }, 90);
      });
    }

    // ---------- SSE：AI 动作回显 ----------
    function ensureEvents() {
      if (es) return;
      try {
        es = new EventSource('/api/tidy/events');
        es.onmessage = (ev) => {
          let d;
          try { d = JSON.parse(ev.data); } catch { return; }
          if (d.type === 'stream') {
            running = !!d.on;
            return;
          }
          if (d.type === 'ai-action' && d.xy) {
            showAiAction(d);
          }
        };
      } catch { /* EventSource 不可用就算了 */ }
    }

    /** 画 AI 光标：橙色指针 + 标签 + 涟漪，1.2 秒后淡出 */
    function showAiAction(d) {
      if (!winW || !winH) return;
      empty.style.display = 'none';
      const p = toStageXY(d.xy[0], d.xy[1]);
      aiCursor.style.left = p.sx + 'px';
      aiCursor.style.top = p.sy + 'px';
      aiCursor.style.display = 'block';
      aiCursor.style.opacity = '1';
      aiLabel.textContent = 'AI ' + (d.op || 'click');
      aiLabel.style.left = p.sx + 'px';
      aiLabel.style.top = p.sy + 'px';
      aiLabel.style.display = 'block';
      ripple(d.xy[0], d.xy[1], '#fb923c');
      if (d.to) ripple(d.to[0], d.to[1], '#fbbf24');
      if (aiCursorTimer) clearTimeout(aiCursorTimer);
      aiCursorTimer = setTimeout(() => {
        aiCursor.style.opacity = '0';
        aiLabel.style.display = 'none';
        setTimeout(() => { aiCursor.style.display = 'none'; }, 350);
      }, 1200);
    }

    // ---------- 启动 / 停止 ----------
    async function doStart() {
      setStatus(false, '启动中…（约 10 秒）');
      btnStart.disabled = true;
      try {
        const r = await api('/api/tidy/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!r.data || !r.data.ok) { setStatus(false, '启动失败：' + ((r.data && r.data.error) || '').slice(0, 50)); return; }
        running = true;
        winW = r.data.w || winW; winH = r.data.h || winH;
        setStatus(true, '已启动，等待画面…');
        lastEtag = '';
        // 游戏加载需要时间，多刷几次
        for (let i = 0; i < 20 && !disposed; i++) {
          await new Promise((res) => setTimeout(res, 1200));
          await refreshFrame();
          if (img.src) break;
        }
        loop();
      } finally {
        btnStart.disabled = false;
      }
    }

    async function doStop() {
      try { await api('/api/tidy/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch {}
      running = false;
      setStatus(false, '已停止');
    }

    // ---------- 动作 ----------
    async function sendAction(op, extra) {
      const payload = Object.assign({ op }, extra || {});
      try {
        const r = await api('/api/tidy/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!r.data || !r.data.ok) {
          setStatus(false, '动作失败：' + ((r.data && r.data.error) || '').slice(0, 40));
          return null;
        }
        return r.data;
      } catch (e) {
        setStatus(false, '动作出错：' + e.message);
        return null;
      }
    }

    // ---------- 画面交互 ----------
    img.addEventListener('mousemove', (ev) => {
      const p = toWindowXY(ev);
      if (!p) { vcursor.style.display = 'none'; return; }
      cursor = p;
      const s = toStageXY(p.x, p.y);
      vcursor.style.left = s.sx + 'px';
      vcursor.style.top = s.sy + 'px';
      vcursor.style.display = 'block';
      if (dragging && dragFrom) {
        const from = toStageXY(dragFrom.x, dragFrom.y);
        let line = rippleLayer.querySelector('#tidy-drag-line');
        if (!line) {
          line = document.createElement('div');
          line.id = 'tidy-drag-line';
          line.style.cssText = 'position:absolute;height:2px;background:#fbbf24;'
            + 'transform-origin:0 50%;pointer-events:none;opacity:.8;';
          rippleLayer.appendChild(line);
        }
        const dx = s.sx - from.sx, dy = s.sy - from.sy;
        line.style.left = from.sx + 'px';
        line.style.top = from.sy + 'px';
        line.style.width = Math.hypot(dx, dy) + 'px';
        line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
      }
    });

    img.addEventListener('mouseleave', () => { vcursor.style.display = 'none'; });

    img.addEventListener('mousedown', (ev) => {
      const p = toWindowXY(ev);
      if (!p) return;
      if (ev.button === 0) { dragging = true; dragFrom = p; }
    });

    img.addEventListener('mouseup', async (ev) => {
      const p = toWindowXY(ev);
      const line = rippleLayer.querySelector('#tidy-drag-line');
      if (line) line.remove();
      if (!p) { dragging = false; return; }
      if (ev.button !== 0) { dragging = false; return; }

      if (dragging && dragFrom) {
        const dist = Math.hypot(p.x - dragFrom.x, p.y - dragFrom.y);
        if (dist > 12) {
          ripple(dragFrom.x, dragFrom.y, '#fbbf24');
          ripple(p.x, p.y, '#fbbf24');
          await sendAction('drag', { x1: dragFrom.x, y1: dragFrom.y, x2: p.x, y2: p.y });
        } else {
          ripple(p.x, p.y);
          await sendAction('click', { x: p.x, y: p.y });
        }
      }
      dragging = false;
      dragFrom = null;
    });

    // ---------- 初始化 ----------
    (async () => {
      try {
        const r = await api('/api/tidy/current');
        if (r.data && r.data.ok) {
          running = !!r.data.running;
          winW = r.data.width || 0; winH = r.data.height || 0;
          if (r.data.running) {
            setStatus(true, '运行中');
            await refreshFrame();
            loop();
          }
        }
      } catch {}
      ensureEvents();
    })();

    // 尺寸变化时重新适配
    const ro = new ResizeObserver(() => { if (winW && winH) fitImage(); });
    ro.observe(stageWrap);

    // 与面板生命周期对齐（app.js 卸载时会清空 body）
    const mo = new MutationObserver(() => {
      if (!document.body.contains(wrap)) {
        disposed = true;
        ro.disconnect();
        mo.disconnect();
        if (es) { try { es.close(); } catch {} es = null; }
        if (lastFrameUrl) URL.revokeObjectURL(lastFrameUrl);
        if (pendingUrl) URL.revokeObjectURL(pendingUrl);
      }
    });
    mo.observe(body, { childList: true });
  };
})();
