/* ============================================================================
 * dsh-full —— 完整 DSH 页面面板
 *
 * 和 harness 面板的区别：
 *   · harness = 小面板，钉死一条会话，只用来跟这个场景的 AI 聊
 *   · dsh-full = 大面板，加载**完整 DSH 界面**（左侧会话列表 / 设置 / 插件都在），
 *     用户可以在里面自由切会话、进设置、装插件
 *
 * 同源反代：/dsh/* 由 07-网页外壳/dsh-proxy.mjs 转发到本机 DSH，
 * cookie 由服务端自签注入，不需要 token（第 1 期已跑通）。
 * 因为同源，加载前可以直接写 localStorage['dsh.sessions.current']，
 * 让 DSH 一打开就落在「工作台管理」这条会话上。
 *
 * 只读说明：这个面板本身不写任何文件；但嵌进去的 DSH 会话 cwd 是工作台根目录，
 * 所以你让它改 场景.json / 记忆文件，它是真能改的。
 * ========================================================================== */

(function () {
  if (typeof renderers === 'undefined') {
    console.error('[dsh-full] 需要先加载 app.js');
    return;
  }

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const DSH_SESSION_KEY = 'dsh.sessions.current';

  renderers['dsh-full'] = (body, meta) => {
    body.classList.add('no-pad');
    body.style.position = 'relative';

    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;';

    // 极窄工具条：不抢 DSH 的空间
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:4px 10px;font-size:11px;'
      + 'border-bottom:1px solid var(--border);color:var(--text-faint);flex-wrap:wrap;flex:0 0 auto;';

    const stage = document.createElement('div');
    stage.style.cssText = 'flex:1 1 auto;min-height:0;position:relative;background:#fff;';

    wrap.appendChild(bar);
    wrap.appendChild(stage);
    body.appendChild(wrap);

    const wantSid = (meta.sessionId || '').trim();
    const wantTitle = (meta.sessionTitle || '').trim();
    const isPlaceholder = !wantSid || /替换|xxxx|TODO|example/i.test(wantSid);

    function buildBar(status, extra) {
      bar.innerHTML = '';
      const dot = document.createElement('span');
      dot.style.color = 'var(--ok)';
      dot.textContent = '● ';
      const label = document.createElement('span');
      label.textContent = status;
      bar.appendChild(dot);
      bar.appendChild(label);

      if (wantTitle && !isPlaceholder) {
        const pin = document.createElement('span');
        pin.title = 'sessionId: ' + wantSid;
        pin.style.cssText = 'padding:1px 7px;border:1px solid var(--border);border-radius:4px;color:var(--text-dim)';
        pin.textContent = '📌 ' + wantTitle;
        bar.appendChild(pin);
      }

      const hint = document.createElement('span');
      hint.style.cssText = 'color:var(--text-faint);opacity:.85';
      hint.textContent = '完整 DSH 界面 · 左侧可切会话 / 右上角进设置';
      bar.appendChild(hint);

      const spacer = document.createElement('span');
      spacer.style.cssText = 'margin-left:auto;display:flex;gap:5px;align-items:center';
      bar.appendChild(spacer);

      const mkBtn = (text, title, fn) => {
        const b = document.createElement('button');
        b.className = 'tab';
        b.textContent = text;
        b.title = title;
        b.style.cssText = 'font-size:11px;padding:1px 8px;';
        b.onclick = fn;
        spacer.appendChild(b);
        return b;
      };

      mkBtn('重载', '重新加载 DSH 页面', () => boot());
      mkBtn('刷新连接', 'DSH 重启换端口后点这个', async () => {
        try { await fetch('/api/dsh/status?refresh=1'); } catch { /* ignore */ }
        boot();
      });
      mkBtn('复制会话 id', '把这条会话的 id 复制到剪贴板', async () => {
        if (isPlaceholder) return;
        try {
          await navigator.clipboard.writeText(wantSid);
          const b = bar.querySelector('[data-copy]');
          if (b) { b.textContent = '已复制'; setTimeout(() => { b.textContent = '复制会话 id'; }, 1500); }
        } catch { /* ignore */ }
      }).setAttribute('data-copy', '');

      if (extra) bar.appendChild(extra);
    }

    function showError(msg) {
      stage.innerHTML = '';
      const box = document.createElement('div');
      box.style.cssText = 'padding:28px;color:#cbd5e1;font-size:12px;line-height:1.9;'
        + 'background:#151517;height:100%;box-sizing:border-box;';
      box.innerHTML = `<div style="font-size:13px;margin-bottom:8px">DSH 页面加载失败</div>`
        + `<div style="color:#94a3b8">${esc(msg)}</div>`
        + `<div style="color:#64748b;margin-top:10px">确认 DSH 引擎正在运行（默认 127.0.0.1:3080），然后点「重载」。</div>`;
      stage.appendChild(box);
    }

    async function boot() {
      buildBar('连接 DSH…');
      stage.innerHTML = '';

      let embed;
      try {
        const r = await fetch('/api/dsh/embed', { cache: 'no-store' });
        embed = await r.json();
      } catch (e) {
        buildBar('连接失败');
        showError(e.message);
        return;
      }
      if (!embed.ok || !embed.url) {
        buildBar('反代不可用');
        showError(embed.error || '拿不到 DSH 嵌入地址');
        return;
      }

      // ★ 钉会话走服务端注入（/dsh/?pin=<sessionId>）：
      //   反代会在返回 HTML 的最前面塞一段脚本，在 DSH 自己的 JS 执行之前
      //   就写好 dsh.sessions.current。这样与面板加载顺序无关，
      //   也不会被别的 harness 面板覆盖（它们请求 /dsh/ 不带 pin）。
      //   详见 07-网页外壳/dsh-proxy.mjs 的 proxyHttp。
      const frame = document.createElement('iframe');
      frame.setAttribute('allow', 'clipboard-read; clipboard-write');
      frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff;';

      const pinQuery = isPlaceholder ? '' :
        (embed.url.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(wantSid);

      // 双保险：注入脚本负责首次加载；若 DSH 之后做了客户端跳转（URL 丢了 pin）
      // 或别的面板改写了 key，iframe load 时补写一次并重载。
      // 只在「值确实不对」时才重载，且 rePinned 防止死循环。
      let rePinned = false;
      frame.addEventListener('load', () => {
        if (isPlaceholder || rePinned) return;
        try {
          const want = JSON.stringify({ sessionId: wantSid });
          if (localStorage.getItem(DSH_SESSION_KEY) === want) { rePinned = true; return; }
          localStorage.setItem(DSH_SESSION_KEY, want);
          rePinned = true;
          frame.contentWindow.location.reload();
        } catch (e) { /* 隐私模式，忽略 */ }
      });

      frame.src = embed.url + pinQuery;
      stage.appendChild(frame);

      const mode = embed.mode === 'proxy' ? '同源反代' : 'token 模式';
      buildBar('已连接 DSH · ' + mode);
    }

    boot();

    return () => { /* iframe 随 DOM 一起销毁，无需额外清理 */ };
  };
})();
