/* 我的工作台 · 网页外壳前端 */

// ============ 状态 ============
const state = {
  scenarios: [],
  current: null,
  dshUrl: sessionStorage.getItem('dsh-url') || 'http://127.0.0.1:55792',
};

// ============ 工具 ============
const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

async function api(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

function fmtTime(sec) {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function setStatus(id, text, cls) {
  const e = $(id);
  if (!e) return;
  e.textContent = text;
  if (cls !== undefined) e.className = cls;
}

// ============ 极简 Markdown 渲染 ============
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderMarkdown(md) {
  // 先抽出代码块，避免内部被其它规则破坏
  const codeBlocks = [];
  let src = md.replace(/```([\w]*)\n([\s\S]*?)```/g, (m, lang, code) => {
    const i = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code)}</code></pre>`);
    return `\u0000CODE${i}\u0000`;
  });

  const lines = src.split('\n');
  const out = [];
  let inList = null;      // 'ul' | 'ol' | null
  let inTable = false;
  let tableRows = [];

  const closeList = () => {
    if (inList) { out.push(`</${inList}>`); inList = null; }
  };
  const flushTable = () => {
    if (!inTable) return;
    inTable = false;
    if (tableRows.length === 0) return;
    let html = '<table>';
    tableRows.forEach((row, idx) => {
      const cells = row.split('|').slice(1, -1).map((c) => c.trim());
      // 跳过 |---|---| 分隔行
      if (idx === 1 && cells.every((c) => /^:?-{2,}:?$/.test(c))) return;
      const tag = idx === 0 ? 'th' : 'td';
      html += '<tr>' + cells.map((c) => `<${tag}>${inline(c)}</${tag}>`).join('') + '</tr>';
    });
    html += '</table>';
    out.push(html);
    tableRows = [];
  };

  const inline = (s) => {
    return escapeHtml(s)
      .replace(/\u0000CODE(\d+)\u0000/g, (m, i) => codeBlocks[Number(i)])
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  };

  for (const raw of lines) {
    const line = raw;

    // 代码块占位行（独占一行）
    if (/^\u0000CODE\d+\u0000$/.test(line.trim())) {
      closeList(); flushTable();
      out.push(inline(line.trim()));
      continue;
    }

    // 表格
    if (/^\s*\|.*\|\s*$/.test(line)) {
      closeList();
      inTable = true;
      tableRows.push(line.trim());
      continue;
    } else if (inTable) {
      flushTable();
    }

    // 标题
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      closeList();
      const lv = Math.min(h[1].length, 3);
      out.push(`<h${lv}>${inline(h[2])}</h${lv}>`);
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      closeList();
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }

    // 分隔线
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      closeList();
      out.push('<hr>');
      continue;
    }

    // 无序列表
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul'; }
      out.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }

    // 有序列表
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol'; }
      out.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }

    // 空行
    if (line.trim() === '') {
      closeList();
      continue;
    }

    // 普通段落
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  flushTable();
  return out.join('\n');
}

// ============ 面板渲染器 ============
const renderers = {};

/** 文件预览面板 */
renderers.view = (body, meta) => {
  const wrap = el('div');
  wrap.style.height = '100%';
  body.appendChild(wrap);

  const links = Array.isArray(meta.quickLinks) ? meta.quickLinks : [];
  if (links.length === 0) {
    // 只配了 file、没配 quickLinks → 直接显示这一份
    const only = meta.file || meta.path;
    if (only) {
      const content = el('div');
      content.style.cssText = 'padding:12px;overflow:auto;height:100%;';
      wrap.appendChild(content);
      loadFile(only, content);
      return;
    }
    wrap.innerHTML = '<div class="hint">这个面板没有配置要显示的文件</div>';
    return;
  }

  // 顶部小标签
  const bar = el('div');
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;padding:8px 12px;border-bottom:1px solid var(--border);';
  const content = el('div');
  content.className = 'panel-body no-pad';
  content.style.cssText = 'padding:12px;overflow:auto;height:calc(100% - 42px);';

  let activeBtn = null;

  links.forEach((lk, i) => {
    const target = lk.path || lk.file || lk.href;
    const btn = el('button', 'tab', lk.title || target);
    btn.style.cssText = 'font-size:12px;padding:4px 10px;';
    btn.onclick = () => {
      if (activeBtn) activeBtn.classList.remove('active');
      btn.classList.add('active');
      activeBtn = btn;
      loadFile(target, content);
    };
    bar.appendChild(btn);
    if (i === 0) {
      btn.classList.add('active');
      activeBtn = btn;
    }
  });

  wrap.appendChild(bar);
  wrap.appendChild(content);

  // 默认加载第一个
  const first = links[0].path || links[0].file || links[0].href;
  loadFile(first, content);
};

async function loadFile(path, target) {
  target.innerHTML = '<div class="hint">读取中…</div>';
  try {
    const r = await api(`/api/file?p=${encodeURIComponent(path)}`);
    if (!r.ok) {
      target.innerHTML = `<div class="hint err">${escapeHtml(r.error || '读取失败')}</div>`;
      return;
    }
    const isMd = /\.(md|markdown)$/i.test(path);
    if (isMd) {
      const div = el('div', 'md-rendered');
      div.innerHTML = renderMarkdown(r.content);
      target.innerHTML = '';
      target.appendChild(div);
    } else {
      const pre = el('div', 'doc', r.content);
      target.innerHTML = '';
      target.appendChild(pre);
    }
  } catch (e) {
    target.innerHTML = `<div class="hint err">读取失败：${escapeHtml(e.message)}</div>`;
  }
}

/** 目录浏览面板 */
renderers.files = (body, meta) => {
  const root = meta.root || '.';
  const listEl = el('ul', 'file-list');
  body.classList.add('no-pad');
  body.appendChild(listEl);

  let curPath = root;

  async function load(p) {
    listEl.innerHTML = '<li><span class="meta">读取中…</span></li>';
    try {
      const r = await api(`/api/list?p=${encodeURIComponent(p)}`);
      if (!r.ok) {
        listEl.innerHTML = `<li><span class="meta">${escapeHtml(r.error || '失败')}</span></li>`;
        return;
      }
      curPath = r.path;
      listEl.innerHTML = '';

      if (r.parent && r.path !== root) {
        const li = el('li');
        li.innerHTML = '<span class="icon">📁</span> ..';
        li.onclick = () => load(r.parent);
        listEl.appendChild(li);
      }

      const dirs = r.entries.filter((e) => e.isDir);
      const files = r.entries.filter((e) => !e.isDir);
      for (const e of [...dirs, ...files]) {
        const li = el('li');
        li.innerHTML =
          `<span class="icon">${e.isDir ? '📁' : '📄'}</span>` +
          `<span>${escapeHtml(e.name)}</span>` +
          `<span class="meta">${e.isDir ? '' : fmtSize(e.size)}</span>`;
        li.onclick = () => {
          if (e.isDir) load(e.path || `${curPath}\\${e.name}`);
          else previewFile(`${curPath}\\${e.name}`);
        };
        listEl.appendChild(li);
      }
    } catch (e) {
      listEl.innerHTML = `<li><span class="meta">错误：${escapeHtml(e.message)}</span></li>`;
    }
  }

  function previewFile(p) {
    const panel = body.closest('.panel');
    const content = el('div');
    content.style.cssText = 'position:absolute;inset:0;background:var(--bg-panel);padding:12px;overflow:auto;z-index:5';
    const close = el('button', 'icon-btn', '✕');
    close.style.cssText = 'position:absolute;top:8px;right:8px;z-index:6;';
    close.onclick = () => { content.remove(); close.remove(); };
    content.appendChild(el('div', 'hint', '读取中…'));
    panel.appendChild(content);
    panel.appendChild(close);
    loadFile(p, content);
  }

  load(root);
};

/**
 * 生成一段可在 DSH 页面 Console 里粘贴的"钉会话"脚本。
 * DSH 前端把当前会话存在 localStorage['dsh.sessions.current']，
 * 值是 {"sessionId":"session-..."}；写完刷新即可打开那条会话。
 * （实测结论：DSH 没有 ?session= 这类 URL 参数，别再试 URL 了）
 */
function pinSnippet(sessionId) {
  return `localStorage.setItem('dsh.sessions.current', JSON.stringify({sessionId:${JSON.stringify(sessionId)}})); location.reload();`;
}

/** 只在同源时能直接写 localStorage；跨源只能让用户手动粘 */
const DSH_SESSION_KEY = 'dsh.sessions.current';

function canPinDirect(dshUrl) {
  try {
    return new URL(dshUrl, location.href).origin === location.origin;
  } catch { return false; }
}

function pinDirect(sessionId) {
  try {
    localStorage.setItem(DSH_SESSION_KEY, JSON.stringify({ sessionId }));
    return true;
  } catch { return false; }
}

/** AI 面板：有 token 就内嵌 iframe（并按会话三字段钉住），没有就引导配置 */
renderers.harness = (body, meta) => {
  body.classList.add('no-pad');
  const wantSid = (meta.sessionId || '').trim();
  const wantTitle = (meta.sessionTitle || '').trim();
  const isPlaceholder = !wantSid || /替换|xxxx|TODO|example/i.test(wantSid);

  const wrap = el('div');
  wrap.style.cssText = 'height:100%;display:flex;flex-direction:column;';
  body.appendChild(wrap);

  const status = el('div');
  status.style.cssText = 'padding:6px 12px;font-size:11px;color:var(--text-faint);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px;flex-shrink:0;flex-wrap:wrap;';

  async function boot() {
    wrap.innerHTML = '';
    status.innerHTML = '<span>检查 token…</span>';
    wrap.appendChild(status);

    // 2026-12-02：DSH 重启（或端口切换）的瞬间，/api/dsh/token 会短暂返回
    // mode:'token' / configured:false，前端立刻弹「粘 token」表单 —— 但用户
    // 根本没换 token，等几秒自己就好了。所以这里先重试 3 次（间隔 800ms），
    // 都失败才落到表单；且表单文案改成「DSH 正在启动」，不再误导用户去粘 token。
    let info = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const cur = await api('/api/dsh/token');
        info = cur;
        if (cur.mode === 'proxy' && cur.verified && cur.verified.ok) break;
      } catch (e) {
        info = { _err: e.message };
      }
      if (attempt < 3) {
        status.innerHTML = `<span>DSH 正在启动，重试 ${attempt + 1}/3…</span>`;
        wrap.appendChild(status);
        await new Promise((r) => setTimeout(r, 800));
      }
    }
    if (!info) {
      status.innerHTML = `<span style="color:var(--err)">读取失败：无法连接工作台服务</span>`;
      return;
    }

    if (info.configured && info.verified && info.verified.ok) {
      let embed;
      try {
        embed = await api('/api/dsh/embed');
      } catch (e) {
        status.innerHTML = `<span style="color:var(--err)">获取嵌入地址失败</span>`;
        return;
      }

      // ---- 会话绑定徽标 ----
      const pinBadge = el('span', 'pin-badge', isPlaceholder
        ? '⚠️ 未绑定会话（面板会显示整个 DSH，可能串台）'
        : `📌 ${wantTitle || '已绑定会话'}`);
      pinBadge.title = isPlaceholder
        ? '在 场景.json 的 session / 面板上填 sessionTitle、sessionId、pinTarget'
        : `sessionId: ${wantSid}`;

      status.innerHTML = `
        <span style="color:var(--ok)">● 已连接 DSH</span>
        <span style="opacity:.6">${info.mode === 'proxy' ? '同源反代 ' + escapeHtml(embed.url) : 'token ...' + escapeHtml(info.tokenTail)}</span>
        <button class="tab" id="ai-reload" style="margin-left:auto;font-size:11px;padding:2px 8px;">重载</button>
        <button class="tab" id="ai-reset" style="font-size:11px;padding:2px 8px;">${info.mode === 'proxy' ? '刷新连接' : '换 token'}</button>
      `;
      status.insertBefore(pinBadge, status.firstChild);
      wrap.appendChild(status);

      const frame = document.createElement('iframe');
      frame.style.cssText = 'flex:1;border:0;width:100%;background:#fff;';

      // 同源 → 加载前先把会话选中项写进 localStorage，DSH 起来就是那条会话
      const sameOrigin = canPinDirect(embed.url);
      if (sameOrigin && !isPlaceholder && pinDirect(wantSid)) {
        pinBadge.classList.add('ok');
        frame.src = embed.url;
      } else {
        frame.src = embed.url;
        if (!isPlaceholder) {
          // 跨源：加一条提示 + 一键复制脚本
          const note = el('div', 'pin-note');
          note.innerHTML = `
            <div>
              这个面板和 DSH 不同源，浏览器不允许直接替你切会话。
              点右边按钮：会把"钉会话脚本"复制到剪贴板并打开 DSH，粘进 Console 回车即可。
            </div>`;
          const go = el('button', 'tab', '🔗 钉住会话');
          go.style.cssText = 'font-size:11px;padding:3px 10px;white-space:nowrap;';
          go.onclick = async () => {
            const code = pinSnippet(wantSid);
            let copied = false;
            try { await navigator.clipboard.writeText(code); copied = true; } catch {}
            if (!copied) {
              const ta = document.createElement('textarea');
              ta.value = code;
              document.body.appendChild(ta);
              ta.select();
              try { copied = document.execCommand('copy'); } catch {}
              ta.remove();
            }
            go.textContent = copied ? '✅ 已复制，粘贴到 Console' : '已打开 DSH（脚本见下）';
            window.open(embed.url, '_blank');
          };
          note.appendChild(go);
          wrap.appendChild(note);
        }
      }

      wrap.appendChild(frame);

      status.querySelector('#ai-reload').onclick = () => { frame.src = embed.url; };
      status.querySelector('#ai-reset').onclick = () => {
        if (info.mode === 'proxy') {
          // 反代模式下 DSH 可能重启换了端口，强制重新探测
          api('/api/dsh/status?refresh=1').then(() => boot()).catch(() => boot());
        } else {
          showForm();
        }
      };
      return;
    }

    // 没配置 / 验证失败 → 表单
    status.innerHTML = info.configured
      ? `<span style="color:var(--warn)">● token 已保存但验证失败（HTTP ${info.verified ? info.verified.status : '?'}）</span>`
      : '<span>还没配置 DSH token</span>';
    if (!isPlaceholder) {
      status.appendChild(el('span', 'pin-badge', `📌 ${wantTitle || '待绑定'}`));
    }
    wrap.appendChild(status);

    const form = el('div');
    form.style.cssText = 'padding:14px;overflow:auto;flex:1;';
    form.innerHTML = `
      <div style="font-size:13px;color:var(--text-dim);line-height:1.9;margin-bottom:12px;">
        DSH 暂时没响应（通常是在重启或换端口），等待几秒会自动恢复。若长时间没好，可点右上「刷新连接」。<br>
        <span style="color:var(--text-faint);font-size:12px;">
        从哪儿拿：DSH 启动时会打印一行
        <code style="background:#1a1f2b;padding:1px 5px;border-radius:3px;">dsh web: http://127.0.0.1:xxxxx/?token=xxxxx</code><br>
        也可以在正在用的浏览器里看地址栏。
        </span>
      </div>
      <input id="dsh-url-input" placeholder="http://127.0.0.1:55792/?token=xxxxxxxx"
        style="width:100%;padding:9px 11px;background:#0d1017;border:1px solid var(--border);border-radius:6px;color:var(--text);font-size:12px;font-family:Consolas,monospace;outline:none;">
      <div id="dsh-form-msg" style="margin-top:10px;font-size:12px;min-height:18px;"></div>
      <button id="dsh-save" class="tab" style="margin-top:6px;padding:8px 20px;background:var(--accent-dim);border-color:var(--accent);color:#dbeafe;">
        保存并连接
      </button>
    `;
    wrap.appendChild(form);

    form.querySelector('#dsh-save').onclick = async () => {
      const raw = form.querySelector('#dsh-url-input').value.trim();
      const msg = form.querySelector('#dsh-form-msg');
      if (!raw) { msg.innerHTML = '<span style="color:var(--err)">请粘贴地址</span>'; return; }
      let base, token;
      try {
        const u = new URL(raw);
        base = u.origin;
        token = u.searchParams.get('token') || '';
        if (!token) throw new Error('地址里没有 token 参数');
      } catch (e) {
        msg.innerHTML = `<span style="color:var(--err)">${escapeHtml(e.message)}</span>`;
        return;
      }
      msg.innerHTML = '<span style="color:var(--text-dim)">验证中…</span>';
      try {
        const r = await fetch('/api/dsh/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base, token }),
        });
        const j = await r.json();
        if (!j.ok) { msg.innerHTML = `<span style="color:var(--err)">${escapeHtml(j.error)}</span>`; return; }
        msg.innerHTML = '<span style="color:var(--ok)">✅ 验证通过，正在连接…</span>';
        setTimeout(boot, 600);
      } catch (e) {
        msg.innerHTML = `<span style="color:var(--err)">${escapeHtml(e.message)}</span>`;
      }
    };
    form.querySelector('#dsh-url-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') form.querySelector('#dsh-save').click();
    });
    form.querySelector('#dsh-url-input').focus();
  }

  function showForm() {
    boot();
  }

  boot();
};

/** PR 事件面板（实时查 GitHub + 自动刷新） */
renderers.pr = (body, meta) => {
  const intervalSec = Number(meta.refreshSec) || 60;   // 默认 60 秒自动刷新
  const wrap = el('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;';

  const bar = el('div');
  bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border);flex-shrink:0;';

  const btn = el('button', 'icon-btn', '⟳');
  btn.title = '立即刷新';
  const autoBtn = el('button', 'icon-btn', '⏸');
  autoBtn.title = '暂停/恢复自动刷新';
  const info = el('span');
  info.style.cssText = 'font-size:11px;color:var(--text-faint);';
  info.textContent = '还没查询';

  bar.appendChild(btn);
  bar.appendChild(autoBtn);
  bar.appendChild(info);

  const list = el('div');
  list.style.cssText = 'flex:1;overflow:auto;padding:8px 0;';
  list.innerHTML = '<div class="hint">加载中…</div>';

  wrap.appendChild(bar);
  wrap.appendChild(list);
  body.appendChild(wrap);

  let timer = null;
  let paused = false;
  let loading = false;

  function setAuto(on) {
    paused = !on;
    autoBtn.textContent = on ? '⏸' : '▶';
    autoBtn.style.color = on ? '' : 'var(--warn)';
    if (on) schedule();
    else if (timer) { clearInterval(timer); timer = null; }
  }

  function schedule() {
    if (timer) clearInterval(timer);
    if (paused) return;
    timer = setInterval(() => { if (!loading) load(true); }, intervalSec * 1000);
  }

  async function load(silent = false) {
    if (loading) return;
    loading = true;
    btn.disabled = true;
    if (!silent) {
      info.textContent = '查询中…';
      list.innerHTML = '<div class="hint">正在连 GitHub…</div>';
    }
    try {
      const r = await api('/api/pr/events');
      if (!r.ok) {
        info.textContent = '失败';
        list.innerHTML = `<div class="hint err">${escapeHtml(r.error || '查询失败')}</div>`;
        return;
      }
      const total = (r.results || []).reduce((n, x) => n + x.count, 0);
      const stamp = new Date(r.polledAt).toLocaleTimeString('zh-CN', { hour12: false });
      info.textContent = `${total} 个 open PR · ${stamp}${paused ? ' · 已暂停' : ''}`;

      if (total === 0) {
        list.innerHTML = '<div class="hint ok">✅ 当前没有 open PR</div>';
        if (r.errors && r.errors.length) {
          list.innerHTML += `<div class="hint err">${r.errors.map((e) => escapeHtml(e.repo + ': ' + e.error)).join('<br>')}</div>`;
        }
        return;
      }

      list.innerHTML = '';
      for (const res of r.results || []) {
        const h = el('div');
        h.style.cssText = 'padding:6px 12px;font-size:12px;color:var(--text-dim);background:var(--bg-head);font-weight:600;';
        h.textContent = `${res.repo}（${res.count}）`;
        list.appendChild(h);

        if (res.count === 0) {
          list.appendChild(el('div', 'hint', '无 open PR'));
          continue;
        }

        for (const it of res.items) {
          const row = el('div');
          row.style.cssText = 'padding:8px 12px;border-bottom:1px solid #1a1e29;font-size:12px;';
          const badge = (it.changes || []).map((c) =>
            `<span style="display:inline-block;background:var(--accent-dim);color:#dbeafe;border-radius:4px;padding:1px 6px;font-size:10px;margin-right:4px;">${escapeHtml(c)}</span>`
          ).join('');
          row.innerHTML =
            `<div style="margin-bottom:4px;">${badge}<a href="${escapeHtml(it.url)}" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:none;">#${it.number} ${escapeHtml(it.title)}</a></div>` +
            `<div style="color:var(--text-faint);font-size:11px;">${escapeHtml(it.author || '')} · ${escapeHtml(it.headSha.slice(0, 7))}${it.draft ? ' · 草稿' : ''}</div>`;
          list.appendChild(row);
        }
      }
    } catch (e) {
      info.textContent = '错误';
      list.innerHTML = `<div class="hint err">${escapeHtml(e.message)}</div>`;
    } finally {
      loading = false;
      btn.disabled = false;
    }
  }

  btn.onclick = () => load(false);
  autoBtn.onclick = () => setAuto(paused);

  setAuto(true);       // 默认开启自动刷新
  load(false);
};

