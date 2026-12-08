/* ============================================================================
 * renderer-bilidaily.js —— B站日报面板
 *
 * 展示 dsh-bili-scroll 插件每天刷出来的报告。
 *
 * 数据来源：D:\DSH-Home\bili-duty\out\<日期>.md
 *   （server.mjs 的 EXTRA_READ_ROOTS 已放行这个目录）
 *
 * 界面：
 *   顶部一行日期切换（最近几天）
 *   下面是渲染后的 Markdown（### BVxx 的每条视频是一个卡片）
 *   右上角有「打开目录」「刷新」
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[bilidaily] 需要先加载 app.js');
    return;
  }

  var OUT_DIR = 'D:\\DSH-Home\\bili-duty\\out';

  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** 极简 Markdown → HTML（只处理日报里会出现的语法） */
  function mdToHtml(md) {
    var lines = String(md).split(/\r?\n/);
    var out = [];
    var inCode = false;
    var codeBuf = [];

    function flushCode() {
      if (codeBuf.length) {
        out.push('<pre class="bd-code">' + esc(codeBuf.join('\n')) + '</pre>');
        codeBuf = [];
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];

      if (/^```/.test(ln)) {
        if (inCode) { flushCode(); inCode = false; }
        else { inCode = true; }
        continue;
      }
      if (inCode) { codeBuf.push(ln); continue; }

      // 标题
      var m;
      if ((m = ln.match(/^#### (.+)$/))) { out.push('<h4 class="bd-h4">' + esc(m[1]) + '</h4>'); continue; }
      if ((m = ln.match(/^### (.+)$/))) {
        // ### BV号 单独成卡
        var isBV = /^BV[0-9A-Za-z]{10}$/.test(m[1].trim());
        out.push('<h3 class="bd-h3' + (isBV ? ' bd-bv' : '') + '">' + esc(m[1]) + '</h3>');
        continue;
      }
      if ((m = ln.match(/^## (.+)$/))) { out.push('<h2 class="bd-h2">' + esc(m[1]) + '</h2>'); continue; }
      if ((m = ln.match(/^# (.+)$/))) { out.push('<h1 class="bd-h1">' + esc(m[1]) + '</h1>'); continue; }

      // 引用
      if ((m = ln.match(/^>\s?(.*)$/))) { out.push('<div class="bd-quote">' + inline(m[1]) + '</div>'); continue; }

      // 列表
      if ((m = ln.match(/^[-*]\s+(.*)$/))) { out.push('<div class="bd-li">· ' + inline(m[1]) + '</div>'); continue; }
      if ((m = ln.match(/^\d+\.\s+(.*)$/))) { out.push('<div class="bd-li">· ' + inline(m[1]) + '</div>'); continue; }

      // 表格（简单处理：含 | 的行）
      if (ln.indexOf('|') >= 0 && ln.trim().startsWith('|')) {
        if (/^\|[\s:|-]+\|$/.test(ln.trim())) continue; // 分隔行
        var cells = ln.split('|').slice(1, -1).map(function (c) { return c.trim(); });
        out.push('<div class="bd-tr">' + cells.map(function (c) {
          return '<span class="bd-td">' + inline(c) + '</span>';
        }).join('') + '</div>');
        continue;
      }

      if (!ln.trim()) { out.push('<div class="bd-gap"></div>'); continue; }

      out.push('<div class="bd-p">' + inline(ln) + '</div>');
    }
    flushCode();
    return out.join('\n');
  }

  /** 行内：粗体、行内代码、BV号链接 */
  function inline(s) {
    var t = esc(s);
    t = t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    t = t.replace(/`([^`]+)`/g, '<code class="bd-inline-code">$1</code>');
    t = t.replace(/\b(BV[0-9A-Za-z]{10})\b/g,
      '<a class="bd-bvlink" href="https://www.bilibili.com/video/$1" target="_blank" rel="noopener">$1</a>');
    // 裸链接
    t = t.replace(/(https?:\/\/[^\s<]+)/g, '<a class="bd-link" href="$1" target="_blank" rel="noopener">$1</a>');
    return t;
  }

  renderers.bilidaily = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;';

    var state = {
      dates: [],
      current: null,
      loading: true,
      error: null,
    };

    // ---------- 顶栏 ----------
    var top = mk('div', 'bd-top');
    var tabs = mk('div', 'bd-tabs');
    var acts = mk('div', 'bd-acts');

    var btnRefresh = mk('button', 'bd-btn', '刷新');
    btnRefresh.title = '重新读取出报告列表';
    var btnOpen = mk('button', 'bd-btn', '打开目录');
    btnOpen.title = '在资源管理器里打开报告目录';

    acts.appendChild(btnRefresh);
    acts.appendChild(btnOpen);

    top.appendChild(tabs);
    top.appendChild(acts);

    // ---------- 内容区 ----------
    var content = mk('div', 'bd-content');

    body.appendChild(top);
    body.appendChild(content);

    // ---------- 渲染 ----------
    function renderTabs() {
      tabs.innerHTML = '';
      if (!state.dates.length) return;

      state.dates.forEach(function (d) {
        var b = mk('button', 'bd-tab' + (d === state.current ? ' active' : ''));
        // 只显示 MM-DD
        var short = d.replace(/^\d{4}-/, '');
        b.textContent = short;
        b.title = d;
        b.onclick = function () { loadOne(d); };
        tabs.appendChild(b);
      });

      if (state.dates.length > 1) {
        tabs.appendChild(mk('span', 'bd-count', state.dates.length + ' 天'));
      }
    }

    function renderBody(md, dateStr) {
      content.innerHTML = '';

      if (state.loading) {
        content.appendChild(mk('div', 'bd-empty', '读取报告…'));
        return;
      }
      if (state.error) {
        content.appendChild(mk('div', 'bd-empty bd-err', state.error));
        return;
      }
      if (!md) {
        var tip = mk('div', 'bd-empty');
        tip.innerHTML =
          '还没有日报。<br><br>' +
          '<b>怎么让它跑起来：</b><br>' +
          '1. DSH 设置 → 刷B站<br>' +
          '2. 扫码登录 B站<br>' +
          '3. 点「现在跑一轮」<br><br>' +
          '<span class="bd-dim">报告会写到 ' + esc(OUT_DIR) + '</span>';
        content.appendChild(tip);
        return;
      }

      var art = mk('div', 'bd-art');
      art.innerHTML = mdToHtml(md);
      content.appendChild(art);
      content.scrollTop = 0;
    }

    // ---------- 网络 ----------
    async function apiList(dir) {
      var r = await fetch('/api/list?p=' + encodeURIComponent(dir), { cache: 'no-store' });
      return r.json();
    }
    async function apiFile(p) {
      var r = await fetch('/api/file?p=' + encodeURIComponent(p), { cache: 'no-store' });
      return r.json();
    }

    /** 列出可用日期 */
    async function loadDates() {
      state.loading = true;
      state.error = null;
      renderTabs();
      renderBody(null);

      try {
        var j = await apiList(OUT_DIR);
        if (!j.ok) throw new Error(j.error || '列目录失败');

        // 注意：/api/list 返回的字段是 entries（不是 items）
        var items = (j.entries || j.items || []).filter(function (it) {
          return !it.isDir && /\.md$/i.test(it.name) && /^\d{4}-\d{2}-\d{2}/.test(it.name);
        });

        state.dates = items
          .map(function (it) { return it.name.replace(/\.md$/i, ''); })
          .sort()
          .reverse();

        if (!state.dates.length) {
          state.loading = false;
          renderBody(null);
          return;
        }

        await loadOne(state.dates[0]);
      } catch (e) {
        state.error = '读取报告目录失败：' + e.message + '\n\n目录：' + OUT_DIR;
        state.loading = false;
        renderBody(null);
      }
    }

    /** 读某一天的报告 */
    async function loadOne(dateStr) {
      state.current = dateStr;
      state.loading = true;
      state.error = null;
      renderTabs();
      renderBody(null);

      try {
        var f = OUT_DIR + '\\' + dateStr + '.md';
        var j = await apiFile(f);
        if (!j.ok) throw new Error(j.error || '读取失败');
        state.loading = false;
        renderTabs();
        renderBody(j.content, dateStr);
      } catch (e) {
        state.loading = false;
        state.error = '读取 ' + dateStr + ' 失败：' + e.message;
        renderBody(null);
      }
    }

    // ---------- 事件 ----------
    btnRefresh.onclick = function () { loadDates(); };

    btnOpen.onclick = function () {
      // 走工作台的 /api/open（它有没有白名单？没有就退化成一个提示）
      fetch('/api/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ p: OUT_DIR }),
      }).catch(function () { /* 忽略 */ });
    };

    // ---------- 启动 ----------
    loadDates();
  };
})();
