/**
 * dsh-proxy.mjs —— 把本机的 DSH Web 反代到工作台同源路径 /dsh/ 下
 *
 * 为什么需要它：
 *   DSH 桌面版每次启动随机生成 launchToken，只通过 IPC 交给 Electron 渲染进程，
 *   不落盘、不打印、不进环境变量。所以工作台拿不到 ?token=，AI 面板一直是空表单。
 *
 * 但 DSH 的鉴权是双通道的（见 @deepseek-ai/dsh-client-connection 的 BrowserAuth）：
 *   1) GET /?token=<launchToken>  → 303 + Set-Cookie（一次性换 cookie）
 *   2) Cookie: dsh-auth-<b64url(sha256(authority))>=v1.<body>.<hmac>
 *      HMAC 的签名密钥持久化在 $DSH_HOME/.credentials.yaml，重启不变。
 *
 *   所以第 2 条路可以自己签：读 secret → 按 authority 算 cookie 名 → 签一个 30 天的。
 *   实测 GET / → 200，能拿到完整 index.html。
 *
 * 于是这里把 /dsh/* 反代到 127.0.0.1:62508，每次请求自动注入我们签的 cookie。
 * 好处：
 *   - 工作台和 DSH 变成同源 → 浏览器 iframe 可以直接嵌，且 localStorage 钉会话生效
 *   - 用户不用粘任何 token
 *
 * 依赖：只用 node:内置模块（http/https/net/crypto/fs/path）。
 */

import { createHmac, createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect } from 'node:net';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// ---------- 常量 ----------
const PREFIX = '/dsh';                 // 工作台里的挂载点
const COOKIE_PREFIX = 'dsh-auth-';
const COOKIE_VERSION = 1;
const SECRET_BYTES = 32;
const COOKIE_DAYS = 29;                // DSH 默认上限 30 天，留 1 天余量
const DAY_MS = 86400000;

// ---------- 找 DSH 家目录 ----------
export function resolveDshHome() {
  const env = process.env.DSH_HOME;
  if (env && existsSync(join(env, '.credentials.yaml'))) return env;
  const home = join(homedir(), '.dsh');
  if (existsSync(join(home, '.credentials.yaml'))) return home;
  return env || home;
}

// ---------- 读 secret ----------
/**
 * 从 .credentials.yaml 里掏出 client-connection/browser-session 的 secret。
 * 不引入 yaml 依赖，只按缩进定位这一段（文件由 DSH 自己写，格式稳定）。
 */
export function readBrowserSecret(dshHome = resolveDshHome()) {
  const file = join(dshHome, '.credentials.yaml');
  if (!existsSync(file)) return { ok: false, error: `找不到 ${file}` };
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let inside = false;
  let depth = -1;
  for (const line of lines) {
    if (!inside) {
      if (/^\s*client-connection\/browser-session:\s*$/.test(line)) {
        inside = true;
        depth = line.match(/^\s*/)[0].length;
      }
      continue;
    }
    const indent = line.match(/^\s*/)[0].length;
    const trimmed = line.trim();
    if (trimmed && indent <= depth) break;          // 回到同级 → 这段结束
    const m = /^secret:\s*(\S+)\s*$/.exec(trimmed);
    if (m) return { ok: true, secret: m[1], file };
  }
  return { ok: false, error: `${file} 里没有 client-connection/browser-session 的 secret` };
}

// ---------- 签 cookie ----------
const b64url = (buf) =>
  Buffer.from(buf).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function decodeB64url(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replaceAll('-', '+').replaceAll('_', '/') + pad, 'base64');
}

/** authority 形如 "127.0.0.1:62508"，与 HTTP 的 Host 头一致 */
export function mintCookie(secretStr, authority, days = COOKIE_DAYS) {
  const secret = decodeB64url(secretStr);
  if (secret.byteLength !== SECRET_BYTES) {
    throw new Error(`secret 长度不对：${secret.byteLength} 字节，应为 ${SECRET_BYTES}`);
  }
  const now = Date.now();
  const payload = {
    version: COOKIE_VERSION,
    authority,
    issuedAt: now,
    expiresAt: now + days * DAY_MS,
  };
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64url(createHmac('sha256', secret).update(body).digest());
  const name = COOKIE_PREFIX + b64url(createHash('sha256').update(authority).digest());
  return { name, value: `v${COOKIE_VERSION}.${body}.${sig}` };
}

// ---------- 目标 ----------
/**
 * DSH 的地址。优先 DSH_WEB_URL 环境变量（DSH 会自己注入这个），
 * 否则试 62508 起的一小段端口。
 */