/** 原始文本面板（工具/说明用） */
renderers.text = (body, meta) => {
  if (meta.text) {
    const pre = el('div', 'doc', meta.text);
    body.appendChild(pre);
  } else {
    body.appendChild(el('div', 'hint', meta.hint || '（空）'));
  }
};

/** 常用链接面板：meta.links = [{title, url}] */
renderers.url = (body, meta) => {
  const links = Array.isArray(meta.links) ? meta.links : [];
  if (links.length === 0) {
    body.appendChild(el('div', 'hint', '这个面板没有配置链接'));
    return;
  }
  const list = el('ul', 'link-list');
  for (const lk of links) {
    const li = el('li');
    const a = document.createElement('a');
    a.href = lk.url || '#';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = lk.title || lk.url || '(空)';
    li.appendChild(a);
    if (lk.url) li.appendChild(el('span', 'meta', lk.url));
    list.appendChild(li);
  }
  body.appendChild(list);
};

// ============ 记忆体检 ============
async function memoryCheck(sceneId) {
  const mask = el('div', 'modal-mask');
  const box = el('div', 'modal');
  box.innerHTML = '<div class="hint">体检中…</div>';
  mask.appendChild(box);
  document.body.appendChild(mask);

  const close = el('button', 'modal-close', '✕');
  close.onclick = () => mask.remove();
  box.appendChild(close);
  mask.onclick = (e) => { if (e.target === mask) mask.remove(); };

  try {
    const q = sceneId ? `?scene=${encodeURIComponent(sceneId)}` : '';
    const r = await api('/api/memory/check' + q);
    const icon = (lv) => (lv === 'error' ? '❌' : lv === 'warn' ? '⚠️' : '✅');
    let html = `<h3>🩺 记忆体检</h3>`;
    html += `<div class="modal-sum">${r.errors === 0 && r.warnings === 0
      ? '<span class="ok">全部通过</span>'
      : `${r.errors} 个错误 · ${r.warnings} 个警告`}</div>`;

    for (const s of r.scenes || []) {
      const bad = s.checks.filter((c) => c.level !== 'ok');
      html += `<div class="check-scene"><b>${escapeHtml(s.name || s.sceneId)}</b> <span class="meta">(${escapeHtml(s.sceneId)})</span>`;
      html += bad.length === 0 ? ' <span class="ok">全部通过</span>' : ` <span class="meta">${bad.length} 项待处理</span>`;
      html += `</div><div class="check-lines">`;
      for (const c of s.checks) {
        if (c.level === 'ok') continue;
        html += `<div class="check-line ${c.level}">${icon(c.level)} <span class="code">[${escapeHtml(c.code)}]</span> ${escapeHtml(c.msg)}</div>`;
      }
      const oks = s.checks.filter((c) => c.level === 'ok');
      if (oks.length) {
        html += `<details><summary>${oks.length} 项通过</summary>`;
        for (const c of oks) {
          html += `<div class="check-line ok">${icon('ok')} <span class="code">[${escapeHtml(c.code)}]</span> ${escapeHtml(c.msg)}</div>`;
        }
        html += `</details>`;
      }
      html += `</div>`;
    }
    box.innerHTML = html;
    box.appendChild(close);
    close.onclick = () => mask.remove();
  } catch (e) {
    box.innerHTML = `<h3>🩺 记忆体检</h3><div class="hint err">失败：${escapeHtml(e.message)}</div>`;
    box.appendChild(close);
    close.onclick = () => mask.remove();
  }
}


