/**
 * Cloudflare Access —— 身份校验 + 写操作审计
 *
 * 生产入口位于 Cloudflare Access 之后：浏览器请求经 CF 登录（passkey / 飞书 / Google /
 * 邮箱 OTP）后，CF 会在每个到达源站的请求注入一个签名 JWT（请求头
 * `Cf-Access-Jwt-Assertion`，并带 `CF_Authorization` cookie）。本模块校验该 JWT、
 * 把使用者邮箱挂到 `req.accessUser`，并对写操作（POST/PUT/PATCH/DELETE）记审计日志。
 *
 * 鉴权的真正拦截在 CF 边缘完成；这里默认只“校验 + 审计”，不二次拦截
 * （因为机器对机器调用走的是内网、不经 Access）。把 CF_ACCESS_ENFORCE 设为 'true'
 * 可在源站再兜一道：无有效 JWT 直接 401（深度防御，防止有人绕过 Tunnel 直连内网端口）。
 *
 * 环境变量：
 *   CF_ACCESS_TEAM_DOMAIN  团队域，形如 your-team.cloudflareaccess.com（取 JWKS / issuer）
 *   CF_ACCESS_AUD          Access 应用的 Application Audience (AUD) Tag
 *   CF_ACCESS_ENFORCE      'true' → 源站二次强校验（默认 false，仅审计）
 *
 * 三者留空 → 整体关闭（本地开发：不校验、不拦截、不审计）。
 *
 * 放行：非 /api/ 的静态前端、/api/health、/api/tasks/agent-callback（机器对机器，走内网）。
 */

import { createRemoteJWKSet, jwtVerify } from 'jose';

const TEAM_DOMAIN = (process.env.CF_ACCESS_TEAM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const AUD = (process.env.CF_ACCESS_AUD || '').trim();
const ENFORCE = process.env.CF_ACCESS_ENFORCE === 'true';
const ENABLED = TEAM_DOMAIN !== '' && AUD !== '';
const ISSUER = ENABLED ? `https://${TEAM_DOMAIN}` : '';
const OPEN_PATHS = new Set([
  '/api/health',
  '/api/tasks/agent-callback',
  '/api/shortlink/oauth/feishu/authorize',
  '/api/shortlink/oauth/feishu/callback',
  '/api/shortlink/oauth/feishu/logout',
  '/api/shortlink/me',
]);

const JWKS = ENABLED
  ? createRemoteJWKSet(new URL(`${ISSUER}/cdn-cgi/access/certs`))
  : null;

export function accessStatus() {
  return { enabled: ENABLED, enforce: ENFORCE, issuer: ISSUER };
}

function extractCfAuthCookie(cookieHeader) {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'CF_Authorization') return v.join('=');
  }
  return '';
}

export function registerAccess(app) {
  if (!ENABLED) {
    app.log.warn(
      '[access] Cloudflare Access 校验未启用（设 CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD 开启）',
    );
    return;
  }
  app.log.info(`[access] Cloudflare Access 已启用 issuer=${ISSUER} enforce=${ENFORCE}`);

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return; // 放行静态前端
    const path = req.url.split('?')[0];
    if (OPEN_PATHS.has(path)) return; // 放行健康检查 / Agent 回调（内网）

    const token =
      (req.headers['cf-access-jwt-assertion'] || '').trim() ||
      extractCfAuthCookie(req.headers.cookie);

    let email = null;
    if (token) {
      try {
        const { payload } = await jwtVerify(token, JWKS, {
          issuer: ISSUER,
          audience: AUD,
        });
        email = payload.email || payload.sub || null;
        req.accessUser = email;
      } catch (err) {
        req.log.warn(`[access] JWT 校验失败: ${err.message}`);
      }
    }

    if (!email && ENFORCE) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'missing or invalid Cloudflare Access token',
      });
    }

    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (mutating) {
      req.log.info(`[audit] user=${email ?? 'unknown'} ${req.method} ${path}`);
    }
  });
}