export function candidateBases() {
  const out = [];
  const env = process.env.DSH_WEB_URL;
  if (env) { try { out.push(new URL(env).origin); } catch {} }
  // 本机实际：dsh web 默认监听 3080（桌面版才用 62508 起的随机端口）。
  // 2026-11-04 实测：自签 cookie 对 3080 返回 200 + 38KB 页面，完全有效。
  const ports = String(process.env.DSH_PORTS || '3080,3081,3082,3083').split(',');
  for (const p of ports) {
    const n = Number(String(p).trim());
    if (n > 0) out.push(`http://127.0.0.1:${n}`);
  }
  for (let p = 62508; p <= 62512; p++) out.push(`http://127.0.0.1:${p}`);
  out.push('http://127.0.0.1:8326');
  return [...new Set(out)];
}

let cachedTarget = null;
let cachedAt = 0;
const TARGET_TTL = 3000;   // 2026-12-02：30s → 3s，减少 DSH 重启后旧端口残留窗口

/** 探一下哪个 base 真的能通（带我们签的 cookie 请求 /，看有没有 DSH 的标记） */
export async function detectTarget(secret) {
  if (cachedTarget && Date.now() - cachedAt < TARGET_TTL) return cachedTarget;
  for (const base of candidateBases()) {
    const u = new URL(base);
    const authority = u.host;
    let ck;
    try { ck = mintCookie(secret, authority); } catch { continue; }
    try {
      const r = await fetch(`${base}/`, {
        headers: { cookie: `${ck.name}=${ck.value}` },
        signal: AbortSignal.timeout(2500),
      });
      if (!r.ok) continue;
      const t = await r.text();
      if (!t.includes('__DSH_CONTACT_CONFIG__') && !t.includes('dsh')) continue;
      cachedTarget = { base, authority, protocol: u.protocol };
      cachedAt = Date.now();
      return cachedTarget;
    } catch { /* 试下一个 */ }
  }
  return null;
}

/** 清掉探测缓存（DSH 重启换端口时用） */
export function invalidateTarget() {
  cachedTarget = null;
  cachedAt = 0;
}

// ---------- 反向代理：普通请求 ----------
function pickRequestImpl(protocol) {
  return protocol === 'https:' ? httpsRequest : httpRequest;
}

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

/**
 * 处理一条 /dsh/* 请求。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{secret:string, target:{base:string,authority:string,protocol:string}}} ctx
 */
