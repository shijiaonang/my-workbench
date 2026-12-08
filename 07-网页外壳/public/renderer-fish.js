/* ============================================================================
 * renderer-fish.js —— 养鱼健康看板
 *
 * 数据来源：02-场景/养鱼/健康数据.json（由 健康数据.mjs 生成）
 * 面板配置：
 *   { "type": "fishhealth", "dataPath": "02-场景/养鱼/健康数据.json" }
 *
 * 展示：
 *   · 顶部健康分 + 结论
 *   · 告警列表（error / warn / info 三色）
 *   · 运行时四连（DSH / NapCat / QQ / OneBot）
 *   · 上下文健康（大小、turn 数、最后活动）
 *   · 记忆（人设、日记条数）
 *   · 管道（待审、未发出回话）
 *   · 备份状态
 *   · 一个「立即刷新」按钮（重新跑采集器）
 * ========================================================================== */
(function () {
  if (typeof renderers === 'undefined') {
    console.error('[fish] renderers 未就绪')
    return
  }

  const C = {
    ok: '#22c55e',
    warn: '#f59e0b',
    err: '#ef4444',
    info: '#60a5fa',
    dim: 'var(--muted, #888)',
    line: 'var(--border, #333)',
    bg: 'var(--panel, transparent)',
  }

  function conf(meta) {
    return {
      dataPath: meta.dataPath || '02-场景/养鱼/健康数据.json',
      script: meta.script || '02-场景/养鱼/健康数据.mjs',
    }
  }

  function bar(v, max = 100, color) {
    const pct = Math.max(0, Math.min(100, (Number(v) || 0) / max * 100))
    return `<div style="height:6px;background:${C.line};border-radius:3px;overflow:hidden;margin-top:6px">
      <div style="height:100%;width:${pct}%;background:${color};transition:width .3s"></div>
    </div>`
  }

  function badge(text, color) {
    return `<span style="display:inline-block;padding:1px 7px;border-radius:9px;font-size:11px;
      background:${color}22;color:${color};border:1px solid ${color}55;white-space:nowrap">${text}</span>`
  }

  function row(label, value, extra = '') {
    return `<div style="display:flex;justify-content:space-between;gap:10px;padding:4px 0;
      border-bottom:1px solid ${C.line}22;font-size:12px">
      <span style="color:${C.dim}">${label}</span>
      <span style="text-align:right">${value}${extra}</span>
    </div>`
  }

  function section(title, body, icon = '') {
    return `<div style="margin-bottom:14px">
      <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:var(--fg,#ddd)">
        ${icon ? icon + ' ' : ''}${title}
      </div>
      ${body}
    </div>`
  }

  function render(root, data) {
    if (!data) {
      root.innerHTML = `<div style="padding:20px;color:${C.dim};font-size:13px;line-height:1.8">
        还没有健康数据。<br>
        点下面的按钮生成，或者手动跑：<br>
        <code style="background:${C.line}44;padding:2px 6px;border-radius:3px">node 02-场景/养鱼/健康数据.mjs</code>
      </div>`
      return
    }

    const s = data.score ?? 0
    const sColor = s >= 90 ? C.ok : s >= 70 ? C.warn : C.err
    const alerts = Array.isArray(data.alerts) ? data.alerts : []
    const checks = Array.isArray(data.checks) ? data.checks : []

    const alertColor = (lv) => lv === 'error' ? C.err : lv === 'warn' ? C.warn : C.info

    root.innerHTML = `
      <div style="padding:12px;overflow:auto;height:100%;font-size:12px">

        <!-- 健康分 -->
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;
          padding:12px;border:1px solid ${sColor}44;border-radius:8px;background:${sColor}0d">
          <div style="font-size:34px;font-weight:700;color:${sColor};line-height:1">${s}</div>
          <div style="flex:1">
            <div style="font-weight:600;font-size:14px;color:${sColor}">${data.verdict || ''}</div>
            <div style="color:${C.dim};margin-top:2px">
              ${checks.filter(c => c.ok).length}/${checks.length} 项通过
              · 更新于 ${data.generatedAtISO ? new Date(data.generatedAtISO).toLocaleTimeString('zh-CN') : '?'}
            </div>
            ${bar(s, 100, sColor)}
          </div>
        </div>

        <!-- 告警 -->
        ${alerts.length ? section(`告警（${alerts.length}）`, alerts.map(a => `
          <div style="display:flex;gap:8px;padding:6px 8px;margin-bottom:4px;border-radius:5px;
            background:${alertColor(a.level)}14;border-left:3px solid ${alertColor(a.level)}">
            <span style="color:${alertColor(a.level)};font-size:11px;font-weight:600;min-width:38px">
              ${a.level === 'error' ? '错误' : a.level === 'warn' ? '注意' : '提示'}
            </span>
            <span style="flex:1;line-height:1.5">${a.text}</span>
          </div>`).join(''), '⚠️') : `
          <div style="padding:8px;color:${C.ok};background:${C.ok}0d;border-radius:5px;margin-bottom:14px">
            ✅ 没有告警
          </div>`}

        <!-- 运行时 -->
        ${section('运行时', `
          ${row('DSH 进程', data.runtime.dsh.running
            ? badge('运行中', C.ok) + ` <span style="color:${C.dim}">PID ${data.runtime.dsh.pid}</span>`
            : badge('未运行', C.err))}
          ${row('NapCat WebUI', data.runtime.napcat.webui
            ? badge('通', C.ok) + (data.runtime.napcat.authed ? '' : ` ${badge('认证失败', C.err)}`)
            : badge('不通', C.err))}
          ${row('QQ 登录', data.runtime.napcat.isLogin
            ? badge(data.runtime.napcat.nick || '已登录', C.ok) + ` <span style="color:${C.dim}">${data.runtime.napcat.uin || ''}</span>`
            : badge(data.runtime.napcat.phase || '未登录', C.err))}
          ${row('QQ 内核', data.runtime.napcat.coreReady ? badge('就绪', C.ok) : badge('未就绪', C.err))}
          ${row('OneBot', data.runtime.onebot.ok
            ? badge('通', C.ok) + ` <span style="color:${C.dim}">${data.runtime.onebot.nick || ''}</span>`
            : badge('端口不通', C.err))}
          ${row('通道连接', data.runtime.channel.connected
            ? badge('正常', C.ok)
            : badge(`断开 · 失败${data.runtime.channel.failures || 0}次`, C.err))}
        `, '🔌')}

        <!-- 上下文 -->
        ${section('上下文健康', data.session && data.session.exists ? `
          ${row('会话 ID', `<code style="font-size:11px;color:${C.dim}">${(data.session.sessionId || '').substring(0, 12)}…</code>`)}
          ${row('上下文大小', `<b style="color:${data.session.sizeMB > 5 ? C.warn : C.ok}">${data.session.sizeMB} MB</b>`)}
          ${row('轮次 / 消息', `${data.session.turns ?? '?'} / ${data.session.messages ?? '?'}`)}
          ${row('最后活动', data.session.ageMin !== null
            ? `${data.session.ageMin < 60 ? data.session.ageMin + ' 分钟前' : Math.round(data.session.ageMin / 60) + ' 小时前'}`
            : '?')}
          ${row('人设已注入', data.session.personaHash
            ? badge(data.session.personaHash, C.ok)
            : badge('未注入', C.warn))}
        ` : `<div style="color:${C.warn};padding:6px">⚠️ 还没建立会话</div>`, '🧠')}

        <!-- 记忆 -->
        ${section('记忆', `
          ${row('人设文件', data.memory.persona.exists
            ? `${data.memory.persona.chars} 字符`
            : badge('缺失', C.err))}
          ${row('日记', data.memory.files['whale-diary.md'].exists
            ? `<b>${data.memory.files['whale-diary.md'].entries}</b> 条记录
               <span style="color:${C.dim}">(${data.memory.files['whale-diary.md'].sizeBytes} 字节)</span>`
            : badge('缺失', C.err))}
          ${row('私密日记', `${data.memory.files['whale-diary-private.md'].entries} 条`)}
          ${row('规则', `${data.memory.files['whale-rules.md'].entries} 条`)}
        `, '📔')}

        <!-- 管道 -->
        ${section('回复管道', `
          ${row('未发出的回话', data.pipeline.replyFile.hasUnsent
            ? badge(`${data.pipeline.replyFile.sizeBytes} 字节待发`, C.warn)
            : badge('空闲', C.ok))}
          ${row('待审队列', data.pipeline.pending.count > 0
            ? badge(`${data.pipeline.pending.count} 条`, C.warn)
            : badge('空', C.ok))}
          ${row('唤醒日志', data.pipeline.wakeLog.exists
            ? `${(data.pipeline.wakeLog.sizeBytes / 1024).toFixed(1)} KB`
            : '无')}
        `, '📮')}

        <!-- 配置 -->
        ${section('当前配置', `
          ${row('主人', data.config.owner || badge('未配', C.err))}
          ${row('机器人', data.config.self || '?')}
          ${row('好友策略', data.config.allowAllFriends
            ? badge('全部好友可聊', C.info)
            : badge(`${(data.config.allowedUsers || []).length} 人白名单`, C.info))}
          ${row('群聊', (data.config.groups || []).length
            ? (data.config.groups || []).map(g => g.name || g.id).join('、')
            : badge('未配群', C.warn))}
        `, '⚙️')}

        <!-- 备份 -->
        ${section('备份', !data.backup.exists || !data.backup.latest
          ? `<div style="color:${C.warn};padding:6px">还没有备份</div>`
          : `
            ${row('备份数', data.backup.count + ' 份')}
            ${row('最近备份', data.backup.latest.ageMin < 60 * 24
              ? `${Math.round(data.backup.latest.ageMin / 60)} 小时前`
              : `${Math.round(data.backup.latest.ageMin / 60 / 24)} 天前`)}
            ${row('大小', `${(data.backup.latest.sizeBytes / 1024 / 1024).toFixed(1)} MB`)}
          `, '💾')}

        <!-- 检查明细 -->
        ${section('检查明细', checks.map(c => `
          <div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;font-size:11.5px">
            <span>${c.ok ? '✅' : '❌'} ${c.name}</span>
            <span style="color:${C.dim};text-align:right">${c.detail || ''}</span>
          </div>`).join(''), '🔍')}

      </div>`

    // 顶部工具栏（刷新按钮）
    const bar2 = el('div')
    bar2.style.cssText = `display:flex;gap:8px;align-items:center;padding:6px 12px;
      border-bottom:1px solid ${C.line};font-size:12px`
    bar2.innerHTML = `
      <span style="color:${C.dim}">养鱼健康</span>
      <span style="flex:1"></span>
      <button class="fish-refresh" style="padding:3px 10px;border-radius:5px;cursor:pointer;
        border:1px solid ${C.line};background:${C.line}33;color:inherit;font-size:12px">刷新数据</button>
    `
    root.prepend(bar2)
  }

  renderers.fishhealth = (body, meta) => {
    const cfg = conf(meta)
    const wrap = el('div')
    wrap.style.cssText = 'height:100%;display:flex;flex-direction:column;overflow:hidden'
    body.appendChild(wrap)

    const inner = el('div')
    // ★ 2026-11-12：原来是 overflow:hidden。
    //   健康看板有 9 个区块（告警/运行时/上下文/记忆/管道/配置/备份/检查明细），
    //   内容比面板高，overflow:hidden 会把下半部分直接裁掉 —— 用户看到的就是
    //   「健康检测没了」。改成 auto，超高时面板内部出滚动条。
    inner.style.cssText = 'flex:1;overflow-y:auto;overflow-x:hidden;min-height:0'
    wrap.appendChild(inner)

    /**
     * 读健康数据。
     *
     * ★ 2026-11-12 改：原来读 /api/file 直接拿 JSON 文本；
     *   现在改读 /api/fish/health —— 它除了数据还带回「采集器状态」，
     *   而且服务端已经挂了每 60 秒的后台采集，面板只要盯着 generatedAt 变没变即可。
     *
     * @param {boolean} quiet  静默刷新（不清屏、不显示"读取中"）
     */
    let lastStamp = 0
    const load = async (quiet) => {
      if (!quiet) inner.innerHTML = `<div style="padding:20px;color:${C.dim}">读取中…</div>`

      let data = null
      let collector = null
      try {
        const r = await fetch('/api/fish/health?t=' + Date.now())
        if (r.ok) {
          const j = await r.json()
          if (j && j.ok) { data = j.data; collector = j.collector }
          else console.warn('[fish]', j && j.error)
        }
      } catch (e) { console.warn('[fish] 读取失败', e) }

      if (!data) {
        // 文件不存在 → 告诉用户怎么生成，并给个「立即采集」按钮（现在服务端能代跑了）
        inner.innerHTML = `<div style="padding:20px;color:${C.dim};font-size:13px;line-height:1.9">
          还没有健康数据。<br><br>
          点下面的按钮让服务端采一次（约 1 秒）：<br>
          <code style="display:inline-block;margin-top:6px;background:${C.line}44;
            padding:5px 9px;border-radius:4px;font-size:12px">node 02-场景/养鱼/健康数据.mjs</code>
        </div>`
        const btn = el('button')
        btn.textContent = '立即采集'
        btn.style.cssText = `margin:0 10px 10px;padding:6px 14px;border-radius:5px;cursor:pointer;
          border:1px solid ${C.line};background:${C.line}33;color:inherit`
        btn.onclick = async () => {
          btn.textContent = '采集中…'; btn.disabled = true
          try { await fetch('/api/fish/refresh', { method: 'POST' }) } catch {}
          await load(false)
        }
        inner.appendChild(btn)
        return
      }

      // 静默刷新时，数据没变就不重绘（避免滚动位置被重置）
      const stamp = data.generatedAt || 0
      if (quiet && stamp === lastStamp) return
      lastStamp = stamp

      inner.innerHTML = ''
      render(inner, data)

      const rf = inner.querySelector('.fish-refresh')
      if (rf) {
        // 「立即刷新」：让服务端重跑一次采集（约 1 秒），然后重新读
        rf.onclick = async () => {
          rf.textContent = '采集中…'
          rf.disabled = true
          try {
            await fetch('/api/fish/refresh', { method: 'POST' })
          } catch (e) { console.warn('[fish] 采集失败', e) }
          await load(false)
        }
      }
    }

    load(false)

    // 每 20 秒静默轮询一次：
    //   服务端每 60 秒在后台采一次，前端 20 秒拉一次状态。
    //   数据变了（generatedAt 变了）才重绘，没变什么都不做 —— 不会打断你滚动。
    const timer = setInterval(() => {
      if (!document.body.contains(wrap)) {
        clearInterval(timer)
        return
      }
      // 面板被切走（display:none）时也跳过，省得白跑
      if (wrap.offsetParent === null) return
      load(true)
    }, 20000)
  }

  console.log('[fish] fishhealth 渲染器已注册')
})()
