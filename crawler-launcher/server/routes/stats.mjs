/**
 * 统计路由
 */

import { query } from '../db/pool.mjs';

export default async function statsRoutes(fastify) {
  // 总览统计
  fastify.get('/api/stats/overview', async () => {
    const [accounts, contents, comments, leads, tasks] = await Promise.all([
      query(`select count(*)::int as total from accounts`),
      query(`select count(*)::int as total, count(*) filter (where first_seen_at > now() - interval '1 day') as today from contents`),
      query(`select count(*)::int as total, count(*) filter (where first_seen_at > now() - interval '1 day') as today from comments`),
      query(`select count(*)::int as total, count(*) filter (where created_at > now() - interval '1 day') as today from leads`),
      query(`select count(*)::int as total, count(*) filter (where status = 'running') as running, count(*) filter (where status = 'pending') as pending from tasks`),
    ]);

    const apiUsage = await query(`select count(*)::int as total, count(*) filter (where created_at > now() - interval '1 day') as today from api_usage`);

    const intentFromLeads = await query(`
      select coalesce(intent_level, '待复核') as intent_level, count(*)::int as count
      from leads group by 1 order by count desc
    `);
    const intentFromScores = await query(`
      select coalesce(result->>'intent_level', '待复核') as intent_level, count(*)::int as count
      from (
        select distinct on (subject_id) result
        from llm_annotations
        where task_type = 'comment_intent' and subject_table = 'comments'
        order by subject_id, created_at desc
      ) latest_scores
      group by 1 order by count desc
    `);

    return {
      accounts: accounts[0]?.total ?? 0,
      contents: { total: contents[0]?.total ?? 0, today: contents[0]?.today ?? 0 },
      comments: { total: comments[0]?.total ?? 0, today: comments[0]?.today ?? 0 },
      leads: { total: leads[0]?.total ?? 0, today: leads[0]?.today ?? 0 },
      tasks: { total: tasks[0]?.total ?? 0, running: tasks[0]?.running ?? 0, pending: tasks[0]?.pending ?? 0 },
      apiUsage: { total: apiUsage[0]?.total ?? 0, today: apiUsage[0]?.today ?? 0 },
      intentBreakdown: {
        leads: intentFromLeads,
        scores: intentFromScores,
      },
    };
  });

  // 趋势数据（最近 N 天）
  fastify.get('/api/stats/trend', async (req) => {
    const days = Math.min(parseInt(req.query.days ?? '7', 10), 30);
    const contents = await query(`
      select date(first_seen_at) as date, count(*)::int as count
      from contents
      where first_seen_at > now() - ($1 || ' days')::interval
      group by date(first_seen_at) order by date
    `, [days]);
    const comments = await query(`
      select date(first_seen_at) as date, count(*)::int as count
      from comments
      where first_seen_at > now() - ($1 || ' days')::interval
      group by date(first_seen_at) order by date
    `, [days]);
    const leads = await query(`
      select date(created_at) as date, count(*)::int as count
      from leads
      where created_at > now() - ($1 || ' days')::interval
      group by date(created_at) order by date
    `, [days]);
    return { contents, comments, leads };
  });

  // API 调用统计
  fastify.get('/api/api-usage', async (req) => {
    const days = Math.min(parseInt(req.query.days ?? '7', 10), 30);
    const byEndpoint = await query(`
      select endpoint, count(*)::int as total, avg(response_ms)::int as avg_ms,
             count(*) filter (where cached) as cached_count
      from api_usage
      where created_at > now() - ($1 || ' days')::interval
      group by endpoint order by total desc
    `, [days]);
    const daily = await query(`
      select date(created_at) as date, count(*)::int as total,
             count(*) filter (where cached) as cached
      from api_usage
      where created_at > now() - ($1 || ' days')::interval
      group by date(created_at) order by date
    `, [days]);
    return { byEndpoint, daily };
  });
}
