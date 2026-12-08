/* ============================================================================
 * renderer-code.js —— 代码面板（看代码 / 改代码 / 点一下就能跑）
 *
 * 三段布局：
 *   左：文件树（只列可读扩展名）
 *   右上：代码区（行号 + highlight.js 语法高亮；可编辑）
 *   右下：输出区（stdout / stderr / 退出码 / 耗时）
 *
 * 安全边界全在服务端（/api/code/*）：
 *   · 只能访问工作台内路径
 *   · 只能跑 .py / .mjs / .js
 *   · 保存前自动备份
 * 前端只负责 UI，不做任何路径拼接的可信判断。
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[code] 需要先加载 app.js');
    return;
  }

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
  function fmtSize(n) {
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n || 0) + ' B';
  }

  /** 扩展名 → highlight.js 语言 */
  function langOf(ext) {
    const m = {
      '.py': 'python', '.mjs': 'javascript', '.js': 'javascript',
      '.json': 'json', '.md': 'markdown', '.txt': 'plaintext',
      '.yml': 'yaml', '.yaml': 'yaml', '.css': 'css', '.html': 'xml',
    };
    return m[String(ext || '').toLowerCase()] || 'plaintext';
  }

  /** 能否运行 */
  function canRun(ext) {
    return ['.py', '.mjs', '.js'].includes(String(ext || '').toLowerCase());
  }

  async function getJson(p) {
    const r = await fetch(p + (p.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
    return r.json();
  }
  async function postJson(p, body) {
    const r = await fetch(p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    return r.json();
  }

  renderers.code = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;';

    // 预设根目录（可在 meta.roots 里覆盖）
    // 第一个是默认打开的目录
    const ROOTS = Array.isArray(meta.roots) && meta.roots.length
      ? meta.roots
      : [
        { label: '赛几建模-重训', path: 'D:\\赛几建模-重训20261113' },
        { label: '工作台', path: 'D:\\WorkSpaces\\my-workbench' },
      ];

    const state = {
      curDir: ROOTS[0].path,
      curFile: null,        // { path, name, ext, content, mtime, runnable }
      dirty: false,
      running: false,
      lastRun: null,
      selectMode: false,    // false=只读高亮  true=可编辑 textarea
    };

    // ---------- 顶栏：路径 + 按钮 ----------
    const top = mk('div', 'code-top');

    // 根目录下拉
    const rootSel = mk('select', 'code-root-sel');
    ROOTS.forEach((r, i) => {
      const o = mk('option', null, r.label);
      o.value = r.path;
      if (i === 0) o.selected = true;
      rootSel.appendChild(o);
    });
    const oCustom = mk('option', null, '自定义…');
    oCustom.value = '__custom__';
    rootSel.appendChild(oCustom);

    const pathText = mk('span', 'code-path', '选择左侧文件…');
    const btnEdit = mk('button', 'code-btn', '✏️ 编辑');
    const btnSave = mk('button', 'code-btn code-btn-primary', '💾 保存');
    const btnRun = mk('button', 'code-btn code-btn-run', '▶ 运行');
    const argInput = mk('input', 'code-arg');
    argInput.placeholder = '参数（可选，空格分隔）';

    btnSave.disabled = true;
    btnRun.disabled = true;

    top.appendChild(rootSel);
    top.appendChild(pathText);
    top.appendChild(argInput);
    top.appendChild(btnEdit);
    top.appendChild(btnSave);
    top.appendChild(btnRun);

    // ---------- 主体：左树 + 右代码/输出 ----------
    const main = mk('div', 'code-main');
    const tree = mk('div', 'code-tree');
    const right = mk('div', 'code-right');
    const editorWrap = mk('div', 'code-editor-wrap');
    const outputWrap = mk('div', 'code-output-wrap');

    right.appendChild(editorWrap);
    right.appendChild(outputWrap);
    main.appendChild(tree);
    main.appendChild(right);

    body.appendChild(top);
    body.appendChild(main);

    // ============ 文件树 ============
    async function loadTree(dir) {
      tree.innerHTML = '<div class="code-tree-tip">读取中…</div>';
      let r;
      try { r = await getJson('/api/code/tree?dir=' + encodeURIComponent(dir)); }
      catch (e) { tree.innerHTML = '<div class="code-tree-tip code-err">读目录失败：' + esc(e.message) + '</div>'; return; }

      if (!r.ok) {
        tree.innerHTML = '<div class="code-tree-tip code-err">' + esc(r.error || '读目录失败') + '</div>';
        return;
      }
      state.curDir = r.dir;
      tree.innerHTML = '';

      // 返回上一级（后端会给 parent=null 表示已到允许范围的顶）
      if (r.parent) {
        const up = mk('div', 'code-node code-node-dir');
        up.innerHTML = '<span class="code-ico">⬆️</span><span>..</span>';
        up.title = r.parent;
        up.onclick = () => loadTree(r.parent);
        tree.appendChild(up);
      }

      // 子目录
      for (const d of r.dirs) {
        const node = mk('div', 'code-node code-node-dir');
        node.innerHTML = '<span class="code-ico">📁</span><span>' + esc(d.name) + '</span>';
        node.title = d.path;
        node.onclick = () => loadTree(d.path);
        tree.appendChild(node);
      }

      // 文件
      for (const f of r.files) {
        const node = mk('div', 'code-node code-node-file');
        const ico = canRun(f.ext) ? '📜' : '📄';
        node.innerHTML = '<span class="code-ico">' + ico + '</span><span>' + esc(f.name) + '</span>';
        node.title = f.path + '  ·  ' + fmtSize(f.size);
        node.dataset.path = f.path;
        if (state.curFile && state.curFile.path === f.path) node.classList.add('active');
        node.onclick = () => openFile(f.path);
        tree.appendChild(node);
      }

      if (!r.dirs.length && !r.files.length) {
        tree.appendChild(mk('div', 'code-tree-tip', '（空目录）'));
      }
    }

    // ============ 打开文件 ============
    async function openFile(p) {
      if (state.dirty && !confirm('当前文件有未保存的修改，确定切换吗？')) return;

      let r;
      try { r = await getJson('/api/code/read?p=' + encodeURIComponent(p)); }
      catch (e) { alert('读取失败：' + e.message); return; }

      if (!r.ok) { alert(r.error || '读取失败'); return; }

      state.curFile = r;
      state.dirty = false;
      state.selectMode = false;
      state.lastRun = null;

      pathText.textContent = r.path + '  ·  ' + fmtSize(r.size);
      pathText.title = r.path;
      btnSave.disabled = true;
      btnRun.disabled = !r.runnable;
      btnEdit.textContent = '✏️ 编辑';

      // 高亮文件树里的当前项
      tree.querySelectorAll('.code-node-file').forEach((n) => {
        n.classList.toggle('active', n.dataset.path === r.path);
      });

      renderEditor();
      renderOutput();
    }

    // ============ 代码区 ============
    function renderEditor() {
      editorWrap.innerHTML = '';
      const f = state.curFile;
      if (!f) {
        editorWrap.appendChild(mk('div', 'code-empty', '从左侧选一个文件'));
        return;
      }

      if (state.selectMode) {
        // 编辑模式：textarea + 行号
        const box = mk('div', 'code-edit-box');
        const gutter = mk('div', 'code-gutter');
        const ta = mk('textarea', 'code-textarea');
        ta.value = f.content;
        ta.spellcheck = false;

        const syncGutter = () => {
          const lines = ta.value.split('\n').length;
          let html = '';
          for (let i = 1; i <= lines; i++) html += i + '\n';
          gutter.textContent = html;
        };
        syncGutter();

        ta.oninput = () => {
          state.dirty = true;
          f.content = ta.value;
          btnSave.disabled = false;
          syncGutter();
        };
        ta.onscroll = () => { gutter.scrollTop = ta.scrollTop; };
        ta.onkeydown = (e) => {
          // Tab 插入两空格，不跳焦
          if (e.key === 'Tab') {
            e.preventDefault();
            const s = ta.selectionStart;
            const epos = ta.selectionEnd;
            ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(epos);
            ta.selectionStart = ta.selectionEnd = s + 2;
            ta.oninput();
          }
          // Ctrl+S 保存
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            doSave();
          }
        };

        box.appendChild(gutter);
        box.appendChild(ta);
        editorWrap.appendChild(box);
        setTimeout(() => ta.focus(), 30);
      } else {
        // 只读模式：highlight.js
        const box = mk('div', 'code-view-box');
        const gutter = mk('div', 'code-gutter');
        const pre = mk('pre', 'code-pre');
        const code = mk('code', 'code-hl');
        code.className = 'code-hl language-' + langOf(f.ext);

        const lines = f.content.split('\n').length;
        let gh = '';
        for (let i = 1; i <= lines; i++) gh += i + '\n';
        gutter.textContent = gh;

        // 用 highlight.js 渲染
        try {
          if (window.hljs) {
            const res = window.hljs.highlight(f.content, { language: langOf(f.ext), ignoreIllegals: true });
            code.innerHTML = res.value;
          } else {
            code.textContent = f.content;
          }
        } catch (e) {
          code.textContent = f.content;
        }

        pre.appendChild(code);
        box.appendChild(gutter);
        box.appendChild(pre);

        // 滚动同步
        pre.onscroll = () => { gutter.scrollTop = pre.scrollTop; };

        editorWrap.appendChild(box);
      }
    }

    // ============ 输出区 ============
    function renderOutput() {
      outputWrap.innerHTML = '';
      const r = state.lastRun;

      if (state.running) {
        outputWrap.appendChild(mk('div', 'code-out-tip', '⏳ 运行中…'));
        return;
      }
      if (!r) {
        outputWrap.appendChild(mk('div', 'code-out-tip', '点「▶ 运行」执行当前文件'));
        return;
      }

      // 状态条
      const bar = mk('div', 'code-out-bar');
      const ok = r.ok;
      bar.innerHTML =
        '<span class="' + (ok ? 'code-ok' : 'code-bad') + '">'
        + (ok ? '✓ 成功' : '✗ 失败')
        + '</span>'
        + '<span class="code-dim">退出码 ' + (r.exitCode != null ? r.exitCode : '—') + '</span>'
        + '<span class="code-dim">' + (r.ms != null ? r.ms + 'ms' : '') + '</span>'
        + (r.interpreter ? '<span class="code-dim">' + esc(r.interpreter) + '</span>' : '')
        + (r.truncated ? '<span class="code-warn">输出已截断</span>' : '')
        + (r.timeout ? '<span class="code-warn">已超时终止</span>' : '');
      outputWrap.appendChild(bar);

      // 命令回显
      const cmd = mk('div', 'code-cmd');
      cmd.textContent = '$ ' + (r.interpreter || '') + ' ' + (state.curFile ? state.curFile.name : '') + ' ' + argInput.value;
      outputWrap.appendChild(cmd);

      // stdout
      if (r.stdout) {
        const pre = mk('pre', 'code-out');
        pre.textContent = r.stdout;
        outputWrap.appendChild(pre);
      }
      // stderr
      if (r.stderr) {
        const pre = mk('pre', 'code-out code-out-err');
        pre.textContent = r.stderr;
        outputWrap.appendChild(pre);
      }
      if (!r.stdout && !r.stderr) {
        outputWrap.appendChild(mk('div', 'code-out-tip', '（无输出）'));
      }
    }

    // ============ 操作 ============
    function toggleEdit() {
      if (!state.curFile) return;
      state.selectMode = !state.selectMode;
      btnEdit.textContent = state.selectMode ? '👁 只读' : '✏️ 编辑';
      renderEditor();
    }

    async function doSave() {
      const f = state.curFile;
      if (!f || !state.dirty) return;

      btnSave.disabled = true;
      btnSave.textContent = '保存中…';
      try {
        const r = await postJson('/api/code/save', { path: f.path, content: f.content });
        if (!r.ok) throw new Error(r.error || '保存失败');
        state.dirty = false;
        btnSave.textContent = '💾 已保存';
        setTimeout(() => { btnSave.textContent = '💾 保存'; }, 1500);
        // 保存后切回只读模式看效果
        state.selectMode = false;
        btnEdit.textContent = '✏️ 编辑';
        f.mtime = r.mtime;
        renderEditor();
        if (r.backup) {
          console.log('[code] 已备份到', r.backup);
        }
      } catch (e) {
        alert('保存失败：' + e.message);
        btnSave.textContent = '💾 保存';
      } finally {
        btnSave.disabled = !state.dirty;
      }
    }

    async function doRun() {
      const f = state.curFile;
      if (!f || state.running) return;

      state.running = true;
      state.lastRun = null;
      renderOutput();

      // 解析参数（简单按空格切，支持引号包住的整体）
      const raw = String(argInput.value || '').trim();
      const args = [];
      if (raw) {
        const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
        let m;
        while ((m = re.exec(raw))) args.push(m[1] != null ? m[1] : (m[2] != null ? m[2] : m[3]));
      }

      try {
        const r = await postJson('/api/code/run', { path: f.path, args });
        state.lastRun = r;
      } catch (e) {
        state.lastRun = { ok: false, error: e.message, stdout: '', stderr: e.message };
      } finally {
        state.running = false;
        renderOutput();
      }
    }

    btnEdit.onclick = toggleEdit;
    btnSave.onclick = doSave;
    btnRun.onclick = doRun;
    argInput.onkeydown = (e) => { if (e.key === 'Enter') doRun(); };

    // 根目录切换
    rootSel.onchange = () => {
      let target = rootSel.value;
      if (target === '__custom__') {
        const input = window.prompt('输入要打开的目录（绝对路径）\n\n只允许 D 盘与工作台内的目录。', state.curDir);
        if (!input || !input.trim()) {
          // 取消：恢复成当前目录对应的选项
          const back = ROOTS.find((r) => r.path === state.curDir);
          rootSel.value = back ? back.path : ROOTS[0].path;
          return;
        }
        target = input.trim();
      }
      if (state.dirty && !confirm('当前文件有未保存的修改，确定切换目录吗？')) {
        const back = ROOTS.find((r) => r.path === state.curDir);
        rootSel.value = back ? back.path : ROOTS[0].path;
        return;
      }
      state.curFile = null;
      state.dirty = false;
      state.lastRun = null;
      pathText.textContent = '选择左侧文件…';
      btnSave.disabled = true;
      btnRun.disabled = true;
      renderEditor();
      renderOutput();
      loadTree(target);
    };

    // ---------- 启动 ----------
    renderEditor();
    renderOutput();
    loadTree(state.curDir);
  };
})();
