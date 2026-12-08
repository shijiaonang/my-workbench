/* ============================================================================
 * renderer-ops.js —— 工作台体检面板（快照 / 铁律 / 身份卡）
 *
 * 三块：
 *   📸 快照   —— 存一份、看列表、回滚（改坏了救命的）
 *   ⚖️ 铁律   —— 跑检查，看哪条不过
 *   🪪 身份卡 —— 看指纹，发现人设漂移
 *
 * 数据来源：/api/ops/*（server.mjs 里包了三个命令行脚本）
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[ops] 需要先加载 app.js');
    return;
  }

  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function fmtTime(iso) {
    if (!iso) return '?';
    try {
      var d = new Date(iso);
      return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return iso; }
  }

  renderers.ops = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;';

    var state = { loading: true, error: null, rules: null, persona: null, receipt: null, profile: null, snaps: [], tab: 'snap' };

    // ---------- 顶部 ----------
    var top = mk('div', 'ops-top');
    var tabs = mk('div', 'ops-tabs');
    var btnRefresh = mk('button', 'ops-btn', '刷新');

    [
      ['snap', '📸 快照'],
      ['rule', '⚖️ 铁律'],
      ['persona', '🪪 身份卡'],
      ['receipt', '📮 回执'],
      ['profile', '👤 画像'],
    ].forEach(function (t) {
      var b = mk('button', 'ops-tab' + (t[0] === 'snap' ? ' active' : ''));
      b.textContent = t[1];
      b.dataset.tab = t[0];
      b.onclick = function () { state.tab = t[0]; render(); };
      tabs.appendChild(b);
    });

    top.appendChild(tabs);
    top.appendChild(btnRefresh);

    var content = mk('div', 'ops-content');
    body.appendChild(top);
    body.appendChild(content);

    // ---------- 网络 ----------
    async function getJson(p) {
      var r = await fetch(p + (p.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
      return r.json();
    }
    async function postJson(p, body) {
      var r = await fetch(p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      return r.json();
    }

    async function loadAll() {
      state.loading = true;
      state.error = null;
      render();
      try {
        var [snaps, check] = await Promise.all([
          getJson('/api/ops/snapshots'),
          getJson('/api/ops/check'),
        ]);
        state.snaps = snaps.snapshots || [];
        state.rules = check.rules || null;
        state.persona = check.persona || null;
        state.receipt = check.receipt || null;
        state.profile = check.profile || null;
      } catch (e) {
        state.error = e.message;
      } finally {
        state.loading = false;
        render();
      }
    }

    // ---------- 渲染：快照 ----------
    function renderSnap() {
      var box = mk('div', 'ops-body');

      // 操作条
      var bar = mk('div', 'ops-bar');
      var btnSave = mk('button', 'ops-btn ops-btn-primary', '存一份快照');
      btnSave.onclick = async function () {
        btnSave.disabled = true;
        btnSave.textContent = '正在存…';
        try {
          await postJson('/api/ops/snapshot', { note: '手动' });
          await loadAll();
        } catch (e) { alert('保存失败：' + e.message); }
        btnSave.disabled = false;
        btnSave.textContent = '存一份快照';
      };
      bar.appendChild(btnSave);
      bar.appendChild(mk('span', 'ops-hint', '改动前先存一份，改坏了能回滚'));
      box.appendChild(bar);

      if (!state.snaps.length) {
        box.appendChild(mk('div', 'ops-empty', '还没有快照。点「存一份快照」开始。'));
        return box;
      }

      var list = mk('div', 'ops-list');
      state.snaps.forEach(function (s) {
        var row = mk('div', 'ops-row');
        var info = mk('div', 'ops-row-info');
        info.innerHTML =
          '<div class="ops-row-title">[' + s.index + '] ' + esc(s.name) + '</div>'
          + '<div class="ops-row-sub">' + fmtTime(s.at) + ' · ' + (s.files || '?') + ' 个文件 · '
          + (s.bytes ? (s.bytes / 1024).toFixed(0) + ' KB' : '?')
          + (s.note ? ' · ' + esc(s.note) : '') + '</div>';
        row.appendChild(info);

        var btn = mk('button', 'ops-btn ops-btn-warn', '回滚到这');
        btn.onclick = async function () {
          if (!confirm('确定回滚到「' + s.name + '」？\n\n当前状态会先自动存一份快照。')) return;
          btn.disabled = true;
          btn.textContent = '回滚中…';
          try {
            var r = await postJson('/api/ops/rollback', { index: s.index });
            if (!r.ok) throw new Error(r.error || '回滚失败');
            alert('已回滚。\n\n请按 Ctrl+Shift+R 刷新工作台。');
            await loadAll();
          } catch (e) {
            alert('回滚失败：' + e.message);
          }
          btn.disabled = false;
          btn.textContent = '回滚到这';
        };
        row.appendChild(btn);
        list.appendChild(row);
      });
      box.appendChild(list);
      return box;
    }

    // ---------- 渲染：铁律 ----------
    function renderRules() {
      var box = mk('div', 'ops-body');
      var r = state.rules;

      if (!r) {
        box.appendChild(mk('div', 'ops-empty', '没有铁律检查结果'));
        return box;
      }
      if (r.error) {
        box.appendChild(mk('div', 'ops-empty ops-err', '检查失败：' + r.error));
        return box;
      }

      var sum = mk('div', 'ops-sum');
      var okAll = r.ok;
      sum.className = 'ops-sum ' + (okAll ? 'ops-sum-ok' : 'ops-sum-bad');
      sum.textContent = okAll
        ? '✅ 全部通过（' + r.total + ' 项）'
        : '⚠️ ' + r.errors + ' 错误 / ' + r.warnings + ' 警告（共 ' + r.total + ' 项）';
      box.appendChild(sum);

      var list = mk('div', 'ops-list');
      (r.results || []).forEach(function (x) {
        var row = mk('div', 'ops-row ops-row-tight');
        var mark = x.ok ? '✓' : (x.level === 'error' ? '✗' : '!');
        var cls = x.ok ? 'ops-ok' : (x.level === 'error' ? 'ops-bad' : 'ops-warn');
        row.innerHTML =
          '<span class="ops-mark ' + cls + '">' + mark + '</span>'
          + '<span class="ops-scene">' + esc(x.scene) + '</span>'
          + '<span class="ops-rule">' + esc(x.rule) + '</span>'
          + '<span class="ops-detail">' + esc(x.detail) + '</span>';
        list.appendChild(row);
      });
      box.appendChild(list);
      return box;
    }

    // ---------- 渲染：身份卡 ----------
    function renderPersona() {
      var box = mk('div', 'ops-body');
      var p = state.persona;

      if (!p) {
        box.appendChild(mk('div', 'ops-empty', '没有身份卡检查结果'));
        return box;
      }
      if (p.error) {
        box.appendChild(mk('div', 'ops-empty ops-err', '检查失败：' + p.error));
        return box;
      }

      var sum = mk('div', 'ops-sum ' + (p.ok ? 'ops-sum-ok' : 'ops-sum-bad'));
      sum.textContent = p.ok
        ? '✅ ' + p.total + ' 张身份卡全部稳定'
        : '⚠️ ' + p.drifted + ' 张发生漂移（共 ' + p.total + ' 张）';
      box.appendChild(sum);

      if (!p.ok) {
        var btnAccept = mk('button', 'ops-btn ops-btn-primary', '确认改动，存为新基线');
        btnAccept.style.margin = '0 12px 12px';
        btnAccept.onclick = async function () {
          if (!confirm('把当前所有身份卡状态存为新基线？\n\n之后再有改动才会报警。')) return;
          btnAccept.disabled = true;
          try {
            await postJson('/api/ops/accept-persona');
            await loadAll();
          } catch (e) { alert('失败：' + e.message); }
          btnAccept.disabled = false;
        };
        box.appendChild(btnAccept);
      }

      var list = mk('div', 'ops-list');
      (p.rows || []).forEach(function (x) {
        var row = mk('div', 'ops-row ops-row-tight');
        var mark = x.status === 'same' ? '✓' : (x.status === 'new' ? '+' : '!');
        var cls = x.status === 'same' ? 'ops-ok' : (x.status === 'new' ? 'ops-warn' : 'ops-bad');
        row.innerHTML =
          '<span class="ops-mark ' + cls + '">' + mark + '</span>'
          + '<span class="ops-scene">' + esc(x.scene) + '</span>'
          + '<span class="ops-hash">' + esc(x.hash) + '</span>'
          + '<span class="ops-detail">' + esc(x.chars) + ' 字 · ' + esc(x.detail) + '</span>';
        list.appendChild(row);
      });
      box.appendChild(list);
      return box;
    }

    // ---------- 渲染：回执哨兵 ----------
    function renderReceipt() {
      var box = mk('div', 'ops-body');
      var r = state.receipt;

      if (!r) { box.appendChild(mk('div', 'ops-empty', '没有回执检查结果')); return box; }
      if (r.error) { box.appendChild(mk('div', 'ops-empty ops-err', '检查失败：' + r.error)); return box; }

      var sum = mk('div', 'ops-sum ' + (r.ok ? 'ops-sum-ok' : 'ops-sum-bad'));
      sum.textContent = r.ok
        ? '✅ 所有派单都有回执（' + r.dispatchCount + ' 派单 / ' + r.receiptCount + ' 回执）'
        : '⚠️ ' + r.pendingCount + ' 条派单未回执（看板 ' + r.dispatchCount + ' 派单 / ' + r.receiptCount + ' 回执）';
      box.appendChild(sum);

      if (r.pending && r.pending.length) {
        var list = mk('div', 'ops-list');
        r.pending.forEach(function (p) {
          var row = mk('div', 'ops-row');
          var mark = p.level === '严重' ? '🔴' : (p.level === '提醒' ? '🟡' : '⚪');
          var info = mk('div', 'ops-row-info');
          info.innerHTML =
            '<div class="ops-row-title">' + mark + ' ' + esc(p.from) + ' → ' + esc(p.to)
            + '　<span class="ops-warn">' + esc(p.ageHours) + ' 小时未回执</span></div>'
            + '<div class="ops-row-sub">' + esc(p.text.slice(0, 90)) + '</div>';
          row.appendChild(info);
          list.appendChild(row);
        });
        box.appendChild(list);
        box.appendChild(mk('div', 'ops-hint', '补一条回执即可销账：node 04-运行时/发消息.mjs --kind 回执 …'));
      } else {
        box.appendChild(mk('div', 'ops-empty', '没有挂着的事 👍'));
      }

      if (r.todoUnclosed) {
        var t = mk('div', 'ops-sum ops-sum-bad');
        t.style.marginTop = '10px';
        t.textContent = '待办板还有 ' + r.todoUnclosed + ' 条未销账';
        box.appendChild(t);
        var tl = mk('div', 'ops-list');
        (r.todoItems || []).slice(0, 5).forEach(function (x) {
          var row = mk('div', 'ops-row ops-row-tight');
          row.appendChild(mk('span', 'ops-detail', x.slice(0, 100)));
          tl.appendChild(row);
        });
        box.appendChild(tl);
      }

      return box;
    }

    // ---------- 渲染：画像参考 ----------
    function renderProfile() {
      var box = mk('div', 'ops-body');
      var p = state.profile;

      if (!p) { box.appendChild(mk('div', 'ops-empty', '没有画像数据')); return box; }
      if (p.error) { box.appendChild(mk('div', 'ops-empty ops-err', '读取失败：' + p.error)); return box; }

      var sum = mk('div', 'ops-sum ops-sum-ok');
      sum.textContent = '👤 ' + (p.total || 0) + ' 个场景写过画像参考（主画像：01-共享层/所有者画像.md）';
      box.appendChild(sum);

      var scenes = p.scenes || {};
      var names = Object.keys(scenes);
      if (!names.length) {
        box.appendChild(mk('div', 'ops-empty', '还没有任何画像参考'));
        return box;
      }

      var list = mk('div', 'ops-list');
      names.forEach(function (s) {
        var head = mk('div', 'ops-scene-head', '【' + s + '】');
        list.appendChild(head);
        (scenes[s] || []).forEach(function (it) {
          var row = mk('div', 'ops-row ops-row-tight');
          row.innerHTML =
            '<span class="ops-hash">' + esc(it.date) + '</span>'
            + '<span class="ops-detail" style="white-space:normal">' + esc(it.text) + '</span>';
          list.appendChild(row);
        });
      });
      box.appendChild(list);

      // 追加表单
      var form = mk('div', 'ops-bar');
      form.style.borderTop = '1px solid var(--border)';
      form.style.marginTop = '10px';
      form.style.paddingTop = '10px';
      var sceneIn = mk('input', 'ops-input');
      sceneIn.placeholder = '场景 id';
      sceneIn.style.width = '90px';
      var textIn = mk('input', 'ops-input');
      textIn.placeholder = '我对主人的新观察（一句话）';
      textIn.style.flex = '1';
      var btnAdd = mk('button', 'ops-btn ops-btn-primary', '追加');
      btnAdd.onclick = async function () {
        var sc = String(sceneIn.value || '').trim();
        var tx = String(textIn.value || '').trim();
        if (!sc || !tx) { alert('场景 id 和内容都要填'); return; }
        btnAdd.disabled = true;
        try {
          var r2 = await postJson('/api/ops/profile-add', { scene: sc, text: tx });
          if (!r2.ok) throw new Error(r2.error || '失败');
          textIn.value = '';
          await loadAll();
        } catch (e) { alert('追加失败：' + e.message); }
        btnAdd.disabled = false;
      };
      form.appendChild(sceneIn);
      form.appendChild(textIn);
      form.appendChild(btnAdd);
      box.appendChild(form);

      return box;
    }

    // ---------- 主渲染 ----------
    function render() {
      // tab 高亮
      content.parentNode.querySelectorAll('.ops-tab').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tab === state.tab);
      });

      content.innerHTML = '';

      if (state.loading) {
        content.appendChild(mk('div', 'ops-empty', '检查中…'));
        return;
      }
      if (state.error) {
        content.appendChild(mk('div', 'ops-empty ops-err', '加载失败：' + state.error));
        return;
      }

      if (state.tab === 'snap') content.appendChild(renderSnap());
      else if (state.tab === 'rule') content.appendChild(renderRules());
      else if (state.tab === 'persona') content.appendChild(renderPersona());
      else if (state.tab === 'receipt') content.appendChild(renderReceipt());
      else content.appendChild(renderProfile());
    }

    btnRefresh.onclick = loadAll;
    loadAll();
  };
})();