// ============ 场景渲染 ============
function renderScenario(sc) {
  const root = $('#scenario-root');

  // 2026-12-01：防御「场景配置解析失败」的情况。
  // 服务端解析失败时会返回 { error:true } 而不带 config，
  // 原来的 sc.config.cols 会抛异常 → 整个页面空白（连别的场景都点不开）。
  // 现在降级成一个空场景，并在面板区提示原因，不影响其它场景。
  if (!sc.config) {
    const box = el('div', 'scenario active');
    box.dataset.id = sc.id;
    box.style.setProperty('--cols', 1);
    box.innerHTML = '<div class="hint err" style="grid-column:1/-1;padding:18px;line-height:1.8">'
      + '场景「' + escapeHtml(sc.name || sc.id) + '」的配置读不出来：'
      + escapeHtml(sc.description || '未知原因')
      + '<br>请检查 <code>' + escapeHtml(sc.file || ('02-场景/' + sc.id + '/场景.json')) + '</code>'
      + ' 是否是合法 JSON（注意不要带 BOM）。</div>';
    root.appendChild(box);
    return;
  }

  const cols = sc.config.cols || 4;
  const container = el('div', 'scenario active');
  container.style.setProperty('--cols', cols);
  container.dataset.id = sc.id;

  const panels = Array.isArray(sc.config.panels) ? sc.config.panels : [];
  if (panels.length === 0) {
    container.innerHTML = '<div class="hint" style="grid-column:1/-1">这个场景没有配置面板</div>';
  }

  // 场景级布局覆盖（拖拽后保存的）
  // ★ 先校正结构指纹：场景.json 改过就丢弃旧覆盖，以配置为准
  reconcileLayoutSignature(sc.id, panels);
  const override = loadLayout(sc.id);

  for (const p of panels) {
    const panel = el('div', 'panel');
    panel.dataset.panelId = p.id;          // ★ 供 layout-tracks 折叠/找边框用
    const ov = override[p.id];
    const layout = ov || p;
    applyLayout(panel, layout);

    const head = el('div', 'panel-head');
    // 状态灯：由 panellight.js 通过 DOM 变化自动维护颜色（灰/黄/绿/红）
    const lamp = el('span', 'panel-lamp');
    lamp.dataset.state = 'idle';
    lamp.title = '状态：等待加载';
    head.appendChild(lamp);
    head.appendChild(el('div', 'panel-title', p.title || p.id || '面板'));
    if (p.sub) head.appendChild(el('div', 'panel-sub', p.sub));

    // 面板操作按钮
    // ★ margin-left:auto 是关键：没有 sub 的面板（比如「常用链接」）里面没有
    //   可伸展的元素，按钮会紧贴标题；auto 外边距把它们统一推到最右边。
    const acts = el('div', 'panel-acts');
    acts.style.cssText = 'display:flex;gap:4px;flex-shrink:0;margin-left:auto;';
    const btnWide = el('button', 'icon-btn', '⇔');
    btnWide.title = '加宽（+1 列）';
    btnWide.style.cssText = 'width:22px;height:22px;font-size:11px;';
    btnWide.onclick = (e) => {
      e.stopPropagation();
      const cur = getLayout(panel);
      cur.w = Math.min((cur.w || 1) + 1, cols);
      applyLayout(panel, cur);
      saveLayout(sc.id, p.id, cur);
    };
    const btnWideV = el('button', 'icon-btn', '⇕');
    btnWideV.title = '加高（+1 行）';
    btnWideV.style.cssText = 'width:22px;height:22px;font-size:11px;';
    btnWideV.onclick = (e) => {
      e.stopPropagation();
      const cur = getLayout(panel);
      cur.h = (cur.h || 1) + 1;
      applyLayout(panel, cur);
      saveLayout(sc.id, p.id, cur);
    };
    const btnReset = el('button', 'icon-btn', '⟲');
    btnReset.title = '这个面板恢复默认大小';
    btnReset.style.cssText = 'width:22px;height:22px;font-size:11px;';
    btnReset.onclick = (e) => {
      e.stopPropagation();
      applyLayout(panel, p);
      clearLayout(sc.id, p.id);
      // 只重置这一个面板的拖拽尺寸与折叠态，不动同场景其它面板
      if (window.__tracks && window.__tracks.resetPanel) {
        window.__tracks.resetPanel(sc.id, p.id);
      }
      activate(sc.id);
    };

    // ---- 放大：左右 / 上下 ----
    // 点一下这张卡「浮」起来盖住其它卡片，再点一下落回原位。
    //
    // 实现选择：不用改 grid span，而是 position:fixed 浮层。
    //   原因：改 span 会触发 layout-tracks 的重排算法，其它卡片被挤走、行数变多，
    //   缩回时布局已经回不到原样（实测高度从 291 掉到 157）。
    //   浮层完全不动布局本身，缩回时天然 100% 还原。
    //
    // 两个按钮各自独立：
    //   ⟷ 只把宽度拉到整页宽（高度保持原样）
    //   ↕ 只把高度拉到整页高（宽度保持原样）
    //   两个同时开 = 整页铺满。
    const btnFillX = el('button', 'icon-btn fill-btn', '⟷');
    btnFillX.title = '宽度铺满整页（盖住其它卡片）';
    btnFillX.style.cssText = 'width:22px;height:22px;font-size:11px;';

    const btnFillY = el('button', 'icon-btn fill-btn', '↕');
    btnFillY.title = '高度铺满整页（盖住其它卡片）';
    btnFillY.style.cssText = 'width:22px;height:22px;font-size:11px;';

    // 浮层的定位基准 = 场景区（不是整窗，这样顶栏和状态栏还能看见）
    const host = () => $('#scenario-root');

    function applyFloat() {
      const fx = panel.dataset.fillX === '1';
      const fy = panel.dataset.fillY === '1';

      if (!fx && !fy) {
        // 完全落下：把浮层样式清干净，回到网格里的原位置
        panel.classList.remove('floating', 'fill-x', 'fill-y');
        panel.style.position = '';
        panel.style.left = '';
        panel.style.top = '';
        panel.style.width = '';
        panel.style.height = '';
        panel.style.zIndex = '';
        return;
      }

      const root = host();
      if (!root) return;
      const r = root.getBoundingClientRect();
      const rect = panel.getBoundingClientRect();

      panel.classList.add('floating');
      panel.style.position = 'fixed';
      panel.style.zIndex = '200';   // 高于状态灯浮层，低于模态框

      // 横向：从场景区左边贴到右边
      if (fx) {
        panel.classList.add('fill-x');
        panel.style.left = Math.round(r.left) + 'px';
        panel.style.width = Math.round(r.width) + 'px';
      } else {
        panel.classList.remove('fill-x');
        panel.style.left = Math.round(rect.left) + 'px';
        panel.style.width = Math.round(rect.width) + 'px';
      }

      // 纵向：从场景区顶边贴到底边
      if (fy) {
        panel.classList.add('fill-y');
        panel.style.top = Math.round(r.top) + 'px';
        panel.style.height = Math.round(r.height) + 'px';
      } else {
        panel.classList.remove('fill-y');
        panel.style.top = Math.round(rect.top) + 'px';
        panel.style.height = Math.round(rect.height) + 'px';
      }
    }

    function toggleFill(axis, btn) {
      const onKey = axis === 'x' ? 'fillX' : 'fillY';
      const nowOn = panel.dataset[onKey] !== '1';
      panel.dataset[onKey] = nowOn ? '1' : '0';
      btn.classList.toggle('on', nowOn);
      btn.classList.remove('on');            // 下面统一按状态重设
      btn.classList.toggle('on', nowOn);

      const label = axis === 'x' ? '宽度' : '高度';
      btn.title = nowOn
        ? `还原${label}（再点一下缩回）`
        : `${label}铺满整页（盖住其它卡片）`;

      applyFloat();
    }

    // 窗口尺寸变了要重新算浮层位置，否则铺满的卡会留边或溢出
    if (!window.__fillResizeBound) {
      window.__fillResizeBound = true;
      window.addEventListener('resize', () => {
        document.querySelectorAll('.panel.floating').forEach((p) => {
          const root = $('#scenario-root');
          if (!root) return;
          const r = root.getBoundingClientRect();
          if (p.dataset.fillX === '1') {
            p.style.left = Math.round(r.left) + 'px';
            p.style.width = Math.round(r.width) + 'px';
          }
          if (p.dataset.fillY === '1') {
            p.style.top = Math.round(r.top) + 'px';
            p.style.height = Math.round(r.height) + 'px';
          }
        });
      });
    }

    btnFillX.onclick = (e) => { e.stopPropagation(); toggleFill('x', btnFillX); };
    btnFillY.onclick = (e) => { e.stopPropagation(); toggleFill('y', btnFillY); };

    acts.appendChild(btnFillX);
    acts.appendChild(btnFillY);
    acts.appendChild(btnWide);
    acts.appendChild(btnWideV);
    acts.appendChild(btnReset);
    head.appendChild(acts);

    panel.appendChild(head);

    const body = el('div', 'panel-body');
    const r = renderers[p.type];
    if (r) {
      try {
        // 面板自己没写会话三字段时，回落到场景级 session
        const sceneSession = (sc.config && sc.config.session) || {};
        const meta = { ...sceneSession, ...p, id: p.id };
        r(body, meta, head);
      } catch (e) {
        body.innerHTML = `<div class="hint err">渲染失败：${escapeHtml(e.message)}</div>`;
      }
    } else {
      body.innerHTML = `<div class="hint err">未知面板类型：${escapeHtml(p.type || '(空)')}</div>`;
    }
    panel.appendChild(body);

    // 右下角拖拽手柄
    const grip = el('div', 'resize-grip');
    grip.title = '拖动调整宽高';
    grip.innerHTML = '⋰';
    panel.appendChild(grip);
    attachResize(panel, grip, container, sc.id, p.id);

    container.appendChild(panel);
  }

  root.appendChild(container);

  // ★ 连续拖拽 + 折叠（layout-tracks.js）
  //   放在 append 之后：轨道初始化要读面板的真实渲染尺寸。
  if (window.__tracks && typeof window.__tracks.mount === 'function') {
    try {
      const rowsUsed = panels.reduce((m, p) => Math.max(m, (Number(p.row) || 1) + (Number(p.h) || 1) - 1), 0) || 4;
      window.__tracks.mount({
        sceneId: sc.id,
        container,
        cols,
        rows: rowsUsed,
        panels,
      });
    } catch (e) {
      console.error('[tracks] 挂载失败：', e);
    }
  }

  return container;
}

