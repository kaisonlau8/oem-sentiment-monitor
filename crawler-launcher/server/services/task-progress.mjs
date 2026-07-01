/**
 * 任务流水线进度：爬取 → Agent 分析 → 完成
 */

function parseJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function estimateApiCalls(taskType, params) {
  const p = parseJson(params);
  switch (taskType) {
    case 'competitor_monitor':
      return Math.max(8, (p.competitor_ids?.length || 1) * 12);
    case 'keyword_search':
      return Math.max(15, (p.platforms?.length || 1) * (p.max_pages ?? 3) * 8);
    case 'deep_crawl':
      return Math.max(10, (p.target_ids?.length || 1) * 6);
    default:
      return 20;
  }
}

function buildSteps(phase) {
  const crawlStatus = ['crawling'].includes(phase) ? 'active'
    : ['queued', 'failed'].includes(phase) ? 'wait'
      : 'done';
  const agentStatus = ['agent_pending', 'agent_running'].includes(phase) ? 'active'
    : ['agent_done', 'agent_failed', 'agent_skipped', 'done'].includes(phase) ? 'done'
      : phase === 'failed' ? 'error'
        : 'wait';
  const finishStatus = ['done', 'agent_done', 'agent_skipped'].includes(phase) ? 'done'
    : ['failed', 'agent_failed'].includes(phase) ? 'error'
      : 'wait';

  return [
    { key: 'crawl', label: '数据爬取', status: crawlStatus },
    { key: 'agent', label: 'Agent 分析', status: agentStatus },
    { key: 'finish', label: '完成', status: finishStatus },
  ];
}

const PHASE_LABELS = {
  queued: '排队等待',
  crawling: '爬取中…',
  failed: '爬取失败',
  agent_skipped: '已完成（无新帖子）',
  agent_pending: '等待 Agent…',
  agent_running: 'Agent 分析中…',
  agent_done: '全部完成',
  agent_failed: 'Agent 失败',
  done: '已完成',
};

export function buildTaskPipeline(task, { apiCalls = 0 } = {}) {
  const result = parseJson(task.result);
  const comments = Number(result.comments ?? 0);
  const contents = Number(result.contents ?? 0);
  const analysisItems = contents || comments;
  const agentResult = parseJson(task.agent_result);
  let phase = 'queued';
  let progress = 5;
  let active = false;
  let indeterminate = false;

  if (task.status === 'pending') {
    phase = 'queued';
    progress = 5;
  } else if (task.status === 'running') {
    phase = 'crawling';
    active = true;
    const estimated = estimateApiCalls(task.task_type, task.params);
    progress = Math.min(45, Math.round((apiCalls / estimated) * 35) + 10);
    if (apiCalls === 0) indeterminate = true;
  } else if (task.status === 'failed') {
    phase = 'failed';
    progress = 100;
  } else if (task.status === 'cancelled') {
    phase = 'failed';
    progress = 100;
  } else if (task.status === 'completed') {
    if (analysisItems <= 0) {
      phase = task.agent_status === 'skipped' ? 'agent_skipped' : 'done';
      progress = 100;
    } else {
      switch (task.agent_status) {
        case 'completed':
          phase = 'agent_done';
          progress = 100;
          break;
        case 'failed':
          phase = 'agent_failed';
          progress = 100;
          break;
        case 'running':
          phase = 'agent_running';
          active = true;
          indeterminate = true;
          progress = 70;
          if (agentResult?.scanned_count != null && (agentResult?.contents_fetched || agentResult?.comments_fetched)) {
            const total = Math.max(agentResult.contents_fetched || agentResult.comments_fetched, analysisItems);
            progress = Math.min(95, 50 + Math.round((agentResult.scanned_count / total) * 45));
            indeterminate = false;
          }
          break;
        case 'pending':
          phase = 'agent_pending';
          active = true;
          indeterminate = true;
          progress = 52;
          break;
        case 'skipped':
          phase = 'agent_skipped';
          progress = 100;
          break;
        default:
          if (task.finished_at) {
            const ageMs = Date.now() - new Date(task.finished_at).getTime();
            if (ageMs > 10 * 60 * 1000) {
              phase = 'agent_done';
              progress = 100;
              break;
            }
          }
          phase = 'agent_pending';
          active = true;
          indeterminate = true;
          progress = 50;
      }
    }
  }

  const steps = buildSteps(phase);
  const stepActive = steps.findIndex((s) => s.status === 'active');
  const label = PHASE_LABELS[phase] || phase;

  return {
    phase,
    label,
    progress,
    active,
    indeterminate,
    steps,
    stepActive: stepActive >= 0 ? stepActive : steps.filter((s) => s.status === 'done').length,
    api_calls: apiCalls,
    comments,
    contents,
    agent: {
      status: task.agent_status ?? null,
      run_id: task.agent_run_id ?? null,
      error: task.agent_error ?? null,
      scanned: agentResult?.scanned_count ?? null,
      scored: agentResult?.scored_count ?? null,
      posted_annotations: agentResult?.posted_annotations ?? null,
      posted_leads: agentResult?.posted_leads ?? null,
      triggered_at: task.agent_triggered_at ?? null,
      finished_at: task.agent_finished_at ?? null,
    },
  };
}

export function taskNeedsLivePolling(task) {
  if (['pending', 'running'].includes(task.status)) return true;
  if (task.status !== 'completed') return false;
  const result = parseJson(task.result);
  if (Number(result.contents ?? 0) <= 0 && Number(result.comments ?? 0) <= 0) return false;
  return !task.agent_status || ['pending', 'running'].includes(task.agent_status);
}
