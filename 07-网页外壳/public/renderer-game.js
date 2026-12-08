/* ============================================================================
 * renderer-game.js —— 「帮我玩微信小游戏」场景的主渲染器
 *
 * 面板里显示小游戏窗口的实时画面（每 N 毫秒抓一帧），
 * 用户在画面上点/拖/按键 = 直接操作真实的小游戏窗口。
 *
 * 接口（07-网页外壳/server.mjs）：
 *   GET  /api/game/windows   列出候选窗口
 *   POST /api/game/select    选中窗口
 *   GET  /api/game/current   当前选中
 *   GET  /api/game/frame     抓帧，返回 PNG
 *   GET  /api/game/snapshot  抓帧，返回 base64（给 AI 看图）
 *   POST /api/game/action    发虚拟鼠标/键盘动作
 *   GET/POST /api/game/log   闯关日志
 *
 * 坐标：前端拿的是「图片显示区域」里的相对坐标，统一换算成
 *       窗口客户区坐标（0..width / 0..height）再发给服务端。
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[game] 需要先加载 app.js');
    return;
  }

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  renderers.game = (body, meta) => {
    body.classList.add('no-pad');
    body.style.position = 'relative';

    // ---------- 状态 ----------
    let hwnd = 0;
    let winTitle = '';
    let winW = 0, winH = 0;
    let fps = 1000;                 // 抓帧间隔，默认 1 秒
    let timer = null;
    let disposed = false;
    let cursor = { x: 0, y: 0 };    // 虚拟鼠标位置
    let dragging = false;
    let dragFrom = null;
    let lastFrameUrl = '';       // 当前 img 用的 blob URL
    let pendingUrl = '';         // 双缓冲：下一帧先解码好再交换
    let lastEtag = '';           // 记住服务端最新 ETag，帧没变就 304
    let fetching = false;        // ★ 串行锁：上一次没回来绝不再发，杜绝堆积/乱序
    let rafPending = false;      // 帧循环是否已排好
    let logTimer = null;
    let autoMode = false;           // 「自动闯关」占位（由 AI 面板驱动）
    let streamOn = false;           // 服务端常驻抓帧进程是否在跑
    let fastTimer = null;           // 高频拉帧（常驻抓帧开着时 ~130ms 一帧）
    let es = null;                  // SSE：AI 动作回显
    let aiCursorTimer = null;       // AI 虚拟光标淡出定时器

    // ---------- DOM ----------
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;background:#0b0e14;';
    body.appendChild(wrap);

    const mk = (css, tag) => {
      const d = document.createElement(tag || 'div');
      d.style.cssText = css;
      return d;
    };

    // 顶部工具条
    const bar = mk('display:flex;align-items:center;gap:6px;flex-wrap:wrap;'
      + 'padding:7px 10px;border-bottom:1px solid #1e2735;flex-shrink:0;'
      + 'font-size:11px;color:#9fb2c9;');
    wrap.appendChild(bar);

    const sel = document.createElement('select');
    sel.style.cssText = 'max-width:180px;padding:3px 6px;background:#121824;color:#cfe2f3;'
      + 'border:1px solid #2b3a4f;border-radius:6px;font-size:11px;font-family:inherit;';
    sel.innerHTML = '<option value="0">选择微信小程序游戏…</option>';
    bar.appendChild(sel);

    const mkBtn = (label, title, onClick, accent) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title || label;
      b.style.cssText = 'padding:3px 9px;border-radius:6px;font-size:11px;font-family:inherit;'
        + 'background:#121824;border:1px solid #2b3a4f;color:#9fb2c9;cursor:pointer;'
        + 'transition:all .15s;' + (accent ? 'border-color:#3b82f6;color:#bfdbfe;' : '');
      b.onmouseenter = () => { b.style.borderColor = '#3b82f6'; b.style.color = '#dbeafe'; };
      b.onmouseleave = () => { b.style.borderColor = accent ? '#3b82f6' : '#2b3a4f'; b.style.color = accent ? '#bfdbfe' : '#9fb2c9'; };
      b.onclick = onClick;
      bar.appendChild(b);
      return b;
    };

    mkBtn('↻ 窗口', '重新扫描游戏窗口', () => loadWindows());

    const fpsSel = document.createElement('select');
    fpsSel.style.cssText = 'padding:3px 6px;background:#121824;color:#cfe2f3;'
      + 'border:1px solid #2b3a4f;border-radius:6px;font-size:11px;font-family:inherit;';
    fpsSel.innerHTML = '<option value="2000">0.5 帧/秒</option>'
      + '<option value="1000" selected>1 帧/秒</option>'
      + '<option value="500">2 帧/秒</option>'
      + '<option value="250">4 帧/秒</option>';
    fpsSel.onchange = () => { fps = Number(fpsSel.value) || 1000; restartTimer(); };
    bar.appendChild(fpsSel);

    const btnShot = mkBtn('📷 抓帧', '立即刷新画面', () => refreshFrame());
    const btnSnap = mkBtn('🧠 交给 AI', '把当前画面作为图片交给场景 AI 分析（复制图片地址）', () => copySnapshot());
    const btnLog = mkBtn('📜 日志', '查看/隐藏闯关日志', () => toggleLog());

    const statusEl = mk('margin-left:auto;display:flex;align-items:center;gap:6px;'
      + 'color:#6a829a;font-size:10.5px;');
    bar.appendChild(statusEl);

    const dot = mk('width:7px;height:7px;border-radius:50%;background:#ef4444;');
    const statusText = mk('');
    statusText.textContent = '未连接';
    statusEl.appendChild(dot);
    statusEl.appendChild(statusText);

    // 主体：左画面 + 右日志
    const main = mk('display:flex;flex:1;min-height:0;');
    wrap.appendChild(main);

    const stageWrap = mk('flex:1;min-width:0;position:relative;display:flex;'
      + 'align-items:center;justify-content:center;background:#05070c;overflow:hidden;');
    main.appendChild(stageWrap);

    // 画面自适应：微信小程序是竖屏（约 409×790，宽高比 ≈ 0.52）。
    // 面板是窄高列，所以让 img 按「窗口原始比例」尽量填满画面区，
    // 而不是死板的 contain —— 这样小游戏界面被放到最大。
    const img = document.createElement('img');
    img.alt = '游戏画面';
    img.draggable = false;
    img.style.cssText = 'display:block;cursor:crosshair;'
      + 'width:auto;height:auto;max-width:100%;max-height:100%;'
      + 'object-fit:contain;image-rendering:auto;';
    stageWrap.appendChild(img);

    /**
     * 每抓到一帧就按「窗口宽高比 + 面板可用空间」重算显示尺寸。
     * 目标：尽量放大，且完整显示（不裁切、不溢出），竖屏小程序自动铺满高度。
     */
    function fitImageToWindow() {
      if (!winW || !winH) return;
      const box = stageWrap.getBoundingClientRect();
      if (box.width < 10 || box.height < 10) return;
      // 留 4px 内边距，避免贴边
      const availW = Math.max(10, box.width - 8);
      const availH = Math.max(10, box.height - 8);
      const scale = Math.min(availW / winW, availH / winH);
      const dw = Math.round(winW * scale);
      const dh = Math.round(winH * scale);
      img.style.width = dw + 'px';
      img.style.height = dh + 'px';
      // 记录当前显示比例，供坐标换算使用
      img.dataset.dispW = String(dw);
      img.dataset.dispH = String(dh);
    }

    const empty = mk('position:absolute;inset:0;display:flex;flex-direction:column;'
      + 'align-items:center;justify-content:center;gap:10px;color:#4d6480;'
      + 'font-size:12px;text-align:center;padding:20px;');
    empty.innerHTML = '<div style="font-size:26px">🎮</div>'
      + '<div>先在上方选择个人微信的微信小程序游戏<br>'
      + '<span style="font-size:10.5px;color:#3d5470">只列出个人微信的小游戏窗口；选好后点画面＝点游戏</span></div>';
    stageWrap.appendChild(empty);

    // 虚拟鼠标指针（跟随用户移动，纯视觉）
    const vcursor = mk('position:absolute;pointer-events:none;width:16px;height:16px;'
      + 'border:1.5px solid #38e1e6;border-radius:50%;transform:translate(-50%,-50%);'
      + 'box-shadow:0 0 8px #38e1e699;display:none;z-index:5;');
    const vdot = mk('position:absolute;left:50%;top:50%;width:3px;height:3px;'
      + 'background:#fff;border-radius:50%;transform:translate(-50%,-50%);');
    vcursor.appendChild(vdot);
    stageWrap.appendChild(vcursor);

    // 点击涟漪
    const rippleLayer = mk('position:absolute;inset:0;pointer-events:none;');
    stageWrap.appendChild(rippleLayer);

    // AI 虚拟光标（SSE 收到 ai-action 时出现，橙色指针 + 涟漪，1.2s 后淡出）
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

    // 右侧日志
    const logPane = mk('width:230px;flex-shrink:0;border-left:1px solid #1e2735;'
      + 'display:none;flex-direction:column;background:#0d1119;');
    const logHead = mk('padding:8px 10px;border-bottom:1px solid #1e2735;'
      + 'font-size:11px;color:#8ba6c0;display:flex;align-items:center;gap:6px;');
    logHead.innerHTML = '<span>📜 闯关日志</span>';
    const logBody = mk('flex:1;overflow:auto;padding:8px 10px;font-size:10.5px;'
      + 'line-height:1.7;color:#9fb2c9;white-space:pre-wrap;word-break:break-all;');
    logPane.appendChild(logHead);
    logPane.appendChild(logBody);
    main.appendChild(logPane);

    // 底部操作提示
    const hint = mk('padding:5px 10px;border-top:1px solid #1e2735;flex-shrink:0;'
      + 'font-size:10px;color:#4d6480;display:flex;gap:14px;flex-wrap:wrap;');
    hint.innerHTML = '<span>左键点 = 点击</span><span>拖 = 拖拽</span>'
      + '<span>右键 = 右击</span><span>滚轮 = 滚动</span>'
      + '<span>双击 = 双击</span><span style="color:#6a829a">坐标按窗口客户区换算</span>';
    wrap.appendChild(hint);

    // ---------- 工具函数 ----------
    function setStatus(ok, text) {
      dot.style.background = ok ? '#22c55e' : '#ef4444';
      dot.style.boxShadow = ok ? '0 0 6px #22c55e' : 'none';
      statusText.textContent = text;
    }

    async function api(path, opts) {
      const r = await fetch(path, opts);
      const ct = String(r.headers.get('content-type') || '');
      if (ct.includes('application/json')) return { ok: true, data: await r.json() };
      const t = await r.text();
      return { ok: r.ok, data: null, text: t, status: r.status };
    }

    // ---------- 窗口列表 ----------
    async function loadWindows() {
      const prev = sel.value;
      try {
        const r = await api('/api/game/windows');
        if (!r.data || !r.data.ok) { setStatus(false, '扫描失败'); return; }
        const wins = r.data.windows || [];
        // 只保留可能是小游戏的（或用户手动选的所有窗口）
        sel.innerHTML = '<option value="0">选择微信小程序游戏…</option>';
        wins.forEach((w) => {
          const o = document.createElement('option');
          o.value = String(w.hwnd);
          const t = String(w.title || '').slice(0, 26);
          o.textContent = `${t}  ${w.width}×${w.height}`;
          sel.appendChild(o);
        });
        // 恢复之前的选择 / 服务端记录的当前窗口
        const cur = await api('/api/game/current');
        const target = String((cur.data && cur.data.hwnd) || prev || '0');
        if (wins.some((w) => String(w.hwnd) === target)) {
          sel.value = target;
          await selectWindow(Number(target));
        } else {
          setStatus(wins.length > 0, wins.length ? '选一个窗口开始' : '没找到窗口');
        }
      } catch (e) {
        setStatus(false, '扫描出错：' + e.message);
      }
    }

    async function selectWindow(h) {
      if (!h) { hwnd = 0; setStatus(false, '未连接'); empty.style.display = 'flex'; return; }
      const opt = sel.querySelector(`option[value="${h}"]`);
      winTitle = opt ? opt.textContent : String(h);
      try {
        const r = await api('/api/game/select', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hwnd: h, title: winTitle }),
        });
        if (!r.data || !r.data.ok) { setStatus(false, '选择失败'); return; }
        hwnd = h;
        setStatus(true, '已连接 · ' + winTitle.slice(0, 18));
        empty.style.display = 'none';
        await refreshFrame();
        restartTimer();
        // 选好窗口即开常驻抓帧 + 订阅 AI 动作回显
        ensureStream();
        ensureEvents();
      } catch (e) {
        setStatus(false, '选择失败：' + e.message);
      }
    }

    /** 开服务端常驻抓帧进程（画面连续的关键），并切换到高频拉帧 */
    async function ensureStream() {
      if (!hwnd || disposed || streamOn) return;
      try {
        const r = await api('/api/game/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: true, fps: 12 }),
        });
        if (r.data && r.data.ok && r.data.streaming) {
          streamOn = true;
          // 停掉普通定时器；改由 refreshFrame 的 rAF 串行循环自驱（永不堆积）
          if (timer) { clearInterval(timer); timer = null; }
          if (fastTimer) { clearInterval(fastTimer); fastTimer = null; }
          lastEtag = '';   // 换流后重新取第一帧
          refreshFrame();
        }
      } catch { /* 失败退回普通模式 */ }
    }

    /** SSE：订阅 AI 动作回显（AI 点哪，面板画橙色虚拟光标） */
    function ensureEvents() {
      if (es || disposed || !window.EventSource) return;
      try {
        es = new EventSource('/api/game/events');
        es.onmessage = (m) => {
          let d = null;
          try { d = JSON.parse(m.data); } catch { return; }
          if (d.type === 'ai-action') showAiAction(d);
          else if (d.type === 'stream') {
            if (d.on === false && streamOn) {
              streamOn = false;
              if (fastTimer) { clearInterval(fastTimer); fastTimer = null; }
              restartTimer();   // 退回普通定时模式
            }
          }
        };
      } catch { /* 无 SSE 就没有回显，不影响操作 */ }
    }

    /** AI 动作回显：画橙色光标 + 涟漪，停留 1.2s */
    function showAiAction(d) {
      if (!d.xy) return;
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
      if (d.to) { ripple(d.to[0], d.to[1], '#fbbf24'); }
      if (aiCursorTimer) clearTimeout(aiCursorTimer);
      aiCursorTimer = setTimeout(() => {
        aiCursor.style.opacity = '0';
        aiLabel.style.display = 'none';
        setTimeout(() => { aiCursor.style.display = 'none'; }, 350);
      }, 1200);
    }

    sel.onchange = () => selectWindow(Number(sel.value));

    // ---------- 抓帧（流畅度核心，2026-12-03）----------
    //
    // 借鉴零件库 adaptive-frame-extractor（运动自适应）+ dsh-smooth-stream（不卡顿）：
    //
    //   旧做法：setInterval(130ms) 不管上次有没有回来就继续发 → 请求堆积、
    //          帧乱序、img.src 频繁打断解码 → 看着一卡一卡。
    //   新做法：
    //     ① 串行锁 fetching：一次只飞一个请求，回来才排下一次
    //     ② ETag：画面没动服务端回 304，零字节传输，不重新解码
    //     ③ 双缓冲：新帧先用 Image() 预解码完，再一次性赋给 img.src
    //     ④ requestAnimationFrame 驱动，跟浏览器刷新率对齐，不空转
    //
    async function refreshFrame() {
      if (!hwnd || disposed || fetching) return;
      fetching = true;
      try {
        const headers = {};
        if (lastEtag) headers['If-None-Match'] = lastEtag;
        const r = await fetch(`/api/game/frame?hwnd=${hwnd}`, {
          cache: 'no-store', headers,
          signal: AbortSignal.timeout(6000),
        });
        if (r.status === 304) return;           // 帧没变，什么都不做
        if (!r.ok) {
          const t = await r.text();
          setStatus(false, '抓帧失败：' + t.slice(0, 60));
          return;
        }
        const et = r.headers.get('ETag') || '';
        if (et) lastEtag = et;
        const w = Number(r.headers.get("X-Game-Width")) || winW;
        const h = Number(r.headers.get("X-Game-Height")) || winH;
        if (w && h) { winW = w; winH = h; }
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        // ③ 双缓冲：先在内存里解码完，再一次性交换，避免 img 半张/空白
        const pre = new Image();
        pre.onload = () => {
          if (disposed || url !== pendingUrl) { URL.revokeObjectURL(url); return; }
          if (lastFrameUrl) URL.revokeObjectURL(lastFrameUrl);
          lastFrameUrl = url;
          img.src = url;
          fitImageToWindow();
          empty.style.display = 'none';
          setStatus(true, `${winW}×${winH} · ${winTitle.slice(0, 14)}`);
        };
        pre.onerror = () => URL.revokeObjectURL(url);
        if (pendingUrl) URL.revokeObjectURL(pendingUrl);
        pendingUrl = url;
        pre.src = url;
      } catch (e) {
        if (!disposed) setStatus(false, '抓帧出错：' + e.message);
      } finally {
        fetching = false;
        // ④ 排下一帧：跟浏览器刷新率对齐
        if (!disposed && !rafPending) {
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            if (streamOn) refreshFrame();
          });
        }
      }
    }

    /** 普通模式（无常驻抓帧）用定时器；常驻模式由上面的 rAF 循环自驱 */
    function restartTimer() {
      if (timer) clearInterval(timer);
      timer = null;
      if (!disposed && hwnd && !streamOn) timer = setInterval(refreshFrame, fps);
    }

    // ---------- 坐标换算 ----------
    /** 当前图片实际显示的缩放比（fitImageToWindow 算好后写进 dataset） */
    function displayScale() {
      const dw = Number(img.dataset.dispW) || 0;
      const dh = Number(img.dataset.dispH) || 0;
      if (dw > 0 && dh > 0 && winW > 0 && winH > 0) {
        return { scale: dw / winW, dispW: dw, dispH: dh };
      }
      const rect = img.getBoundingClientRect();
      const scale = Math.min(rect.width / winW, rect.height / winH);
      return { scale, dispW: winW * scale, dispH: winH * scale };
    }

    /** 把鼠标事件换算成窗口客户区坐标 */
    function toWindowXY(ev) {
      const rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height || !winW || !winH) return null;
      const { scale, dispW, dispH } = displayScale();
      // 图片在 stageWrap 里居中，rect 就是实际显示区域
      const offX = rect.left + (rect.width - dispW) / 2;
      const offY = rect.top + (rect.height - dispH) / 2;
      const x = (ev.clientX - offX) / scale;
      const y = (ev.clientY - offY) / scale;
      if (x < 0 || y < 0 || x > winW || y > winH) return null;
      return { x: Math.round(x), y: Math.round(y) };
    }

    /** 把窗口客户区坐标换算成面板内的显示位置（画虚拟鼠标） */
    function toStageXY(x, y) {
      const rect = img.getBoundingClientRect();
      const stageRect = stageWrap.getBoundingClientRect();
      const { scale, dispW, dispH } = displayScale();
      const offX = rect.left + (rect.width - dispW) / 2 - stageRect.left;
      const offY = rect.top + (rect.height - dispH) / 2 - stageRect.top;
      return { sx: offX + x * scale, sy: offY + y * scale };
    }

    function showCursor(x, y) {
      cursor = { x, y };
      if (!winW || !winH) return;
      const p = toStageXY(x, y);
      vcursor.style.left = p.sx + 'px';
      vcursor.style.top = p.sy + 'px';
      vcursor.style.display = 'block';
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

    // ---------- 发送动作 ----------
    async function sendAction(op, extra) {
      if (!hwnd) { setStatus(false, '先选窗口'); return null; }
      const payload = Object.assign({ op }, extra || {});
      try {
        const r = await api('/api/game/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!r.data || !r.data.ok) {
          setStatus(false, '动作失败：' + ((r.data && r.data.error) || '').slice(0, 40));
          return null;
        }
        // 动作后立刻抓一帧看效果
        setTimeout(refreshFrame, 120);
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
      showCursor(p.x, p.y);
      if (dragging && dragFrom) {
        // 拖拽中：显示一条线
        const from = toStageXY(dragFrom.x, dragFrom.y);
        const to = toStageXY(p.x, p.y);
        let line = rippleLayer.querySelector('#drag-line');
        if (!line) {
          line = document.createElement('div');
          line.id = 'drag-line';
          line.style.cssText = 'position:absolute;height:2px;background:#fbbf24;'
            + 'transform-origin:0 50%;pointer-events:none;opacity:.8;';
          rippleLayer.appendChild(line);
        }
        const dx = to.sx - from.sx, dy = to.sy - from.sy;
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
      if (ev.button === 0) {
        dragging = true;
        dragFrom = p;
      }
    });

    img.addEventListener('mouseup', async (ev) => {
      const p = toWindowXY(ev);
      if (!p) { dragging = false; return; }
      const line = rippleLayer.querySelector('#drag-line');
      if (line) line.remove();

      if (ev.button === 2) {
        ripple(p.x, p.y, '#f472b6');
        await sendAction('right', { x: p.x, y: p.y });
        dragging = false;
        return;
      }
      if (ev.button !== 0) { dragging = false; return; }

      if (dragging && dragFrom) {
        const dist = Math.hypot(p.x - dragFrom.x, p.y - dragFrom.y);
        if (dist > 12) {
          ripple(dragFrom.x, dragFrom.y, '#fbbf24');
          ripple(p.x, p.y, '#fbbf24');
          await sendAction('drag', {
            x: dragFrom.x, y: dragFrom.y, x2: p.x, y2: p.y,
          });
        } else {
          ripple(p.x, p.y);
          await sendAction('click', { x: p.x, y: p.y });
        }
      }
      dragging = false;
      dragFrom = null;
    });

    img.addEventListener('dblclick', async (ev) => {
      const p = toWindowXY(ev);
      if (!p) return;
      ripple(p.x, p.y, '#a3e635');
      await sendAction('dblclick', { x: p.x, y: p.y });
    });

    img.addEventListener('contextmenu', (ev) => ev.preventDefault());

    stageWrap.addEventListener('wheel', async (ev) => {
      if (!hwnd) return;
      ev.preventDefault();
      const p = toWindowXY(ev) || { x: Math.round(winW / 2), y: Math.round(winH / 2) };
      await sendAction('scroll', { x: p.x, y: p.y, delta: ev.deltaY > 0 ? -120 : 120 });
    }, { passive: false });

    // ---------- AI 交接 ----------
    async function copySnapshot() {
      if (!hwnd) { setStatus(false, '先选窗口'); return; }
      setStatus(true, '正在生成画面快照…');
      try {
        const r = await api(`/api/game/snapshot?hwnd=${hwnd}&_=${Date.now()}`);
        if (!r.data || !r.data.ok) { setStatus(false, '快照失败'); return; }
        // 把图片地址 + 窗口信息写成一段可以直接粘贴给 AI 的话
        const text = `请分析当前小游戏画面并告诉我下一步点哪里。\n`
          + `窗口：${winTitle}（hwnd=${hwnd}，${r.data.width}×${r.data.height}）\n`
          + `画面地址：http://127.0.0.1:31238/api/game/frame?hwnd=${hwnd}\n`
          + `（你也可以在「游戏画面」面板里直接点，或用 /api/game/action 发坐标）`;
        let ok = false;
        try { await navigator.clipboard.writeText(text); ok = true; } catch {}
        if (!ok) {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { ok = document.execCommand('copy'); } catch {}
          ta.remove();
        }
        setStatus(true, ok ? '已复制，粘给 AI 即可' : '快照已就绪');
        btnSnap.textContent = ok ? '✅ 已复制' : '🧠 交给 AI';
        setTimeout(() => { btnSnap.textContent = '🧠 交给 AI'; }, 2200);
      } catch (e) {
        setStatus(false, '快照出错：' + e.message);
      }
    }

    // ---------- 日志 ----------
    let logVisible = false;
    function toggleLog() {
      logVisible = !logVisible;
      logPane.style.display = logVisible ? 'flex' : 'none';
      if (logVisible) loadLog();
    }
    async function loadLog() {
      try {
        const r = await api('/api/game/log');
        const t = (r.data && r.data.content) || '';
        logBody.textContent = t.trim() ? t : '（还没有闯关记录）';
        logBody.scrollTop = logBody.scrollHeight;
      } catch (e) {
        logBody.textContent = '读取失败：' + e.message;
      }
    }
    async function appendLog(line) {
      try {
        await api('/api/game/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ line }),
        });
        if (logVisible) loadLog();
      } catch {}
    }

    // 把动作也记进日志（让 AI 之后能复盘）
    const origAction = sendAction;
    sendAction = async function (op, extra) {
      const r = await origAction(op, extra);
      if (r && r.ok) {
        const xy = extra && extra.x != null ? `(${extra.x},${extra.y})` : '';
        appendLog(`${op} ${xy}`);
      }
      return r;
    };

    // ---------- 启动 ----------
    // 面板尺寸变化时（拖宽/折叠/窗口缩放）重新按小程序比例适配
    let ro = null;
    try {
      ro = new ResizeObserver(() => fitImageToWindow());
      ro.observe(stageWrap);
    } catch {}

    loadWindows();
    logTimer = setInterval(() => { if (logVisible) loadLog(); }, 8000);
    // 页面可能已选中窗口（服务端记忆）：也开常驻抓帧 + SSE
    api('/api/game/current').then((r) => {
      if (r.data && r.data.hwnd && hwnd) { ensureStream(); ensureEvents(); }
    }).catch(() => {});

    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      if (fastTimer) clearInterval(fastTimer);
      if (logTimer) clearInterval(logTimer);
      if (ro) { try { ro.disconnect(); } catch {} }
      if (es) { try { es.close(); } catch {} es = null; }
      if (lastFrameUrl) URL.revokeObjectURL(lastFrameUrl);
    };
  };
})();