export function proxyHttp(req, res, ctx, originalUrl, getFreshCtx) {
  const { secret } = ctx;
  const u = new URL(originalUrl, 'http://placeholder');
  let upstreamPath = u.pathname.slice(PREFIX.length);
  if (upstreamPath === '') upstreamPath = '/';
  const pinSid = u.searchParams.get('pin');

  // ★ 只剔除 pin，其余 query 一字不动 —— 保住 DSH 的 /plugins/??a,b&rev= 拼接语法
  const fwdSearch = (() => {
    const raw = u.search;
    if (!raw) return '';
    if (!pinSid) return raw;
    const cleaned = raw
      .replace(/([?&])pin=[^&]*/g, '$1')
      .replace(/[?&]$/, '')
      .replace(/&&+/g, '&')
      .replace(/\?&/, '?');
    return cleaned === '?' || cleaned === '' ? '' : cleaned;
  })();
  const full = upstreamPath + fwdSearch;

  const wantHtml = pinSid && /^session-[0-9a-f-]{20,}$/i.test(pinSid)
    && upstreamPath === '/' && req.method === 'GET';

  // GET/HEAD 无 body，可以在 401 后安全地"重新探测 + 重放一次"。
  // 有 body 的请求不做重放（body 已被消费，重放会丢数据）。
  const canRetry = (req.method === 'GET' || req.method === 'HEAD')
    && typeof getFreshCtx === 'function';

  /** 过滤上游响应头：去掉 hop-by-hop、set-cookie、content-encoding */
  const outHeaders = (src, dropLength) => {
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      if (HOP_BY_HOP.has(k)) continue;
      if (k === 'set-cookie') continue;
      if (k === 'content-encoding') continue;
      if (dropLength && (k === 'content-length' || k === 'etag')) continue;
      out[k] = v;
    }
    return out;
  };

  /**
   * 发一次请求。
   *
   * ★★ 2026-12-02 核心修复 ★★
   * DSH 每次重启会换监听端口，而 detectTarget 的结果被缓存（旧 30 秒）。
   * 缓存里的旧端口已经不是 DSH 了 → BrowserAuth 校验 Host 与 cookie.authority
   * 不符 → 直接 401 "dsh web authentication required"。
   * 用户看到的就是「切换场景 / 刷新一下就白屏要求粘 token」。
   *
   * 现在：收到 401 且是 auth 拒绝 → invalidateTarget() 清缓存 →
   * 强制重新探测 → 用新目标重放一次。用户完全无感。
   */
  function attempt(target, attemptNo) {
    let ck;
    try { ck = mintCookie(secret, target.authority); }
    catch (e) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`签 cookie 失败：${e.message}`);
      }
      return;
    }

    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(k)) continue;
      if (k === 'host' || k === 'cookie' || k === 'accept-encoding'
          || k === 'referer' || k === 'origin') continue;
      headers[k] = v;
    }
    headers.host = target.authority;
    headers.cookie = `${ck.name}=${ck.value}`;

    const impl = pickRequestImpl(target.protocol);
    const up = impl({
      protocol: target.protocol,
      hostname: new URL(target.base).hostname,
      port: new URL(target.base).port || 80,
      method: req.method,
      path: full,
      headers,
    }, (upRes) => {
      const status = upRes.statusCode || 502;

      // ---- 401 自愈分支 ----
      if (status === 401 && attemptNo === 0 && canRetry) {
        const chunks = [];
        upRes.on('data', (c) => chunks.push(c));
        upRes.on('end', () => {
          const buf = Buffer.concat(chunks);
          const isAuthReject = /authentication required/i.test(buf.toString('utf8'));
          if (!isAuthReject) {
            res.writeHead(status, outHeaders(upRes.headers, false));
            res.end(buf);
            return;
          }
          invalidateTarget();
          Promise.resolve(getFreshCtx(true)).then((fresh) => {
            if (fresh && fresh.ok && fresh.target) {
              // 用重新探测到的目标重放（最多一次，避免死循环）
              attempt(fresh.target, 1);
            } else {
              res.writeHead(status, outHeaders(upRes.headers, false));
              res.end(buf);
            }
          }).catch(() => {
            res.writeHead(status, outHeaders(upRes.headers, false));
            res.end(buf);
          });
        });
        return;
      }

      const ct = String(upRes.headers['content-type'] || '');
      const isHtml = /text\/html/i.test(ct) && status === 200;

      if (!(wantHtml && isHtml)) {
        res.writeHead(status, outHeaders(upRes.headers, false));
        upRes.pipe(res);
        return;
      }

      // ---- 注入模式：收完整 HTML → <body> 开头塞钉会话脚本 ----
      const chunks = [];
      upRes.on('data', (c) => chunks.push(c));
      upRes.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8');
        const inject = `<script>(function(){try{`
          + `localStorage.setItem('dsh.sessions.current',JSON.stringify({sessionId:${JSON.stringify(pinSid)}}));`
          + `}catch(e){}})();</script>`;
        // 必须插在 <body> 开头：DSH 模块加载器要求第一个 <script> 是它的
        // client-modules preload，抢了会报 "HTML did not preload ..."
        if (/<body[^>]*>/i.test(html)) html = html.replace(/<body[^>]*>/i, (m) => m + inject);
        else if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => m + inject);
        else html = inject + html;

        const out = outHeaders(upRes.headers, true);
        out['content-length'] = Buffer.byteLength(html, 'utf8');
        out['cache-control'] = 'no-store';
        res.writeHead(status, out);
        res.end(html);
      });
    });

    up.on('error', (e) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`DSH 反代失败：${e.message}\n（DSH 桌面版还开着吗？）`);
      } else {
        try { res.end(); } catch {}
      }
    });

    if (req.method === 'GET' || req.method === 'HEAD') up.end();
    else req.pipe(up);
  }

  attempt(ctx.target, 0);
}

// ---------- 反向代理：WebSocket upgade ----------
/**
 * DSH 的实时通道是 /api/remote.mux（WebSocket）。
 * node:http 的 server 会抛 upgrade 事件，这里手工打隧道。
 */
export function proxyUpgrade(req, socket, head, ctx, originalUrl) {
  const { target, secret } = ctx;
  const u = new URL(originalUrl, 'http://placeholder');
  let upstreamPath = u.pathname.slice(PREFIX.length);
  if (upstreamPath === '') upstreamPath = '/';
  const full = upstreamPath + (u.search || '');

  const ck = mintCookie(secret, target.authority);
  const t = new URL(target.base);

  const upstream = netConnect(Number(t.port) || 80, t.hostname, () => {
    const lines = [`${req.method} ${full} HTTP/1.1`, `Host: ${target.authority}`];
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase();
      if (lk === 'host' || lk === 'cookie' || lk === 'origin' || lk === 'referer') continue;
      if (Array.isArray(v)) v.forEach((one) => lines.push(`${k}: ${one}`));
      else lines.push(`${k}: ${v}`);
    }
    lines.push(`Cookie: ${ck.name}=${ck.value}`);
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  upstream.on('error', () => { try { socket.destroy(); } catch {} });
  socket.on('error', () => { try { upstream.destroy(); } catch {} });
}

export const DSH_PROXY_PREFIX = PREFIX;

// 给路由用：是不是该走反代
export function isProxyPath(pathname) {
  return pathname === PREFIX || pathname.startsWith(PREFIX + '/');
}
