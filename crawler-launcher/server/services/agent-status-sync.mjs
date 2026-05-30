/**
 * 兜底：Agent 回调失败时，通过 agent-api /runs 列表同步任务状态
 */

import { query } from '../db/pool.mjs';
import { setAgentStatus } from './agent-status.mjs';

const AGENT_API_URL = (process.env.AGENT_API_URL || 'http://agent-api:8000').replace(/\/$/, '');
const SYNC_INTERVAL_MS = parseInt(process.env.AGENT_STATUS_SYNC_MS ?? '8000', 10);

async function fetchRecentAgentRuns() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${AGENT_API_URL}/runs?limit=20`, { signal: controller.signal });
    if (!res.ok) return [];
    const body = await res.json();
    return body.runs || [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function pickMatchingRun(task, runs) {
  const triggeredAt = task.agent_triggered_at ? new Date(task.agent_triggered_at).getTime() : null;
  if (!triggeredAt) return null;

  const candidates = runs
    .filter((run) => {
      if (!run.started_at) return false;
      const started = new Date(run.started_at).getTime();
      return started >= triggeredAt - 5000;
    })
    .sort((a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime());

  return candidates[0] ?? null;
}

async function syncRunningTasks() {
  const tasks = await query(
    `select * from tasks where agent_status = 'running' order by agent_triggered_at desc limit 10`,
  );
  if (!tasks.length) return;

  const runs = await fetchRecentAgentRuns();
  if (!runs.length) return;

  for (const task of tasks) {
    const run = pickMatchingRun(task, runs);
    if (!run || !run.finished_at) continue;
    if (!String(run.status || '').startsWith('completed')) {
      await setAgentStatus(task.id, 'failed', {
        runId: run.run_id,
        error: `agent run status: ${run.status}`,
        result: {
          scanned_count: run.scanned_count,
          scored_count: run.scored_count,
          failed_count: run.failed_count,
        },
        finishedAt: true,
      });
      continue;
    }

    await setAgentStatus(task.id, 'completed', {
      runId: run.run_id,
      result: {
        scanned_count: run.scanned_count,
        scored_count: run.scored_count,
        failed_count: run.failed_count,
        new_count: run.new_count,
      },
      finishedAt: true,
    });
  }
}

export function startAgentStatusSync() {
  if (process.env.AGENT_STATUS_SYNC_ENABLED === 'false') return;
  setInterval(() => {
    syncRunningTasks().catch((err) => {
      console.warn('[agent-status-sync]', err.message);
    });
  }, SYNC_INTERVAL_MS);
}
