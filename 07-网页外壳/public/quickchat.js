/* ============================================================================
 * quickchat.js —— 顶栏「免费 AI 网页版」快捷入口 + 左侧抽屉
 *
 * 为什么做这个：
 *   日常有一堆「莫名其妙的小问题」（这个词啥意思、这首诗出自哪、帮我翻一句），
 *   用 DSH 里的大模型问，一次几百上千 token；而 DeepSeek / Kimi / 豆包 的网页版
 *   是免费的。把这些入口放到顶栏，点一下就能问，省 token。
 *
 * 为什么用 <webview> 而不是 <iframe>：
 *   chat.deepseek.com 的 CSP 里写死了 `frame-ancestors 'none'`，
 *   iframe 一定会被拦。Electron 的 <webview> 是独立渲染进程，
 *   **不受 CSP frame-ancestors 约束**，所以三家用同一套实现都能显示。
 *   （外壳 main.js 里已开 webviewTag: true）
 *
 * 形态：左侧滑出抽屉，宽 62%（可拖边缘改），右上角关闭。
 * 同一时间只开一个（切站点直接换 src，不叠加）。
 * ========================================================================== */
(function () {
  'use strict';

  // ---------- 站点清单 ----------
  // 想加新的就往这里加一行。key 用作 localStorage 记忆项。
  // logo 用各家**官网 favicon**（已下到 public/logos/，离线也能显示，不依赖外网 CDN）
  var SITES = [
    { key: 'deepseek', label: 'DeepSeek', title: 'DeepSeek 网页版（免费）', url: 'https://chat.deepseek.com', logo: '/logos/deepseek.svg' },
    { key: 'kimi',     label: 'Kimi',     title: 'Kimi 网页版（免费）',     url: 'https://kimi.moonshot.cn',  logo: '/logos/kimi.ico' },
    { key: 'doubao',   label: '豆包',     title: '豆包网页版（免费）',       url: 'https://www.doubao.com/chat/', logo: '/logos/doubao.png' },
  ];

  var LS_KEY = 'workbench.quickchat.site';

  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function canWebview() {
    return typeof window.shell !== 'undefined' || /Electron/i.test(navigator.userAgent);
  }

  // ---------- 抽屉 ----------
  var drawer = null;
  var webview = null;
  var titleEl = null;
  var current = null;

  function buildDrawer() {
    if (drawer) return;

    var mask = mk('div', 'qc-mask');
    var panel = mk('div', 'qc-drawer');

    // 顶栏
    var head = mk('div', 'qc-head');
    titleEl = mk('span', 'qc-title', '免费 AI');
    var btnBrowser = mk('button', 'qc-icon-btn', '🌐');
    btnBrowser.title = '在系统浏览器打开（登录态更稳）';
    var btnReload = mk('button', 'qc-icon-btn', '⟳');
    btnReload.title = '重新加载';
    var btnClose = mk('button', 'qc-icon-btn qc-close', '✕');
    btnClose.title = '关闭';

    head.appendChild(titleEl);
    head.appendChild(btnBrowser);
    head.appendChild(btnReload);
    head.appendChild(btnClose);

    // webview 区
    var stage = mk('div', 'qc-stage');

    // 站点切换条
    var tabs = mk('div', 'qc-tabs');
    SITES.forEach(function (s) {
      var b = mk('button', 'qc-tab');
      b.innerHTML = '<img class="qc-tab-icon" src="' + s.logo + '" alt="" draggable="false">' + s.label;
      b.dataset.key = s.key;
      b.title = s.title;
      b.onclick = function () { show(s.key); };
      tabs.appendChild(b);
    });

    // 拖拽调宽用的把手
    var grip = mk('div', 'qc-grip');

    panel.appendChild(head);
    panel.appendChild(tabs);
    panel.appendChild(stage);
    panel.appendChild(grip);
    mask.appendChild(panel);
    document.body.appendChild(mask);
    drawer = mask;

    // ---- 事件 ----
    btnClose.onclick = hide;
    mask.onclick = function (e) { if (e.target === mask) hide(); };

    btnBrowser.onclick = function () {
      if (!current) return;
      window.open(current.url, '_blank');
    };

    btnReload.onclick = function () {
      if (webview && webview.reload) {
        try { webview.reload(); } catch (e) { /* 忽略 */ }
      } else if (current) {
        renderWebview(current);
      }
    };

    // 拖边缘改宽度
    (function () {
      var dragging = false;
      grip.addEventListener('mousedown', function (e) {
        dragging = true;
        e.preventDefault();
        document.body.style.cursor = 'col-resize';
      });
      window.addEventListener('mousemove', function (e) {
        if (!dragging) return;
        var w = Math.max(360, Math.min(window.innerWidth - 80, e.clientX));
        panel.style.width = w + 'px';
      });
      window.addEventListener('mouseup', function () {
        if (!dragging) return;
        dragging = false;
        document.body.style.cursor = '';
      });
    })();

    // ESC 关闭
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && drawer && drawer.classList.contains('open')) hide();
    });
  }

  /** 挂/换 webview */
  function renderWebview(site) {
    var stage = drawer.querySelector('.qc-stage');
    stage.innerHTML = '';

    if (!canWebview()) {
      var tip = mk('div', 'qc-fallback');
      tip.innerHTML = '当前环境不支持内嵌浏览器。<br><br>'
        + '<a href="' + site.url + '" target="_blank" rel="noopener">点这里在新标签页打开 ' + site.label + '</a>';
      stage.appendChild(tip);
      return;
    }

    var wv = document.createElement('webview');
    wv.setAttribute('src', site.url);
    wv.setAttribute('partition', 'persist:quickchat-' + site.key); // 每个站点独立登录态，且持久
    wv.setAttribute('allowpopups', '');
    wv.className = 'qc-webview';

    // 加载失败兜底（跟 embed 面板一个思路：不能只给一片白）
    var fail = mk('div', 'qc-fail');
    fail.innerHTML = '<div class="qc-fail-msg">加载失败：' + site.label + '</div>'
      + '<div class="qc-fail-sub">可能被站点拦 / 网络不通 / 需要重新登录</div>';

    var btnRetry = mk('button', 'qc-btn', '重试');
    btnRetry.onclick = function () { renderWebview(site); };
    var btnOpen = mk('button', 'qc-btn', '用浏览器打开');
    btnOpen.onclick = function () { window.open(site.url, '_blank'); };

    fail.appendChild(btnRetry);
    fail.appendChild(btnOpen);
    fail.style.display = 'none';

    wv.addEventListener('did-fail-load', function (e) {
      // -3 是 ABORTED（切换页面时正常中断），不算失败
      if (e.errorCode === -3) return;
      fail.style.display = 'flex';
    });
    wv.addEventListener('did-finish-load', function () {
      fail.style.display = 'none';
    });

    stage.appendChild(wv);
    stage.appendChild(fail);
    webview = wv;
  }

  // ---------- 显示 / 隐藏 ----------
  function show(key) {
    buildDrawer();

    var site = SITES.find(function (s) { return s.key === key; }) || SITES[0];
    current = site;

    // 高亮当前 tab
    drawer.querySelectorAll('.qc-tab').forEach(function (b) {
      b.classList.toggle('active', b.dataset.key === site.key);
    });

    titleEl.textContent = site.title;

    // 换站点才重建 webview（同站点再点一次不重载，省得丢登录态）
    if (!webview || webview.getAttribute('src') !== site.url) {
      renderWebview(site);
    }

    drawer.classList.add('open');
    try { localStorage.setItem(LS_KEY, site.key); } catch (e) { /* 忽略 */ }
  }

  function hide() {
    if (!drawer) return;
    drawer.classList.remove('open');
  }

  // ---------- 标题旁按钮 ----------
  //
  // 位置：第 1 行「李李的工作台」右边的空白处（参照博主那张图的排布）。
  // 为什么放这里而不是第 2 行 navbar：
  //   navbar 里 #tabs 是 flex:1（占满中间）、#navbar-extra 是 margin-left:auto（顶最右），
  //   中间没有空位，塞进去一定被压成 0 宽看不见。
  //   而 #titlebar 里 #brand 右边紧跟着一个 #tb-spacer（纯弹性留白），
  //   把按钮插在 spacer **之前**，它就能紧贴标题显示、又不挤到右侧的系统状态。
  function mountButtons() {
    var brand = document.getElementById('brand');
    var spacer = document.getElementById('tb-spacer');
    if (!brand || !spacer || document.getElementById('qc-entry')) return;

    var wrap = mk('div', 'qc-entry');
    wrap.id = 'qc-entry';
    wrap.title = '免费 AI 网页版（不花 token）';

    SITES.forEach(function (s) {
      var b = mk('button', 'qc-entry-btn');
      var img = document.createElement('img');
      img.src = s.logo;
      img.alt = s.label;
      img.draggable = false;
      b.appendChild(img);
      b.title = s.title;
      b.onclick = function (e) {
        e.stopPropagation();
        show(s.key);
      };
      wrap.appendChild(b);
    });

    // 插在 #brand 之后、#tb-spacer 之前 —— 紧贴标题右侧
    brand.parentNode.insertBefore(wrap, spacer);
  }

  // 等 navbar 出来
  // ★ 2026-11-10：原来只在 DOMContentLoaded 挂一次，如果那时 #navbar-extra
  //   还没被 app.js 建好（或脚本加载顺序变化），按钮就永远不出现且无任何提示。
  //   现在：DOMContentLoaded 试一次，再补一次 setTimeout，最后用 MutationObserver 兜底。
  function tryMount(tag) {
    mountButtons();
    if (document.getElementById('qc-entry')) {
      console.log('[quickchat] 顶栏按钮已挂载（' + tag + '）');
      return true;
    }
    console.warn('[quickchat] 挂载失败（' + tag + '）：找不到 #brand / #tb-spacer');
    return false;
  }

  function boot() {
    if (tryMount('ready')) return;
    // 再等一帧（有些渲染是 rAF 之后才建 DOM）
    setTimeout(function () {
      if (tryMount('timeout')) return;
      // 最后兜底：观察 DOM，一出现 #navbar-extra 就挂
      try {
        var mo = new MutationObserver(function () {
          if (tryMount('observer')) mo.disconnect();
        });
        mo.observe(document.body, { childList: true, subtree: true });
        // 10 秒后放弃
        setTimeout(function () { mo.disconnect(); }, 10000);
      } catch (e) { /* 老浏览器没有 MutationObserver */ }
    }, 120);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // 暴露出来，方便控制台手动调用
  window.quickchat = { show: show, hide: hide, sites: SITES };
})();
