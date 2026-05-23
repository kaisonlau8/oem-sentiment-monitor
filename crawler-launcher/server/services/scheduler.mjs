/**
 * 定时调度器 — node-cron 驱动，启动时加载 enabled jobs，按 cron 触发任务
 */

import cron from 'node-cron';
import cronParser from 'cron-parser';
import { query } from '../db/pool.mjs';
import { createTask, startTask } from './task-engine.mjs';

const activeJobs = new Map(); // jobId → cron.ScheduledTask

function computeNextRun(cronExpr) {
  try {
    return cronParser.parseExpression(cronExpr).next().toDate();
  } catch {
    return null;
  }
}

export async function startScheduler() {
  const jobs = await query(`select * from scheduled_jobs where enabled = true`);
  for (const job of jobs) {
    addScheduleJob(job);
  }
  console.log(`[scheduler] loaded ${jobs.length} active scheduled jobs`);
}

export function addScheduleJob(job) {
  if (activeJobs.has(job.id)) {
    activeJobs.get(job.id).stop();
  }

  if (!cron.validate(job.cron)) {
    console.error(`[scheduler] invalid cron: ${job.cron} (job ${job.id}: ${job.name})`);
    return;
  }

  const task = cron.schedule(job.cron, async () => {
    console.log(`[scheduler] firing job ${job.id}: ${job.name}`);
    let createdId = null;
    try {
      const template = typeof job.task_template === 'string' ? JSON.parse(job.task_template) : job.task_template;
      const created = await createTask(template.task_type, template.params);
      createdId = created.id;
      await startTask(created.id);
    } catch (err) {
      console.error(`[scheduler] job ${job.id} failed:`, err.message);
      // 启动失败（如并发触顶）时，把已创建的 task 标记为 failed，避免 pending 堆积
      if (createdId) {
        await query(
          `update tasks set status = 'failed', error_message = $1, finished_at = now(), updated_at = now() where id = $2 and status = 'pending'`,
          [`scheduler start failed: ${err.message}`, createdId],
        ).catch(() => {});
      }
    } finally {
      const next = computeNextRun(job.cron);
      await query(`update scheduled_jobs set last_run_at = now(), next_run_at = $1 where id = $2`, [next, job.id]).catch(() => {});
    }
  });

  // 注册时回填下一次执行时间
  const next = computeNextRun(job.cron);
  query(`update scheduled_jobs set next_run_at = $1 where id = $2`, [next, job.id]).catch(() => {});

  activeJobs.set(job.id, task);
}

export function removeScheduleJob(jobId) {
  const task = activeJobs.get(jobId);
  if (task) {
    task.stop();
    activeJobs.delete(jobId);
  }
}

export function stopScheduler() {
  for (const [id, task] of activeJobs) {
    task.stop();
  }
  activeJobs.clear();
}
