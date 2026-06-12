/**
 * 配置管理路由 — 竞品、关键词、定时任务、TikHub Token
 */

import { query, one, oneOrNull } from '../db/pool.mjs';
import { startScheduler, stopScheduler, addScheduleJob, removeScheduleJob } from '../services/scheduler.mjs';
import TikHubClient, { setSharedRpm, getSharedRateLimiter } from '../../shared/tikhub-api.mjs';
import { isDouyinSecUid } from '../../shared/douyin-account-resolver.mjs';

async function resolveDouyinCompetitorAccount(platform, platformAccountId, nickname) {
  if (platform !== 'douyin') {
    return { platform_account_id: platformAccountId, nickname };
  }

  const trimmed = String(platformAccountId || '').trim();
  if (!trimmed) throw new Error('platform_account_id is required');

  if (isDouyinSecUid(trimmed)) {
    return { platform_account_id: trimmed, nickname };
  }

  const token = process.env.TIKHUB_API_TOKEN || '';
  if (!token) {
    throw new Error('未配置 TIKHUB_API_TOKEN，无法将抖音号解析为 sec_uid；请填写 sec_uid 或先在设置中配置 Token');
  }

  const client = new TikHubClient(token, {
    limiter: getSharedRateLimiter(parseInt(process.env.TIKHUB_RPM ?? '30', 10)),
  });
  const resolved = await client.resolveDouyinSecUid(trimmed);
  return {
    platform_account_id: resolved.sec_uid,
    nickname: nickname || resolved.nickname || null,
    resolveMeta: resolved,
  };
}

