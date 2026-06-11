/**
 * 阅后即焚短链 — 管理 API、飞书 OAuth、公开解析
 */

import { randomBytes } from 'node:crypto';
import {
  getShortlinkConfig,
  saveShortlinkConfig,
} from '../services/settings-store.mjs';
import {
  createOrGetShortLinkForComment,
  buildShortlinkUrl,
  resolveShortLinkForSession,
  listShortLinksByCommentIds,
} from '../services/short-link.mjs';
import {
  buildAuthorizeUrl,
  exchangeCodeForUser,
  getShortlinkFeishuCredentials,
  isShortlinkAdmin,
} from '../services/feishu-user-oauth.mjs';
import {
  extractSessionCookie,
  verifyShortlinkSession,
  signShortlinkSession,
  setSessionCookie,
  clearSessionCookie,
} from '../services/short-link-session.mjs';

const DEFAULT_DOMAIN = 'link.example.com';

function maskSecret(secret) {
  if (!secret) return '';
  if (secret.length <= 8) return '********';
  return secret.substring(0, 4) + '****' + secret.substring(secret.length - 4);
}

function publicShortlinkConfig(config) {
  return {
    domain: config.domain || DEFAULT_DOMAIN,
    protocol: config.protocol || 'https',
    feishu_app_id: config.feishu_app_id || config.app_id || '',
    has_feishu_app_secret: Boolean(config.feishu_app_secret || config.app_secret),
    feishu_app_secret_prefix: (config.feishu_app_secret || config.app_secret)
      ? maskSecret(config.feishu_app_secret || config.app_secret)
      : '',
    oauth_redirect_uri: config.oauth_redirect_uri || '',
    admin_emails: config.admin_emails || [],
    admin_open_ids: config.admin_open_ids || [],
  };
}

function oauthRedirectUri(config, req) {
  if (config.oauth_redirect_uri) return config.oauth_redirect_uri;
  const proto = config.protocol || 'https';
  const host = config.domain || req.headers.host || DEFAULT_DOMAIN;
  return `${proto}://${host}/api/shortlink/oauth/feishu/callback`;
}

function htmlPage(title, body) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:80px auto;padding:0 20px;color:#333;line-height:1.6}h1{font-size:20px}</style></head><body>${body}</body></html>`;
}

function loginRedirectUrl(req, nextPath) {
  const path = nextPath || req.url.split('?')[0];
  return `/api/shortlink/oauth/feishu/authorize?next=${encodeURIComponent(path)}`;
}

