/* 我的工作台 · 面板状态灯
 *
 * 每个面板左上角一个小圆点，四种颜色：
 *   灰  idle    还没开始 / 没有内容
 *   黄  busy    正在加载、扫描、请求
 *   绿  ok      正常加载完成
 *   红  error   出错了（鼠标停上去看具体原因）
 *
 * 实现思路：不改任何渲染器。
 *   各渲染器渲染完都会往 panel-body 里写内容，出错写 `.hint.err`，
 *   加载中写「读取中… / 加载中… / 查询中… / 正在扫描」这类字。
 *   所以这里用 MutationObserver 盯着 #scenario-root，实时推导每张卡的状态。
 *
 * 想手动指定某个面板的状态（比如「有新内容」），随时可以：
 *   window.__panelLamp.set('panel-id', 'ok', '自定义说明')
 * 卸载：删掉 index.html 里那一行 <script src="/panellight.js"> 即可。
 */

(function () {
  'use strict';

  var ROOT_SEL = '#scenario-root';

  // 文字里出现这些 = 正在忙
  var BUSY_RE = /读取中|加载中|查询中|载入中|正在扫描|正在读取|请稍候|处理中|连接中|探测中/;

  // 只有「明确的失败提示」才判红 —— 误报比不报更烦人。
  // 注意：不能匹配「可用 / 无法删除 / 不安全」这类正常文案里的字，所以这里要求
  // 是完整的失败句式（带冒号或在句首），而不是光秃秃的两个字。
  var ERR_PATTERNS = [
    /^(读取|加载|查询|保存|打开|渲染|解析|转换|连接)?失败[：:]/,
    /^(读取|加载|查询|保存|打开|渲染|解析|转换|连接)失败$/,
    /^出错[：:]/,
    /^连不上/,
    /^未知面板类型/,
    /^渲染失败/,
    /^HTTP \d{3}/,
    /无法连接|连不上后端|禁止访问/,
  ];

  var lastState = {};   // panelId -> { state, msg, node }
  var lastIds = '';     // 上一次看到的 panelId 串，用来判断「是否切了场景」

  function panelState(panel) {
    var body = panel.querySelector('.panel-body');
    if (!body) return { state: 'idle', msg: '还没有内容' };

    // 1) 明确标了 err 的提示 = 红
    var errEl = body.querySelector('.hint.err');
    if (errEl) {
      return { state: 'error', msg: clean(errEl.textContent) || '出错了' };
    }

    // 2) 任何 .hint（未标 err）且有加载字样 = 黄
    var hints = body.querySelectorAll('.hint');
    for (var i = 0; i < hints.length; i++) {
      var t = (hints[i].textContent || '').trim();
      if (BUSY_RE.test(t)) return { state: 'busy', msg: clean(t) };
    }

    // 3) 嵌了网页的：还没加载完算忙，加载完算绿
    var frame = body.querySelector('iframe, webview');
    if (!frame) return decideByContent(body);

    var tag = frame.tagName.toLowerCase();

    // a) Electron <webview>：它有真实的内部状态，直接问最准
    if (tag === 'webview') {
      try {
        if (frame.isLoading && frame.isLoading()) return { state: 'busy', msg: '网页加载中' };
        if (frame.getURL && frame.getURL()) return { state: 'ok', msg: '网页已打开' };
        // src 还没起来
        if (frame.getAttribute('src')) return { state: 'busy', msg: '网页加载中' };
        return { state: 'idle', msg: '没有设置网址' };
      } catch (e) { /* 没挂载好，往下走 */ }
      if (frame.dataset.lampFailed === '1') return { state: 'error', msg: '网页加载失败' };
      return { state: 'busy', msg: '网页加载中' };
    }

    // b) 普通 iframe：同源可以直接读它的 document
    if (frame.dataset.lampLoaded !== '1') {
      var ok = false;
      try {
        var d = frame.contentDocument;
        if (d && d.readyState === 'complete' && d.body) ok = true;
      } catch (e) { /* 跨源，问不了 */ }
      // 跨源时靠 load 事件；实在等不到才按时间兜底（不至于永远黄着）
      if (!ok && frame.dataset.lampSeen && Date.now() - Number(frame.dataset.lampSeen) > 8000) ok = true;
      if (!ok && !frame.dataset.lampSeen) frame.dataset.lampSeen = String(Date.now());
      if (ok) frame.dataset.lampLoaded = '1';
    }
    if (frame.dataset.lampFailed === '1') return { state: 'error', msg: '网页加载失败' };
    return frame.dataset.lampLoaded === '1'
      ? { state: 'ok', msg: '网页已加载' }
      : { state: 'busy', msg: '网页加载中' };
  }

  /** 没有 iframe 的面板：靠内容判断 */
  function decideByContent(body) {

    // 4) 有内容 = 绿；空 = 灰
    var txt = (body.innerText || '').trim();
    if (!txt) return { state: 'idle', msg: '没有内容' };

    // 5) 只有内容很短、且整段就是一句失败提示时，才判红。
    //    长内容（比如磁盘列表）里难免出现「失败」二字，不能因此误报。
    if (txt.length < 160) {
      for (var k = 0; k < ERR_PATTERNS.length; k++) {
        if (ERR_PATTERNS[k].test(txt)) {
          return { state: 'error', msg: clean(txt) };
        }
      }
    }

    return { state: 'ok', msg: '正常' };
  }

  function clean(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function paint(panel) {
    var lamp = panel.querySelector('.panel-lamp');
    if (!lamp) return;

    var r = panelState(panel);
    var id = panel.dataset.panelId || '?';
    var prev = lastState[id];

    // 状态没变就不动 DOM，省性能（但要确认还是同一个 DOM 节点）
    if (prev && prev.node === panel && prev.state === r.state && prev.msg === r.msg) return;
    lastState[id] = { state: r.state, msg: r.msg, node: panel };

    lamp.dataset.state = r.state;
    lamp.title = ({
      idle: '状态：等待加载',
      busy: '状态：加载中',
      ok: '状态：正常',
      error: '状态：出错',
    })[r.state] + (r.msg ? '\n' + r.msg : '');
  }

  function scan() {
    var root = document.querySelector(ROOT_SEL);
    if (!root) return;
    var panels = root.querySelectorAll('.panel');

    // ★ 关键：切场景会整片重建 DOM，同一 panelId 是「全新的」面板，
    //   但 lastState 里还留着上一次的结论 —— 那样新面板会被当成「没变化」而不刷新。
    //   所以每轮都把「当前真实存在的面板」记下来，清掉已经不存在、或已经被换掉的旧记录。
    var alive = {};
    for (var i = 0; i < panels.length; i++) {
      var pid = panels[i].dataset.panelId;
      if (!pid) continue;
      alive[pid] = panels[i];
    }

    Object.keys(lastState).forEach(function (id) {
      if (!alive[id]) {
        delete lastState[id];
        return;
      }
      // 同一个 id 但 DOM 节点已经换了（切场景往返）→ 也丢掉旧结论
      if (lastState[id].node && lastState[id].node !== alive[id]) {
        delete lastState[id];
      }
    });

    for (var j = 0; j < panels.length; j++) paint(panels[j]);
  }

  // 给 iframe / webview 打上「加载完成」标记，灯才会从黄转绿
  function watchFrames() {
    var root = document.querySelector(ROOT_SEL);
    if (!root) return;
    var frames = root.querySelectorAll('iframe, webview');
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (f.dataset.lampWatched === '1') continue;
      f.dataset.lampWatched = '1';
      var done = function () {
        this.dataset.lampLoaded = '1';
        setTimeout(scan, 30);
      };
      f.addEventListener('load', done);
      // webview 的加载事件名不同
      if (f.tagName.toLowerCase() === 'webview') {
        f.addEventListener('dom-ready', done);
        f.addEventListener('did-finish-load', done);
        f.addEventListener('did-fail-load', function () {
          this.dataset.lampLoaded = '1';
          this.dataset.lampFailed = '1';
          setTimeout(scan, 30);
        });
      }
    }
  }

  var timer = null;
  var settleTimer = null;

  function scheduleScan() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      watchFrames();
      scan();
    }, 120);   // 合并连续突变，避免一秒扫几十次
  }

  /**
   * ★ 切场景后的关键时序问题：
   *   场景重建 → 面板是空的（灰）→ 各渲染器 async 去取数据 → 内容填进来。
   *   如果只在「重建那一刻」扫一次，灯就永远停在灰。
   *
   *   MutationObserver 理论上该被内容填充再触发一次，但渲染器有的是先清空、
   *   再一次性 innerHTML，突变间隔很短，容易被 120ms 的合并窗口吃掉。
   *   所以这里在切换后再补扫几轮，确保「内容已到位」的那一版一定能被看到。
   */
  function settleScan() {
    if (settleTimer) clearTimeout(settleTimer);
    var rounds = [150, 400, 900, 1800, 3500, 6000];
    rounds.forEach(function (ms) {
      setTimeout(function () { watchFrames(); scan(); }, ms);
    });
  }

  function start() {
    var root = document.querySelector(ROOT_SEL);
    if (!root) { setTimeout(start, 300); return; }

    var mo = new MutationObserver(function () {
      // 面板数量或 panelId 变了 = 切了场景 → 补几轮扫描
      var ids = [].map.call(root.querySelectorAll('.panel'), function (p) { return p.dataset.panelId; }).join('|');
      if (ids !== lastIds) {
        lastIds = ids;
        settleScan();
      }
      scheduleScan();
    });
    mo.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'src'],
    });

    // 兜底：有些面板靠定时器更新内容，突变可能漏，这里每 2 秒补扫一次
    setInterval(function () { watchFrames(); scan(); }, 2000);

    watchFrames();
    scan();
    settleScan();
  }

  // 对外：手动指定状态（渲染器或控制台都能调）
  window.__panelLamp = {
    set: function (panelId, state, msg) {
      var panel = document.querySelector('.panel[data-panel-id="' + panelId + '"]');
      if (!panel) return false;
      var lamp = panel.querySelector('.panel-lamp');
      if (!lamp) return false;
      lastState[panelId] = { state: state, msg: clean(msg) };
      lamp.dataset.state = state;
      lamp.title = '状态：' + state + (msg ? '\n' + msg : '');
      return true;
    },
    scan: scan,
    states: function () {
      var out = {};
      Object.keys(lastState).forEach(function (k) { out[k] = lastState[k].state; });
      return out;
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
