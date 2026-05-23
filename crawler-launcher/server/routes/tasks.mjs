/**
 * 任务管理路由
 */

import { createTask, getTask, listTasks, startTask, cancelTask, pauseTask, deleteTask, getRunningTaskIds } from '../services/task-engine.mjs';
import { query } from '../db/pool.mjs';

export default async function taskRoutes(fastify) {
  // 任务列表
  fastify.get('/api/tasks', async (req) => {
    const { status, task_type, limit, offset } = req.query;
    return listTasks({ status, task_type, limit, offset });
  });

  // 创建任务
  fastify.post('/api/tasks', async (req) => {
    const { task_type, params } = req.body;
    if (!task_type) throw fastify.httpErrors.badRequest('task_type is required');
    if (!params) throw fastify.httpErrors.badRequest('params is required');
    return createTask(task_type, params);
  });

  // 任务详情
  fastify.get('/api/tasks/:id', async (req) => {
    const task = await getTask(req.params.id);
    if (!task) throw fastify.httpErrors.notFound('task not found');
    return task;
  });

  // 更新任务状态
  fastify.patch('/api/tasks/:id', async (req) => {
    const { action } = req.body;
    try {
      switch (action) {
        case 'start': return await startTask(req.params.id);
        case 'pause': return await pauseTask(req.params.id);
        case 'cancel': return await cancelTask(req.params.id);
        default: throw fastify.httpErrors.badRequest(`unknown action: ${action}`);
      }
    } catch (err) {
      if (err.message.includes('concurrency limit')) {
        throw fastify.httpErrors.conflict(err.message);
      }
      throw err;
    }
  });

  // 任务执行日志（API 调用 + 解析错误，按时间合并）
  fastify.get('/api/tasks/:id/logs', async (req) => {
    const task = await getTask(req.params.id);
    if (!task) throw fastify.httpErrors.notFound('task not found');
    const limit = Math.min(parseInt(req.query.limit ?? '100', 10), 500);

    const apiCalls = await query(
      `select 'api_call' as kind, endpoint, method, http_status, cached, response_ms, created_at
       from api_usage where task_id = $1 order by created_at desc limit $2`,
      [task.id, limit],
    );

    let errors = [];
    if (task.crawl_run_id) {
      errors = await query(
        `select 'error' as kind, ie.stage, ie.error_code, ie.message, ie.created_at
         from import_errors ie
         join crawl_files cf on cf.id = ie.crawl_file_id
         where cf.crawl_run_id = $1 order by ie.created_at desc limit $2`,
        [task.crawl_run_id, limit],
      );
    }

    const merged = [...apiCalls, ...errors]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, limit);
    return { rows: merged, total: merged.length };
  });

  // 任务统计（counters 快照）
  fastify.get('/api/tasks/:id/stats', async (req) => {
    const task = await getTask(req.params.id);
    if (!task) throw fastify.httpErrors.notFound('task not found');
    const result = typeof task.result === 'string' ? JSON.parse(task.result) : task.result;
    return {
      status: task.status,
      result: result ?? {},
      started_at: task.started_at,
      finished_at: task.finished_at,
      error_message: task.error_message,
    };
  });

  // 删除任务
  fastify.delete('/api/tasks/:id', async (req) => {
    await deleteTask(req.params.id);
    return { ok: true };
  });

  // 运行中的任务
  fastify.get('/api/crawl/status', async () => {
    return { runningTaskIds: getRunningTaskIds(), maxConcurrent: 3 };
  });

  // 立即执行：创建 + 启动一步到位
  fastify.post('/api/crawl/run', async (req) => {
    const { task_type, params } = req.body;
    if (!task_type) throw fastify.httpErrors.badRequest('task_type is required');
    if (!params) throw fastify.httpErrors.badRequest('params is required');
    const task = await createTask(task_type, params);
    try {
      return await startTask(task.id);
    } catch (err) {
      if (err.message.includes('concurrency limit')) {
        throw fastify.httpErrors.conflict(err.message);
      }
      throw err;
    }
  });

  // 取消运行中的任务
  fastify.post('/api/crawl/cancel', async (req) => {
    const { task_id } = req.body;
    if (task_id === undefined || task_id === null) throw fastify.httpErrors.badRequest('task_id is required');
    const task = await getTask(task_id);
    if (!task) throw fastify.httpErrors.notFound('task not found');
    return cancelTask(task_id);
  });
}
