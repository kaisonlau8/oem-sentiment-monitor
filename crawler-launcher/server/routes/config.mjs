/**
 * 配置管理路由 — 竞品、关键词、定时任务、TikHub Token
 */

import { query, one, oneOrNull } from '../db/pool.mjs';
import { startScheduler, stopScheduler, addScheduleJob, removeScheduleJob } from '../services/scheduler.mjs';
import { setSharedRpm, getSharedRateLimiter } from '../../shared/tikhub-api.mjs';

export default async function configRoutes(fastify) {
  // ============================================================
  // 竞品配置
  // ============================================================

  fastify.get('/api/config/competitors', async (req) => {
    const { platform, group_name } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }
    if (group_name) { conditions.push(`group_name = $${idx++}`); values.push(group_name); }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const rows = await query(`select * from competitors ${where} order by group_name, created_at desc`, values);
    return rows;
  });

  fastify.post('/api/config/competitors', async (req) => {
    const { platform, platform_account_id, nickname, group_name, notes } = req.body;
    if (!platform || !platform_account_id) throw fastify.httpErrors.badRequest('platform and platform_account_id are required');
    return one(
      `insert into competitors (platform, platform_account_id, nickname, group_name, notes) values ($1,$2,$3,$4,$5) returning *`,
      [platform, platform_account_id, nickname || null, group_name || null, notes || null],
    );
  });

  fastify.put('/api/config/competitors/:id', async (req) => {
    const { nickname, group_name, notes } = req.body;
    return one(
      `update competitors set nickname = coalesce($1, nickname), group_name = coalesce($2, group_name), notes = coalesce($3, notes) where id = $4 returning *`,
      [nickname ?? null, group_name ?? null, notes ?? null, req.params.id],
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
        const row = await one(
          `insert into competitors (platform, platform_account_id, nickname, group_name, notes) values ($1,$2,$3,$4,$5) on conflict (platform, platform_account_id) do update set nickname = coalesce(excluded.nickname, competitors.nickname), group_name = coalesce(excluded.group_name, competitors.group_name) returning *`,
          [platform, item.id, item.nickname || null, item.group_name || null, item.notes || null],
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
    const { group_name, platform } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (group_name) { conditions.push(`group_name = $${idx++}`); values.push(group_name); }
    if (platform) { conditions.push(`(platform = $${idx} or platform is null)`); values.push(platform); idx++; }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const rows = await query(`select * from keywords ${where} order by group_name, keyword`, values);
    return rows;
  });

  fastify.post('/api/config/keywords', async (req) => {
    const { keyword, group_name, platform, notes } = req.body;
    if (!keyword) throw fastify.httpErrors.badRequest('keyword is required');
    return one(
      `insert into keywords (keyword, group_name, platform, notes) values ($1,$2,$3,$4) returning *`,
      [keyword, group_name || null, platform || null, notes || null],
    );
  });

  fastify.put('/api/config/keywords/:id', async (req) => {
    const { keyword, group_name, platform, notes } = req.body;
    return one(
      `update keywords set keyword = coalesce($1, keyword), group_name = $2, platform = $3, notes = $4 where id = $5 returning *`,
      [keyword ?? null, group_name ?? null, platform ?? null, notes ?? null, req.params.id],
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
