/**
 * 爬虫任务完成后触发 LH_evaluation_agent 评分（fire-and-forget webhook）。
 * 默认启用；设 AGENT_TRIGGER_ENABLED=false 可关闭。launchd 每 2h 轮询仍作兜底。
 */

import { setAgentStatus } from './agent-status.mjs';

const TRIGGER_ENABLED = process.env.AGENT_TRIGGER_ENABLED !== 'false';
const TRIGGER_URL = (process.env.AGENT_TRIGGER_URL || 'http://agent-api:8000/runs/trigger').trim();
const TRIGGER_SECRET = (process.env.AGENT_TRIGGER_SECRET || '').trim();
const TRIGGER_TIMEOUT_MS = parseInt(process.env.AGENT_TRIGGER_TIMEOUT_MS ?? '5000', 10);

/**
 * @param {{ taskId: number, crawlRunId?: number, comments?: number, contents?: number, subjectTable?: string, analysisType?: string, taskType?: string, taskStartedAt?: string }} meta
 */
export function triggerAgentEvaluation(meta) {
  if (!TRIGGER_ENABLED) {
    return Promise.resolve({ skipped: true, reason: 'disabled' });
  }
  if (!TRIGGER_URL) {
    return Promise.resolve({ skipped: true, reason: 'no_url' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRIGGER_TIMEOUT_MS);

  const headers = { 'Content-Type': 'application/json' };
  if (TRIGGER_SECRET) {
    headers['X-Agent-Trigger-Secret'] = TRIGGER_SECRET;
  }

  const body = {
    source: 'crawler-launcher',
    task_id: meta.taskId,
    crawl_run_id: meta.crawlRunId ?? null,
    comments: meta.comments ?? 0,
    contents: meta.contents ?? 0,
    subject_table: meta.subjectTable ?? 'contents',
    analysis_type: meta.analysisType ?? 'post_sentiment',
    task_type: meta.taskType ?? null,
    task_started_at: meta.taskStartedAt ?? null,
  };

  return fetch(TRIGGER_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: controller.signal,
  })
    .then(async (res) => {
      let payload = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }
      if (!res.ok) {
        console.warn(
          `[agent-trigger] HTTP ${res.status} task=${meta.taskId}:`,
          payload?.detail ?? payload?.reason ?? res.statusText,
        );
        await setAgentStatus(meta.taskId, 'failed', {
          error: `trigger HTTP ${res.status}: ${JSON.stringify(payload?.detail ?? payload)}`,
          finishedAt: true,
        });
        return { ok: false, status: res.status, payload };
      }
      console.log(`[agent-trigger] accepted task=${meta.taskId}`, payload?.status ?? 'ok');
      await setAgentStatus(meta.taskId, 'running', { triggeredAt: true });
      return { ok: true, status: res.status, payload };
    })
    .catch(async (err) => {
      console.warn(`[agent-trigger] request failed task=${meta.taskId}:`, err.message);
      await setAgentStatus(meta.taskId, 'failed', {
        error: `trigger failed: ${err.message}`,
        finishedAt: true,
      });
      return { ok: false, error: err.message };
    })
    .finally(() => clearTimeout(timer));
}
