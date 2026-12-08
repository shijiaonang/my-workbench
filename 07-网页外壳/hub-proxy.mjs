/**
 * hub-proxy.mjs —— 把 `/dsh-plugin-hub/*` 转发给 DSH
 *
 * 为什么需要它：
 *   「插件市场」（dsh-plugin）的浏览器端代码用的是**绝对路径**：
 *       const PROXY_BASE = '/dsh-plugin-hub/catalog'
 *   它假设自己跑在 DSH 的根路径下。
 *
 *   但我们的工作台把 DSH 挂在 `/dsh/` 前缀后面（反代），
 *   于是浏览器请求 `/dsh-plugin-hub/catalog` 打到了工作台自己的服务上 ⇒ 404，
 *   界面就显示「插件数据加载失败」（这个提示是误导，其实不是网络问题）。
 *
 * 修法：
 *   在工作台服务里把 `/dsh-plugin-hub/*` 也转发到 DSH，路径原样带过去。
 *
 * 安全：
 *   DSH 的 isSameOrigin() 对「没有 Origin 头」的请求放行（它预期 Electron 宿主
 *   转发时不带），所以这里**主动去掉 origin / referer**，与 /dsh/ 反代同一套做法。
 */

import { mintCookie } from './dsh-proxy.mjs';

/** 需要转发的路径前缀。只有这一个 —— 不做通配，避免变成开放代理。 */
export const HUB_PROXY_PREFIX = '/dsh-plugin-hub';

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

/** 这个路径要不要走插件市场转发 */
export function isHubPath(pathname) {
  return pathname === HUB_PROXY_PREFIX || pathname.startsWith(HUB_PROXY_PREFIX + '/');
}

/**
 * 把请求转发给 DSH 的 /dsh-plugin-hub/*
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{target: {base: string, authority: string}, secret: string}} ctx  dshProxyContext() 的返回
 * @param {string} originalUrl  原始 req.url（含 query）
 */
export async function proxyHub(req, res, ctx, originalUrl) {
  const { target, secret } = ctx;

  // 路径原样转发（不剥前缀 —— DSH 自己就是认 /dsh-plugin-hub/...）
  const u = new URL(originalUrl, 'http://placeholder');
  const upstreamUrl = target.base + u.pathname + u.search;

  // 组请求头：去掉 hop-by-hop、Host、Cookie、Origin、Referer、Accept-Encoding
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(k)) continue;
    if (k === 'host') continue;
    if (k === 'cookie') continue;
    if (k === 'origin') continue;          // ★ 关键：去掉后 isSameOrigin() 会放行
    if (k === 'referer') continue;
    if (k === 'accept-encoding') continue; // 不压缩，省得解压
    headers[k] = v;
  }

  // 带上我们自签的 DSH cookie
  try {
    const ck = mintCookie(secret, target.authority);
    headers.cookie = `${ck.name}=${ck.value}`;
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: `签 cookie 失败：${e.message}` }));
    return;
  }

  // 请求体：POST 要转发 body
  let body;
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    body = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  let upstreamRes;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      body,
      // 目录数据有好几 MB、服务端要现拉，给足时间
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: `转发失败：${e.message}` }));
    return;
  }

  // 回响应头（去掉 hop-by-hop 与 content-length，Node 会自己算）
  const outHeaders = {};
  upstreamRes.headers.forEach((v, k) => {
    if (HOP_BY_HOP.has(k)) return;
    if (k === 'content-length') return;
    if (k === 'content-encoding') return;   // 我们没要压缩
    outHeaders[k] = v;
  });

  const buf = Buffer.from(await upstreamRes.arrayBuffer());
  res.writeHead(upstreamRes.status, outHeaders);
  res.end(buf);
}
