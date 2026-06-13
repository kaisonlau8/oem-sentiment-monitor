/**
 * 飞书多维表格配置与同步路由
 */

import { getFeishuConfig, saveFeishuConfig } from '../services/settings-store.mjs';
import {
  testFeishuConnection,
  syncCompetitorsFromFeishu,
  syncKeywordsFromFeishu,
  syncAllFromFeishu,
} from '../services/feishu-sync.mjs';
import {
  syncPendingCommentsToFeishu,
  refreshAllCommentsToFeishu,
  deleteOrphanFeishuCommentRecords,
} from '../services/feishu-comments-sync.mjs';
import { parseBitableUrl } from '../../shared/feishu-bitable.mjs';
import { reloadFeishuScheduler, validateFeishuCron } from '../services/feishu-scheduler.mjs';

const DEFAULT_SYNC_CRON = '0 9 * * *';

function maskSecret(secret) {
  if (!secret) return '';
  if (secret.length <= 8) return '********';
  return secret.substring(0, 4) + '****' + secret.substring(secret.length - 4);
}

function publicFeishuConfig(config) {
  return {
    app_id: config.app_id || '',
    has_app_secret: Boolean(config.app_secret),
    app_secret_prefix: config.app_secret ? maskSecret(config.app_secret) : '',
    bitable_url: config.bitable_url || '',
    app_token: config.app_token || '',
    last_sync_at: config.last_sync_at || null,
    sync_schedule_enabled: Boolean(config.sync_schedule_enabled),
    sync_cron: config.sync_cron || DEFAULT_SYNC_CRON,
    sync_next_run_at: config.sync_next_run_at || null,
    sync_last_run_at: config.sync_last_run_at || null,
    sync_last_error: config.sync_last_error || null,
    comments_last_sync_at: config.comments_last_sync_at || null,
    comments_sync_last_error: config.comments_sync_last_error || null,
  };
}

export default async function feishuRoutes(fastify) {
  fastify.get('/api/config/feishu', async () => {
    const config = await getFeishuConfig();
    return publicFeishuConfig(config);
  });

  fastify.put('/api/config/feishu', async (req) => {
    const { app_id, app_secret, bitable_url, sync_schedule_enabled, sync_cron } = req.body;
    const partial = {};
    if (app_id !== undefined) partial.app_id = String(app_id).trim();
    if (app_secret) partial.app_secret = String(app_secret).trim();
    if (bitable_url !== undefined) {
      partial.bitable_url = String(bitable_url).trim();
      if (partial.bitable_url) {
        partial.app_token = parseBitableUrl(partial.bitable_url);
      }
    }
    if (sync_schedule_enabled !== undefined) {
      partial.sync_schedule_enabled = Boolean(sync_schedule_enabled);
    }
    if (sync_cron !== undefined) {
      const expr = String(sync_cron).trim() || DEFAULT_SYNC_CRON;
      if (!validateFeishuCron(expr)) {
        throw fastify.httpErrors.badRequest('无效的 Cron 表达式，格式：分 时 日 月 周');
      }
      partial.sync_cron = expr;
    }
    await saveFeishuConfig(partial);
    await reloadFeishuScheduler();
    return publicFeishuConfig(await getFeishuConfig());
  });

  fastify.post('/api/config/feishu/test', async () => {
    try {
      const result = await testFeishuConnection();
      return { ok: true, ...result };
    } catch (e) {
      throw fastify.httpErrors.badRequest(e.message);
    }
  });

  fastify.post('/api/config/feishu/sync', async (req) => {
    const type = req.body?.type || 'all';
    try {
      let result;
      if (type === 'competitors') {
        result = { competitors: await syncCompetitorsFromFeishu() };
      } else if (type === 'keywords') {
        result = { keywords: await syncKeywordsFromFeishu() };
      } else if (type === 'comments') {
        result = { comments: await refreshAllCommentsToFeishu() };
      } else if (type === 'cleanup-orphans') {
        result = { cleanup: await deleteOrphanFeishuCommentRecords() };
      } else {
        result = await syncAllFromFeishu({ refreshComments: true });
      }
      await saveFeishuConfig({ last_sync_at: new Date().toISOString() });
      return { ok: true, ...result };
    } catch (e) {
      throw fastify.httpErrors.badRequest(e.message);
    }
  });
}
