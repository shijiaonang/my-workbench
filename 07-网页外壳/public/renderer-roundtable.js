/* ============================================================================
 * renderer-roundtable.js —— 圆桌讨论面板（赛几建模专家团）
 *
 * 特点：
 *   · 成员固定（服务端 RT_MEMBERS），不用每次选
 *   · 讨论记录存场景私有目录，绑定后进来就是上次的对话
 *   · 聊天气泡 + 头像，成员之间会 @ 反驳（提示词已要求）
 *   · 一轮一轮推：点「下一轮」让 6 位依次发言，能看到谁在说、谁还没说
 *
 * 依赖 app.js 的 renderers / el / api 等全局
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[roundtable] 需要先加载 app.js');
    return;
  }

  var $ = function (sel, root) { return (root || document).querySelector(sel); };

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

  function timeOf(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  /** @某人 高亮 */
  function linkify(text) {
    var safe = esc(text);
    return safe.replace(/@([\u4e00-\u9fa5A-Za-z0-9_]+)/g, '<span class="rt-at">@$1</span>');
  }

  renderers.roundtable = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;';

    // ---------- 状态 ----------
    var state = {
      discussion: null,
      members: [],
      loading: true,
      speaking: null,      // 正在发言的成员 id
      pending: [],         // 本轮还没说的成员
      error: null,
      busy: false,
    };

    // ---------- 顶栏 ----------
    var top = mk('div', 'rt-top');
    var topicBox = mk('div', 'rt-topic');
    var topicText = mk('span', 'rt-topic-text', '加载中…');
    var roundBadge = mk('span', 'rt-round', '');
    topicBox.appendChild(roundBadge);
    topicBox.appendChild(topicText);

    var btns = mk('div', 'rt-btns');
    var btnNext = mk('button', 'rt-btn rt-btn-primary', '开始讨论');
    btnNext.title = '主持人开场 → 5 位专家发言 → 主持人总结';
    var btnNew = mk('button', 'rt-btn', '新讨论');
    btnNew.title = '换一个新议题';
    var btnSwitch = mk('button', 'rt-btn', '切换');
    btnSwitch.title = '切换历史讨论';
    btns.appendChild(btnNext);
    btns.appendChild(btnNew);
    btns.appendChild(btnSwitch);

    top.appendChild(topicBox);
    top.appendChild(btns);

    // ---------- 成员状态条（谁在说、谁还没说）----------
    var roster = mk('div', 'rt-roster');

    // ---------- 消息区 ----------
    var stream = mk('div', 'rt-stream');

    // ---------- 输入区 ----------
    var composer = mk('div', 'rt-composer');
    var input = mk('textarea', 'rt-input');
    input.placeholder = '插话（会进入下一轮上下文），Enter 发送，Shift+Enter 换行';
    input.rows = 2;
    var btnSend = mk('button', 'rt-btn rt-btn-send', '发送');
    composer.appendChild(input);
    composer.appendChild(btnSend);

    body.appendChild(top);
    body.appendChild(roster);
    body.appendChild(stream);
    body.appendChild(composer);

    // ---------- 渲染 ----------
    function renderRoster() {
      roster.innerHTML = '';
      if (!state.members.length) return;

      var speaking = state.speaking;
      var pendingSet = {};
      (state.pending || []).forEach(function (id) { pendingSet[id] = true; });

      state.members.forEach(function (m) {
        var chip = mk('span', 'rt-chip');
        if (speaking === m.id) chip.classList.add('speaking');
        else if (pendingSet[m.id]) chip.classList.add('pending');
        else chip.classList.add('done');

        var av = mk('span', 'rt-chip-av', m.avatar || '🧑');
        var nm = mk('span', 'rt-chip-name', m.name);
        chip.appendChild(av);
        chip.appendChild(nm);

        if (speaking === m.id) {
          var dots = mk('span', 'rt-chip-dots');
          dots.innerHTML = '<i></i><i></i><i></i>';
          chip.appendChild(dots);
        }
        chip.title = m.name + ' · ' + m.role + ' · ' + m.model;
        roster.appendChild(chip);
      });
    }

    function renderStream() {
      stream.innerHTML = '';
      var d = state.discussion;

      if (state.loading) {
        stream.appendChild(mk('div', 'rt-empty', '加载讨论记录…'));
        return;
      }
      if (state.error) {
        stream.appendChild(mk('div', 'rt-empty rt-err', state.error));
        return;
      }
      if (!d) {
        var tip = mk('div', 'rt-empty');
        tip.innerHTML = '还没有讨论。<br>点右上「新讨论」开始一个议题。';
        stream.appendChild(tip);
        return;
      }

      var msgs = d.messages || [];
      if (msgs.length === 0) {
        var t2 = mk('div', 'rt-empty');
        t2.innerHTML = '议题：<b>' + esc(d.topic) + '</b><br>点「下一轮」让 6 位成员依次发言。';
        stream.appendChild(t2);
        return;
      }

      var lastRound = null;
      msgs.forEach(function (m) {
        if (m.role === 'system') {
          var sep = mk('div', 'rt-sys');
          sep.textContent = m.text;
          stream.appendChild(sep);
          return;
        }

        var isUser = m.role === 'user';
        var row = mk('div', 'rt-row' + (isUser ? ' rt-row-user' : ''));

        var av = mk('div', 'rt-av', isUser ? '🙋' : (m.avatar || '🧑'));
        row.appendChild(av);

        var bubbleWrap = mk('div', 'rt-bubble-wrap');
        var head = mk('div', 'rt-head');
        var nm = mk('span', 'rt-name', isUser ? '我' : (m.name || ''));
        head.appendChild(nm);
        if (!isUser && m.roleName) {
          head.appendChild(mk('span', 'rt-role', m.roleName));
        }
        head.appendChild(mk('span', 'rt-time', timeOf(m.at)));
        bubbleWrap.appendChild(head);

        var bubble = mk('div', 'rt-bubble');
        bubble.innerHTML = linkify(m.text);
        bubbleWrap.appendChild(bubble);

        row.appendChild(bubbleWrap);
        stream.appendChild(row);
      });

      // 正在发言的占位
      if (state.speaking) {
        var who = state.members.find(function (x) { return x.id === state.speaking; });
        if (who) {
          var ph = mk('div', 'rt-row');
          var phAv = mk('div', 'rt-av', who.avatar || '🧑');
          var phWrap = mk('div', 'rt-bubble-wrap');
          var phHead = mk('div', 'rt-head');
          phHead.appendChild(mk('span', 'rt-name', who.name));
          phHead.appendChild(mk('span', 'rt-role', who.role));
          phWrap.appendChild(phHead);
          var phB = mk('div', 'rt-bubble rt-typing');
          phB.innerHTML = '<i></i><i></i><i></i>';
          phWrap.appendChild(phB);
          ph.appendChild(phAv);
          ph.appendChild(phWrap);
          stream.appendChild(ph);
        }
      }

      scrollBottom();
    }

    function scrollBottom() {
      requestAnimationFrame(function () { stream.scrollTop = stream.scrollHeight; });
    }

    function renderAll() {
      var d = state.discussion;
      if (d) {
        topicText.textContent = d.topic || '（无议题）';
        roundBadge.textContent = d.round ? '第 ' + d.round + ' 轮' : '未开始';
      } else {
        topicText.textContent = '还没有讨论';
        roundBadge.textContent = '';
      }
      renderRoster();
      renderStream();
      btnNext.disabled = state.busy || !state.discussion;
      btnNew.disabled = state.busy;
      btnSwitch.disabled = state.busy;
      btnSend.disabled = state.busy || !state.discussion;

      // 按钮文案随阶段变
      var d = state.discussion;
      var hasRound = d && (d.round || 0) > 0;
      btnNext.textContent = state.busy
        ? (state.statusText || '进行中…')
        : (hasRound ? '继续开会' : '开始开会');
    }

    // ---------- 网络 ----------
    function post(p, bodyObj) {
      return fetch(p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bodyObj || {}),
      }).then(function (r) { return r.json(); });
    }

    async function loadLatest() {
      state.loading = true;
      state.error = null;
      renderAll();
      try {
        var r = await fetch('/api/roundtable/get', { cache: 'no-store' }).then(function (x) { return x.json(); });
        if (!r.ok) throw new Error(r.error || '读取失败');
        state.discussion = r.discussion;
        state.members = r.members || [];
      } catch (e) {
        state.error = '读取讨论失败：' + e.message;
      } finally {
        state.loading = false;
        renderAll();
      }
    }

    // ---------- 会议流程（全自动） ----------
    //
    // 一场会议自动跑到结束，不需要用户点「继续」：
    //   ① 主持人开场（open）
    //   ② 5 位专家依次发言（speak）
    //   ③ 主持人总结 + 自判是否达成共识（summarize，返回 consensus 信号）
    //   ④ consensus === false → 回到 ②，再吵一轮
    //      consensus === true  → 主持人出结论（conclude），会议结束
    //   ⑤ 硬上限 3 轮：第 3 轮无论是否达成共识都强制收尾
    //
    // 为什么要硬上限：模型之间可能永远「各有道理」，
    // 不设上限会无限跑下去烧 token。

    var MAX_ROUNDS = 3;

    function hostMember() {
      return state.members.find(function (m) { return m.isHost; }) || state.members[0];
    }
    function expertMembers() {
      return state.members.filter(function (m) { return !m.isHost; });
    }

    /** 让某位成员说一句，返回 { ok, consensus } */
    async function makeSpeak(discussionId, member, mode) {
      state.speaking = member.id;
      renderAll();
      var r = await post('/api/roundtable/speak', {
        id: discussionId,
        memberId: member.id,
        mode: mode || 'speak',
      });
      if (r.ok) {
        state.discussion = r.discussion;
        return { ok: true, consensus: r.consensus };
      }
      return { ok: false, error: r.error || '未知错误' };
    }

    /** 跑一轮，返回 { consensus } 或 { error } */
    async function runOneRound(roundNo) {
      var d = state.discussion;
      var host = hostMember();
      var experts = expertMembers();

      var nr = await post('/api/roundtable/nextround', { id: d.id });
      if (nr.ok) state.discussion = nr.discussion;

      // ① 主持人开场（只在第 1 轮开场，后续轮直接续）
      if (roundNo === 1) {
        var r0 = await makeSpeak(d.id, host, 'open');
        if (!r0.ok) return { error: host.name + ' 开场失败：' + r0.error };
      } else {
        // 后续轮：主持人简短宣布「继续第 N 轮」
        state.speaking = host.id;
        renderAll();
        await new Promise(function (r) { setTimeout(r, 100); });
      }

      // ② 专家依次发言
      state.pending = experts.map(function (m) { return m.id; });
      for (var i = 0; i < experts.length; i++) {
        var m = experts[i];
        state.pending = experts.slice(i + 1).map(function (x) { return x.id; });
        var r = await makeSpeak(d.id, m, 'speak');
        if (!r.ok) return { error: m.name + ' 发言失败：' + r.error };
      }

      // ③ 主持人总结 + 自判共识
      state.pending = [];
      state.speaking = host.id;
      renderAll();
      var r9 = await makeSpeak(d.id, host, 'summarize');
      if (!r9.ok) return { error: host.name + ' 总结失败：' + r9.error };

      return { consensus: r9.consensus === true, summary: state.discussion };
    }

    /** 完整会议：自动跑到共识或上限 */
    async function runMeeting() {
      if (!state.discussion || state.busy) return;

      state.busy = true;
      state.error = null;
      renderAll();

      try {
        var d = state.discussion;
        var startRound = d.round || 0;

        for (var n = 1; n <= MAX_ROUNDS; n++) {
          var roundNo = startRound + n;
          state.statusText = '第 ' + roundNo + ' 轮进行中…';
          renderAll();

          var res = await runOneRound(roundNo);
          if (res.error) {
            state.error = res.error;
            return;
          }

          if (res.consensus) {
            state.statusText = '第 ' + roundNo + ' 轮达成共识，出结论…';
            renderAll();
            break;
          }

          if (n < MAX_ROUNDS) {
            state.statusText = '第 ' + roundNo + ' 轮有分歧，进入下一轮…';
            renderAll();
            await new Promise(function (r) { setTimeout(r, 1200); });
          } else {
            state.statusText = '已达 ' + MAX_ROUNDS + ' 轮上限，强制收尾…';
            renderAll();
          }
        }

        // ④ 出结论
        state.statusText = '主持人正在出最终结论…';
        renderAll();
        var host = hostMember();
        var rc = await makeSpeak(d.id, host, 'conclude');
        if (!rc.ok) {
          state.error = host.name + ' 结论失败：' + rc.error;
        } else {
          // ⑤ 结论写进场景记忆 —— 数据建模的 AI 助手下次读记忆就能看到
          state.statusText = '结论已出，正在写入场景记忆…';
          renderAll();
          try {
            var memo = await post('/api/roundtable/memo', { id: d.id });
            if (memo.ok) {
              state.statusText = '';
              state.memoDone = true;
            } else {
              state.error = '结论已出，但写记忆失败：' + (memo.error || '未知');
            }
          } catch (e) {
            state.error = '结论已出，但写记忆失败：' + e.message;
          }
        }
      } catch (e) {
        state.error = '出错：' + e.message;
      } finally {
        state.speaking = null;
        state.pending = [];
        state.statusText = '';
        state.busy = false;
        renderAll();
      }
    }

    async function doSend() {
      var text = String(input.value || '').trim();
      if (!text || !state.discussion || state.busy) return;
      input.value = '';
      try {
        var r = await post('/api/roundtable/say', { id: state.discussion.id, text: text });
        if (r.ok) {
          state.discussion = r.discussion;
          renderAll();
        }
      } catch (e) { /* 忽略 */ }
    }

    // ---------- 自绘输入弹框 ----------
    // ⚠️ Electron 默认禁用 window.prompt()（调用直接返回 null，看起来像"点了没反应"）。
    //    这里做一套 DOM 弹框替代它，两个入口（新讨论 / 切换）都用这个。
    var modal = null;

    function closeModal() {
      if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
      modal = null;
    }

    function openModal(opts) {
      closeModal();
      var mask = mk('div', 'rt-mask');
      var box = mk('div', 'rt-modal');

      var title = mk('div', 'rt-modal-title', opts.title || '');
      box.appendChild(title);

      if (opts.hint) {
        box.appendChild(mk('div', 'rt-modal-hint', opts.hint));
      }

      var ta = mk('textarea', 'rt-modal-input');
      ta.rows = opts.rows || 3;
      ta.value = opts.value || '';
      ta.placeholder = opts.placeholder || '';
      box.appendChild(ta);

      var row = mk('div', 'rt-modal-row');
      var btnCancel = mk('button', 'rt-btn', '取消');
      var btnOk = mk('button', 'rt-btn rt-btn-primary', opts.okText || '确定');
      row.appendChild(btnCancel);
      row.appendChild(btnOk);
      box.appendChild(row);

      if (opts.list && opts.list.length) {
        var listBox = mk('div', 'rt-modal-list');
        opts.list.forEach(function (item, i) {
          var li = mk('button', 'rt-modal-item');
          li.textContent = (i + 1) + '. ' + item;
          li.onclick = function () {
            ta.value = String(i + 1);
            btnOk.click();
          };
          listBox.appendChild(li);
        });
        box.appendChild(listBox);
      }

      mask.appendChild(box);
      document.body.appendChild(mask);
      modal = mask;

      btnCancel.onclick = function () { closeModal(); };
      mask.onclick = function (e) { if (e.target === mask) closeModal(); };

      btnOk.onclick = function () {
        var v = String(ta.value || '').trim();
        closeModal();
        if (opts.onOk) opts.onOk(v);
      };

      ta.onkeydown = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
        if (e.key === 'Enter' && !e.shiftKey && !opts.rows) {
          e.preventDefault();
          btnOk.click();
        }
      };

      setTimeout(function () { ta.focus(); }, 20);
      return mask;
    }

    // ---------- 事件 ----------
    btnNext.onclick = function () { runMeeting(); };

    btnNew.onclick = function () {
      openModal({
        title: '新讨论',
        hint: '输入这次要讨论的议题',
        placeholder: '例如：赛几建模 v4 右支金额 E 尺度 0.66，距达标 0.8 还差，下一步怎么做？',
        value: '',
        rows: 4,
        okText: '开始',
        onOk: async function (t) {
          if (!t) return;
          state.busy = true; renderAll();
          try {
            var r = await post('/api/roundtable/new', { topic: t });
            if (r.ok) {
              state.discussion = r.discussion;
              state.members = r.members || state.members;
              state.error = null;
            } else {
              state.error = r.error || '创建失败';
            }
          } catch (e) {
            state.error = '创建失败：' + e.message;
          } finally {
            state.busy = false; renderAll();
          }
        },
      });
    };

    btnSwitch.onclick = async function () {
      try {
        var r = await fetch('/api/roundtable/list', { cache: 'no-store' }).then(function (x) { return x.json(); });
        if (!r.ok) { alert(r.error || '读取失败'); return; }
        if (!r.discussions || !r.discussions.length) {
          alert('还没有历史讨论，先点「新讨论」开始一个。');
          return;
        }
        var labels = r.discussions.map(function (d) {
          return (d.topic || '(无议题)') + '  [' + (d.count || 0) + ' 条]';
        });
        openModal({
          title: '切换讨论',
          hint: '点下面任一条直接进入，或输入编号',
          list: labels,
          rows: 1,
          placeholder: '输入编号，例如 1',
          value: '1',
          okText: '切换',
          onOk: async function (pick) {
            var idx = parseInt(pick, 10) - 1;
            var target = r.discussions[idx];
            if (!target) { alert('没有这个编号'); return; }
            state.loading = true; renderAll();
            try {
              var g = await fetch('/api/roundtable/get?id=' + encodeURIComponent(target.id), { cache: 'no-store' })
                .then(function (x) { return x.json(); });
              state.discussion = g.discussion;
              state.members = g.members || state.members;
              state.error = null;
            } catch (e) {
              state.error = e.message;
            } finally {
              state.loading = false; renderAll();
            }
          },
        });
      } catch (e) {
        alert('读取讨论列表失败：' + e.message);
      }
    };

    btnSend.onclick = function () { doSend(); };

    input.onkeydown = function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        doSend();
      }
    };

    // ---------- 启动 ----------
    loadLatest();
  };
})();
