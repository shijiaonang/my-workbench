/* ============================================================================
 * renderer-neuron.js —— 记忆神经元（星图风格，照 sessionhive/dsh-workbench 实现）
 *
 * 2026-12-01 第三次重写。这次严格照参考仓库
 *   src/modules/builtin/neuron-graph.tsx 的真实实现来，关键参数都从源码抄的：
 *
 *   ① 相机初值 { rx: -0.16, ry: -0.42, zoom: 1.33 }
 *      —— 低角度 3/4 视角。之前我做俯视，所以像看地图不像看星空。
 *
 *   ② 投影
 *        scale = min(w,h) * 0.36 * zoom
 *        persp = 3.2 / (3.2 - z * 0.72)
 *      —— 透视很轻，远近差含蓄，不会鱼眼。
 *
 *   ③ 节点精灵：128×128 径向渐变（缓存复用）
 *        0 → 白 / .08 → 0.94 / .16 → 0.68 / .28 → 0.36 / .48 → 0.16
 *        / .72 → 0.05 / 1 → 透明
 *      —— 「星点」观感的来源。
 *
 *   ④ 背景：径向底色 + 3 团星云(screen) + 186 颗三层视差星 + 3 圈虚线结构环
 *      + 每 17 秒流星 + 暗角
 *
 *   ⑤ 标签：**圆角矩形底 + 细边框**，并做碰撞检测跳过重叠 —— 这是清楚的关键
 *
 *   ⑥ UI：左上搜索 / 右上按钮组 / 左下活动流+状态+图例 / 右下提示
 *
 * 数据仍来自 /api/memory/map（含 activity.level / busy）
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[neuron] 需要先加载 app.js');
    return;
  }

  // ---------- 工具 ----------
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function hexToRgb(hex) {
    const h = String(hex || '#8899aa').replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(f, 16);
    if (!Number.isFinite(n)) return [140, 155, 180];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }
  function mixHex(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t)
      .toString(16).padStart(2, '0')).join('');
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- 配色（照抄参考仓库）----------
  const KIND_LABEL = {
    layer: '层', scene: '会话', card: '角色卡', memory: '记忆',
    project: '项目', doc: '文档', skill: '技能',
  };
  const KIND_COLOR = {
    layer: '#a78bfa', scene: '#38e1e6', card: '#f0c674', memory: '#dfe7ff',
    project: '#f6b64c', doc: '#8f9bb3', skill: '#f472b6',
  };

  // ---------- 场景色相（让 8 个场景各有颜色，不再是清一色青蓝）----------
  //
  // 2026-12-01：用户反馈「颜色比较简单」。之前所有场景都是青蓝 #38e1e6，
  // 只有项目/身份卡不同。现在给每个场景分配独立色相，
  // 它的记忆/身份卡/项目跟着这个色相走，只是明度不同 ——
  // 这样既能一眼分辨场景归属，整体也有层次。
  const SCENE_HUES = [188, 205, 152, 268, 42, 172, 214, 28];
  // 青 · 天蓝 · 翠绿 · 中紫 · 琥珀金 · 薄荷 · 靛蓝 · 暖橙（照参考图的取色）

  /** 按 id 里的场景名稳定地取一个色相 */
  function sceneHueOf(id) {
    const s = String(id || '');
    const m = s.match(/^(?:mem|card|proj|scene|doc):([a-z0-9一-龥_-]+)/i);
    const key = m ? m[1] : s;
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 997;
    return SCENE_HUES[h % SCENE_HUES.length];
  }

  /** hsl → hex（让同类节点能做明度/饱和度变体） */
  function hslHex(h, s, l) {
    const ss = s / 100, ll = l / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = ss * Math.min(ll, 1 - ll);
    const f = (n) => ll - a * Math.max(-1, Math.min(Math.min(k(n) - 3, 9 - k(n)), 1));
    const to = (x) => Math.round(255 * x).toString(16).padStart(2, '0');
    return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
  }

  /**
   * 节点实际颜色。
   *  · 层：紫（全局）
   *  · 场景：该场景自己的色相，高饱和
   *  · 记忆 / 身份卡 / 项目：继承场景色相，明度/饱和不同
   *  · 文档：钢蓝；技能：品红
   */
  function colorOf(n) {
    // 2026-12-01：用户要「浅一点的颜色」。之前明度 56-68 偏厚重，
    // 现在整体抬到 72-84、饱和度降到 55-68，做成轻薄的浅色调，
    // 靠光晕和亮度体现存在感，而不是靠深色块。
    if (n.kind === 'layer') return hslHex(268, 68, 74);   // 中紫（参考图里的层节点就是紫的）
    // 场景记忆的附属文档（变更历史 / 清理台账 / 圆桌纪要 …）跟着场景色相走，
    // 一眼能看出它属于哪个星团；共享层的普通文档保持钢蓝。
    if (n.kind === 'doc') {
      if (n.memDoc && n.sceneId) return hslHex(sceneHueOf('scene:' + n.sceneId), 40, 74);
      return hslHex(210, 34, 70);
    }
    if (n.kind === 'skill') return hslHex(42, 82, 68);    // 琥珀金
    if (n.kind === 'scene') return hslHex(sceneHueOf(n.id), 72, 68);
    if (n.kind === 'memory') return hslHex(sceneHueOf(n.id), 66, 76);
    if (n.kind === 'card') return hslHex(sceneHueOf(n.id), 74, 72);
    if (n.kind === 'project') return hslHex(sceneHueOf(n.id), 80, 66);
    return hslHex(212, 32, 78);
  }
  const KIND_SIZE = {
    layer: 1.9, scene: 1.5, memory: 0.85, card: 0.8,
    project: 0.85, doc: 0.62, skill: 0.7,
  };

  const ACCENT = '#5ce1f0';
  const BG = '#0d0b1a';   // 偏紫深靛，比纯蓝黑柔和（参考图调子）

  // ---------- 节点精灵缓存 ----------
  const spriteCache = new Map();
  function nodeSprite(color) {
    if (spriteCache.has(color)) return spriteCache.get(color);
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 128;
    const ctx = cv.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.08, rgba(color, 0.94));
      g.addColorStop(0.16, rgba(color, 0.68));
      g.addColorStop(0.28, rgba(color, 0.36));
      g.addColorStop(0.48, rgba(color, 0.16));
      g.addColorStop(0.72, rgba(color, 0.05));
      g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    }
    spriteCache.set(color, cv);
    return cv;
  }

  // ---------- 渲染器 ----------
  renderers.neuron = (body, meta) => {
    body.classList.add('no-pad');
    body.style.position = 'relative';

    // ==================== DOM ====================
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;';

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab;touch-action:none;';
    wrap.appendChild(canvas);
    body.appendChild(wrap);

    const mkBox = (css) => {
      const d = document.createElement('div');
      d.style.cssText = css;
      wrap.appendChild(d);
      return d;
    };

    // 左上搜索
    const searchBox = mkBox(
      'position:absolute;left:12px;top:12px;display:flex;align-items:center;gap:6px;'
      + 'padding:6px 10px;border-radius:9px;background:rgba(6,14,26,.72);'
      + 'border:1px solid rgba(80,140,180,.24);backdrop-filter:blur(10px);z-index:6;',
    );
    const searchIcon = document.createElement('span');
    searchIcon.textContent = '⌕';
    searchIcon.style.cssText = 'font-size:14px;color:#5d7894;line-height:1;';
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = '搜场景 / 身份卡 / 记忆 / 项目…';
    searchInput.spellcheck = false;
    searchInput.style.cssText = 'width:180px;background:none;border:0;outline:none;color:#cfe2f3;'
      + 'font-size:11.5px;font-family:inherit;';
    searchBox.appendChild(searchIcon);
    searchBox.appendChild(searchInput);

    // 右上按钮组
    const actions = mkBox('position:absolute;right:12px;top:12px;display:flex;gap:6px;z-index:6;');
    const mkBtn = (label, title, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title || label;
      b.style.cssText = 'padding:5px 11px;border-radius:8px;font-size:11px;font-family:inherit;'
        + 'background:rgba(6,14,26,.72);border:1px solid rgba(80,140,180,.24);'
        + 'color:#9fb8cf;cursor:pointer;backdrop-filter:blur(10px);transition:all .16s;';
      b.onmouseenter = () => { b.style.borderColor = rgba(ACCENT, 0.5); b.style.color = '#dff4f7'; };
      b.onmouseleave = () => { b.style.borderColor = 'rgba(80,140,180,.24)'; b.style.color = '#9fb8cf'; };
      b.onclick = onClick;
      actions.appendChild(b);
      return b;
    };

    // 左下：活动流 + 状态 + 图例
    const statusBox = mkBox(
      'position:absolute;left:12px;bottom:12px;display:flex;flex-direction:column;gap:7px;'
      + 'z-index:6;pointer-events:none;',
    );
    const feedBox = document.createElement('div');
    feedBox.style.cssText = 'pointer-events:auto;min-width:232px;max-width:300px;'
      + 'padding:9px 11px;border-radius:10px;background:rgba(6,14,26,.78);'
      + 'border:1px solid rgba(80,140,180,.2);backdrop-filter:blur(10px);';
    statusBox.appendChild(feedBox);

    // 右下提示
    const hint = mkBox(
      'position:absolute;right:12px;bottom:12px;font-size:10px;color:#4d6480;'
      + 'pointer-events:none;z-index:6;letter-spacing:.2px;',
    );
    hint.textContent = '拖拽旋转 · 滚轮缩放 · 点击节点看详情 · 双击复位';

    // 详情卡
    const detail = mkBox(
      'position:absolute;right:12px;top:56px;width:250px;max-height:calc(100% - 90px);'
      + 'overflow:auto;padding:12px 14px;border-radius:11px;background:rgba(6,14,26,.94);'
      + 'border:1px solid rgba(80,140,180,.32);backdrop-filter:blur(14px);'
      + 'box-shadow:0 14px 40px rgba(0,0,0,.6);font-size:11px;line-height:1.7;'
      + 'display:none;z-index:7;color:#c6d8e8;',
    );

    // 加载提示
    const loadingBox = mkBox(
      'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);'
      + 'font-size:12px;color:#6a829a;z-index:8;',
    );
    loadingBox.textContent = '正在读取记忆星图…';

    // ==================== 状态 ====================
    let graph = { nodes: [], edges: [] };
    let nodes = [];
    let edges = [];
    let selectedId = null;
    let hoverId = null;
    let query = '';
    let onlyMemory = false;
    let autoSpin = true;
    const motion = true;

    let W = 800, H = 600;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let raf = null;
    let disposed = false;
    let dirty = true;
    let lastPaint = 0;
    let layoutReady = false;

    /** 上次的结构指纹（节点+连线）。变了就重建布局。声明必须在本文件所有函数之前使用它的位置之前，否则 TDZ 报错。 */
    let lastSig = null;

    // 相机（照抄参考仓库初值）
    const view = { rx: -0.16, ry: -0.42, zoom: 0.74 };   // 2026-12-01：默认整体缩小，留出画布边距（照参考图比例）

    let hitList = [];
    let drag = { active: false, moved: false, x: 0, y: 0 };
    let targets = new Map();

    // ==================== 星野 ====================
    let stars = [];
    function buildStars() {
      const n = 186;
      stars = [];
      for (let i = 0; i < n; i++) {
        const depth = i < 108 ? 0 : i < 164 ? 1 : 2;
        const size = depth === 0
          ? 0.3 + ((i * 3) % 10) / 26
          : depth === 1
            ? 0.45 + ((i * 5) % 10) / 18
            : 0.72 + ((i * 7) % 10) / 13;
        stars.push({
          x: Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1),
          y: Math.abs((Math.sin(i * 78.233 + 1.7) * 12543.231) % 1),
          r: size,
          alpha: depth === 0 ? 0.14 : depth === 1 ? 0.22 : 0.34,
          speed: depth === 0 ? 0.0000014 : depth === 1 ? 0.0000034 : 0.0000072,
          phase: i * 0.7,
          depth,
          tint: i % 7 === 0 ? ACCENT : mixHex(ACCENT, '#ffffff', 0.66),
        });
      }
    }

    // ==================== 离屏背景 ====================
    const baseLayer = document.createElement('canvas');
    const vignetteLayer = document.createElement('canvas');

    function paintBase() {
      const scale = Math.min(2, dpr);
      baseLayer.width = Math.max(1, Math.round(W * scale));
      baseLayer.height = Math.max(1, Math.round(H * scale));
      const L = baseLayer.getContext('2d');
      if (L) {
        L.setTransform(scale, 0, 0, scale, 0, 0);
        L.clearRect(0, 0, W, H);

        const shell = mixHex(BG, '#ffffff', 0.035);
        const bg = L.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.46, Math.max(W, H) * 0.74);
        bg.addColorStop(0, mixHex(BG, ACCENT, 0.07));
        bg.addColorStop(0.5, shell);
        bg.addColorStop(1, mixHex(BG, '#000000', 0.3));
        L.fillStyle = bg;
        L.fillRect(0, 0, W, H);

        const nebulas = [
          { x: 0.30, y: 0.34, r: 0.44, color: ACCENT, alpha: 0.13 },
          { x: 0.72, y: 0.24, r: 0.34, color: mixHex(ACCENT, '#7a5cff', 0.45), alpha: 0.08 },
          { x: 0.60, y: 0.76, r: 0.42, color: mixHex(ACCENT, '#2a8bff', 0.5), alpha: 0.065 },
        ];
        L.globalCompositeOperation = 'screen';
        for (const nb of nebulas) {
          const cloud = L.createRadialGradient(
            W * nb.x, H * nb.y, 0,
            W * nb.x, H * nb.y, Math.max(W, H) * nb.r,
          );
          cloud.addColorStop(0, rgba(nb.color, nb.alpha * 0.76));
          cloud.addColorStop(0.55, rgba(nb.color, nb.alpha * 0.32 * 0.76));
          cloud.addColorStop(1, rgba(nb.color, 0));
          L.fillStyle = cloud;
          L.fillRect(0, 0, W, H);
        }
        L.globalCompositeOperation = 'source-over';
      }

      vignetteLayer.width = Math.max(1, Math.round(W * scale));
      vignetteLayer.height = Math.max(1, Math.round(H * scale));
      const V = vignetteLayer.getContext('2d');
      if (V) {
        V.setTransform(scale, 0, 0, scale, 0, 0);
        V.clearRect(0, 0, W, H);
        const vg = V.createRadialGradient(
          W / 2, H / 2, Math.min(W, H) * 0.22,
          W / 2, H / 2, Math.max(W, H) * 0.78,
        );
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.5)');
        V.fillStyle = vg;
        V.fillRect(0, 0, W, H);
      }
    }

    // ==================== 尺寸 ====================
    function resize() {
      const r = wrap.getBoundingClientRect();
      W = Math.max(320, r.width);
      H = Math.max(260, r.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
      buildStars();
      paintBase();
      dirty = true;
    }

    // ==================== 3D 布局 ====================
    //
    // 参考仓库是「内核居中、场景向外辐射、各带一圈卫星」。
    // 这里用 Fibonacci 球面把 8 个场景铺在 3D 空间（不是平面摊开），
    // 低角相机看过去有真实的纵深。
    function initPositions() {
      targets = new Map();

      const layers = nodes.filter((n) => n.kind === 'layer');
      const scenes = nodes.filter((n) => n.kind === 'scene');
      const nScene = Math.max(1, scenes.length);

      const kidsOf = new Map();
      for (const e of edges) {
        if (e.kind !== 'owns' && e.kind !== 'contains') continue;
        if (!kidsOf.has(e.from)) kidsOf.set(e.from, []);
        kidsOf.get(e.from).push(e.to);
      }

      // ① 层节点：靠近中心
      layers.forEach((n, i) => {
        const a = (i / Math.max(1, layers.length)) * Math.PI * 2 - Math.PI / 2;
        targets.set(n.id, {
          x: Math.cos(a) * 0.40,
          y: Math.sin(a) * 0.4 - 0.15,
          z: 0.1 * (i - (layers.length - 1) / 2),
        });
      });

      // ② 场景：Fibonacci 球面
      const golden = Math.PI * (3 - Math.sqrt(5));
      const sceneCenter = new Map();
      scenes.forEach((n, i) => {
        const t = (i + 0.5) / nScene;
        const phi = Math.acos(clamp(1 - 2 * t, -1, 1));
        const theta = i * golden;
        const R = 1.15 + (i % 3) * 0.12;
        const pos = {
          x: Math.sin(phi) * Math.cos(theta) * R,
          y: Math.cos(phi) * R * 0.72,
          z: Math.sin(phi) * Math.sin(theta) * R,
        };
        sceneCenter.set(n.id, pos);
        targets.set(n.id, pos);
      });

      // ③ 卫星绕各自场景
      scenes.forEach((n) => {
        const c = sceneCenter.get(n.id);
        if (!c) return;
        const kids = (kidsOf.get(n.id) || [])
          .map((id) => nodes.find((x) => x.id === id))
          .filter(Boolean);
        if (!kids.length) return;

        const kr = 0.40 + kids.length * 0.075;
        const seed = (String(n.label || 'x').charCodeAt(0) % 360) * Math.PI / 180;
        const tilt = 0.78;

        kids.forEach((kid, i) => {
          const a = seed + (i / kids.length) * Math.PI * 2;
          targets.set(kid.id, {
            x: c.x + Math.cos(a) * kr,
            y: c.y + Math.sin(a) * kr * tilt,
            z: c.z + Math.sin(a * 1.3) * kr * 0.6,
          });
        });
      });

      // ④ 兜底
      let k = 0;
      for (const n of nodes) {
        if (targets.has(n.id)) continue;
        const a = (k / Math.max(1, nodes.length)) * Math.PI * 2;
        targets.set(n.id, { x: Math.cos(a) * 1.9, y: Math.sin(a) * 1.2, z: 0 });
        k++;
      }

      for (const n of nodes) {
        const t = targets.get(n.id);
        if (!t) continue;
        n.x = t.x; n.y = t.y; n.z = t.z;
        n.vx = 0; n.vy = 0; n.vz = 0;
      }
    }

    // ==================== 投影（照抄公式）====================
    function rotatePoint(x, y, z) {
      const cy = Math.cos(view.ry), sy = Math.sin(view.ry);
      const cx = Math.cos(view.rx), sx = Math.sin(view.rx);
      const x1 = x * cy - z * sy;
      const z1 = x * sy + z * cy;
      const y2 = y * cx - z1 * sx;
      const z2 = y * sx + z1 * cx;
      return { x: x1, y: y2, z: z2 };
    }

    function project(x, y, z) {
      const r = rotatePoint(x, y, z);
      const scale = Math.min(W, H) * 0.36 * view.zoom;
      const persp = 3.2 / (3.2 - r.z * 0.72);
      return {
        x: W / 2 + r.x * scale * persp,
        y: H / 2 + r.y * scale * persp,
        z: r.z,
        persp,
      };
    }

    // ==================== 过滤 ====================
    function visibleNodes() {
      if (!onlyMemory) return nodes;
      return nodes.filter((n) => n.kind === 'memory' || n.kind === 'scene' || n.kind === 'layer');
    }

    function isMatch(n) {
      const k = query.trim().toLowerCase();
      if (!k) return true;
      return `${n.label || ''} ${n.path || ''} ${n.summary || ''}`.toLowerCase().includes(k);
    }

    // ==================== 绘制 ====================
    function draw(time) {
      // 单帧出错不应让整个面板停摆：捕获后记录一次，继续下一帧。
      try {
        drawFrame(time);
      } catch (e) {
        if (!draw.__warned) {
          draw.__warned = true;
          console.warn('[neuron] draw 出错（已忽略，后续帧继续）:', e && e.message);
        }
      }
    }

    function drawFrame(time) {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      ctx.drawImage(baseLayer, 0, 0, W, H);

      // 结构环
      const base = Math.min(W, H) * 0.36 * view.zoom;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      for (let ring = 1; ring <= 3; ring++) {
        ctx.beginPath();
        ctx.ellipse(0, 0, base * ring * 0.82, base * ring * 0.3, -0.12, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(ACCENT, (0.1 - ring * 0.016) * 0.72);
        ctx.lineWidth = 0.8;
        ctx.setLineDash(ring === 2 ? [2, 7] : [1, 5]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 星野
      for (const s of stars) {
        const drift = motion ? (time * s.speed) % 1 : 0;
        const x = (s.x + drift) % 1;
        const twinkle = motion
          ? 0.55 + 0.45 * Math.sin(time / (1300 + s.depth * 520) + s.phase)
          : 0.82;
        ctx.globalAlpha = Math.max(0.03, s.alpha * twinkle);
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (s.depth === 2 && motion) {
          ctx.globalAlpha = 0.11 * twinkle;
          ctx.strokeStyle = s.tint;
          ctx.lineWidth = 0.6;
          const arm = s.r * 4.2;
          ctx.beginPath();
          ctx.moveTo(x * W - arm, s.y * H);
          ctx.lineTo(x * W + arm, s.y * H);
          ctx.moveTo(x * W, s.y * H - arm);
          ctx.lineTo(x * W, s.y * H + arm);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // 流星
      if (motion) {
        const cycle = 17000;
        const phase = (time + 5200) % cycle;
        if (phase < 1250) {
          const p = phase / 1250;
          const fade = Math.sin(Math.PI * p);
          const hx = W * (0.16 + p * 0.62);
          const hy = H * (0.24 + p * 0.34);
          const tx = hx - 92, ty = hy - 50;
          const trail = ctx.createLinearGradient(tx, ty, hx, hy);
          trail.addColorStop(0, rgba(ACCENT, 0));
          trail.addColorStop(1, rgba(mixHex(ACCENT, '#ffffff', 0.55), 0.52 * fade));
          ctx.strokeStyle = trail;
          ctx.lineWidth = 1.3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.lineCap = 'butt';
        }
      }

      // 投影
      const vis = visibleNodes();
      const pos = new Map();
      for (const n of vis) pos.set(n.id, project(n.x, n.y, n.z));

      // ---------- 每个节点的活跃等级（边和节点都要用）----------
      const lvOf = new Map();
      for (const n of nodes) {
        const busy = !!(n.activity && n.activity.busy);
        lvOf.set(n.id, busy ? 3 : Math.min(2, (n.activity && n.activity.level) || 0));
      }

      // ---------- 边 ----------
      //
      // 2026-12-01 修：
      //   ① 原来线宽 0.7px、颜色 alpha 0.55，再乘 dim(≈0.5)×distFade → 实际只有 0.27，
      //      几乎看不见。现在基础线加粗到 1.15px、alpha 提到 0.78。
      //   ② **关键 bug**：原来活跃判定用「两端取最小」(min)，
      //      但场景在忙时它的记忆/身份卡子节点并不 busy，
      //      min 永远是 0 → 线路永远亮不起来。
      //      改成 **取最大**：只要有一端在干活，这条线就是「正在执行的线路」。
      for (const e of edges) {
        const a = pos.get(e.from), b = pos.get(e.to);
        if (!a || !b) continue;

        const avgZ = (a.z + b.z) / 2;
        const depthFade = clamp(1 - (avgZ + 1.6) / 3.6, 0.2, 1);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const distFade = len < 110 ? 1 : clamp(1 - (len - 110) / 560 * 0.6, 0.45, 1);

        const lvA = lvOf.get(e.from) || 0;
        const lvB = lvOf.get(e.to) || 0;
        const edgeLv = Math.max(lvA, lvB);

        // 控制点（同一条线与节点用一致的曲率）
        const mx = (a.x + b.x) / 2 - (b.y - a.y) * 0.055;
        const my = (a.y + b.y) / 2 + (b.x - a.x) * 0.055;

        if (edgeLv >= 2) {
          // ---- 活跃线路：强调色 + 加粗 + 光晕 ----
          const strong = edgeLv >= 3;
          // 底层柔光，让线有「发光」的厚度
          ctx.globalAlpha = (strong ? 0.30 : 0.20) * depthFade;
          ctx.strokeStyle = rgba(ACCENT, 0.8);
          ctx.lineWidth = strong ? 6.0 : 4.2;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(mx, my, b.x, b.y);
          ctx.stroke();

          // 主线
          ctx.globalAlpha = (strong ? 0.95 : 0.62) * depthFade * distFade;
          ctx.strokeStyle = strong
            ? mixHex(ACCENT, '#ffffff', 0.28)
            : ACCENT;
          ctx.lineWidth = strong ? 1.9 : 1.3;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(mx, my, b.x, b.y);
          ctx.stroke();

          // 信号流动：沿曲线跑的光点（只有 strong 才跑）
          if (strong) {
            const phase = ((time / 1400) + (e.from.length % 7) * 0.13) % 1;
            for (let k = 0; k < 3; k++) {
              const t = (phase + k / 3) % 1;
              const u = 1 - t;
              const px = u * u * a.x + 2 * u * t * mx + t * t * b.x;
              const py = u * u * a.y + 2 * u * t * my + t * t * b.y;
              const rr = 2.6 * (1 - Math.abs(t - 0.5) * 0.7);
              const g = ctx.createRadialGradient(px, py, 0, px, py, rr * 2.6);
              g.addColorStop(0, `rgba(255,255,255,${0.95 * depthFade})`);
              g.addColorStop(0.4, rgba(ACCENT, 0.7 * depthFade));
              g.addColorStop(1, rgba(ACCENT, 0));
              ctx.globalAlpha = 1;
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(px, py, rr * 2.6, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else {
          // ---- 普通线路：明显但不抢眼 ----
          ctx.globalAlpha = 0.62 * depthFade * distFade;
          ctx.strokeStyle = '#9db8d4';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(mx, my, b.x, b.y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // 节点（远→近）
      const order = vis.slice().sort((p, q) => (pos.get(p.id)?.z ?? 0) - (pos.get(q.id)?.z ?? 0));
      const labelBoxes = [];
      const hits = [];

      for (const n of order) {
        const pt = pos.get(n.id);
        if (!pt) continue;

        const matched = isMatch(n);
        const dimmed = query.trim() && !matched;
        const dim = dimmed ? 0.16 : 1;

        const size = KIND_SIZE[n.kind] ?? 0.8;
        const radius = Math.max(2.0, size * 5.6 * pt.persp);   // 2026-12-01：再缩一档（7.6 → 5.6）

        const color = colorOf(n);
        const lv = lvOf.get(n.id) || 0;
        const isWorking = lv >= 3;

        // ---------- ① 柔光（缩小很多，只是让节点「有光晕」，不能糊）----------
        //   2026-12-01：原来光晕缩到 radius×3.0，把圆心盖掉了。
        //   现在只到 radius×1.75，且在 0.5 处就衰减到很低。
        {
          const haloR = radius * (isWorking ? 1.75 : 1.42);
          const halo = ctx.createRadialGradient(pt.x, pt.y, radius * 0.75, pt.x, pt.y, haloR);
          halo.addColorStop(0, rgba(isWorking ? ACCENT : color, (isWorking ? 0.34 : 0.16) * dim));
          halo.addColorStop(0.55, rgba(isWorking ? ACCENT : color, (isWorking ? 0.10 : 0.05) * dim));
          halo.addColorStop(1, rgba(isWorking ? ACCENT : color, 0));
          ctx.globalAlpha = 1;
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        // ---------- ② 节点本体：浅色亮点 + 多层柔光（参考图风格）----------
        //
        // 2026-12-01 第三次调整。用户给了参考图，明确两点：
        //   ① 要「有一些光圈」—— 发光感是核心，不能是干巴巴的实心圆
        //   ② 颜色要「浅一点」—— 之前厚重深色块太丑
        //
        // 参考图的做法：中心一点白 → 亮色 → 向外柔和衰减成光晕。
        // 是「发光的小点」，不是「带边框的圆盘」。
        //
        // 四层同心：
        //   1) 大范围极淡外晕  (radius × 3.2)
        //   2) 中层柔光        (radius × 1.9)
        //   3) 明亮核心        (radius × 1.0)
        //   4) 白色高光心      (radius × 0.42)
        // 没有描边、没有刻度 —— 全靠亮度梯度形成光圈。
        {
          const bodyAlpha = dim * clamp(pt.persp, 0.5, 1.35);
          const base = isWorking ? ACCENT : color;

          // ① 大范围外晕
          {
            const r1 = radius * (isWorking ? 3.0 : 2.4);
            const g1 = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r1);
            g1.addColorStop(0, rgba(base, (isWorking ? 0.30 : 0.20) * bodyAlpha));
            g1.addColorStop(0.35, rgba(base, (isWorking ? 0.11 : 0.07) * bodyAlpha));
            g1.addColorStop(1, rgba(base, 0));
            ctx.globalAlpha = 1;
            ctx.fillStyle = g1;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r1, 0, Math.PI * 2);
            ctx.fill();
          }

          // ② 中层柔光
          {
            const r2 = radius * (isWorking ? 1.85 : 1.5);
            const g2 = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r2);
            g2.addColorStop(0, rgba(mixHex(base, '#ffffff', 0.45), 0.72 * bodyAlpha));
            g2.addColorStop(0.42, rgba(base, 0.42 * bodyAlpha));
            g2.addColorStop(1, rgba(base, 0));
            ctx.globalAlpha = 1;
            ctx.fillStyle = g2;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r2, 0, Math.PI * 2);
            ctx.fill();
          }

          // ③ 明亮核心（浅色、干净）
          {
            const g3 = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radius);
            g3.addColorStop(0, rgba(mixHex(base, '#ffffff', 0.72), 0.98 * bodyAlpha));
            g3.addColorStop(0.55, rgba(mixHex(base, '#ffffff', 0.28), 0.94 * bodyAlpha));
            g3.addColorStop(1, rgba(base, 0.30 * bodyAlpha));
            ctx.globalAlpha = 1;
            ctx.fillStyle = g3;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
            ctx.fill();
          }

          // ④ 白色高光心
          {
            const r4 = Math.max(0.8, radius * 0.36);
            const g4 = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r4);
            g4.addColorStop(0, 'rgba(255,255,255,' + (0.95 * bodyAlpha) + ')');
            g4.addColorStop(0.6, 'rgba(255,255,255,' + (0.55 * bodyAlpha) + ')');
            g4.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.globalAlpha = 1;
            ctx.fillStyle = g4;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r4, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // ---------- ③ 工作中的额外扩散圈 + 白热核 ----------
        if (isWorking) {
          // 先说「正在执行」这件事：在圆外画一圈实心亮环 +
          // 两圈向外扩散的涟漪，跟普通节点一眼区分开。
          ctx.globalAlpha = 0.95;
          ctx.strokeStyle = ACCENT;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, radius + 4.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
          // 扩散涟漪（只是往外扩，不影响圆心可读性）
          const cycle = (time % 2000) / 2000;
          for (let ring = 0; ring < 2; ring++) {
            const p2 = (cycle + ring * 0.5) % 1;
            ctx.globalAlpha = (1 - p2) * 0.55 * (1 - p2 * 0.3);
            ctx.strokeStyle = ACCENT;
            ctx.lineWidth = 1.8 * (1 - p2 * 0.5);
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, radius * (1.15 + p2 * 1.9), 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;

          // 白热核心（小而亮）
          const cr = Math.max(1.0, radius * 0.42);
          const hot = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, cr * 1.9);
          hot.addColorStop(0, 'rgba(255,255,255,1)');
          hot.addColorStop(0.45, 'rgba(255,255,255,0.75)');
          hot.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = hot;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, cr * 1.9, 0, Math.PI * 2);
          ctx.fill();
        }

        // 选中 / 悬停
        const isSel = n.id === selectedId;
        const isHov = n.id === hoverId;
        if (isSel || isHov) {
          const pulse = isSel ? 1.8 + Math.sin(time / 420) * 1.6 : 1;
          ctx.globalAlpha = isSel ? 0.9 : 0.55;
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 1.3 : 1;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, radius * 1.5 + 3 + pulse, 0, Math.PI * 2);
          ctx.stroke();

          if (isSel) {
            ctx.fillStyle = rgba(color, 0.9);
            for (let t2 = 0; t2 < 4; t2++) {
              const ang = (Math.PI / 2) * t2 + Math.PI / 4;
              const inner = radius * 1.5 + 8 + pulse;
              const outer = inner + 4;
              ctx.beginPath();
              ctx.moveTo(pt.x + Math.cos(ang) * inner, pt.y + Math.sin(ang) * inner);
              ctx.lineTo(pt.x + Math.cos(ang) * outer, pt.y + Math.sin(ang) * outer);
              ctx.lineWidth = 1.1;
              ctx.strokeStyle = rgba(color, 0.85);
              ctx.stroke();
            }
          }
        }

        // ---------- 标签（圆角底，碰撞时自动错开）----------
        //
        // 2026-12-01：原来碰到重叠就直接不画（信息丢失），
        // 现在改为「先向下挪，再向上挪，最多试 6 个位置」，
        // 挪不开才放弃。这样控制台那一簇的标签能错开显示，
        // 而不是被整块吞掉。
        const showLabel = n.kind === 'layer' || n.kind === 'scene' || isSel || isHov
          || isWorking || (query.trim() && matched);

        if (showLabel && !dimmed) {
          const label = String(n.label || '').length > 10
            ? String(n.label).slice(0, 10) + '…' : String(n.label || '');
          const isCore = n.kind === 'layer';
          const labelY0 = pt.y + radius * 1.6 + (isCore ? 16 : 13);

          ctx.font = (isCore ? '700 12px ' : '500 10px ') + '"Segoe UI", "Microsoft YaHei", sans-serif';
          const tw = ctx.measureText(label).width;
          const bh = isCore ? 16 : 14;

          const priority = isSel || isHov || isCore || isWorking;

          /** 生成某个纵向偏移下的标签盒 */
          const boxAt = (dy) => ({
            x1: pt.x - tw / 2 - 6,
            y1: labelY0 + dy - bh + 4,
            x2: pt.x + tw / 2 + 6,
            y2: labelY0 + dy + 4,
          });
          const hitsAny = (b) => labelBoxes.some((o) =>
            b.x1 < o.x2 && b.x2 > o.x1 && b.y1 < o.y2 && b.y2 > o.y1);

          // 依次尝试：原位 → 下移 → 上移 → 再远一点
          const offsets = priority
            ? [0, 15, -15, 30, -30, 45, -45]   // 重点标签优先抢位置
            : [0, 15, -15, 30, -30];
          let chosen = null;
          for (const dy of offsets) {
            const b = boxAt(dy);
            if (!hitsAny(b)) { chosen = { box: b, dy }; break; }
          }
          // 实在挤不开：重点标签仍然画（强行占位），普通标签就跳过
          if (!chosen) {
            if (priority) chosen = { box: boxAt(0), dy: 0 };
            else chosen = null;
          }

          if (chosen) {
            const box = chosen.box;
            const labelY = labelY0 + chosen.dy;
            labelBoxes.push(box);

            ctx.globalAlpha = Math.min(1, dim * (isCore ? 1 : 0.88));
            ctx.fillStyle = rgba(mixHex(BG, '#000000', 0.18), 0.72);
            ctx.strokeStyle = rgba(color, priority ? 0.42 : 0.14);
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1, 6);
            else ctx.rect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
            ctx.fill();
            ctx.stroke();

            // 错开时补一条细引导线，指明这是哪个节点的标签
            if (Math.abs(chosen.dy) > 8) {
              ctx.globalAlpha = 0.35 * dim;
              ctx.strokeStyle = rgba(color, 0.6);
              ctx.lineWidth = 0.7;
              ctx.beginPath();
              ctx.moveTo(pt.x, pt.y + radius + 2);
              ctx.lineTo(pt.x, box.y1 + 2);
              ctx.stroke();
            }

            ctx.globalAlpha = Math.min(1, dim * (isCore ? 1 : 0.92));
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = isWorking
              ? rgba(ACCENT, 1)
              : (isSel || isHov ? '#f4fbff' : 'rgba(228,240,252,0.92)');
            ctx.fillText(label, pt.x, labelY);
            ctx.globalAlpha = 1;
          }
        }

        hits.push({
          id: n.id, x: pt.x, y: pt.y,
          radius: Math.max(8, radius * 1.4), z: pt.z,
        });
      }

      ctx.drawImage(vignetteLayer, 0, 0, W, H);

      ctx.globalAlpha = 1;
      hitList = hits.sort((a, b) => b.z - a.z);
    }

    // ==================== 循环 ====================
    function loop(time) {
      if (disposed) return;
      if (document.hidden) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const delta = lastPaint ? Math.min(64, time - lastPaint) : 16.67;

      if (autoSpin && motion && !drag.active) {
        view.ry += 0.000066 * delta;
        dirty = true;
      }
      if (motion) dirty = true;

      if (dirty) {
        draw(time);
        dirty = false;
        lastPaint = time;
      }
      raf = requestAnimationFrame(loop);
    }

    function markDirty() { dirty = true; }

    // ==================== 交互 ====================
    function hitAt(x, y) {
      return hitList.find((h) => {
        const dx = x - h.x, dy = y - h.y;
        return dx * dx + dy * dy <= h.radius * h.radius;
      }) || null;
    }

    canvas.addEventListener('pointerdown', (ev) => {
      drag = { active: true, moved: false, x: ev.clientX, y: ev.clientY };
      try { canvas.setPointerCapture(ev.pointerId); } catch { /* 忽略 */ }
      canvas.style.cursor = 'grabbing';
    });

    canvas.addEventListener('pointermove', (ev) => {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;

      if (drag.active) {
        const dx = ev.clientX - drag.x;
        const dy = ev.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        view.ry -= dx * 0.0072;
        view.rx = clamp(view.rx - dy * 0.0055, -1.25, 1.25);
        drag.x = ev.clientX;
        drag.y = ev.clientY;
        markDirty();
        return;
      }

      const hit = hitAt(mx, my);
      const next = hit ? hit.id : null;
      if (next !== hoverId) {
        hoverId = next;
        canvas.style.cursor = next ? 'pointer' : 'grab';
        markDirty();
      }
    });

    canvas.addEventListener('pointerup', (ev) => {
      const wasMoved = drag.moved;
      drag.active = false;
      canvas.style.cursor = 'grab';
      try { canvas.releasePointerCapture(ev.pointerId); } catch { /* 忽略 */ }

      if (!wasMoved) {
        const rect = canvas.getBoundingClientRect();
        const hit = hitAt(ev.clientX - rect.left, ev.clientY - rect.top);
        selectedId = hit ? hit.id : null;
        renderDetail();
        markDirty();
      }
    });

    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      view.zoom = clamp(view.zoom * Math.exp(-ev.deltaY * 0.0011), 0.55, 2.6);
      markDirty();
    }, { passive: false });

    canvas.addEventListener('dblclick', resetView);

    function resetView() {
      view.rx = -0.16;
      view.ry = -0.42;
      view.zoom = 0.74;
      selectedId = null;
      detail.style.display = 'none';
      markDirty();
    }

    // ==================== 详情卡 ====================
    function renderDetail() {
      if (!selectedId) {
        detail.style.display = 'none';
        return;
      }
      const n = nodes.find((x) => x.id === selectedId);
      if (!n) {
        detail.style.display = 'none';
        return;
      }
      const color = colorOf(n);
      const busy = !!(n.activity && n.activity.busy);
      const lv = busy ? 3 : Math.min(2, (n.activity && n.activity.level) || 0);
      const lvText = busy ? '正在工作' : lv === 2 ? '刚活跃过' : '不活跃';

      const rows = [];
      if (n.sceneId) rows.push(['场景 id', n.sceneId]);
      if (n.layer) rows.push(['所属层', n.layer]);
      if (n.sessionTitle) rows.push(['会话标题', n.sessionTitle]);
      if (n.sessionId) rows.push(['会话 id', n.sessionId]);
      if (n.panels != null) rows.push(['面板数', String(n.panels)]);
      if (n.summary) rows.push(['下一步', n.summary]);
      if (n.path) rows.push(['路径', n.path]);

      detail.innerHTML = `
        <div style="display:flex;align-items:center;gap:7px;margin-bottom:8px">
          <span style="font-size:10px;padding:1px 7px;border-radius:5px;color:${color};
            border:1px solid ${color}55;background:${color}14">${KIND_LABEL[n.kind] || n.kind}</span>
          ${busy ? `<span style="font-size:10px;color:${ACCENT}">工作中</span>` : ''}
          <button type="button" data-close
            style="margin-left:auto;border:0;background:none;color:#5d7894;cursor:pointer;
            font-size:15px;padding:0 2px;line-height:1">×</button>
        </div>
        <div style="font-size:13px;font-weight:600;color:#e6f2fb;margin-bottom:5px">
          ${esc(n.label)}
        </div>
        <div style="font-size:10.5px;color:${lv >= 2 ? ACCENT : '#6a829a'};margin-bottom:8px">
          ● ${lvText}
        </div>
        ${rows.map(([k, v]) => `
          <div style="display:flex;gap:7px;margin:3px 0">
            <span style="color:#5d7894;flex:0 0 60px;flex-shrink:0">${esc(k)}</span>
            <span style="word-break:break-all;color:#b9cde0">${esc(v)}</span>
          </div>`).join('')}
        ${n.exists === false ? '<div style="color:#ef4444;margin-top:7px">⚠️ 文件不存在</div>' : ''}
      `;
      detail.querySelector('[data-close]').onclick = () => {
        selectedId = null;
        detail.style.display = 'none';
        markDirty();
      };
      detail.style.display = 'block';
    }

    // ==================== 活动流 ====================
    function renderFeed() {
      const active = nodes
        .filter((n) => n.kind === 'scene' && n.activity && (n.activity.busy || n.activity.level >= 2))
        .sort((a, b) => {
          const ba = a.activity.busy ? 1 : 0, bb = b.activity.busy ? 1 : 0;
          if (ba !== bb) return bb - ba;
          return (b.activity.level || 0) - (a.activity.level || 0);
        });

      const head = `<div style="display:flex;align-items:center;gap:6px;margin-bottom:7px;
        font-size:10.5px;color:#8ba6c0;letter-spacing:.3px">
        <span style="width:5px;height:5px;border-radius:50%;
          background:${active.length ? ACCENT : '#3d5470'};
          ${active.length ? `box-shadow:0 0 6px ${ACCENT};` : ''}"></span>
        活动流
        <em style="margin-left:auto;font-style:normal;color:${active.length ? ACCENT : '#4d6480'};font-size:9.5px">
          ${active.length ? '实时' : '空闲'}
        </em>
      </div>`;

      if (!active.length) {
        feedBox.innerHTML = head + '<div style="font-size:10.5px;color:#4d6480">暂无场景在活动</div>';
        return;
      }

      feedBox.innerHTML = head + active.slice(0, 6).map((n) => {
        const busy = !!n.activity.busy;
        return `<div style="display:flex;align-items:center;gap:6px;margin:3px 0;font-size:10.5px">
          <span style="width:4px;height:4px;border-radius:50%;flex-shrink:0;
            background:${busy ? ACCENT : '#5d7894'};
            ${busy ? `box-shadow:0 0 5px ${ACCENT};` : ''}"></span>
          <span style="color:${busy ? '#cfe8f5' : '#7d94ab'}">${esc(n.label)}</span>
          <span style="margin-left:auto;color:${busy ? ACCENT : '#4d6480'};font-size:9.5px">
            ${busy ? '工作中' : '刚活跃'}
          </span>
        </div>`;
      }).join('');
    }

    // ==================== 状态 / 图例 ====================
    function renderStatus() {
      let st = statusBox.querySelector('#neuron-stat');
      if (!st) {
        st = document.createElement('div');
        st.id = 'neuron-stat';
        st.style.cssText = 'font-size:10px;color:#4d6480;line-height:1.7;padding-left:2px;';
        statusBox.appendChild(st);
      }
      const s = graph.stats || {};
      st.textContent = `${s.nodes || 0} 节点 · ${s.edges || 0} 连线 · ${s.scenes || 0} 场景`;

      let lg = statusBox.querySelector('#neuron-legend');
      if (!lg) {
        lg = document.createElement('div');
        lg.id = 'neuron-legend';
        lg.style.cssText = 'display:flex;gap:9px;flex-wrap:wrap;font-size:9.5px;'
          + 'color:#6a829a;padding-left:2px;';
        statusBox.appendChild(lg);
      }
      // 图例：每类取一个代表色（场景类取第一个色相的样本）
      const kinds = ['layer', 'scene', 'card', 'memory', 'project', 'doc'];
      const sampleColor = (k) => k === 'scene' ? hslHex(SCENE_HUES[0], 78, 58)
        : k === 'memory' ? hslHex(SCENE_HUES[1], 72, 68)
        : k === 'card' ? hslHex(SCENE_HUES[2], 82, 62)
        : k === 'project' ? hslHex(SCENE_HUES[3], 88, 56)
        : KIND_COLOR[k];
      lg.innerHTML = kinds.map((k) => {
        const cc = sampleColor(k);
        return `<span style="display:inline-flex;align-items:center;gap:3px">
          <i style="width:6px;height:6px;border-radius:50%;background:${cc};
            box-shadow:0 0 5px ${cc}99;display:inline-block"></i>${KIND_LABEL[k]}
        </span>`;
      }).join('');
    }

    // ==================== 按钮 ====================
    const btnSpin = mkBtn('⟳ 自转', '开关自动旋转', () => {
      autoSpin = !autoSpin;
      btnSpin.style.color = autoSpin ? ACCENT : '#9fb8cf';
      btnSpin.style.borderColor = autoSpin ? rgba(ACCENT, 0.5) : 'rgba(80,140,180,.24)';
    });
    btnSpin.style.color = ACCENT;
    btnSpin.style.borderColor = rgba(ACCENT, 0.5);

    mkBtn('⤾ 复位', '复位视角', resetView);

    const btnMem = mkBtn('◐ 只看记忆', '只显示场景与记忆节点', () => {
      onlyMemory = !onlyMemory;
      btnMem.style.color = onlyMemory ? ACCENT : '#9fb8cf';
      btnMem.style.borderColor = onlyMemory ? rgba(ACCENT, 0.5) : 'rgba(80,140,180,.24)';
      markDirty();
    });

    mkBtn('↻ 重读', '重新读取记忆地图', () => { load(); });

    searchInput.oninput = () => { query = searchInput.value; markDirty(); };
    searchInput.onkeydown = (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const k = query.trim().toLowerCase();
      if (!k) return;
      const hit = nodes.find((n) =>
        `${n.label || ''} ${n.path || ''} ${n.summary || ''}`.toLowerCase().includes(k));
      if (hit) {
        selectedId = hit.id;
        renderDetail();
        markDirty();
      }
    };

    // ==================== 加载 ====================
    async function load() {
      loadingBox.style.display = 'block';
      loadingBox.textContent = '正在读取记忆星图…';
      try {
        const r = await fetch('/api/memory/map', { cache: 'no-store' });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || '加载失败');

        graph = j.data;
        nodes = (graph.nodes || []).map((n) => ({ ...n, vx: 0, vy: 0, vz: 0 }));
        edges = graph.edges || [];

        lastSig = structureSig(graph);

        resize();
        initPositions();
        layoutReady = true;

        renderStatus();
        renderFeed();
        loadingBox.style.display = 'none';
        markDirty();
      } catch (e) {
        loadingBox.textContent = '加载失败：' + e.message;
      }
    }

    // ==================== 活跃度刷新 ====================
    let refreshTimer = null;
    // ==================== 结构签名 ====================
    //
    // 2026-12-01 新增。用户要求「更新功能时，节点和线条同步更新」。
    //
    // 之前的问题：定时刷新只抄 activity，节点增删/改名/连线变化全都看不见，
    // 必须手动点「↻ 重读」。
    //
    // 做法：算一个「结构指纹」——节点 id + label + kind + 连线三元组全都算进去。
    // 指纹变了 ⇒ 说明文件系统改了 ⇒ 重建节点与布局；
    // 指纹没变 ⇒ 只更新 activity（省算力，不打断当前视角）。
    function structureSig(g) {
      const ns = (g.nodes || [])
        .map((n) => [n.id, n.kind, n.label, n.panels == null ? '' : n.panels].join('|'))
        .sort()
        .join(';');
      const es = (g.edges || [])
        .map((e) => [e.from, e.to, e.kind || ''].join('>'))
        .sort()
        .join(';');
      return ns + '#' + es;
    }


    /**
     * 定时刷新：先比结构，再更新数据。
     *
     * 结构变了 → 重建（保留当前选中项；布局按新节点重算）
     * 结构没变 → 只刷 activity（不动视角、不重排）
     */
    async function refreshMap() {
      try {
        const r = await fetch('/api/memory/map', { cache: 'no-store' });
        const j = await r.json();
        if (!j.ok) return;
        const data = j.data;

        const sig = structureSig(data);
        if (sig !== lastSig) {
          // ---- 结构变了：重建 ----
          const prevSel = selectedId;
          const oldCount = nodes.length;

          graph = data;
          nodes = (data.nodes || []).map((n) => ({ ...n, vx: 0, vy: 0, vz: 0 }));
          edges = data.edges || [];
          lastSig = sig;

          resize();
          initPositions();
          layoutReady = true;

          // 选中项还在就保留，没了就清掉
          selectedId = prevSel && nodes.some((n) => n.id === prevSel) ? prevSel : null;
          renderDetail();
          renderStatus();
          renderFeed();
          markDirty();

          if (typeof log === 'undefined' || true) {
            // 便于排查：结构变化时在控制台留一行
            try {
              console.info('[neuron] 结构已同步：' + oldCount + ' → ' + nodes.length + ' 节点');
            } catch (e) { /* 忽略 */ }
          }
          return;
        }

        // ---- 结构没变：只更新活动状态 + 文案 ----
        const fresh = new Map();
        for (const n of (data.nodes || [])) fresh.set(n.id, n);
        for (const n of nodes) {
          const f = fresh.get(n.id);
          if (!f) continue;
          n.activity = f.activity || { level: 0 };
          // 顺带把可能变化的摘要/存在性也带上（改了记忆内容时能看到）
          if (f.summary !== undefined) n.summary = f.summary;
          if (f.exists !== undefined) n.exists = f.exists;
        }
        renderFeed();
        if (selectedId) renderDetail();
        markDirty();
      } catch { /* 静默 */ }
    }

    // ==================== 启动 ====================
    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (!layoutReady && nodes.length) { initPositions(); layoutReady = true; }
      markDirty();
    });
    ro.observe(wrap);

    load().then(() => {
      refreshTimer = setInterval(refreshMap, 15000);   // 15 秒检查一次结构与活跃度
      raf = requestAnimationFrame(loop);
    });

    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      if (refreshTimer) clearInterval(refreshTimer);
      ro.disconnect();
    };
  };
})();
