/**
 * 智能层路由 — LLM 任务队列 + 标注结果
 *
 * 给「评论→线索」Agent 走纯 API 开发用：
 *   GET    /api/llm-jobs            拉取待办分析任务（默认 status=pending）
 *   PATCH  /api/llm-jobs/:id        认领/完结任务（running / done / failed）
 *   POST   /api/annotations         写回分析结果（按唯一键幂等 upsert）
 *   GET    /api/annotations         按 subject 读回结果
 */

import { query, one, oneOrNull } from '../db/pool.mjs';
import { jsonb, toTs, resolveLeadCity } from '../../shared/utils.mjs';

const JOB_STATUSES = ['pending', 'running', 'done', 'failed', 'skipped'];

export default async function intelligenceRoutes(fastify) {
  // ---- LLM 任务队列 ----

  // 拉取分析任务（默认只取 pending，便于 Agent 轮询）
  fastify.get('/api/llm-jobs', async (req) => {
    const { status = 'pending', job_type, subject_table, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (status && status !== 'all') { conditions.push(`status = $${idx++}`); values.push(status); }
    if (job_type) { conditions.push(`job_type = $${idx++}`); values.push(job_type); }
    if (subject_table) { conditions.push(`subject_table = $${idx++}`); values.push(subject_table); }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);
    // 优先级升序 + 创建时间升序：先到先做
    const rows = await query(
      `select * from llm_jobs ${where} order by priority asc, created_at asc limit $${idx++} offset $${idx++}`,
      [...values, limitVal, offsetVal],
    );
    const countRow = await query(`select count(*)::int as total from llm_jobs ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 认领 / 完结任务
  fastify.patch('/api/llm-jobs/:id', async (req) => {
    const { status, model, error } = req.body ?? {};
    if (!status || !JOB_STATUSES.includes(status)) {
      throw fastify.httpErrors.badRequest(`status must be one of: ${JOB_STATUSES.join(', ')}`);
    }
    // running → 打 started_at；done/failed/skipped → 打 finished_at
    const startedExpr = status === 'running' ? 'coalesce(started_at, now())' : 'started_at';
    const finishedExpr = ['done', 'failed', 'skipped'].includes(status) ? 'now()' : 'finished_at';
    const row = await oneOrNull(
      `update llm_jobs set status = $1, model = coalesce($2, model), error = $3,
         started_at = ${startedExpr}, finished_at = ${finishedExpr}
       where id = $4 returning *`,
      [status, model ?? null, error ?? null, req.params.id],
    );
    if (!row) throw fastify.httpErrors.notFound('llm job not found');
    return row;
  });

  // ---- 标注结果 ----

  // 写回分析结果（唯一键 subject_table+subject_id+task_type+model+prompt_version，幂等）
  fastify.post('/api/annotations', async (req) => {
    const b = req.body ?? {};
    const required = ['subject_table', 'subject_id', 'task_type', 'model', 'prompt_version'];
    const missing = required.filter((k) => !b[k]);
    if (missing.length) throw fastify.httpErrors.badRequest(`missing required fields: ${missing.join(', ')}`);
    if (b.result === undefined || b.result === null) throw fastify.httpErrors.badRequest('result (jsonb) is required');

    const tags = Array.isArray(b.tags) ? b.tags : [];
    const confidence = b.confidence === undefined || b.confidence === null ? null : Number(b.confidence);

    return one(
      `insert into llm_annotations
         (subject_table, subject_id, task_type, model, prompt_version, summary, tags, confidence, result, input_snapshot)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (subject_table, subject_id, task_type, model, prompt_version) do update set
         summary = excluded.summary, tags = excluded.tags, confidence = excluded.confidence,
         result = excluded.result, input_snapshot = excluded.input_snapshot,
         created_at = now()
       returning *`,
      [
        b.subject_table, b.subject_id, b.task_type, b.model, b.prompt_version,
        b.summary ?? null, tags, confidence, jsonb(b.result), jsonb(b.input_snapshot),
      ],
    );
  });

  // 按 subject 读回结果
  fastify.get('/api/annotations', async (req) => {
    const { subject_table, subject_id, task_type, model, prompt_version, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (subject_table) { conditions.push(`la.subject_table = $${idx++}`); values.push(subject_table); }
    if (subject_id) { conditions.push(`la.subject_id = $${idx++}`); values.push(subject_id); }
    if (task_type) { conditions.push(`la.task_type = $${idx++}`); values.push(task_type); }
    if (model) { conditions.push(`la.model = $${idx++}`); values.push(model); }
    if (prompt_version) { conditions.push(`la.prompt_version = $${idx++}`); values.push(prompt_version); }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);
    const rows = await query(
      `select la.*, a.ip_location as commenter_ip_location, ct.city as content_city
       from llm_annotations la
       left join comments c on la.subject_table = 'comments' and c.id = la.subject_id
       left join accounts a on a.id = c.author_account_id
       left join contents ct on ct.id = c.content_id
       ${where}
       order by la.created_at desc limit $${idx++} offset $${idx++}`,
      [...values, limitVal, offsetVal],
    );
    const countRow = await query(`select count(*)::int as total from llm_annotations la ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });
}
