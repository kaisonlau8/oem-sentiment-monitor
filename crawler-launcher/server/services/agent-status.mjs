/**
 * 更新任务上的 Agent 评分状态
 */

import { query } from '../db/pool.mjs';
import { triggerCommentsFeishuSync } from './feishu-comment-trigger.mjs';

export async function setAgentStatus(taskId, status, fields = {}) {
  const sets = ['agent_status = $2', 'updated_at = now()'];
  const values = [taskId, status];
  let idx = 3;

  if (fields.runId !== undefined) {
    sets.push(`agent_run_id = $${idx++}`);
    values.push(fields.runId);
  }
  if (fields.error !== undefined) {
    sets.push(`agent_error = $${idx++}`);
    values.push(fields.error);
  }
  if (fields.result !== undefined) {
    sets.push(`agent_result = $${idx++}`);
    values.push(JSON.stringify(fields.result));
  }
  if (fields.triggeredAt) {
    sets.push(`agent_triggered_at = coalesce(agent_triggered_at, now())`);
  }
  if (fields.finishedAt) {
    sets.push(`agent_finished_at = now()`);
  }

  await query(`update tasks set ${sets.join(', ')} where id = $1`, values);
}

export async function applyAgentCallback(body) {
  const { task_id: taskId, status, run_id: runId, error, result } = body;
  if (!taskId) throw new Error('task_id is required');

  const agentStatus = status === 'completed' ? 'completed' : 'failed';
  await setAgentStatus(taskId, agentStatus, {
    runId: runId ?? null,
    error: error ?? null,
    result: result ?? {},
    finishedAt: true,
  });
  if (agentStatus === 'completed') {
    triggerCommentsFeishuSync({ taskId }).catch(() => {});
  }
  return { ok: true, task_id: taskId, agent_status: agentStatus };
}
