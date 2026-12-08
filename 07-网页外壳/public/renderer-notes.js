/* ============================================================================
 * renderer-notes.js —— 「规则笔记 · 闯关日志 · 怎么玩」合并面板
 *
 * 2026-12-02：把原来 game-rules + game-help 两个面板合成一个。
 * 关键能力：**在玩 / 看玩的过程中记录游戏规则**
 *   · 顶部一排标签：规则笔记 / 闯关日志 / 交接 / 身份卡 / 怎么玩
 *   · 规则笔记标签下有一个「记一条规则」输入框，分「已确认/待验证/已排除」
 *   · 通过 POST /api/game/rule 追加到 02-场景/game/记忆/游戏规则.md
 *   · 定时刷新（8 秒），AI 在别处调接口写的规则会自动出现在这里
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') return;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** 极简 Markdown 渲染（够用即可，不引第三方库） */
  function md(src) {
    const lines = String(src || '').split(/\r?\n/);
    let out = '', inCode = false, inList = false;
    const inline = (t) => esc(t)
      .replace(/`([^`]+)`/g, '<code style="background:#1a2230;padding:1px 4px;border-radius:4px;color:#a3e635">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#e2eefb">$1</strong>')
      .replace(/✅/g, '<span style="color:#22c55e">✅</span>')
      .replace(/❓/g, '<span style="color:#fbbf24">❓</span>')
      .replace(/❌/g, '<span style="color:#ef4444">❌</span>');
    for (const raw of lines) {
      const t = raw.trimEnd();
      if (/^```/.test(t)) { inCode = !inCode; out += inCode ? '<pre style="background:#0b0f17;padding:8px;border-radius:6px;overflow:auto;font-size:10px">' : '</pre>'; continue; }
      if (inCode) { out += esc(raw) + '\n'; continue; }
      if (/^###\s+/.test(t)) { if (inList) { out += '</ul>'; inList = false; } out += `<div style="font-weight:600;color:#8fb4d9;margin:10px 0 4px">${inline(t.replace(/^###\s+/, ''))}</div>`; continue; }
      if (/^##\s+/.test(t)) { if (inList) { out += '</ul>'; inList = false; } out += `<div style="font-weight:700;color:#cfe2f3;margin:12px 0 6px;border-bottom:1px solid #1e2735;padding-bottom:3px">${inline(t.replace(/^##\s+/, ''))}</div>`; continue; }
      if (/^#\s+/.test(t)) { if (inList) { out += '</ul>'; inList = false; } out += `<div style="font-weight:700;font-size:13px;color:#e2eefb;margin:4px 0 8px">${inline(t.replace(/^#\s+/, ''))}</div>`; continue; }
      if (/^>\s?/.test(t)) { if (inList) { out += '</ul>'; inList = false; } out += `<div style="color:#6a829a;border-left:2px solid #2b3a4f;padding-left:8px;margin:3px 0;font-size:10px">${inline(t.replace(/^>\s?/, ''))}</div>`; continue; }
      if (/^[-*]\s+/.test(t)) {
        if (!inList) { out += '<ul style="margin:3px 0;padding-left:16px">'; inList = true; }
        out += `<li style="margin:2px 0">${inline(t.replace(/^[-*]\s+/, ''))}</li>`;
        continue;
      }
      if (inList) { out += '</ul>'; inList = false; }
      if (t === '') { out += '<div style="height:5px"></div>'; continue; }
      out += `<div style="margin:2px 0">${inline(t)}</div>`;
    }
    if (inList) out += '</ul>';
    if (inCode) out += '</pre>';
    return out;
  }

  renderers['game-notes'] = (body, meta) => {
    body.classList.add('no-pad');

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;background:#0d1119;';
    body.appendChild(wrap);

    // ---------- 标签栏 ----------
    const tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;padding:7px 9px;'
      + 'border-bottom:1px solid #1e2735;flex-shrink:0;';
    wrap.appendChild(tabs);

    const links = Array.isArray(meta.quickLinks) ? meta.quickLinks : [
      { path: '02-场景/game/记忆/游戏规则.md', title: '规则笔记' },
      { path: '02-场景/game/记忆/闯关日志.md', title: '闯关日志' },
      { path: '02-场景/game/记忆/场景私有记忆.md', title: '交接' },
      { path: '02-场景/game/记忆/身份卡.md', title: '身份卡' },
      { path: '02-场景/game/README.md', title: '怎么玩' },
    ];

    const content = document.createElement('div');
    content.style.cssText = 'flex:1;overflow:auto;padding:10px 12px;font-size:11px;'
      + 'line-height:1.7;color:#9fb2c9;';
    wrap.appendChild(content);

    // ---------- 「记一条规则」输入区（只在规则笔记标签下显示） ----------
    const ruleBar = document.createElement('div');
    ruleBar.style.cssText = 'display:none;gap:5px;padding:7px 9px;border-top:1px solid #1e2735;'
      + 'flex-shrink:0;align-items:center;flex-wrap:wrap;';
    wrap.appendChild(ruleBar);

    const secSel = document.createElement('select');
    secSel.style.cssText = 'padding:3px 6px;background:#121824;color:#cfe2f3;'
      + 'border:1px solid #2b3a4f;border-radius:6px;font-size:10.5px;font-family:inherit;';
    secSel.innerHTML = '<option value="confirmed">✅ 已确认</option>'
      + '<option value="pending" selected>❓ 待验证</option>'
      + '<option value="excluded">❌ 已排除</option>';
    ruleBar.appendChild(secSel);

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '记一条规则，例如：点 3 个同色丸子自动消除';
    input.spellcheck = false;
    input.style.cssText = 'flex:1;min-width:120px;padding:4px 8px;background:#121824;'
      + 'color:#cfe2f3;border:1px solid #2b3a4f;border-radius:6px;font-size:10.5px;'
      + 'font-family:inherit;outline:none;';
    ruleBar.appendChild(input);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = '记录';
    saveBtn.style.cssText = 'padding:4px 10px;border-radius:6px;font-size:10.5px;'
      + 'font-family:inherit;background:#1a2b45;border:1px solid #3b82f6;'
      + 'color:#bfdbfe;cursor:pointer;white-space:nowrap;';
    ruleBar.appendChild(saveBtn);

    const msg = document.createElement('span');
    msg.style.cssText = 'font-size:10px;color:#6a829a;min-height:14px;width:100%;';
    ruleBar.appendChild(msg);

    // ---------- 状态 ----------
    let activePath = links[0] ? (links[0].path || links[0].file || links[0].href) : '';
    let activeBtn = null;
    let disposed = false;
    let refreshTimer = null;

    async function loadDoc(path) {
      content.innerHTML = '<div style="color:#4d6480">读取中…</div>';
      try {
        const r = await fetch(`/api/file?p=${encodeURIComponent(path)}`, { cache: 'no-store' });
        const j = await r.json();
        if (!j.ok) { content.innerHTML = `<div style="color:#ef4444">${esc(j.error || '读取失败')}</div>`; return; }
        const isMd = /\.(md|markdown)$/i.test(path);
        content.innerHTML = isMd ? md(j.content) : `<pre style="white-space:pre-wrap">${esc(j.content)}</pre>`;
        content.scrollTop = 0;
      } catch (e) {
        content.innerHTML = `<div style="color:#ef4444">读取失败：${esc(e.message)}</div>`;
      }
    }

    function isRuleDoc(path) {
      return /游戏规则\.md$/.test(String(path || ''));
    }

    links.forEach((lk, i) => {
      const target = lk.path || lk.file || lk.href;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = lk.title || target;
      btn.style.cssText = 'padding:3px 9px;border-radius:6px;font-size:10.5px;font-family:inherit;'
        + 'background:#121824;border:1px solid #2b3a4f;color:#9fb2c9;cursor:pointer;';
      btn.onclick = () => {
        if (activeBtn) { activeBtn.classList.remove('active'); activeBtn.style.borderColor = '#2b3a4f'; activeBtn.style.color = '#9fb2c9'; }
        activeBtn = btn;
        btn.style.borderColor = '#3b82f6'; btn.style.color = '#dbeafe';
        activePath = target;
        ruleBar.style.display = isRuleDoc(target) ? 'flex' : 'none';
        loadDoc(target);
      };
      tabs.appendChild(btn);
      if (i === 0) {
        activeBtn = btn;
        btn.style.borderColor = '#3b82f6'; btn.style.color = '#dbeafe';
      }
    });

    // ---------- 记规则 ----------
    async function saveRule() {
      const text = input.value.trim();
      if (!text) { msg.textContent = '先写点内容'; return; }
      msg.textContent = '记录中…';
      try {
        const r = await fetch('/api/game/rule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ section: secSel.value, text }),
        });
        const j = await r.json();
        if (!j.ok) { msg.textContent = '失败：' + (j.error || ''); return; }
        input.value = '';
        msg.textContent = '✅ 已记入规则笔记';
        await loadDoc(activePath);
        setTimeout(() => { msg.textContent = ''; }, 2200);
      } catch (e) {
        msg.textContent = '失败：' + e.message;
      }
    }
    saveBtn.onclick = saveRule;
    input.onkeydown = (e) => { if (e.key === 'Enter') saveRule(); };

    // ---------- 启动 ----------
    ruleBar.style.display = isRuleDoc(activePath) ? 'flex' : 'none';
    if (activePath) loadDoc(activePath);
    // 定时刷新：AI 在别处调 /api/game/rule 写的规则会自动出现
    refreshTimer = setInterval(() => {
      if (!disposed && activePath) loadDoc(activePath);
    }, 8000);

    return () => {
      disposed = true;
      if (refreshTimer) clearInterval(refreshTimer);
    };
  };
})();