// ---------- 布局：应用/读取/保存 ----------
function applyLayout(panel, l) {
  if (l.col != null && l.row != null) {
    panel.style.gridColumn = `${l.col} / span ${l.w || 1}`;
    panel.style.gridRow = `${l.row} / span ${l.h || 1}`;
  } else {
    panel.style.gridColumn = `span ${l.w || 1}`;
    panel.style.gridRow = `span ${l.h || 1}`;
  }
  panel.dataset.w = l.w || 1;
  panel.dataset.h = l.h || 1;
}

/** 当前场景一共占多少行（= 所有面板 row + h - 1 的最大值，至少 1） */
function sceneRowCount() {
  const root = $('#scenario-root');
  const panels = root ? [...root.querySelectorAll('.panel')] : [];
  let maxRow = 1;
  for (const p of panels) {
    const l = getLayout(p);
    const bottom = (l.row || 1) + (l.h || 1) - 1;
    if (bottom > maxRow) maxRow = bottom;
  }
  return maxRow;
}

function getLayout(panel) {
  const gc = panel.style.gridColumn || '';
  const gr = panel.style.gridRow || '';
  const wm = gc.match(/span\s+(\d+)/);
  const hm = gr.match(/span\s+(\d+)/);
  const colM = gc.match(/^(\d+)\s*\//);
  const rowM = gr.match(/^(\d+)\s*\//);
  return {
    col: colM ? Number(colM[1]) : null,
    row: rowM ? Number(rowM[1]) : null,
    w: wm ? Number(wm[1]) : Number(panel.dataset.w) || 1,
    h: hm ? Number(hm[1]) : Number(panel.dataset.h) || 1,
  };
}

const LAYOUT_KEY = 'workbench.layout.';

// ★★ 2026-11-12：加「结构指纹」，修「改了 场景.json 但界面不变」
//
//   原来 loadLayout() 直接返回旧的拖拽记录，渲染时 `const layout = ov || p`
//   —— 只要存过记录，场景.json 里的 col/row/w/h 就**永远被无视**。
//   表现：改了配置、刷新页面，面板位置一点没变（AI 面板还占着整行，
//   把下面的健康看板压成一条）。
//
//   ⚠️ 第一版写错了：只在「指纹存在且变了」时才清（prev !== null && prev !== sig）。
//      首次运行这个新代码时 prev 是 null，旧脏数据原地保留 → 用户看到的还是老样子。
//      现在改成**逐个面板比对**：存的布局 vs 场景.json，只要有一项不符且
//      这个面板在 JSON 里被改过，就以 JSON 为准。宁可少保留一次拖拽，
//      也不能让配置改不动。
const LAYOUT_SIG_KEY = 'workbench.layoutSigApp.';

function layoutSignatureOf(sceneId, panels) {
  const raw = sceneId + '#' + panels.map(
    (p) => `${p.id}:${p.col},${p.row},${p.w || 1},${p.h || 1}`,
  ).join(';');
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * 校正这个场景的旧布局覆盖。
 *
 * 规则（按顺序）：
 *   ① 旧记录里出现「场景.json 已经没有的面板」→ 整个覆盖作废（配置变了）
 *   ② 指纹变了 → 整个覆盖作废
 *   ③ 否则保留（用户只是拖过尺寸）
 *
 * 另外：无论如何都打印一次诊断，方便排查。
 */
function reconcileLayoutSignature(sceneId, panels) {
  const stored = loadLayout(sceneId);
  const storedIds = Object.keys(stored);
  const configIds = new Set(panels.map((p) => p.id));

  // ① 旧记录里有配置中不存在的面板 → 配置改过
  const stale = storedIds.filter((id) => !configIds.has(id));
  if (stale.length > 0) {
    try { localStorage.removeItem(LAYOUT_KEY + sceneId); } catch { /* 忽略 */ }
    console.log(`[layout] 「${sceneId}」有已删除的面板 [${stale.join(', ')}]，已丢弃旧布局`);
    return;
  }

  // ② 指纹比对
  const sig = layoutSignatureOf(sceneId, panels);
  let prev = null;
  try { prev = localStorage.getItem(LAYOUT_SIG_KEY + sceneId); } catch { /* 忽略 */ }

  if (prev !== null && prev !== sig) {
    try { localStorage.removeItem(LAYOUT_KEY + sceneId); } catch { /* 忽略 */ }
    console.log(`[layout] 「${sceneId}」结构变了（${prev} → ${sig}），已丢弃旧布局`);
  } else if (prev === null && storedIds.length > 0) {
    // ③ 首次运行新代码但有旧记录：不能说旧记录一定脏，但为了「配置优先」，
    //    这里也清一次 —— 只影响一次，之后指纹就记下了。
    try { localStorage.removeItem(LAYOUT_KEY + sceneId); } catch { /* 忽略 */ }
    console.log(`[layout] 「${sceneId}」首次启用布局指纹，已清掉历史拖拽记录（以场景.json 为准）`);
  }

  try { localStorage.setItem(LAYOUT_SIG_KEY + sceneId, sig); } catch { /* 忽略 */ }
}

function loadLayout(sceneId) {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_KEY + sceneId) || '{}');
  } catch { return {}; }
}

