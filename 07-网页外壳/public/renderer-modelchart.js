/* ============================================================================
 * renderer-modelchart.js —— 模型表现面板
 *
 * 四块：
 *   🎯 门模型      二分类 → 看准召 + PR-AUC + Top-K 捕获
 *   📊 左支类别    多分类 → 看准确率 + 宏准召 + Top-K
 *   💰 金额        回归   → 看 E 尺度 + RMSE/MAE
 *   📈 Loss 曲线   训练过程（是否收敛）
 *
 * ★ 关键设计：分类看准召，回归看误差
 *
 * ★ 为什么门模型不显示准确率：
 *   正样本率只有 0.0518%，「全猜不会买」的准确率就有 99.948%，
 *   模型 99.941% 反而更低 —— 准确率在这个场景没有决策意义。
 *   所以门模型只展示 PR-AUC / Top-K 捕获 / 阈值下的 P/R/F1。
 *   （这条来自 赛几建模全景-外部知识.md 的警示）
 *
 * 数据来源：
 *   04-运行时/data-model/loss_curves_v4.json   Loss 曲线
 *   04-运行时/data-model/模型指标.json          三类模型指标（提取模型指标.mjs 生成）
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[modelchart] 需要先加载 app.js');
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
  /** 显示成百分比 */
  function pct(v, n) {
    if (v == null || !isFinite(v)) return '—';
    return (Number(v) * 100).toFixed(n == null ? 1 : n) + '%';
  }
  /** 显示成小数 */
  function num(v, n) {
    if (v == null || !isFinite(v)) return '—';
    return Number(v).toFixed(n == null ? 4 : n);
  }

  var LOSS_FILE = 'D:\\WorkSpaces\\my-workbench\\04-运行时\\data-model\\loss_curves_v4.json';
  var MODEL_FILE = 'D:\\WorkSpaces\\my-workbench\\04-运行时\\data-model\\模型指标.json';

  async function readJson(path) {
    var r = await fetch('/api/file?p=' + encodeURIComponent(path) + '&t=' + Date.now(), { cache: 'no-store' });
    var j = await r.json();
    if (!j.ok) throw new Error(j.error || '读取失败');
    return JSON.parse(j.content);
  }

  // ============ 绘制 loss 曲线 ============
  function drawCurves(canvas, folds, opts) {
    var dpr = window.devicePixelRatio || 1;
    var cssW = canvas.clientWidth || 600;
    var cssH = canvas.clientHeight || 240;

    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    var padL = 52, padR = 14, padT = 14, padB = 28;
    var plotW = cssW - padL - padR;
    var plotH = cssH - padT - padB;
    if (!folds || !folds.length) return;

    var all = [];
    folds.forEach(function (f) {
      (f.train || []).forEach(function (v) { all.push(v); });
      (f.valid || []).forEach(function (v) { all.push(v); });
    });
    all = all.filter(function (v) { return isFinite(v); });
    if (!all.length) return;

    var yMin = Math.min.apply(null, all);
    var yMax = Math.max.apply(null, all);
    var padY = (yMax - yMin) * 0.08 || 0.1;
    yMin -= padY; yMax += padY;

    var maxIter = 0;
    folds.forEach(function (f) { maxIter = Math.max(maxIter, (f.train || []).length); });
    function xOf(i) { return padL + (maxIter <= 1 ? 0 : (i / (maxIter - 1)) * plotW); }
    function yOf(v) { return padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH; }

    ctx.strokeStyle = 'rgba(35, 40, 56, 0.9)';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var yv = yMin + (yMax - yMin) * (g / 4);
      var py = yOf(yv);
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + plotW, py); ctx.stroke();
      ctx.fillStyle = '#5a6273';
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(yv.toFixed(3), padL - 6, py + 3);
    }

    ctx.fillStyle = '#5a6273';
    ctx.textAlign = 'center';
    for (var t = 0; t <= 5; t++) {
      var it = Math.round((maxIter - 1) * (t / 5));
      ctx.fillText(String(it), xOf(it), padT + plotH + 16);
    }

    var colors = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444'];
    folds.forEach(function (f, fi) {
      var col = colors[fi % colors.length];

      if (f.train && f.train.length) {
        ctx.strokeStyle = col + '55';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        f.train.forEach(function (v, i) {
          var x = xOf(i), y = yOf(v);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (f.valid && f.valid.length) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        f.valid.forEach(function (v, i) {
          var x = xOf(i), y = yOf(v);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();

        var bi = 0, bv = f.valid[0];
        f.valid.forEach(function (v, i) { if (v < bv) { bv = v; bi = i; } });
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(xOf(bi), yOf(bv), 3, 0, Math.PI * 2); ctx.fill();
      }
    });
  }

  // ============ 渲染器 ============
  renderers.modelchart = function (body, meta) {
    body.classList.add('no-pad');
    body.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;';

    var state = {
      loss: null,
      models: null,
      loading: true,
      error: null,
      tab: 'gate',
    };

    // ---------- 顶部标签 ----------
    var top = mk('div', 'mc-top');
    var tabs = mk('div', 'mc-tabs');
    [
      ['gate', '🎯 门模型'],
      ['left', '📊 左支'],
      ['amount', '💰 金额'],
      ['loss', '📈 Loss'],
    ].forEach(function (t) {
      var b = mk('button', 'mc-tab' + (t[0] === 'gate' ? ' active' : ''));
      b.textContent = t[1];
      b.dataset.tab = t[0];
      b.onclick = function () { state.tab = t[0]; render(); };
      tabs.appendChild(b);
    });
    top.appendChild(tabs);
    var content = mk('div', 'mc-content');
    body.appendChild(top);
    body.appendChild(content);

    // ---------- 通用元件 ----------
    function card(label, value, sub, tone) {
      var c = mk('div', 'mc-card' + (tone ? ' mc-card-' + tone : ''));
      c.appendChild(mk('div', 'mc-card-label', label));
      c.appendChild(mk('div', 'mc-card-value', value));
      if (sub) c.appendChild(mk('div', 'mc-card-sub', sub));
      return c;
    }

    function cardRow(cards) {
      var row = mk('div', 'mc-cards');
      cards.forEach(function (c) { row.appendChild(c); });
      return row;
    }

    function sectionTitle(text) {
      return mk('div', 'mc-sec-title', text);
    }

    function table(headers, rows) {
      var t = mk('table', 'mc-table');
      var hd = mk('tr');
      headers.forEach(function (h) {
        var th = document.createElement('th');
        th.textContent = h;
        hd.appendChild(th);
      });
      t.appendChild(hd);
      rows.forEach(function (r) {
        var tr = mk('tr');
        r.forEach(function (cell) {
          var td = document.createElement('td');
          if (cell && typeof cell === 'object') {
            td.textContent = cell.text;
            if (cell.cls) td.className = cell.cls;
          } else {
            td.textContent = cell;
          }
          tr.appendChild(td);
        });
        t.appendChild(tr);
      });
      return t;
    }

    function topkBars(items) {
      var box = mk('div', 'mc-bars');
      items.forEach(function (it) {
        var row = mk('div', 'mc-bar-row');
        var lbl = mk('span', 'mc-bar-label', it.ratio);
        var track = mk('div', 'mc-bar-track');
        var fill = mk('div', 'mc-bar-fill');
        fill.style.width = Math.max(1, Math.min(100, (it.recall || 0) * 100)) + '%';
        track.appendChild(fill);
        var val = mk('span', 'mc-bar-val', pct(it.recall));
        row.appendChild(lbl);
        row.appendChild(track);
        row.appendChild(val);
        box.appendChild(row);
      });
      return box;
    }

    // ---------- 门模型（二分类）----------
    function renderGate() {
      var box = mk('div', 'mc-body');
      var m = state.models && state.models.gate;
      if (!m || m.error) {
        box.appendChild(mk('div', 'mc-empty mc-err', m ? m.error : '没有门模型数据'));
        return box;
      }

      box.appendChild(mk('div', 'mc-head2', m.name + ' · ' + m.desc));

      var pr = m.precisionRecall || {};
      box.appendChild(sectionTitle('分类表现（阈值 ' + num(pr.threshold) + '）'));
      box.appendChild(cardRow([
        card('精确率', pct(pr.precision), '告警里有多少真付费'),
        card('召回率', pct(pr.recall), '真付费里抓到了多少'),
        card('F1', num(pr.f1), 'P/R 调和平均', 'ok'),
      ]));

      var rk = m.ranking || {};
      box.appendChild(sectionTitle('排序能力（本场景真正的决策依据）'));
      box.appendChild(cardRow([
        card('AUC', num(rk.auc), 'CI [' + num(rk.aucLo, 3) + ', ' + num(rk.aucHi, 3) + ']', 'ok'),
        card('PR-AUC', num(rk.prAuc), '随机基线约 0.0005'),
        card('PR Lift', (rk.prLift != null ? rk.prLift + 'x' : '—'), '比随机好多少倍'),
      ]));

      box.appendChild(sectionTitle('阈值判定明细'));
      box.appendChild(table(
        ['项', '值'],
        [
          ['告警条数', esc(pr.alerts)],
          ['TP / FP / FN', esc(pr.tp) + ' / ' + esc(pr.fp) + ' / ' + esc(pr.fn)],
          ['ECE（校准误差）', num(rk.ece, 6) + '（越小越好）'],
        ]
      ));

      if (m.topk && m.topk.length) {
        box.appendChild(sectionTitle('Top-K 捕获率（取分数前 K%）'));
        box.appendChild(topkBars(m.topk));
      }

      var sc = m.scale || {};
      box.appendChild(sectionTitle('数据规模'));
      box.appendChild(table(
        ['项', '值'],
        [
          ['OOF', (sc.oofN || '?') + ' 行 / ' + (sc.oofPos || '?') + ' 正样本'],
          ['测试集', (sc.testN || '?') + ' 行 / ' + (sc.testPos || '?') + ' 正样本'],
          ['正样本率', pct(sc.posRate, 4)],
          ['训练配置', 'best_iter=' + (m.config?.bestIter || '?') + '，' + (m.config?.calibration || '?')],
        ]
      ));

      if (m.monthly && m.monthly.length) {
        box.appendChild(sectionTitle('按月稳定性'));
        box.appendChild(table(
          ['月份', 'AUC', 'PR-AUC', '样本', '正例'],
          m.monthly.map(function (x) {
            return [
              x.month,
              { text: num(x.auc, 3), cls: x.noise ? 'mc-dim' : '' },
              { text: num(x.prAuc, 3), cls: x.noise ? 'mc-dim' : '' },
              String(x.n),
              { text: String(x.pos), cls: x.noise ? 'mc-warn' : '' },
            ];
          })
        ));
      }

      if (m.note) box.appendChild(mk('div', 'mc-note', '⚠️ ' + m.note));

      return box;
    }

    // ---------- 左支类别（多分类）----------
    function renderLeft() {
      var box = mk('div', 'mc-body');
      var m = state.models && state.models.left;
      if (!m || m.error) {
        box.appendChild(mk('div', 'mc-empty mc-err', m ? m.error : '没有左支数据'));
        return box;
      }

      box.appendChild(mk('div', 'mc-head2', m.name + ' · ' + m.desc));

      var pr = m.precisionRecall || {};

      box.appendChild(sectionTitle('分类表现（5 类生产口径）'));
      box.appendChild(cardRow([
        card('准确率', pct(pr.accuracy), '基线（全猜C6）' + pct(m.baseline?.accuracy), 'ok'),
        card('宏精确率', pct(pr.precision), '5 类平均'),
        card('宏召回率', pct(pr.recall), '5 类平均'),
        card('宏 F1', num(pr.f1), '类别不平衡时更可信', 'ok'),
      ]));

      var rk = m.ranking || {};
      box.appendChild(sectionTitle('排序能力（给前 K 个候选，命中多少）'));
      box.appendChild(cardRow([
        card('Top-2 命中', pct(rk.top2), '给 2 个候选'),
        card('Top-3 命中', pct(rk.top3), '给 3 个候选', 'ok'),
      ]));

      if (m.perClass && m.perClass.length) {
        box.appendChild(sectionTitle('各类别明细'));
        box.appendChild(table(
          ['类别', '精确率', '召回率', 'F1', '样本'],
          m.perClass.map(function (x) {
            return [
              x.cls,
              pct(x.precision),
              pct(x.recall),
              num(x.f1, 3),
              String(x.support || '?'),
            ];
          })
        ));
        box.appendChild(mk('div', 'mc-note',
          'C345 = C3+C4+C5 合并（Q5 生产口径）；C6 是最大类，基线全猜它就对了 32%'));
      }

      if (m.test) {
        box.appendChild(sectionTitle('测试集（只报告一次）'));
        box.appendChild(table(
          ['指标', 'OOF', 'test'],
          [
            ['准确率', pct(pr.accuracy), pct(m.test.accuracy)],
            ['宏 F1', num(pr.f1), num(m.test.f1)],
            ['Top-3', pct(rk.top3), pct(m.test.top3)],
            ['样本数', String(pr.n || '?'), String(m.test.n || '?')],
          ]
        ));
      }

      var cfg = m.config || {};
      box.appendChild(sectionTitle('训练配置'));
      box.appendChild(table(
        ['项', '值'],
        [
          ['早停准则', cfg.earlyStop || '?'],
          ['样本权重', cfg.weight || '?'],
          ['叶子数', String(cfg.leaves || '?')],
          ['树数', String(cfg.trees || '?')],
        ]
      ));

      return box;
    }

    // ---------- 金额（回归）----------
    function renderAmount() {
      var box = mk('div', 'mc-body');
      var m = state.models && state.models.amount;
      if (!m || m.error) {
        box.appendChild(mk('div', 'mc-empty mc-err', m ? m.error : '没有金额模型数据'));
        return box;
      }

      box.appendChild(mk('div', 'mc-head2', m.name + ' · ' + m.desc));

      var p = m.primary || {};
      var inRange = p.value >= p.target[0] && p.value <= p.target[1];
      var spOk = m.ranking?.spearman >= 0.55;

      box.appendChild(sectionTitle('核心指标'));
      box.appendChild(cardRow([
        card(
          'E 尺度',
          num(p.value),
          inRange ? '✅ 在 [' + p.target[0] + ', ' + p.target[1] + ']' : '❌ 未达 [' + p.target[0] + ', ' + p.target[1] + ']',
          inRange ? 'ok' : 'bad'
        ),
        card('Spearman',
          num(m.ranking?.spearman),
          (spOk ? '✅' : '❌') + ' 达标线 0.55',
          spOk ? 'ok' : 'bad'),
      ]));

      var e = m.errors || {};
      box.appendChild(sectionTitle('误差（回归模型的核心）'));
      box.appendChild(cardRow([
        card('log1p RMSE', num(e.log1pRmse), 'v3 对照 1.3853'),
        card('log1p MAE', num(e.log1pMae), 'log 空间平均绝对误差'),
        card('原始 MAE', num(e.rawMae, 2) + ' 元', '真实金额上的平均偏差'),
      ]));

      var ci = m.escaleCi || {};
      box.appendChild(sectionTitle('E 尺度置信区间（bootstrap）'));
      box.appendChild(table(
        ['项', '值'],
        [
          ['均值', num(ci.mean)],
          ['95% CI', '[' + num(ci.lo) + ', ' + num(ci.hi) + ']'],
          ['标准差', num(ci.sd)],
        ]
      ));

      box.appendChild(sectionTitle('大额捕获能力'));
      box.appendChild(table(
        ['指标', '值'],
        [
          ['Top 1% 捕获', pct(m.ranking?.top1pct)],
          ['Top 10% 捕获', pct(m.ranking?.top10pct)],
        ]
      ));

      if (m.val) {
        box.appendChild(sectionTitle('val 集（sanity，不证达标）'));
        box.appendChild(table(
          ['项', '值'],
          [
            ['E 尺度', num(m.val.escale)],
            ['Spearman', num(m.val.spearman)],
            ['log1p RMSE', num(m.val.log1pRmse)],
          ]
        ));
        if (m.note) box.appendChild(mk('div', 'mc-note', '⚠️ ' + m.note));
      }

      var cfg = m.config || {};
      box.appendChild(sectionTitle('训练配置'));
      box.appendChild(table(
        ['项', '值'],
        [
          ['种子', String(cfg.seed || '?')],
          ['train / val', (cfg.nTrain || '?') + ' / ' + (cfg.nVal || '?')],
          ['μ 5 折 best_iter', '[' + (cfg.muBestIters || []).join(', ') + '] 中位 ' + (cfg.muMedianIter || '?')],
          ['σ² 全局', num(cfg.sigma2Global)],
          ['耗时', (cfg.elapsedSec || '?') + ' 秒'],
        ]
      ));

      return box;
    }

    // ---------- Loss 曲线 ----------
    function renderLoss() {
      var box = mk('div', 'mc-body mc-body-loss');
      var d = state.loss;
      if (!d) {
        box.appendChild(mk('div', 'mc-empty', '没有 loss 数据'));
        return box;
      }

      var meta2 = d.meta || {};
      box.appendChild(mk('div', 'mc-head2',
        d.folds.length + ' 折交叉验证 · 训练 ' + (meta2.n_train_subset || '?') + ' 行 · 早停 ' + (meta2.early_stopping || '?') + ' 轮'));

      var legend = mk('div', 'mc-legend');
      var colors = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444'];
      d.folds.forEach(function (f, i) {
        var it = mk('span', 'mc-legend-item');
        var dot = mk('i');
        dot.style.background = colors[i % colors.length];
        it.appendChild(dot);
        it.appendChild(document.createTextNode('fold' + f.fold + ' (best ' + f.best_iter + ')'));
        legend.appendChild(it);
      });
      box.appendChild(legend);

      var wrap = mk('div', 'mc-canvas-wrap');
      var cv = document.createElement('canvas');
      cv.className = 'mc-canvas';
      wrap.appendChild(cv);
      box.appendChild(wrap);

      box.appendChild(table(
        ['折', '最佳轮次', '最低 valid L2', 'train 降幅', '状态'],
        d.folds.map(function (f) {
          var t0 = f.train && f.train.length ? f.train[0] : null;
          var tN = f.train && f.train.length ? f.train[f.train.length - 1] : null;
          var drop = (t0 && tN) ? ((t0 - tN) / t0 * 100) : null;
          var v0 = f.valid && f.valid.length ? f.valid[0] : null;
          var vN = f.valid && f.valid.length ? f.valid[f.valid.length - 1] : null;
          var conv = drop > 20 && vN < v0;
          return [
            'fold' + f.fold,
            String(f.best_iter),
            num(f.best_score, 4),
            drop != null ? '−' + drop.toFixed(1) + '%' : '—',
            { text: conv ? '✅ 收敛' : '⚠️ 波动', cls: conv ? 'mc-ok' : 'mc-warn' },
          ];
        })
      ));

      requestAnimationFrame(function () {
        drawCurves(cv, d.folds, {});
      });
      return box;
    }

    // ---------- 主渲染 ----------
    function render() {
      top.querySelectorAll('.mc-tab').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tab === state.tab);
      });
      content.innerHTML = '';

      if (state.loading) {
        content.appendChild(mk('div', 'mc-empty', '读取模型数据…'));
        return;
      }
      if (state.error) {
        content.appendChild(mk('div', 'mc-empty mc-err', state.error));
        return;
      }

      if (state.tab === 'gate') content.appendChild(renderGate());
      else if (state.tab === 'left') content.appendChild(renderLeft());
      else if (state.tab === 'amount') content.appendChild(renderAmount());
      else content.appendChild(renderLoss());
    }

    var rt = null;
    window.addEventListener('resize', function () {
      if (state.tab !== 'loss') return;
      if (rt) clearTimeout(rt);
      rt = setTimeout(function () {
        var cv = content.querySelector('.mc-canvas');
        if (cv && state.loss) drawCurves(cv, state.loss.folds, {});
      }, 120);
    });

    // ---------- 加载 ----------
    (async function load() {
      render();
      try {
        var res = await Promise.all([
          readJson(LOSS_FILE).catch(function () { return null; }),
          readJson(MODEL_FILE).catch(function (e) { throw e; }),
        ]);
        state.loss = res[0];
        state.models = (res[1] && res[1].models) || null;
      } catch (e) {
        state.error = '读取失败：' + e.message + '\n\n先跑：node 04-运行时/提取模型指标.mjs';
      } finally {
        state.loading = false;
        render();
      }
    })();
  };
})();
