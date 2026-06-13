/**
 * 飞书多维表格定时同步调度
 */

import cron from 'node-cron';
import cronParser from 'cron-parser';
import { getFeishuConfig, saveFeishuConfig } from './settings-store.mjs';
import { syncAllFromFeishu } from './feishu-sync.mjs';
import { isFeishuCommentsSyncPrimary } from './feishu-comments-sync.mjs';

const DEFAULT_CRON = '0 9 * * *';

let scheduledTask = null;
let running = false;

function computeNextRun(cronExpr) {
  try {
    return cronParser.parseExpression(cronExpr).next().toDate();
  } catch {
    return null;
  }
}

async function runScheduledSync() {
  if (running) {
    console.log('[feishu-scheduler] sync already running, skip');
    return;
  }

  running = true;
  const config = await getFeishuConfig();
  const cronExpr = config.sync_cron || DEFAULT_CRON;

  try {
    console.log('[feishu-scheduler] starting scheduled sync');
    const result = await syncAllFromFeishu({ refreshComments: isFeishuCommentsSyncPrimary() });
    const now = new Date().toISOString();
    await saveFeishuConfig({
      last_sync_at: now,
      sync_last_run_at: now,
      sync_last_error: null,
      sync_next_run_at: computeNextRun(cronExpr)?.toISOString() ?? null,
      last_sync_result: result,
    });
    console.log('[feishu-scheduler] sync done:', JSON.stringify(result));
  } catch (err) {
    console.error('[feishu-scheduler] sync failed:', err.message);
    await saveFeishuConfig({
      sync_last_run_at: new Date().toISOString(),
      sync_last_error: err.message,
    }).catch(() => {});
  } finally {
    running = false;
  }
}

export function stopFeishuScheduler() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}

export async function reloadFeishuScheduler() {
  stopFeishuScheduler();
  const config = await getFeishuConfig();

  if (!config.sync_schedule_enabled) {
    await saveFeishuConfig({ sync_next_run_at: null });
    console.log('[feishu-scheduler] disabled');
    return;
  }

  const cronExpr = config.sync_cron || DEFAULT_CRON;
  if (!cron.validate(cronExpr)) {
    console.error(`[feishu-scheduler] invalid cron: ${cronExpr}`);
    return;
  }

  scheduledTask = cron.schedule(cronExpr, runScheduledSync);
  const next = computeNextRun(cronExpr);
  await saveFeishuConfig({ sync_next_run_at: next?.toISOString() ?? null });
  console.log(`[feishu-scheduler] enabled, cron="${cronExpr}", next=${next?.toISOString() ?? 'n/a'}`);
}

export async function startFeishuScheduler() {
  await reloadFeishuScheduler();
}

export function validateFeishuCron(expr) {
  return cron.validate(expr);
}