function saveLayout(sceneId, panelId, layout) {
  const all = loadLayout(sceneId);
  all[panelId] = layout;
  try { localStorage.setItem(LAYOUT_KEY + sceneId, JSON.stringify(all)); } catch {}
}

function clearLayout(sceneId, panelId) {
  const all = loadLayout(sceneId);
  delete all[panelId];
  try { localStorage.setItem(LAYOUT_KEY + sceneId, JSON.stringify(all)); } catch {}
}

// ---------- 拖拽调整大小 ----------
function attachResize(panel, grip, container, sceneId, panelId) {
  let dragging = false;
  let startX = 0, startY = 0;
  let startW = 1, startH = 1;
  let colWidth = 0, rowHeight = 0;

  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    grip.setPointerCapture(e.pointerId);

    const rect = panel.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    const cur = getLayout(panel);
    startW = cur.w;
    startH = cur.h;

    // 估算单列/单行尺寸
    const gap = 10;
    const totalW = container.clientWidth - 20; // padding
    colWidth = (totalW - gap * (container.style.getPropertyValue('--cols') - 1 || 0)) / (Number(container.style.getPropertyValue('--cols')) || 4);
    rowHeight = rect.height / startH;

    panel.style.zIndex = '50';
    panel.style.opacity = '0.85';
  });

  grip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const dW = Math.round(dx / Math.max(colWidth, 1));
    const dH = Math.round(dy / Math.max(rowHeight, 1));
    const cur = getLayout(panel);
    cur.w = Math.max(1, startW + dW);
    cur.h = Math.max(1, startH + dH);
    applyLayout(panel, cur);
  });

  const finish = (e) => {
    if (!dragging) return;
    dragging = false;
    try { grip.releasePointerCapture(e.pointerId); } catch {}
    panel.style.zIndex = '';
    panel.style.opacity = '';
    saveLayout(sceneId, panelId, getLayout(panel));
  };
  grip.addEventListener('pointerup', finish);
  grip.addEventListener('pointercancel', finish);
}

