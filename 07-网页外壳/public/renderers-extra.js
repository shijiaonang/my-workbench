/* ============================================================================
 * 第 2 期新增面板渲染器：pc-*（磁盘）、review-doc（多格式预览）、embed（内嵌网页）
 *
 * 约定：renderers 对象由 app.js 先定义，这里只往里加，不改动已有 7 种。
 * 顺序很重要：本文件必须在 app.js 之后加载。
 * ========================================================================== */

(function () {
  if (typeof renderers === 'undefined') {
    console.error('[renderers-extra] 需要先加载 app.js');
    return;
  }

  // ---------- 小工具 ----------
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const fmtBytes = (n) => {
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(0) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n || 0) + ' B';
  };

  async function fetchJson(path) {
    const r = await fetch(path, { cache: 'no-store' });
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  /** POST JSON 并解析（失败抛错）—— 清理等写操作用 */
  async function postJson(path, body) {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    return j;
  }

  /** 属性值转义（和 esc 一样，语义上区分一下） */
  const escAttr = esc;

  /** 面板公用：顶部一条工具栏 + 主体区 */
  function scaffold(body, opts = {}) {
    body.classList.add('no-pad');
    const wrap = mk('div');
    wrap.style.cssText = 'height:100%;display:flex;flex-direction:column;overflow:hidden;';

    const bar = mk('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 12px;'
      + 'border-bottom:1px solid var(--border);font-size:11px;color:var(--text-faint);flex-wrap:wrap;flex-shrink:0;';

    const main = mk('div');
    main.style.cssText = 'flex:1;overflow:auto;min-height:0;' + (opts.mainStyle || '');

    wrap.appendChild(bar);
    wrap.appendChild(main);
    body.appendChild(wrap);
    return { wrap, bar, main };
  }

  function addRefreshButton(bar, onClick, label = '刷新') {
    const b = mk('button', 'tab', label);
    b.style.cssText = 'font-size:11px;padding:2px 9px;margin-left:auto;';
    b.onclick = async () => {
      b.disabled = true;
      const old = b.textContent;
      b.textContent = '…';
      try { await onClick(); } finally { b.disabled = false; b.textContent = old; }
    };
    bar.appendChild(b);
    return b;
  }

  // ==========================================================================
  // pc-drives —— 磁盘分区
  // ==========================================================================
  renderers['pc-drives'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.padding = '10px 14px';

    async function load() {
      main.innerHTML = '<div style="color:var(--text-faint);font-size:12px;padding:8px">读取磁盘中…</div>';
      try {
        const r = await fetchJson('/api/pc/check?what=drives');
        const list = Array.isArray(r.data) ? r.data : [];
        if (list.length === 0) { main.innerHTML = '<div style="color:var(--text-faint);padding:8px">没读到磁盘</div>'; return; }

        bar.innerHTML = '<span>各盘容量 · 使用率</span>';

        const grid = mk('div');
        grid.style.cssText = 'display:flex;flex-direction:column;gap:9px;';

        for (const d of list) {
          const row = mk('div');
          const pct = Number(d.pct) || 0;
          const color = d.level === 'critical' ? '#ef4444' : d.level === 'warn' ? '#f59e0b' : '#22c55e';

          row.innerHTML = `
            <div style="display:flex;align-items:baseline;gap:8px;font-size:12px;margin-bottom:3px">
              <b style="font-size:13px">${esc(d.letter)}</b>
              <span style="color:var(--text-faint)">${esc(d.label || '—')}</span>
              <span style="margin-left:auto;font-variant-numeric:tabular-nums">
                ${fmtBytes(d.used)} / ${fmtBytes(d.total)}
              </span>
              <b style="color:${color};font-variant-numeric:tabular-nums">${pct}%</b>
            </div>
            <div style="height:8px;background:#1b2130;border-radius:5px;overflow:hidden">
              <div style="width:${Math.min(100, pct)}%;height:100%;background:${color}"></div>
            </div>`;
          grid.appendChild(row);
        }

        main.innerHTML = '';
        main.appendChild(grid);

        // C 盘告警
        const c = list.find((x) => x.letter === 'C:');
        if (c && c.pct >= 90) {
          const warn = mk('div');
          warn.style.cssText = 'margin-top:10px;padding:7px 10px;border-radius:6px;'
            + 'background:#3b1d1d;color:#fca5a5;font-size:11px;';
          warn.textContent = `⚠️ C 盘已用 ${c.pct}%，只剩 ${fmtBytes(c.free)}。建议看看「可清理体检」。`;
          main.appendChild(warn);
        }
      } catch (e) {
        main.innerHTML = `<div style="color:var(--err);font-size:12px;padding:8px">读取失败：${esc(e.message)}</div>`;
      }
    }

    addRefreshButton(bar, load);
    load();
  };

  // ==========================================================================
  // pc-toplarge —— 磁盘大户排行（慢，读缓存）
  // ==========================================================================
  renderers['pc-toplarge'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.padding = '8px 12px';

    async function load(force = false) {
      main.innerHTML = '<div style="color:var(--text-faint);font-size:12px;padding:8px">'
        + (force ? '正在扫描（可能要一分钟）…' : '读取中…') + '</div>';
      try {
        const r = await fetchJson('/api/pc/check?what=toplarge' + (force ? '&refresh=1' : ''));
        const items = (r.data && r.data.items) || [];
        const fromCache = r.data && r.data.fromCache;

        bar.innerHTML = `<span>${fromCache ? '缓存结果' : '刚扫完'} · 共 ${items.length} 项</span>`;

        if (items.length === 0) {
          main.innerHTML = '<div style="color:var(--text-faint);padding:8px">没扫到目录</div>';
          return;
        }

        const max = items[0].size || 1;
        const list = mk('div');
        list.style.cssText = 'display:flex;flex-direction:column;gap:2px;';

        items.forEach((it, i) => {
          const row = mk('div');
          row.style.cssText = 'position:relative;padding:5px 8px;border-radius:5px;overflow:hidden;';
          const w = Math.max(2, Math.round((it.size / max) * 100));
          row.innerHTML = `
            <div style="position:absolute;inset:0;width:${w}%;background:#1c2740"></div>
            <div style="position:relative;display:flex;gap:8px;font-size:11.5px;align-items:baseline">
              <span style="color:var(--text-faint);width:18px;text-align:right">${i + 1}</span>
              <span style="font-variant-numeric:tabular-nums;font-weight:600;width:64px">${fmtBytes(it.size)}</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(it.path)}">${esc(it.path)}</span>
              ${it.truncated ? '<span title="扫描有深度上限，实际可能更大" style="color:var(--text-faint)">*</span>' : ''}
            </div>`;
          row.onmouseenter = () => { row.style.background = '#1a2233'; };
          row.onmouseleave = () => { row.style.background = ''; };
          list.appendChild(row);
        });

        main.innerHTML = '';
        main.appendChild(list);

        if (items.some((x) => x.truncated)) {
          const note = mk('div');
          note.style.cssText = 'margin-top:8px;font-size:10.5px;color:var(--text-faint);padding:0 8px';
          note.textContent = '* 标星的行扫描触到了深度上限，实际占用可能更大。要精确值需要单独深扫。';
          main.appendChild(note);
        }
      } catch (e) {
        main.innerHTML = `<div style="color:var(--err);font-size:12px;padding:8px">失败：${esc(e.message)}</div>`;
      }
    }

    addRefreshButton(bar, () => load(true), '重扫');
    load(false);
  };

  // ==========================================================================
  // pc-junk —— 可清理体检（带勾选清理）
  // ==========================================================================
  renderers['pc-junk'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.padding = '8px 12px';

    const RISK = {
      safe: { label: '✅ 安全', color: '#22c55e', canCheck: true },
      careful: { label: '⚠️ 小心', color: '#f59e0b', canCheck: true, needConfirm: true },
      manual: { label: '👋 手动', color: '#94a3b8', canCheck: false },
    };

    // 勾选状态（按 key）
    const checked = new Set();
    // careful 项是否已被用户二次确认
    let carefulConfirmed = false;

    async function load() {
      main.innerHTML = '<div style="color:var(--text-faint);font-size:12px;padding:8px">体检中…</div>';
      checked.clear();
      carefulConfirmed = false;

      try {
        const r = await fetchJson('/api/pc/check?what=junk');
        const items = (r.data && r.data.items) || [];
        const totalSize = items.reduce((n, x) => n + (x.size || 0), 0);

        if (items.length === 0) {
          bar.innerHTML = '<span>没找到可清理项</span>';
          main.innerHTML = '<div style="color:var(--text-faint);padding:8px">系统很干净 👍</div>';
          return;
        }

        // ---------- 顶部工具条：合计 + 批量清理 ----------
        const btnClean = mk('button', 'tab');
        btnClean.textContent = '清理选中';
        btnClean.disabled = true;
        btnClean.style.cssText = 'font-size:11px;padding:2px 10px;opacity:.45;';
        const sumSpan = mk('span');
        const refreshBar = () => {
          let n = 0;
          let sz = 0;
          for (const it of items) {
            if (checked.has(it.key)) { n += 1; sz += it.size || 0; }
          }
          sumSpan.innerHTML = checked.size
            ? `已选 <b>${checked.size}</b> 项，可释放 <b>${fmtBytes(sz)}</b>`
            : `可清理合计 <b>${fmtBytes(totalSize)}</b>`;
          btnClean.disabled = checked.size === 0;
          btnClean.style.opacity = checked.size ? '1' : '.45';
          btnClean.textContent = checked.size ? `清理选中（${checked.size}）` : '清理选中';
        };

        bar.innerHTML = '';
        bar.appendChild(sumSpan);
        bar.appendChild(btnClean);

        // ---------- 清空按钮 ----------
        btnClean.onclick = async () => {
          const keys = [...checked];
          if (!keys.length) return;

          const risky = keys.filter((k) => {
            const it = items.find((x) => x.key === k);
            return it && RISK[it.risk] && RISK[it.risk].needConfirm;
          });

          if (risky.length && !carefulConfirmed) {
            alert('选中的项里有「⚠️ 小心」级别：\n' + risky.join('、')
              + '\n\n这些删了不可恢复。\n请先勾上「我已确认可以删小心项」再点清理。');
            return;
          }

          const names = keys.map((k) => items.find((x) => x.key === k)?.name || k).join('、');
          if (!confirm(`确定清理以下 ${keys.length} 项？\n\n${names}\n\n浏览器/程序正在用的文件会被跳过。`)) return;

          btnClean.disabled = true;
          btnClean.textContent = '清理中…';
          try {
            const res = await postJson('/api/pc/clean', { keys, confirm: carefulConfirmed });
            if (!res.ok) throw new Error(res.error || '清理失败');

            const freed = res.totalFreedText || '';
            const lines = (res.results || []).map((x) => {
              if (x.error) return `✗ ${x.key}：${x.error}`;
              const skip = x.failedCount ? `（跳过 ${x.failedCount} 个占用中）` : '';
              return `✓ ${x.name || x.key}：释放 ${x.freedText}${skip}`;
            }).join('\n');

            alert(`清理完成，共释放 ${freed}\n\n${lines}`);
            await load();
          } catch (e) {
            alert('清理失败：' + e.message);
            btnClean.disabled = false;
            refreshBar();
          }
        };

        // ---------- 列表 ----------
        const list = mk('div');
        list.style.cssText = 'display:flex;flex-direction:column;gap:6px;';

        // 小心项确认开关（只有存在小心项时才显示）
        const hasCareful = items.some((x) => x.risk === 'careful');
        let confirmRow = null;
        if (hasCareful) {
          confirmRow = mk('div');
          confirmRow.style.cssText = 'padding:6px 10px;border:1px dashed #4a3a1a;border-radius:6px;'
            + 'background:#2a2213;font-size:11px;color:#f59e0b;display:flex;align-items:center;gap:7px;';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.style.cssText = 'cursor:pointer;';
          cb.onchange = () => {
            carefulConfirmed = cb.checked;
            // 未确认时把已勾的小心项自动取消
            if (!cb.checked) {
              for (const it of items) {
                if (it.risk === 'careful' && checked.has(it.key)) checked.delete(it.key);
              }
              for (const it of items) {
                const el = list.querySelector(`[data-key="${it.key}"]`);
                if (el) el.checked = false;
              }
            }
            list.querySelectorAll('[data-risk="careful"]').forEach((n) => {
              n.disabled = !cb.checked;
            });
            refreshBar();
          };
          confirmRow.appendChild(cb);
          confirmRow.appendChild(document.createTextNode(
            '我已确认：「小心」级别的项（回收站等）删了不可恢复，允许勾选'));
          list.appendChild(confirmRow);
        }

        for (const it of items) {
          const risk = RISK[it.risk] || { label: it.risk, color: '#94a3b8', canCheck: false };
          const card = mk('div');
          card.style.cssText = 'padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:11.5px;';
          if (it.risk === 'manual') card.style.opacity = '.7';

          // 勾选框（只有可勾的才显示）
          let cbHtml = '<span style="width:15px;flex-shrink:0"></span>';
          let cbDisabled = '';
          if (risk.canCheck) {
            if (risk.needConfirm) cbDisabled = ' disabled';
            cbHtml = `<input type="checkbox" data-key="${escAttr(it.key)}" data-risk="${escAttr(it.risk)}"${cbDisabled}
              style="margin:0;cursor:pointer;flex-shrink:0">`;
          } else {
            cbHtml = '<span title="这类不给脚本代删" style="width:15px;flex-shrink:0;text-align:center;color:#64748b">—</span>';
          }

          card.innerHTML = `
            <div style="display:flex;align-items:baseline;gap:8px">
              ${cbHtml}
              <span style="color:${risk.color};white-space:nowrap">${risk.label}</span>
              <b style="font-variant-numeric:tabular-nums">${esc(it.sizeText || fmtBytes(it.size))}</b>
              <span>${esc(it.name)}</span>
              <button class="tab" data-copy style="margin-left:auto;font-size:10.5px;padding:1px 7px">复制路径</button>
            </div>
            <div style="color:var(--text-faint);margin-top:3px;font-size:10.5px;word-break:break-all">${esc(it.path)}</div>
            <div style="color:var(--text-dim);margin-top:2px;font-size:10.5px">${esc(it.why || '')}</div>`;

          const cb = card.querySelector('input[type=checkbox]');
          if (cb) {
            // 小心项默认禁用，确认后才可勾
            if (risk.needConfirm && !carefulConfirmed) cb.disabled = true;
            cb.onchange = () => {
              if (cb.checked) checked.add(it.key);
              else checked.delete(it.key);
              refreshBar();
            };
          }

          card.querySelector('[data-copy]').onclick = async (ev) => {
            ev.stopPropagation();
            try {
              await navigator.clipboard.writeText(it.path);
              ev.target.textContent = '已复制';
              setTimeout(() => { ev.target.textContent = '复制路径'; }, 1500);
            } catch {
              ev.target.textContent = '复制失败';
            }
          };
          list.appendChild(card);
        }

        main.innerHTML = '';
        main.appendChild(list);

        const note = mk('div');
        note.style.cssText = 'margin-top:10px;padding:8px 10px;border-radius:6px;'
          + 'background:#1e2733;color:var(--text-dim);font-size:11px;line-height:1.7';
        note.innerHTML = '✅ <b>安全项</b>可直接勾选清理（临时文件/缓存，重建即可）。'
          + '<br>⚠️ <b>小心项</b>（回收站/系统临时）要先勾上面的确认框。'
          + '<br>👋 <b>手动项</b>（下载文件夹）脚本不代删，请自己整理。'
          + '<br>程序正在占用的文件会被自动跳过，不报错。';
        main.appendChild(note);

        refreshBar();
      } catch (e) {
        main.innerHTML = `<div style="color:var(--err);font-size:12px;padding:8px">失败：${esc(e.message)}</div>`;
      }
    }

    addRefreshButton(bar, load);
    load();
  };

  // ==========================================================================
  // pc-ledger —— 清理台账（读 md）
  // ==========================================================================
  renderers['pc-ledger'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.padding = '10px 14px';
    const file = meta.file || '02-场景/pc-cleanup/记忆/清理台账.md';

    async function load() {
      try {
        const r = await fetchJson(`/api/file?p=${encodeURIComponent(file)}`);
        bar.innerHTML = `<span>每次清理记一行 · 只追加不改</span>`;
        main.innerHTML = '';
        const d = mk('div', 'md-rendered');
        d.innerHTML = (typeof renderMarkdown === 'function') ? renderMarkdown(r.content) : esc(r.content);
        main.appendChild(d);
      } catch (e) {
        main.innerHTML = `<div style="color:var(--err);font-size:12px">读取台账失败：${esc(e.message)}</div>`;
      }
    }

    addRefreshButton(bar, load);
    load();
  };

  // ==========================================================================
  // review-doc —— 多格式预览（图片 / PDF / 音视频 / Office / 文本 / md）
  // ==========================================================================
  renderers['review-doc'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.cssText = 'flex:1;overflow:auto;min-height:0;display:flex;align-items:flex-start;justify-content:center;padding:10px;';

    // 当前打开的文件（面板 id 唯一，用全局表让 review-files 能找到）
    window.__reviewDoc = window.__reviewDoc || {};
    const key = meta.id || 'default';

    function clearMain() { main.innerHTML = ''; }

    function empty(text) {
      clearMain();
      const d = mk('div');
      d.style.cssText = 'color:var(--text-faint);font-size:12px;padding:24px;text-align:center;width:100%;';
      d.textContent = text;
      main.appendChild(d);
    }

    async function open(p) {
      clearMain();
      const name = String(p).split(/[\\/]/).pop();
      const ext = (name.split('.').pop() || '').toLowerCase();
      bar.innerHTML = `<span title="${esc(p)}">${esc(name)}</span>`;
      window.__reviewDoc[key] = { path: p };

      const loading = mk('div');
      loading.style.cssText = 'color:var(--text-faint);font-size:12px;padding:24px;width:100%;text-align:center;';
      loading.textContent = '打开中…';
      main.appendChild(loading);

      const raw = `/api/raw?p=${encodeURIComponent(p)}`;
      const fileApi = `/api/file?p=${encodeURIComponent(p)}`;

      try {
        // --- 图片 ---
        if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes(ext)) {
          clearMain();
          const img = mk('img');
          img.src = raw;
          img.style.cssText = 'max-width:100%;height:auto;display:block;margin:0 auto;border-radius:4px;';
          img.onerror = () => { clearMain(); empty('这张图打不开（格式可能不受支持）'); };
          main.appendChild(img);
          return;
        }

        // --- PDF ---
        if (ext === 'pdf') {
          clearMain();
          const f = document.createElement('iframe');
          f.src = raw;
          f.style.cssText = 'width:100%;height:100%;min-height:420px;border:0;background:#fff;border-radius:4px;';
          main.appendChild(f);
          return;
        }

        // --- 视频 ---
        if (['mp4', 'webm', 'ogv', 'm4v'].includes(ext)) {
          clearMain();
          const v = document.createElement('video');
          v.src = raw; v.controls = true;
          v.style.cssText = 'max-width:100%;max-height:100%;display:block;margin:0 auto;border-radius:4px;';
          main.appendChild(v);
          return;
        }

        // --- 音频 ---
        if (['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac'].includes(ext)) {
          clearMain();
          const box = mk('div');
          box.style.cssText = 'width:100%;padding:20px;text-align:center;';
          const a = document.createElement('audio');
          a.src = raw; a.controls = true;
          a.style.cssText = 'width:100%;max-width:520px;';
          box.appendChild(a);
          main.appendChild(box);
          return;
        }

        // --- Office：转 PDF 再显示 ---
        if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) {
          clearMain();
          const tip = mk('div');
          tip.style.cssText = 'color:var(--text-dim);font-size:12px;padding:24px;width:100%;text-align:center;';
          tip.textContent = '正在用本机 Office 转成 PDF（第一次会慢几秒）…';
          main.appendChild(tip);

          const r = await fetchJson(`/api/office2pdf?p=${encodeURIComponent(p)}`);
          clearMain();
          const f = document.createElement('iframe');
          f.src = r.url;
          f.style.cssText = 'width:100%;height:100%;min-height:420px;border:0;background:#fff;border-radius:4px;';
          main.appendChild(f);
          return;
        }

        // --- 纯文本 / 代码 / json / csv / md ---
        const TEXTUAL = ['md','markdown','txt','json','js','mjs','cjs','ts','css','html','htm','xml',
          'yml','yaml','ini','conf','log','csv','ps1','bat','cmd','vbs','sh','py','sql','tsv','gitignore'];
        if (TEXTUAL.includes(ext) || !ext) {
          const r = await fetchJson(fileApi);
          clearMain();
          const wrap = mk('div');
          wrap.style.cssText = 'width:100%;';
          if (['md', 'markdown'].includes(ext) && typeof renderMarkdown === 'function') {
            wrap.className = 'md-rendered';
            wrap.innerHTML = renderMarkdown(r.content);
          } else {
            const pre = mk('pre');
            pre.style.cssText = 'margin:0;padding:12px;font-size:12px;line-height:1.65;'
              + 'white-space:pre-wrap;word-break:break-word;font-family:Consolas,monospace;';
            pre.textContent = r.content;
            wrap.appendChild(pre);
          }
          main.appendChild(wrap);
          return;
        }

        // --- 其它 ---
        clearMain();
        empty(`这种格式（.${ext}）暂不支持内嵌预览。\n需要的话可以用系统的默认程序打开。`);

        const btn = mk('button', 'tab', '🖥 用系统默认程序打开');
        btn.style.cssText = 'margin-top:10px;font-size:11px;padding:4px 12px;';
        btn.onclick = () => {
          fetch(`/api/open?p=${encodeURIComponent(p)}`).catch(() => {});
        };
        main.appendChild(btn);
      } catch (e) {
        clearMain();
        empty(`打开失败：${e.message}`);
      }
    }

    // 暴露给 review-files 面板
    window.__reviewDocOpen = window.__reviewDocOpen || {};
    window.__reviewDocOpen[key] = open;

    // 支持元数据里指定默认文件
    if (meta.file) open(meta.file);
    else empty('点右边的文件，在这里看');
  };

  // ==========================================================================
  // review-files —— 文件树（点文件 → 通知 review-doc 打开）
  // ==========================================================================
  renderers['review-files'] = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.cssText = 'flex:1;overflow:auto;min-height:0;padding:4px 6px;';

    const root = meta.root;
    const target = meta.viewPanel || null;   // review-doc 面板的 id
    let curPath = root;

    function openInPreview(p) {
      // 优先用同场景里 review-doc 的 open
      if (target && window.__reviewDocOpen && window.__reviewDocOpen[target]) {
        window.__reviewDocOpen[target](p);
        return true;
      }
      // 没指定就找第一个注册的
      const first = Object.values(window.__reviewDocOpen || {})[0];
      if (first) { first(p); return true; }
      return false;
    }

    async function load(p) {
      main.innerHTML = '<div style="color:var(--text-faint);font-size:11px;padding:6px">读取中…</div>';
      try {
        const r = await fetchJson(`/api/list?p=${encodeURIComponent(p)}`);
        curPath = r.path;

        const list = mk('div');
        list.style.cssText = 'display:flex;flex-direction:column;gap:1px;';

        if (r.parent && r.path !== root) {
          const up = mk('div');
          up.style.cssText = 'padding:4px 6px;border-radius:4px;cursor:pointer;font-size:11.5px;color:var(--text-dim)';
          up.textContent = '⬆ 上一级';
          up.onclick = () => load(r.parent);
          list.appendChild(up);
        }

        const dirs = r.entries.filter((e) => e.isDir);
        const files = r.entries.filter((e) => !e.isDir);

        for (const e of [...dirs, ...files]) {
          const row = mk('div');
          row.style.cssText = 'padding:4px 6px;border-radius:4px;cursor:pointer;font-size:11.5px;'
            + 'display:flex;gap:6px;align-items:baseline;';
          const isText = /\.(md|txt|json|js|mjs|css|html|yml|yaml|ini|log|csv)$/i.test(e.name);
          row.innerHTML = `<span>${e.isDir ? '📁' : isText ? '📄' : '📎'}</span>`
            + `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name)}</span>`
            + `<span style="margin-left:auto;color:var(--text-faint);font-size:10px;white-space:nowrap">${e.isDir ? '' : fmtBytes(e.size)}</span>`;
          row.onmouseenter = () => { row.style.background = '#1a2233'; };
          row.onmouseleave = () => { row.style.background = ''; };
          row.onclick = () => {
            const full = curPath.replace(/[\\/]$/, '') + '\\' + e.name;
            if (e.isDir) load(full);
            else if (!openInPreview(full)) alert('这个场景里没有预览面板，无法打开文件。');
          };
          list.appendChild(row);
        }

        bar.innerHTML = `<span style="font-size:10.5px" title="${esc(curPath)}">${esc(curPath.split('\\').slice(-2).join('\\'))}</span>`;

        main.innerHTML = '';
        main.appendChild(list);
      } catch (e) {
        main.innerHTML = `<div style="color:var(--err);font-size:11px;padding:6px">${esc(e.message)}</div>`;
      }
    }

    load(root);
  };

  // ==========================================================================
  // embed —— 内嵌网页（Electron <webview>，浏览器下降级为提示）
  // ==========================================================================
  renderers.embed = (body, meta) => {
    const { bar, main } = scaffold(body);
    main.style.cssText = 'flex:1;overflow:hidden;min-height:0;position:relative;';

    const url = meta.url || 'https://www.bilibili.com';
    const failHint = meta.failHint || '';

    // 浏览器里 iframe 会被 X-Frame-Options 拦，只有 Electron webview 能真嵌
    const canWebview = typeof window.shell !== 'undefined' || navigator.userAgent.includes('Electron');

    const openBtn = mk('button', 'tab', '🌐 在浏览器打开');
    openBtn.style.cssText = 'font-size:11px;padding:2px 9px;margin-left:auto;';
    openBtn.onclick = () => {
      // 交给主进程外链（Electron）或新标签页（浏览器）
      window.open(url, '_blank');
    };
    bar.innerHTML = `<span title="${esc(url)}">${esc(url)}</span>`;
    bar.appendChild(openBtn);

    // ------------------------------------------------------------------
    // 加载失败兜底（2026-11-05 加）
    //
    // 原来这里没有任何失败处理：webview 一旦加载失败（断网 / 被站点拦 /
    // 渲染进程崩了），面板里就是一片纯白 —— 用户看不到任何原因，也没法重试。
    // 现在：失败时盖一层提示 + 「重新加载」，至少让人知道发生什么、能一键再试。
    // ------------------------------------------------------------------
    const failLayer = mk('div');
    failLayer.style.cssText =
      'position:absolute;inset:0;display:none;flex-direction:column;align-items:center;'
      + 'justify-content:center;gap:12px;padding:24px;text-align:center;'
      + 'background:var(--bg-panel);color:var(--text-dim);font-size:12px;line-height:1.8;z-index:10;';
    failLayer.innerHTML = `
      <div style="font-size:24px">🌐</div>
      <div style="font-size:13px;color:var(--text)">网页没能加载出来</div>
      <div class="fail-why" style="color:var(--text-faint);max-width:420px"></div>
      <div style="display:flex;gap:8px;margin-top:4px">
        <button class="tab retry-btn" style="font-size:12px;padding:5px 14px;">⟳ 重新加载</button>
        <button class="tab open-btn" style="font-size:12px;padding:5px 14px;">🌐 在浏览器打开</button>
      </div>`;

    const why = failLayer.querySelector('.fail-why');
    failLayer.querySelector('.open-btn').onclick = () => window.open(url, '_blank');

    function showFail(reason) {
      why.textContent = reason || '可能是网络不通，或站点拒绝了内嵌。';
      failLayer.style.display = 'flex';
    }
    function hideFail() {
      failLayer.style.display = 'none';
    }

    main.appendChild(failLayer);

    // webview 能否用：Electron 里 createElement('webview') 是真正的 WebViewElement；
    // 浏览器里只是 HTMLUnknownElement。原来的判断写成了
    //   ctor.name === 'HTMLUnknownElement' === false
    // 语义绕且易错，这里直接改成正向判断。
    const probe = document.createElement('webview');
    const webviewSupported = probe.constructor && probe.constructor.name !== 'HTMLUnknownElement';

    if (canWebview && webviewSupported) {
      const wv = document.createElement('webview');
      wv.setAttribute('allowpopups', 'true');
      wv.setAttribute('partition', 'persist:embed-' + (meta.id || 'default'));
      wv.style.cssText = 'width:100%;height:100%;border:0;display:flex;';

      // ★ 挂载后再设 src：先设 src 再 append，个别 Electron 版本会不发起首次导航，
      //   表现就是「面板一片白、其实压根没开始加载」。
      main.appendChild(wv);

      let retries = 0;
      const MAX_RETRY = 2;

      const load = () => {
        hideFail();
        try { wv.setAttribute('src', url); } catch (e) { showFail('设置网址失败：' + e.message); }
      };

      wv.addEventListener('did-finish-load', () => { hideFail(); retries = 0; });

      wv.addEventListener('did-fail-load', (e) => {
        // -3 = ABORTED，通常是我们自己又发起了新导航，不算真失败
        if (!e || e.errorCode === -3) return;
        if (retries < MAX_RETRY) {
          retries++;
          setTimeout(load, 600 * retries);   // 退避重试，比立刻重试更容易成功
          return;
        }
        showFail(`加载失败：${e.errorDescription || e.errorCode || '未知原因'}（已重试 ${MAX_RETRY} 次）`);
      });

      // 渲染进程崩了（B站这种重页面偶发）：自动 reload 一次，还不行就让用户手动
      wv.addEventListener('render-process-gone', (e) => {
        if (retries < MAX_RETRY) {
          retries++;
          setTimeout(() => { try { wv.reload(); } catch { load(); } }, 800);
          return;
        }
        showFail(`页面进程崩溃：${(e && e.reason) || '未知'}（已重试 ${MAX_RETRY} 次）`);
      });

      wv.addEventListener('crashed', () => {
        if (retries < MAX_RETRY) { retries++; setTimeout(() => { try { wv.reload(); } catch { load(); } }, 800); return; }
        showFail('页面崩溃了（已重试）');
      });

      failLayer.querySelector('.retry-btn').onclick = () => { retries = 0; load(); };

      load();
      return;
    }

    // 降级：给一张说明卡 + 打开按钮
    const card = mk('div');
    card.style.cssText = 'padding:24px;color:var(--text-dim);font-size:12px;line-height:1.9;';
    card.innerHTML = `
      <div style="font-size:13px;margin-bottom:8px">这个面板需要 Electron 才能内嵌网页</div>
      <div style="color:var(--text-faint)">
        浏览器出于安全限制（X-Frame-Options）不允许网页被 iframe 嵌入。<br>
        工作台作为桌面应用运行时，会用 &lt;webview&gt; 正常显示。
      </div>
      ${failHint ? `<div style="margin-top:10px;color:var(--warn);font-size:11px">${esc(failHint)}</div>` : ''}`;
    main.appendChild(card);
  };
})();