export default async function configRoutes(fastify) {
  // ============================================================
  // 竞品配置
  // ============================================================

  fastify.get('/api/config/competitors', async (req) => {
    const { platform, group_name, group_id } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }
    if (group_name) { conditions.push(`group_name = $${idx++}`); values.push(group_name); }
    if (group_id) { conditions.push(`group_id = $${idx++}`); values.push(group_id); }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const rows = await query(`select * from competitors ${where} order by group_id, group_name, created_at desc`, values);
    return rows;
  });

  fastify.get('/api/config/competitors/by-group/:group_id', async (req) => {
    const rows = await query(
      `select * from competitors where group_id = $1 order by platform, nickname`,
      [req.params.group_id],
    );
    return rows;
  });

  fastify.post('/api/config/competitors', async (req) => {
    let { platform, platform_account_id, nickname, group_name, group_id, created_by, notes } = req.body;
    if (!platform || !platform_account_id) throw fastify.httpErrors.badRequest('platform and platform_account_id are required');

    let resolved;
    try {
      resolved = await resolveDouyinCompetitorAccount(platform, platform_account_id, nickname);
    } catch (e) {
      throw fastify.httpErrors.badRequest(e.message);
    }
    platform_account_id = resolved.platform_account_id;
    nickname = resolved.nickname;

    return one(
      `insert into competitors (platform, platform_account_id, nickname, group_name, group_id, created_by, notes)
       values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [platform, platform_account_id, nickname || null, group_name || null, group_id || null, created_by || null, notes || null],
    );
  });

  fastify.post('/api/config/competitors/resolve-douyin', async (req) => {
    const { account_id } = req.body;
    if (!account_id) throw fastify.httpErrors.badRequest('account_id is required');

    const token = process.env.TIKHUB_API_TOKEN || '';
    if (!token) throw fastify.httpErrors.badRequest('TIKHUB_API_TOKEN not configured');

    const client = new TikHubClient(token, {
      limiter: getSharedRateLimiter(parseInt(process.env.TIKHUB_RPM ?? '30', 10)),
    });
    return client.resolveDouyinSecUid(account_id);
  });

  fastify.put('/api/config/competitors/:id', async (req) => {
    const { nickname, group_name, group_id, created_by, notes } = req.body;
    return one(
      `update competitors set nickname = coalesce($1, nickname),
       group_name = coalesce($2, group_name), group_id = coalesce($3, group_id),
       created_by = coalesce($4, created_by), notes = coalesce($5, notes)
       where id = $6 returning *`,
      [nickname ?? null, group_name ?? null, group_id ?? null, created_by ?? null, notes ?? null, req.params.id],
    );
  });

  fastify.delete('/api/config/competitors/:id', async (req) => {
    await query(`delete from competitors where id = $1`, [req.params.id]);
    return { ok: true };
  });

  fastify.post('/api/config/competitors/import', async (req) => {
    const { platform, items } = req.body;
    if (!platform || !Array.isArray(items)) throw fastify.httpErrors.badRequest('platform and items[] are required');
    const results = [];
    for (const item of items) {
      try {
        const resolved = await resolveDouyinCompetitorAccount(platform, item.id, item.nickname);
        const row = await one(
          `insert into competitors (platform, platform_account_id, nickname, group_name, notes) values ($1,$2,$3,$4,$5) on conflict (platform, platform_account_id) do update set nickname = coalesce(excluded.nickname, competitors.nickname), group_name = coalesce(excluded.group_name, competitors.group_name) returning *`,
          [platform, resolved.platform_account_id, resolved.nickname || null, item.group_name || null, item.notes || null],
        );
        results.push(row);
      } catch (e) {
        results.push({ id: item.id, error: e.message });
      }
    }
    return results;
  });

  fastify.get('/api/config/competitors/groups', async () => {
    const rows = await query(`select distinct group_name from competitors where group_name is not null order by group_name`);
    return rows.map(r => r.group_name);
  });

  // ============================================================
  // 关键词管理
  // ============================================================

  fastify.get('/api/config/keywords', async (req) => {
    const { group_name, group_id, platform } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (group_name) { conditions.push(`group_name = $${idx++}`); values.push(group_name); }
    if (group_id) { conditions.push(`group_id = $${idx++}`); values.push(group_id); }
    if (platform) { conditions.push(`(platform = $${idx} or platform is null)`); values.push(platform); idx++; }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const rows = await query(`select * from keywords ${where} order by group_id, group_name, keyword`, values);
    return rows;
  });

  fastify.get('/api/config/keywords/by-group/:group_id', async (req) => {
    const rows = await query(
      `select * from keywords where group_id = $1 order by keyword`,
      [req.params.group_id],
    );
    return rows;
  });

  fastify.post('/api/config/keywords', async (req) => {
    const { keyword, group_name, group_id, created_by, platform, notes } = req.body;
    if (!keyword) throw fastify.httpErrors.badRequest('keyword is required');
    return one(
      `insert into keywords (keyword, group_name, group_id, created_by, platform, notes)
       values ($1,$2,$3,$4,$5,$6) returning *`,
      [keyword, group_name || null, group_id || null, created_by || null, platform || null, notes || null],
    );
  });

  fastify.put('/api/config/keywords/:id', async (req) => {
    const { keyword, group_name, group_id, created_by, platform, notes } = req.body;
    return one(
      `update keywords set keyword = coalesce($1, keyword), group_name = $2, group_id = $3,
       created_by = $4, platform = $5, notes = $6 where id = $7 returning *`,
      [keyword ?? null, group_name ?? null, group_id ?? null, created_by ?? null, platform ?? null, notes ?? null, req.params.id],
    );
  });

  fastify.delete('/api/config/keywords/:id', async (req) => {
    await query(`delete from keywords where id = $1`, [req.params.id]);
    return { ok: true };
  });

  fastify.get('/api/config/keywords/groups', async () => {
    const rows = await query(`select distinct group_name from keywords where group_name is not null order by group_name`);
    return rows.map(r => r.group_name);
  });

  // ============================================================
  // 定时任务
  // ============================================================

  fastify.get('/api/config/schedules', async () => {
    return query(`select * from scheduled_jobs order by created_at desc`);
  });

  fastify.post('/api/config/schedules', async (req) => {
    const { name, cron, enabled, task_template } = req.body;
    if (!name || !cron || !task_template) throw fastify.httpErrors.badRequest('name, cron, task_template are required');
    const row = await one(
      `insert into scheduled_jobs (name, cron, enabled, task_template) values ($1,$2,$3,$4) returning *`,
      [name, cron, enabled ?? true, JSON.stringify(task_template)],
    );
    if (row.enabled) addScheduleJob(row);
    return row;
  });

  fastify.put('/api/config/schedules/:id', async (req) => {
    const { name, cron, task_template } = req.body;
    removeScheduleJob(parseInt(req.params.id));
    const row = await one(
      `update scheduled_jobs set name = coalesce($1, name), cron = coalesce($2, cron), task_template = coalesce($3, task_template) where id = $4 returning *`,
      [name ?? null, cron ?? null, task_template ? JSON.stringify(task_template) : null, req.params.id],
    );
    if (row.enabled) addScheduleJob(row);
    return row;
  });

  fastify.delete('/api/config/schedules/:id', async (req) => {
    removeScheduleJob(parseInt(req.params.id));
    await query(`delete from scheduled_jobs where id = $1`, [req.params.id]);
    return { ok: true };
  });

  fastify.patch('/api/config/schedules/:id/toggle', async (req) => {
    const current = await oneOrNull(`select * from scheduled_jobs where id = $1`, [req.params.id]);
    if (!current) throw fastify.httpErrors.notFound('schedule not found');
    const newEnabled = !current.enabled;
    if (!newEnabled) removeScheduleJob(current.id);
    const row = await one(
      `update scheduled_jobs set enabled = $1 where id = $2 returning *`,
      [newEnabled, req.params.id],
    );
    if (newEnabled) addScheduleJob(row);
    return row;
  });

  // ============================================================
  // TikHub Token
  // ============================================================

  fastify.get('/api/config/tikhub-token', async () => {
    const token = process.env.TIKHUB_API_TOKEN || '';
    return { has_token: token.length > 0, prefix: token ? token.substring(0, 8) + '...' : '' };
  });

  fastify.put('/api/config/tikhub-token', async (req) => {
    const { token } = req.body;
    if (!token) throw fastify.httpErrors.badRequest('token is required');
    process.env.TIKHUB_API_TOKEN = token;
    return { ok: true };
  });

  // ============================================================
  // 速率限制（RPM）
  // ============================================================

  fastify.get('/api/config/rpm', async () => {
    const rpm = getSharedRateLimiter(parseInt(process.env.TIKHUB_RPM ?? '30', 10)).rpm;
    return { rpm };
  });

  fastify.put('/api/config/rpm', async (req) => {
    const { rpm } = req.body;
    if (rpm === undefined || rpm === null) throw fastify.httpErrors.badRequest('rpm is required');
    const n = parseInt(rpm, 10);
    if (Number.isNaN(n) || n < 1 || n > 100) throw fastify.httpErrors.badRequest('rpm must be between 1 and 100');
    const applied = setSharedRpm(n);
    process.env.TIKHUB_RPM = String(applied);
    return { rpm: applied };
  });
}
