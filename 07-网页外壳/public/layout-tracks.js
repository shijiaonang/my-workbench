/* ============================================================================
 * layout-tracks.js —— 边框拖拽调大小（网格吸附）+ 面板折叠
 *
 * ★ 2026-11-05 重写说明（v1 的教训）
 *   v1 用「像素轨道」（grid-template-columns: 371px 471px ...）实现连续拖拽，
 *   结果很难用：面板写死 col/span，某列被拖窄后所有跨这列的面板一起变形，
 *   能压出 60px 宽的「面条」把文字挤成竖排。用户原话：「一点都不丝滑，乱七八糟」。
 *
 *   v2 改回**网格吸附**：
 *     · 网格永远等分（repeat(N, 1fr)），永远填满，不可能出现空洞或面条
 *     · 拖边框 → 松手时才改面板的 span（跨几列/跨几行），拖动过程中显示预览
 *     · 每个面板有最小 span = 1 格，天然不会被压没
 *   牺牲「像素级自由」，换来「怎么拖都不会乱」。
 *
 * 折叠：完全隐藏 + 其他面板紧凑补位（shelf packing），展开时精确还原。
 * ========================================================================== */

(function () {
  const KEY = (sceneId) => `workbench.layout2.${sceneId}`;
  const COLLAPSED_KEY = (sceneId) => `workbench.folded.${sceneId}`;

  // ★ 2026-11-12 修「改了 场景.json 但界面不变」的问题
  //
  //   现象：把面板的 col/row/w/h 改了，刷新页面却没变化 ——
  //        因为 localStorage 里存着旧拖拽记录（workbench.layout2.<场景>），
  //        下面的 applySavedSpans() 会用它覆盖 JSON 里的 w/h。
  //
  //   修法：给每个场景算一个「结构指纹」= 面板 id + col/row/w/h 的哈希。
  //        指纹变了说明 场景.json 改过了 ⇒ 丢掉旧的 span 记录，以 JSON 为准。
  //        指纹没变（只是用户拖过）⇒ 继续保留用户的拖拽结果。
  const SIG_KEY = (sceneId) => `workbench.layoutSig.${sceneId}`;

  /** 算结构指纹：面板 id + 位置尺寸 一起哈希 */
  function layoutSignature(sceneId, container) {
    const parts = [];
    for (const p of container.querySelectorAll('.panel')) {
      const g = p.style.gridColumn + '|' + p.style.gridRow;
      parts.push((p.dataset.panelId || '?') + ':' + g);
    }
    const raw = sceneId + '#' + parts.join(';');
    // 简单 FNV-1a，够用且不引依赖
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36);
  }

  /** 结构变了就废弃旧布局；返回 true 表示刚清过 */
  function reconcileSignature(sceneId, container) {
    const sig = layoutSignature(sceneId, container);
    let prev = null;
    try { prev = localStorage.getItem(SIG_KEY(sceneId)); } catch { /* 忽略 */ }

    // 先看有没有旧记录
    let hasStored = false;
    try { hasStored = localStorage.getItem(KEY(sceneId)) !== null; } catch { /* 忽略 */ }

    let cleared = false;

    if (prev !== null && prev !== sig) {
      // 结构变了 → 旧拖拽记录不再可信，全部作废
      cleared = true;
    } else if (prev === null && hasStored) {
      // ★ 首次启用指纹机制，但已经存在旧拖拽记录。
      //   和 app.js 里同一个坑：不清理的话旧数据会一直压住 场景.json。
      //   只清这一次，之后指纹就记下了。
      cleared = true;
    }

    if (cleared) {
      try {
        localStorage.removeItem(KEY(sceneId));
        localStorage.removeItem(COLLAPSED_KEY(sceneId));
      } catch { /* 忽略 */ }
      console.log(`[layout2] 「${sceneId}」已丢弃旧拖拽记录（以 场景.json 为准）`);
    }

    try { localStorage.setItem(SIG_KEY(sceneId), sig); } catch { /* 忽略 */ }
    return cleared;
  }

  const MIN_PX = 120;          // 一格的视觉最小宽度参考（只用于判断能不能再缩）

  const state = {
    sceneId: null,
    container: null,
    collapsed: new Set(),
    cols: 4,
  };

  // ---------- 持久化 ----------
  function loadLayout(sceneId) {
    try { return JSON.parse(localStorage.getItem(KEY(sceneId)) || '{}') || {}; }
    catch { return {}; }
  }
  function savePanel(sceneId, panelId, layout) {
    const all = loadLayout(sceneId);
    all[panelId] = layout;
    try { localStorage.setItem(KEY(sceneId), JSON.stringify(all)); } catch { /* ignore */ }
  }
  function clearLayout(sceneId, panelId) {
    const all = loadLayout(sceneId);
    if (panelId) delete all[panelId];
    try {
      if (panelId) localStorage.setItem(KEY(sceneId), JSON.stringify(all));
      else localStorage.removeItem(KEY(sceneId));
    } catch { /* ignore */ }
  }
  function loadCollapsed(sceneId) {
    try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY(sceneId)) || '[]')); }
    catch { return new Set(); }
  }
  function saveCollapsed(sceneId, set) {
    try { localStorage.setItem(COLLAPSED_KEY(sceneId), JSON.stringify([...set])); } catch { /* ignore */ }
  }

  // ---------- 几何 ----------
  function getPanelGrid(panel) {
    const gc = panel.style.gridColumn || '';
    const gr = panel.style.gridRow || '';
    const cw = gc.match(/span\s+(\d+)/);
    const ch = gr.match(/span\s+(\d+)/);
    const cs = gc.match(/^(\d+)\s*\//);
    const rs = gr.match(/^(\d+)\s*\//);
    return {
      col: cs ? Number(cs[1]) : 1,
      row: rs ? Number(rs[1]) : 1,
      w: cw ? Number(cw[1]) : 1,
      h: ch ? Number(ch[1]) : 1,
    };
  }

  function setPanelGrid(panel, g) {
    panel.style.gridColumn = `${g.col} / span ${g.w}`;
    panel.style.gridRow = `${g.row} / span ${g.h}`;
    panel.dataset.w = g.w;
    panel.dataset.h = g.h;
  }

  /** 场景里目前用到的最大行（用于限制纵向拖动） */
  function maxRow(container) {
    let m = 1;
    for (const p of container.querySelectorAll('.panel')) {
      if (p.classList.contains('collapsed')) continue;
      const g = getPanelGrid(p);
      m = Math.max(m, g.row + g.h - 1);
    }
    return m;
  }

  // ---------- 拖拽预览 ----------
  let ghost = null;
  function showGhost(container, g) {
    if (!ghost) {
      ghost = document.createElement('div');
      ghost.style.cssText = 'position:absolute;border:1.5px dashed var(--accent);'
        + 'background:color-mix(in srgb, var(--accent) 12%, transparent);'
        + 'border-radius:var(--radius);pointer-events:none;z-index:40;transition:all .06s;';
      container.appendChild(ghost);
    }
    const panels = [...container.querySelectorAll('.panel')];
    if (panels.length === 0) return;
    const first = panels[0].getBoundingClientRect();
    const cr = container.getBoundingClientRect();
    const gap = 10, pad = 10;
    const cellW = (cr.width - pad * 2 - gap * (state.cols - 1)) / state.cols;
    // 行高：取单格面板的实际高度
    let cellH = 0;
    for (const p of panels) {
      const gg = getPanelGrid(p);
      if (gg.h === 1 && !p.classList.contains('collapsed')) {
        cellH = p.getBoundingClientRect().height;
        break;
      }
    }
    if (!cellH) {
      const anyP = panels.find((p) => !p.classList.contains('collapsed'));
      const gg = anyP ? getPanelGrid(anyP) : { h: 1 };
      cellH = (anyP ? anyP.getBoundingClientRect().height : 100) / Math.max(1, gg.h);
    }
    ghost.style.left = (pad + (g.col - 1) * (cellW + gap)) + 'px';
    ghost.style.top = (pad + (g.row - 1) * (cellH + gap)) + 'px';
    ghost.style.width = (g.w * cellW + (g.w - 1) * gap) + 'px';
    ghost.style.height = (g.h * cellH + (g.h - 1) * gap) + 'px';
    ghost.style.display = 'block';
  }
  function hideGhost() {
    if (ghost) ghost.style.display = 'none';
  }

  // ---------- 边框拖拽（网格吸附） ----------
  function makeEdge(panel, dir) {
    const e = document.createElement('div');
    e.className = `panel-edge ${dir}`;
    e.dataset.dir = dir;
    panel.appendChild(e);
    return e;
  }

  function attachEdge(edge, panel, container, sceneId) {
    edge.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const dir = edge.dataset.dir;
      const start = getPanelGrid(panel);
      const startX = ev.clientX;
      const startY = ev.clientY;

      // 单格像素尺寸（拖动多少算一格）
      const cr = container.getBoundingClientRect();
      const gap = 10, pad = 10;
      const cellW = (cr.width - pad * 2 - gap * (state.cols - 1)) / state.cols;

      // 行高：优先用单行面板；没有单行面板就用「总高 ÷ 最大行数」推算
      let cellH = 0;
      for (const p of container.querySelectorAll('.panel')) {
        const g = getPanelGrid(p);
        if (g.h === 1 && !p.classList.contains('collapsed')) {
          cellH = p.getBoundingClientRect().height; break;
        }
      }
      if (!cellH) {
        const mr = maxRow(container);
        const anyP = [...container.querySelectorAll('.panel')].find((p) => !p.classList.contains('collapsed'));
        if (anyP && mr > 0) {
          const rough = anyP.getBoundingClientRect().height / Math.max(1, getPanelGrid(anyP).h);
          // 用容器高度 / 行数更稳（不受任何单个面板 span 影响）
          cellH = (cr.height - pad * 2 - gap * (mr - 1)) / Math.max(1, mr) || rough;
        }
      }
      if (!cellH || cellH < 20) cellH = 120;

      let preview = { ...start };
      // setPointerCapture 在合成事件 / 某些环境下会抛 NotFoundError，
      // 抛了就中断整个 handler —— 包起来，失败也继续走（拖拽不依赖它）
      try { edge.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      panel.classList.add('dragging');

      const onMove = (e2) => {
        try {
          const dxCells = Math.round((e2.clientX - startX) / cellW);
          const dyCells = Math.round((e2.clientY - startY) / cellH);
          const g = { ...start };

          if (dir === 'e') {
            g.w = Math.max(1, Math.min(start.w + dxCells, state.cols - start.col + 1));
          } else if (dir === 'w') {
            const maxShift = start.w - 1;
            const shift = Math.max(-(start.col - 1), Math.min(dxCells, maxShift));
            g.col = start.col + shift;
            g.w = start.w - shift;
          } else if (dir === 's') {
            const mr = maxRow(container);
            g.h = Math.max(1, Math.min(start.h + dyCells, Math.max(1, mr - start.row + 2)));
          } else if (dir === 'n') {
            const maxShift = start.h - 1;
            const shift = Math.max(-(start.row - 1), Math.min(dyCells, maxShift));
            g.row = start.row + shift;
            g.h = start.h - shift;
          }
          preview = g;
          showGhost(container, g);
        } catch (err) {
          console.error('[tracks] move 出错：', err);
        }
      };

      const onUp = (e2) => {
        try { edge.releasePointerCapture(e2.pointerId); } catch { /* ignore */ }
        panel.classList.remove('dragging');
        hideGhost();
        edge.removeEventListener('pointermove', onMove);
        edge.removeEventListener('pointerup', onUp);
        edge.removeEventListener('pointercancel', onUp);
        window.removeEventListener('pointerup', onUp);

        try {
          const changed = preview.col !== start.col || preview.row !== start.row
            || preview.w !== start.w || preview.h !== start.h;
          if (!changed) return;

          remember(container);
          restore(container);              // 回到拖动前基准
          setPanelGrid(panel, preview);    // 放上刚拖好的这块
          repack(container, { keep: panel });  // 其余面板绕开它重排
          savePanel(sceneId, panel.dataset.panelId, preview);
        } catch (err) {
          console.error('[tracks] up 出错：', err);
        }
      };

      edge.addEventListener('pointermove', onMove);
      edge.addEventListener('pointerup', onUp);
      edge.addEventListener('pointercancel', onUp);
      // 兜底：松开到面板外也能收尾（合成事件可能不派发到 edge 上）
      window.addEventListener('pointerup', onUp, { once: true });
    });
  }

  // ---------- 折叠 + 补位 ----------
  let origGrid = new WeakMap();

  /**
   * 「已折叠」恢复条（2026-11-05 修的重要设计缺陷）
   *
   * 原来折叠 = display:none，连面板头部的展开按钮一起藏了，
   * 用户在界面上**没有任何入口**能把它恢复回来 —— 等于有去无回。
   * （用户原话：「面板隐藏后，就没法再恢复了，这个机制是不是有问题」）
   *
   * 现在：场景右上角常驻一条浮动胶囊，列出所有已折叠的面板，点一下就地展开。
   * 只有在「有折叠面板」时才出现，没折叠时完全不占地方。
   */
  function ensureRestoreBar(container, sceneId) {
    let bar = container.querySelector(':scope > .folded-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'folded-bar';
      bar.style.cssText = [
        'position:absolute', 'right:12px', 'top:-2px', 'z-index:70',
        'display:none', 'align-items:center', 'gap:6px', 'flex-wrap:wrap',
        'max-width:calc(100% - 32px)',
        'padding:5px 9px',
        'background:color-mix(in srgb, var(--bg-head) 92%, transparent)',
        'border:1px solid var(--border)', 'border-radius:8px',
        'box-shadow:0 4px 14px rgba(0,0,0,.35)',
        'font-size:11px', 'color:var(--text-dim)',
        'backdrop-filter:blur(6px)',
      ].join(';');
      container.appendChild(bar);
    }
    return bar;
  }

  function refreshRestoreBar(container, sceneId) {
    const bar = ensureRestoreBar(container, sceneId);
    const panels = [...container.querySelectorAll('.panel')].filter((p) => p.classList.contains('collapsed'));
    bar.innerHTML = '';
    if (panels.length === 0) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';

    const label = document.createElement('span');
    label.textContent = `已折叠 ${panels.length}`;
    label.style.cssText = 'color:var(--text-faint);white-space:nowrap;';
    bar.appendChild(label);

    for (const p of panels) {
      const id = p.dataset.panelId;
      const titleEl = p.querySelector('.panel-title');
      const name = (titleEl && titleEl.textContent.trim()) || id;

      const chip = document.createElement('button');
      chip.className = 'tab';
      chip.style.cssText = 'font-size:11px;padding:2px 9px;white-space:nowrap;display:inline-flex;'
        + 'align-items:center;gap:4px;';
      chip.title = `展开「${name}」`;
      chip.innerHTML = `<span style="opacity:.7">▭</span> ${name}`;
      chip.onclick = (ev) => {
        ev.stopPropagation();
        // 直接展开（不走 applyFold 的 repack，避免 user 想保留当前布局时被打乱）
        p.classList.remove('collapsed');
        state.collapsed.delete(id);
        saveCollapsed(sceneId, state.collapsed);
        const foldBtn = p.querySelector('[data-fold]');
        if (foldBtn) { foldBtn.textContent = '▭'; foldBtn.title = '折叠这个面板（暂时不看）'; }
        // 重排：先还原基准，再把展开的面板按原尺寸塞回去
        restore(container);
        repack(container);
        refreshRestoreBar(container, sceneId);
      };
      bar.appendChild(chip);
    }

    // 一键全部展开
    if (panels.length > 1) {
      const all = document.createElement('button');
      all.className = 'tab';
      all.style.cssText = 'font-size:11px;padding:2px 9px;white-space:nowrap;';
      all.textContent = '全部展开';
      all.onclick = (ev) => {
        ev.stopPropagation();
        state.collapsed.clear();
        saveCollapsed(sceneId, state.collapsed);
        for (const p of container.querySelectorAll('.panel.collapsed')) {
          p.classList.remove('collapsed');
          const fb = p.querySelector('[data-fold]');
          if (fb) { fb.textContent = '▭'; fb.title = '折叠这个面板（暂时不看）'; }
        }
        restore(container);
        refreshRestoreBar(container, sceneId);
      };
      bar.appendChild(all);
    }
  }

  function remember(container) {
    for (const p of container.querySelectorAll('.panel')) {
      if (!origGrid.has(p)) {
        origGrid.set(p, { gc: p.style.gridColumn, gr: p.style.gridRow });
      }
    }
  }

  function restore(container) {
    for (const p of container.querySelectorAll('.panel')) {
      const o = origGrid.get(p);
      if (o) { p.style.gridColumn = o.gc; p.style.gridRow = o.gr; }
    }
  }

  /**
   * 紧凑重排：只排可见面板，按原顺序贪心塞格子。
   * @param {Object} opts
   *   opts.keep —— 先把这个面板按它当前的 grid 占住，其余面板绕开它排
   */
  function repack(container, opts = {}) {
    const panels = [...container.querySelectorAll('.panel')];
    const visible = panels.filter((p) => !p.classList.contains('collapsed'));
    const occupied = [];
    const ensure = (r) => { while (occupied.length <= r) occupied.push(new Array(state.cols).fill(false)); };
    const fits = (r, c, w, h) => {
      if (c + w > state.cols) return false;
      for (let dr = 0; dr < h; dr++) {
        ensure(r + dr);
        for (let dc = 0; dc < w; dc++) if (occupied[r + dr][c + dc]) return false;
      }
      return true;
    };
    const fill = (r, c, w, h) => {
      for (let dr = 0; dr < h; dr++) { ensure(r + dr); for (let dc = 0; dc < w; dc++) occupied[r + dr][c + dc] = true; }
    };

    // 先占住 keep（用户刚拖好的那块，位置和尺寸都不能动）
    const keep = opts.keep;
    if (keep && !keep.classList.contains('collapsed')) {
      const kg = getPanelGrid(keep);
      fill(kg.row - 1, kg.col - 1, Math.min(kg.w, state.cols), kg.h);
    }

    for (const p of visible) {
      if (p === keep) continue;   // keep 已经占好位了
      const g = getPanelGrid(p);
      const w = Math.min(g.w, state.cols);
      let placed = false;
      for (let r = 0; r < 60 && !placed; r++) {
        for (let c = 0; c <= state.cols - w && !placed; c++) {
          if (!fits(r, c, w, g.h)) continue;
          fill(r, c, w, g.h);
          p.style.gridColumn = `${c + 1} / span ${w}`;
          p.style.gridRow = `${r + 1} / span ${g.h}`;
          placed = true;
        }
      }
    }
  }

  function applyFold(sceneId, panelId, on) {
    if (on) state.collapsed.add(panelId); else state.collapsed.delete(panelId);
    saveCollapsed(sceneId, state.collapsed);

    const container = state.container;
    if (!container) return;

    for (const p of container.querySelectorAll('.panel')) {
      if (p.dataset.panelId === panelId) {
        p.classList.toggle('collapsed', on);
        const btn = p.querySelector('[data-fold]');
        if (btn) {
          btn.textContent = on ? '▣' : '▭';
          btn.title = on ? '展开这个面板' : '折叠这个面板（暂时不看）';
        }
      }
    }
    restore(container);
    repack(container);
    refreshRestoreBar(container, sceneId);   // ★ 折叠/展开后同步恢复入口
  }

  // ---------- 对外 ----------
  window.__tracks = {
    mount(o) {
      state.sceneId = o.sceneId;
      state.container = o.container;
      state.cols = Number(o.cols) || 4;
      state.collapsed = loadCollapsed(o.sceneId);

      remember(o.container);

      // ★ 先校正结构指纹：如果 场景.json 改过（面板位置/尺寸变了），
      //   就把 localStorage 里的旧拖拽记录作废，完全以 JSON 为准。
      //   不这么做的话，用户改了配置刷新页面看不到变化（踩过这个坑）。
      reconcileSignature(o.sceneId, o.container);

      // 应用保存的 span（仅覆盖尺寸，不覆盖位置，位置以 场景.json 为准）
      const saved = loadLayout(o.sceneId);
      for (const p of o.container.querySelectorAll('.panel')) {
        const s = saved[p.dataset.panelId];
        if (!s) continue;
        const g = getPanelGrid(p);
        g.w = Math.max(1, Math.min(Number(s.w) || g.w, state.cols));
        g.h = Math.max(1, Number(s.h) || g.h);
        // 越界就夹回来，避免历史脏数据把面板推出网格
        if (g.col + g.w - 1 > state.cols) g.col = Math.max(1, state.cols - g.w + 1);
        setPanelGrid(p, g);
      }

      // 四边框
      for (const p of o.container.querySelectorAll('.panel')) {
        for (const dir of ['e', 'w', 's', 'n']) {
          attachEdge(makeEdge(p, dir), p, o.container, o.sceneId);
        }
        // 折叠按钮
        const head = p.querySelector('.panel-head');
        if (head && !head.querySelector('[data-fold]')) {
          const btn = document.createElement('button');
          btn.className = 'icon-btn';
          btn.dataset.fold = '1';
          btn.style.cssText = 'width:22px;height:22px;font-size:11px;flex-shrink:0;';
          const on = state.collapsed.has(p.dataset.panelId);
          btn.textContent = on ? '▣' : '▭';
          btn.title = on ? '展开这个面板' : '折叠这个面板（暂时不看）';
          btn.onclick = (ev) => {
            ev.stopPropagation();
            applyFold(o.sceneId, p.dataset.panelId, !state.collapsed.has(p.dataset.panelId));
          };
          head.insertBefore(btn, head.firstChild);
          if (on) p.classList.add('collapsed');
        }
      }

      // 恢复上次折叠状态 → 重排
      if (state.collapsed.size > 0) {
        restore(o.container);
        repack(o.container);
      }
      // ★ 恢复入口：有折叠面板时在右上角常驻一条胶囊（没折叠则自动隐藏）
      refreshRestoreBar(o.container, o.sceneId);
    },

    /** 恢复该场景默认版式 */
    reset(sceneId) {
      clearLayout(sceneId);
      try { localStorage.removeItem(COLLAPSED_KEY(sceneId)); } catch { /* ignore */ }
      state.collapsed.clear();
    },

    /** 只恢复某一个面板（尺寸 + 折叠） */
    resetPanel(sceneId, panelId) {
      clearLayout(sceneId, panelId);
      state.collapsed.delete(panelId);
      saveCollapsed(sceneId, state.collapsed);
    },

    isCollapsed(panelId) { return state.collapsed.has(panelId); },

    /**
     * 让外部（比如面板头上的「撑满」按钮）在改完 span 后重排一次。
     * 不传 keep 就是普通重排：按当前 span 重新找位置填满网格。
     */
    repack(keep) {
      if (!state.container) return;
      repack(state.container, keep ? { keep } : {});
    },

    /** 按 panelId 重排，并保留指定面板的位置不动 */
    repackKeep(panelId) {
      if (!state.container) return;
      const keep = state.container.querySelector(`.panel[data-panel-id="${panelId}"]`);
      repack(state.container, keep ? { keep } : {});
    },
  };
})();