// ============ 顶栏 ============
// 场景标签 = 一个图标。图标从 场景.json 的 "icon" 字段来；
// 没写就按 id 用兜底图标，再没有就显示场景名第一个字。
const TAB_FALLBACK_ICONS = {
  bilibili: '📺',
  command: '⚡',
  console: '💬',
  'data-model': '📊',
  'github-pr': '🔀',
  'pc-cleanup': '🧹',
  'self-review': '📝',
};

function tabIcon(sc) {
  if (sc.icon) return sc.icon;
  if (TAB_FALLBACK_ICONS[sc.id]) return TAB_FALLBACK_ICONS[sc.id];
  return (sc.name || '?').trim().charAt(0) || '•';
}

// 悬停浮出场景名。不用 title，因为 #tabs 有 overflow-x:auto 会把原生提示裁掉，
// 而且 title 会和我们自己的浮层同时弹两个。
function showTabTip(btn, name) {
  const tip = $('#tab-tip');
  if (!tip || !btn) return;
  const r = btn.getBoundingClientRect();
  tip.textContent = name;
  tip.hidden = false;

  // 先摆出来才能量宽度，再夹回窗口内，避免贴边时被切掉
  const tw = tip.offsetWidth;
  const half = tw / 2;
  let cx = r.left + r.width / 2;
  cx = Math.min(Math.max(cx, half + 6), window.innerWidth - half - 6);

  tip.style.left = Math.round(cx) + 'px';
  tip.style.top = Math.round(r.bottom + 6) + 'px';
}

