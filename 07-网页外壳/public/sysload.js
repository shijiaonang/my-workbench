/* 我的工作台 · 顶栏实时负载胶囊（CPU / GPU / 内存）
 *
 * 独立文件，不碰 app.js。删掉 index.html 里那一行 <script src="/sysload.js"> 就等于卸载。
 *
 * 后端：GET /api/sys/load（server.mjs），一次返回三样
 * 前端：每 1 秒拉一次；页面在后台标签页里不拉，切回来立刻补一次
 */

(function () {
  'use strict';

  var box = document.getElementById('sysload');
  if (!box) return;

  var TICK_MS = 1000;
  var segs = {};
  Array.prototype.forEach.call(box.querySelectorAll('.seg'), function (s) {
    segs[s.dataset.k] = { el: s, val: s.querySelector('.val'), bar: s.querySelector('.bar > i') };
  });

  var busy = false;   // 上一次还没回来就别再发，避免请求堆积
  var fails = 0;      // 连续失败次数，用来在胶囊上显示「断」
  var timer = null;

  /** 把 0~100 映射成细条长度 + 颜色档位 */
  function paint(key, percent, text) {
    var s = segs[key];
    if (!s) return;
    var p = Number(percent);
    if (!isFinite(p)) p = 0;
    p = Math.max(0, Math.min(100, p));
    s.val.textContent = text;
    s.bar.style.width = p.toFixed(1) + '%';
    s.el.classList.toggle('hot', p >= 85);
    s.el.classList.toggle('warm', p >= 60 && p < 85);
  }

  function markOffline(on) {
    box.classList.toggle('offline', on);
    if (on) {
      Object.keys(segs).forEach(function (k) {
        segs[k].val.textContent = '—';
        segs[k].bar.style.width = '0%';
        segs[k].el.classList.remove('hot', 'warm');
      });
    }
  }

  function tip(cpu, mem, gpu) {
    var lines = [];
    lines.push('CPU  ' + cpu.percent + '%  ·  ' + cpu.cores + ' 线程');
    lines.push('内存  ' + mem.usedMB + ' / ' + mem.totalMB + ' MB  (' + mem.percent + '%)');
    if (gpu && gpu.available) {
      lines.push('GPU  ' + gpu.util + '%  ·  显存 ' + gpu.memUsedMB + ' / ' + gpu.memTotalMB + ' MB');
      lines.push('      ' + gpu.name + (gpu.temp != null ? '  ·  ' + gpu.temp + '°C' : ''));
    } else {
      lines.push('GPU  不可用' + (gpu && gpu.error ? '（' + gpu.error + '）' : ''));
    }
    lines.push('');
    lines.push('每秒刷新 · 数据来自本机 /api/sys/load');
    return lines.join('\n');
  }

  function render(d) {
    if (!d || !d.ok) throw new Error('返回格式不对');

    paint('cpu', d.cpu.percent, Math.round(d.cpu.percent) + '%');

    paint('mem', d.mem.percent, Math.round(d.mem.percent) + '%');

    if (d.gpu && d.gpu.available) {
      paint('gpu', d.gpu.util, Math.round(d.gpu.util) + '%');
      segs.gpu.el.title = '显存 ' + d.gpu.memUsedMB + ' / ' + d.gpu.memTotalMB + ' MB';
    } else {
      paint('gpu', 0, '—');
      segs.gpu.el.title = (d.gpu && d.gpu.error) || 'GPU 不可用';
      segs.gpu.el.classList.add('na');
    }
    if (d.gpu && d.gpu.available) segs.gpu.el.classList.remove('na');

    box.title = tip(d.cpu, d.mem, d.gpu);
  }

  async function poll(force) {
    if (busy) return;
    // 页面在后台（窗口最小化 / 被挡住）：不浪费 CPU。
    // 例外：第一次和刚切回前台时必须拉，否则胶囊会一直停在「—」。
    if (document.hidden && !force) return;
    busy = true;
    try {
      var r = await fetch('/api/sys/load', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      render(await r.json());
      if (fails > 0) markOffline(false);
      fails = 0;
    } catch (e) {
      fails++;
      if (fails >= 3) markOffline(true);   // 连挂 3 次才认输，避免一闪一闪
    } finally {
      busy = false;
    }
  }

  function start() {
    if (timer) clearInterval(timer);
    timer = setInterval(function () { poll(false); }, TICK_MS);
  }

  // 切回前台立刻补一次，不用等下一拍
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) poll(true);
  });
  window.addEventListener('focus', function () { poll(true); });

  // 首次：无论窗口当前是否在前台，都先拉一次（服务端会现场采 120ms CPU）
  poll(true).then(start);
})();
