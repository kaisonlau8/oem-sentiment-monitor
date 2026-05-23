/**
 * 数据查询路由
 */

import { query } from '../db/pool.mjs';

export default async function dataRoutes(fastify) {
  // 账号列表
  fastify.get('/api/accounts', async (req) => {
    const { platform, keyword, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }
    if (keyword) { conditions.push(`(nickname ilike $${idx++} or handle ilike $${idx++})`); values.push(`%${keyword}%`, `%${keyword}%`); }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from accounts ${where} order by last_seen_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const countRow = await query(`select count(*)::int as total from accounts ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 内容列表
  fastify.get('/api/contents', async (req) => {
    const { platform, content_type, keyword, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }
    if (content_type) { conditions.push(`content_type = $${idx++}`); values.push(content_type); }
    if (keyword) { conditions.push(`(title ilike $${idx++} or body ilike $${idx++} or source_keyword ilike $${idx++})`); values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`); }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from contents ${where} order by last_seen_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const countRow = await query(`select count(*)::int as total from contents ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 评论列表
  fastify.get('/api/comments', async (req) => {
    const { platform, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from comments ${where} order by last_seen_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const countRow = await query(`select count(*)::int as total from comments ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 线索列表
  fastify.get('/api/leads', async (req) => {
    const { platform, intent_level, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { conditions.push(`platform = $${idx++}`); values.push(platform); }
    if (intent_level) { conditions.push(`intent_level = $${idx++}`); values.push(intent_level); }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from leads ${where} order by created_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const countRow = await query(`select count(*)::int as total from leads ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 线索详情
  fastify.get('/api/leads/:id', async (req) => {
    const rows = await query(`select * from leads where id = $1`, [req.params.id]);
    if (!rows[0]) throw fastify.httpErrors.notFound('lead not found');
    return rows[0];
  });
}
