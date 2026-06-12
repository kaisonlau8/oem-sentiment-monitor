/**
 * 鉴权：应用 Session（账号/密码/Passkey）+ 可选 Cloudflare Access
 *
 * 控制台可在 CF Access（密码/Passkey）之后使用；短链域仅走应用 Session。
 * AUTH_SECRET 配置后，/api/* 默认要求有效 Session 或 CF JWT（二选一）。
 *
 * 环境变量：
 *   AUTH_SECRET              JWT 签名密钥（必填以启用应用鉴权）
 *   AUTH_ENFORCE             true → 无 Session/CF JWT 时 401（默认：有 AUTH_SECRET 时为 true）
 *   AUTH_COOKIE_SECURE       true → Session Cookie 带 Secure
 *   CF_ACCESS_TEAM_DOMAIN    Cloudflare Access 团队域（可选）
 *   CF_ACCESS_AUD            Access AUD Tag（可选）
 *   CF_ACCESS_ENFORCE        true → 仅 CF JWT 也可过（与 Session 二选一）
 *   INTERNAL_API_TOKEN       Agent 等内网服务调 /api/* 的 Bearer token（与 LH_API_AUTH_TOKEN 同值）
 */

import { timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  extractSessionCookie,
  isAuthConfigured,
  verifyAuthSession,
} from './services/auth-session.mjs';

const TEAM_DOMAIN = (process.env.CF_ACCESS_TEAM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const AUD = (process.env.CF_ACCESS_AUD || '').trim();
const CF_ENFORCE = process.env.CF_ACCESS_ENFORCE === 'true';
const CF_ENABLED = TEAM_DOMAIN !== '' && AUD !== '';
const ISSUER = CF_ENABLED ? `https://${TEAM_DOMAIN}` : '';

const AUTH_ENABLED = isAuthConfigured();
const AUTH_ENFORCE = process.env.AUTH_ENFORCE === 'true'
  || (process.env.AUTH_ENFORCE !== 'false' && AUTH_ENABLED);
const INTERNAL_API_TOKEN = (
  process.env.INTERNAL_API_TOKEN
  || process.env.LH_INTERNAL_API_TOKEN
  || process.env.LH_API_AUTH_TOKEN
  || process.env.API_AUTH_TOKEN
  || ''
).trim();

const OPEN_PATHS = new Set([
  '/api/health',
  '/api/tasks/agent-callback',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/auth/passkey/login/options',
  '/api/auth/passkey/login/verify',
]);

const JWKS = CF_ENABLED
  ? createRemoteJWKSet(new URL(`${ISSUER}/cdn-cgi/access/certs`))
  : null;

export function accessStatus() {
  return {
    auth_enabled: AUTH_ENABLED,
    auth_enforce: AUTH_ENFORCE,
    internal_api_token: Boolean(INTERNAL_API_TOKEN),
    cf_enabled: CF_ENABLED,
    cf_enforce: CF_ENFORCE,
    issuer: ISSUER,
  };
}

function extractServiceToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return String(req.headers['x-api-token'] || '').trim();
}

function serviceTokenMatches(provided) {
  if (!INTERNAL_API_TOKEN || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(INTERNAL_API_TOKEN);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function attachInternalServiceUser(req) {
  req.authUser = {
    user_id: 'internal-service',
    username: 'internal-service',
    display_name: 'Internal API',
    role: 'admin',
    is_admin: true,
  };
  req.accessUser = 'internal-service';
}

function extractCfAuthCookie(cookieHeader) {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'CF_Authorization') return v.join('=');
  }
  return '';
}

function attachAuthUser(req, session) {
  req.authUser = {
    user_id: session.user_id,
    username: session.username,
    display_name: session.display_name,
    role: session.role,
    is_admin: session.is_admin,
  };
  req.accessUser = session.username;
}

export function registerAccess(app) {
  if (!AUTH_ENABLED && !CF_ENABLED) {
    app.log.warn('[access] 鉴权未启用（配置 AUTH_SECRET 或 CF_ACCESS_*）');
    return;
  }
  app.log.info(
    `[access] auth=${AUTH_ENABLED} enforce=${AUTH_ENFORCE} internal_token=${Boolean(INTERNAL_API_TOKEN)} cf=${CF_ENABLED} cf_enforce=${CF_ENFORCE}`,
  );

  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];

    // 应用 Session（所有路径，含 /p/:code 由 short-links 自行处理）
    const sessionToken = extractSessionCookie(req.headers.cookie);
    const session = await verifyAuthSession(sessionToken);
    if (session) {
      attachAuthUser(req, session);
    } else if (serviceTokenMatches(extractServiceToken(req))) {
      attachInternalServiceUser(req);
    }

    if (!path.startsWith('/api/')) return;
    if (OPEN_PATHS.has(path)) return;

    // Cloudflare Access JWT
    if (CF_ENABLED) {
      const token =
        (req.headers['cf-access-jwt-assertion'] || '').trim() ||
        extractCfAuthCookie(req.headers.cookie);
      if (token) {
        try {
          const { payload } = await jwtVerify(token, JWKS, {
            issuer: ISSUER,
            audience: AUD,
          });
          const email = payload.email || payload.sub || null;
          if (email) req.accessUser = email;
        } catch (err) {
          req.log.warn(`[access] CF JWT 校验失败: ${err.message}`);
        }
      }
    }

    const authed = Boolean(req.authUser?.user_id);
    const mustEnforce = AUTH_ENFORCE || CF_ENFORCE;

    if (!authed && mustEnforce) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: '请先使用管理员账号登录控制台',
      });
    }

    if (authed && req.authUser.role !== 'admin') {
      return reply.code(403).send({
        error: 'Forbidden',
        message: '请使用管理员账号登录控制台',
      });
    }

    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (mutating) {
      const who = req.authUser?.username || req.accessUser || 'unknown';
      req.log.info(`[audit] user=${who} ${req.method} ${path}`);
    }
  });
}