export default async function shortLinkRoutes(fastify) {
  // ---- 配置（控制台 CF Access 保护） ----

  fastify.get('/api/config/shortlink', async () => {
    return publicShortlinkConfig(await getShortlinkConfig());
  });

  fastify.put('/api/config/shortlink', async (req) => {
    const {
      domain,
      protocol,
      feishu_app_id,
      feishu_app_secret,
      oauth_redirect_uri,
      admin_emails,
      admin_open_ids,
    } = req.body;
    const partial = {};
    if (domain !== undefined) partial.domain = String(domain).trim() || DEFAULT_DOMAIN;
    if (protocol !== undefined) partial.protocol = String(protocol).trim() || 'https';
    if (feishu_app_id !== undefined) partial.feishu_app_id = String(feishu_app_id).trim();
    if (feishu_app_secret) partial.feishu_app_secret = String(feishu_app_secret).trim();
    if (oauth_redirect_uri !== undefined) partial.oauth_redirect_uri = String(oauth_redirect_uri).trim();
    if (admin_emails !== undefined) {
      partial.admin_emails = Array.isArray(admin_emails)
        ? admin_emails
        : String(admin_emails).split(/[,;\s]+/).filter(Boolean);
    }
    if (admin_open_ids !== undefined) {
      partial.admin_open_ids = Array.isArray(admin_open_ids)
        ? admin_open_ids
        : String(admin_open_ids).split(/[,;\s]+/).filter(Boolean);
    }
    await saveShortlinkConfig(partial);
    return publicShortlinkConfig(await getShortlinkConfig());
  });

  // ---- 管理 API（控制台） ----

  fastify.post('/api/short-links', async (req) => {
    const { comment_id } = req.body;
    if (!comment_id) throw fastify.httpErrors.badRequest('comment_id is required');
    try {
      const link = await createOrGetShortLinkForComment(comment_id, req.accessUser || null);
      const config = await getShortlinkConfig();
      return {
        id: link.id,
        code: link.code,
        target_url: link.target_url,
        comment_id: link.comment_id,
        url: buildShortlinkUrl(config, link.code),
      };
    } catch (e) {
      throw fastify.httpErrors.badRequest(e.message);
    }
  });

  fastify.post('/api/short-links/batch-lookup', async (req) => {
    const { comment_ids } = req.body;
    if (!Array.isArray(comment_ids)) throw fastify.httpErrors.badRequest('comment_ids[] required');
    const links = await listShortLinksByCommentIds(comment_ids);
    const config = await getShortlinkConfig();
    return links.map((link) => ({
      comment_id: link.comment_id,
      code: link.code,
      url: buildShortlinkUrl(config, link.code),
    }));
  });

  // ---- 飞书 OAuth（短链域，绕过 CF Access） ----

  fastify.get('/api/shortlink/oauth/feishu/authorize', async (req, reply) => {
    const next = req.query.next || '/';
    const config = await getShortlinkConfig();
    const { appId } = await getShortlinkFeishuCredentials();
    const redirectUri = oauthRedirectUri(config, req);
    const state = randomBytes(16).toString('hex');
    const statePayload = Buffer.from(JSON.stringify({ next, s: state })).toString('base64url');
    const url = buildAuthorizeUrl(appId, redirectUri, statePayload);
    return reply.redirect(url);
  });

  fastify.get('/api/shortlink/oauth/feishu/callback', async (req, reply) => {
    const { code, state, error } = req.query;
    if (error) {
      return reply.type('text/html').send(htmlPage('登录失败', `<h1>飞书登录失败</h1><p>${error}</p>`));
    }
    if (!code || !state) {
      return reply.type('text/html').send(htmlPage('登录失败', '<h1>缺少授权参数</h1>'));
    }

    let next = '/';
    try {
      const parsed = JSON.parse(Buffer.from(state, 'base64url').toString('utf8'));
      next = parsed.next || '/';
    } catch {
      return reply.type('text/html').send(htmlPage('登录失败', '<h1>无效的 state</h1>'));
    }

    try {
      const user = await exchangeCodeForUser(code);
      const config = await getShortlinkConfig();
      const isAdmin = isShortlinkAdmin(config, user);
      const token = await signShortlinkSession({
        open_id: user.open_id,
        email: user.email || user.enterprise_email,
        name: user.name,
        is_admin: isAdmin,
      });
      setSessionCookie(reply, token);
      return reply.redirect(next);
    } catch (e) {
      return reply.type('text/html').send(htmlPage('登录失败', `<h1>飞书登录失败</h1><p>${e.message}</p>`));
    }
  });

  fastify.get('/api/shortlink/oauth/feishu/logout', async (req, reply) => {
    clearSessionCookie(reply);
    const next = req.query.next || '/';
    return reply.redirect(next);
  });

  fastify.get('/api/shortlink/me', async (req) => {
    const token = extractSessionCookie(req.headers.cookie);
    const session = await verifyShortlinkSession(token);
    if (!session) return { authenticated: false };
    return { authenticated: true, ...session };
  });

  // ---- 公开短链解析（须在 static 之前注册） ----

  async function handleShortLinkResolve(req, reply) {
    const { code } = req.params;
    const token = extractSessionCookie(req.headers.cookie);
    let session = await verifyShortlinkSession(token);

    if (!session) {
      return reply.redirect(loginRedirectUrl(req, `/p/${code}`));
    }

    const result = await resolveShortLinkForSession(code, session);

    if (result.status === 'not_found') {
      return reply.code(404).type('text/html').send(
        htmlPage('链接无效', '<h1>链接无效或已删除</h1><p>请向分享者确认链接是否正确。</p>'),
      );
    }
    if (result.status === 'burned') {
      return reply.code(403).type('text/html').send(
        htmlPage('链接已失效', '<h1>该短链已阅后即焚</h1><p>每位用户仅可打开一次，您已查看过此链接。</p>'),
      );
    }
    return reply.redirect(result.url);
  }

  fastify.get('/p/:code', handleShortLinkResolve);
}
