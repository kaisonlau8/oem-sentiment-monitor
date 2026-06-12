/**
 * 阅后即焚短链 — 管理 API、公开解析
 */

import {
  getShortlinkConfig,
  saveShortlinkConfig,
} from '../services/settings-store.mjs';
import {
  createOrGetShortLinkForComment,
  buildShortlinkUrl,
  normalizeShortlinkDomain,
  resolveShortLinkForSession,
  listShortLinksByCommentIds,
} from '../services/short-link.mjs';
import { extractSessionCookie, verifyAuthSession } from '../services/auth-session.mjs';
import { AUTH_CONTEXT_SHORTLINK } from '../services/auth-context.mjs';

const DEFAULT_DOMAIN = 'link.example.com';

function publicShortlinkConfig(config) {
  return {
    domain: normalizeShortlinkDomain(config.domain || DEFAULT_DOMAIN),
    protocol: (config.protocol || 'https').replace(/:$/, ''),
  };
}

function htmlPage(title, body) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:80px auto;padding:0 20px;color:#333;line-height:1.6}h1{font-size:20px}</style></head><body>${body}</body></html>`;
}

function loginRedirectUrl(nextPath) {
  return `/login?context=${AUTH_CONTEXT_SHORTLINK}&next=${encodeURIComponent(nextPath)}`;
}

export default async function shortLinkRoutes(fastify) {
  fastify.get('/api/config/shortlink', async () => {
    return publicShortlinkConfig(await getShortlinkConfig());
  });

  fastify.put('/api/config/shortlink', async (req) => {
    const { domain, protocol } = req.body;
    const partial = {};
    if (domain !== undefined) partial.domain = normalizeShortlinkDomain(domain);
    if (protocol !== undefined) partial.protocol = String(protocol).trim().replace(/:$/, '') || 'https';
    await saveShortlinkConfig(partial);
    return publicShortlinkConfig(await getShortlinkConfig());
  });

  fastify.post('/api/short-links', async (req) => {
    const { comment_id } = req.body;
    if (!comment_id) throw fastify.httpErrors.badRequest('comment_id is required');
    try {
      const createdBy = req.authUser?.username || req.accessUser || null;
      const link = await createOrGetShortLinkForComment(comment_id, createdBy);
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

  async function handleShortLinkResolve(req, reply) {
    const { code } = req.params;
    const token = extractSessionCookie(req.headers.cookie);
    const session = await verifyAuthSession(token);

    if (!session) {
      return reply.redirect(loginRedirectUrl(`/p/${code}`));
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