function hideTabTip() {
  const tip = $('#tab-tip');
  if (tip) tip.hidden = true;
}

function renderTabs() {
  const tabs = $('#tabs');
  tabs.innerHTML = '';
  state.scenarios.forEach((sc) => {
    const b = el('button', 'tab');
    b.dataset.id = sc.id;
    b.dataset.name = sc.name;
    b.setAttribute('aria-label', sc.name);

    // 图标 + 名字两层结构（浏览器标签页形态）
    const icon = el('span', 'tab-icon', tabIcon(sc));
    const name = el('span', 'tab-name', sc.name);
    b.appendChild(icon);
    b.appendChild(name);

    if (state.current && state.current.id === sc.id) b.classList.add('active');
    b.onclick = () => activate(sc.id);
    // 名字已经在标签上，只有被省略号截断时才需要浮层提示
    b.onmouseenter = () => {
      if (name.scrollWidth > name.clientWidth) showTabTip(b, sc.name);
    };
    b.onmouseleave = hideTabTip;
    b.onfocus = () => {
      if (name.scrollWidth > name.clientWidth) showTabTip(b, sc.name);
    };
    b.onblur = hideTabTip;
    tabs.appendChild(b);
  });
}

function activate(id) {
  const sc = state.scenarios.find((s) => s.id === id);
  if (!sc) return;
  state.current = sc;
  hideTabTip();

  // 清空并重渲染（简单可靠）
  $('#scenario-root').innerHTML = '';
  renderScenario(sc);

  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.id === id);
  });
  setStatus('#st-scenario', sc.name);
}

