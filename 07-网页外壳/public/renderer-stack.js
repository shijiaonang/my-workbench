/* ============================================================================
 * renderer-stack.js —— 卡片集合面板（左侧菜单 + 右侧内容）
 *
 * 用途：把多个「只占一小块」的卡片合成一个，用左侧菜单切换，省地方。
 *
 * 配置（场景.json 里）：
 *   {
 *     "id": "dm-stack",
 *     "title": "工作台资料",
 *     "type": "stack",
 *     "col": 1, "row": 1, "w": 2, "h": 2,
 *     "items": [
 *       { "id": "mem",  "title": "场景记忆", "icon": "🧠", "panel": { "type": "view",  "quickLinks": [...] } },
 *       { "id": "files","title": "工作台文件","icon": "📁", "panel": { "type": "files", "root": "D:\\..." } },
 *       ...
 *     ]
 *   }
 *
 * 每个 item.panel 就是一个完整的面板配置，原样交给对应的渲染器。
 *
 * 依赖 app.js 的 renderers / el
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[stack] 需要先加载 app.js');
    return;
  }

  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  renderers.stack = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;height:100%;min-height:0;overflow:hidden;';

    var items = Array.isArray(meta.items) ? meta.items : [];
    if (!items.length) {
      body.innerHTML = '<div class="hint">这个面板没有配置 items</div>';
      return;
    }

    // ---------- 左侧菜单 ----------
    var nav = mk('div', 'st-nav');

    var navHead = mk('div', 'st-nav-head', '内容');
    nav.appendChild(navHead);

    // ---------- 右侧内容区 ----------
    var content = mk('div', 'st-content');

    body.appendChild(nav);
    body.appendChild(content);

    var buttons = {};
    var current = null;

    /** 渲染某一项 */
    function show(itemId) {
      var item = items.find(function (x) { return x.id === itemId; });
      if (!item) return;

      current = itemId;
      Object.keys(buttons).forEach(function (k) {
        buttons[k].classList.toggle('active', k === itemId);
      });

      content.innerHTML = '';
      var cfg = item.panel || {};

      // 这一项自己可能还有子标签（比如 view 的 quickLinks），原样交给渲染器
      var r = renderers[cfg.type];
      if (!r) {
        content.innerHTML = '<div class="hint err">未知类型：' + String(cfg.type || '(空)') + '</div>';
        return;
      }

      // ★ 2026-11-23：包一层 wrapper。
      //   原来直接把 content 传给子渲染器 —— 而 roundtable / modelchart 这类
      //   渲染器会往 body 上直接 append 多个平级元素（rt-top / rt-roster /
      //   rt-stream / rt-composer）。于是 content 的直接子元素有好几个，
      //   恰好命中 CSS 的 `.st-content > div { flex:1 }`（那条本意是给
      //   内容容器用的），导致顶栏和成员条各抢走 1/4 高度、被撑到上百像素。
      //
      //   加一层 wrapper 后：content 只有这一个子元素（正常占满），
      //   子渲染器的多元素结构在 wrapper 内部自己排布，互不干扰。
      var host = mk('div', 'st-host');
      content.appendChild(host);

      // 传给子渲染器的 meta：合并场景信息 + 该项配置 + 唯一 id
      var subMeta = Object.assign({}, meta, cfg, {
        id: (meta.id || 'stack') + '-' + item.id,
        title: item.title,
      });

      try {
        r(host, subMeta, null);
      } catch (e) {
        content.innerHTML = '<div class="hint err">渲染失败：' + String(e.message).replace(/</g, '&lt;') + '</div>';
      }
    }

    // ---------- 菜单按钮 ----------
    items.forEach(function (item) {
      var b = mk('button', 'st-item');
      b.title = item.title || item.id;

      var icon = mk('span', 'st-icon', item.icon || '•');
      var label = mk('span', 'st-label', item.title || item.id);
      b.appendChild(icon);
      b.appendChild(label);

      b.onclick = function () { show(item.id); };
      buttons[item.id] = b;
      nav.appendChild(b);
    });

    // ---------- 启动：显示第一项 ----------
    show(items[0].id);
  };
})();