// ============ 初始化 ============
// 第 2 行右端的状态：连接灯 + 场景数（参考 Superagent 的「Harness 已连接」）
function setNavStatus(ok, text, count) {
  const conn = document.getElementById('nb-conn');
  if (conn) {
    conn.classList.toggle('ok', !!ok && text !== undefined);
    conn.classList.toggle('err', !ok && text !== undefined);
    if (text !== undefined) {
      conn.innerHTML = '';
      const dot = document.createElement('i');
      dot.className = 'nb-dot';
      conn.appendChild(dot);
      conn.appendChild(document.createTextNode(text));
    }
  }
  const cnt = document.getElementById('nb-count');
  if (cnt && count !== undefined) cnt.textContent = count ? `${count} 个场景` : '';
}

async function init() {
  setStatus('#st-time', new Date().toLocaleTimeString('zh-CN', { hour12: false }));

  try {
    const r = await api('/api/scenarios');
    state.scenarios = r.scenarios || [];
    setStatus('#st-api', `已连接 · ${state.scenarios.length} 个场景`, 'ok');
    setNavStatus(true, '已连接', state.scenarios.length);

    if (state.scenarios.length === 0) {
      $('#scenario-root').innerHTML =
        '<div class="hint">还没配置场景。<br>在 <code>02-场景/</code> 下放一个 <code>场景.json</code> 就会自动出现。</div>';
      return;
    }

    renderTabs();
    activate(state.scenarios[0].id);
  } catch (e) {
    setStatus('#st-api', '连接失败：' + e.message, 'err');
    setNavStatus(false, '未连接', 0);
    $('#scenario-root').innerHTML =
      `<div class="hint err">连不上后端服务。<br>${escapeHtml(e.message)}</div>`;
  }

  // 定时刷新时间
  setInterval(() => {
    setStatus('#st-time', new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  }, 30000);
}

// ============ 按钮 ============
const btnRefresh = $('#btn-refresh');
if (btnRefresh) {
  btnRefresh.onclick = () => {
    if (state.current) activate(state.current.id);
  };
}

const btnMemCheck = $('#btn-memcheck');
if (btnMemCheck) {
  btnMemCheck.onclick = () => memoryCheck(state.current ? state.current.id : null);
}

const btnHelp = $('#btn-help');
if (btnHelp) {
  btnHelp.onclick = () => {
    alert(
      '李李的工作台 · 网页外壳\n\n' +
      '· 顶栏标签 = 场景，点一下切换\n' +
      '· 面板可看文件、看目录、查 PR、嵌 AI 会话\n' +
      '· 每个面板右上角 ⇔ 加宽 / ⇕ 加高 / ⋰ 拖拽，布局记在本机\n' +
      '· 🩺 = 记忆体检：检查场景的会话三字段、§〇 交接是否超 4KB\n\n' +
      '新增场景：在 02-场景/ 下建目录，放一个 场景.json\n' +
      '格式参考 模板/场景骨架.md'
    );
  };
}

// ============ 窗口控制（Electron 无边框窗口） ============
// 浏览器里打开时 window.shell 不存在 → 不显示这组按钮，行为完全不变。
function setupWindowControls() {
  const box = document.getElementById('win-controls');
  if (!box || !window.shell) return;
  box.hidden = false;

  const min = document.getElementById('wc-min');
  const max = document.getElementById('wc-max');
  const close = document.getElementById('wc-close');

  if (min) min.onclick = () => window.shell.minimize();
  if (close) close.onclick = () => window.shell.close();
  if (max) {
    max.onclick = async () => {
      const isMax = await window.shell.toggleMax();
      max.textContent = isMax ? '❐' : '▢';
      max.title = isMax ? '还原' : '最大化';
    };
  }
}

// ============ 启动 ============
setupWindowControls();
init();
