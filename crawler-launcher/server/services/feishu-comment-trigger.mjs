/**
 * 任务完成后将评论同步到飞书（fire-and-forget）
 * 仅 FEISHU_COMMENTS_SYNC_PRIMARY=true 的实例（阿里云生产）执行，避免本机覆盖生产短链等字段。
 */

import { isFeishuCommentsSyncPrimary, runCommentsFeishuSyncJob } from './feishu-comments-sync.mjs';

const TRIGGER_ENABLED = process.env.FEISHU_COMMENTS_SYNC_ENABLED !== 'false';

/**
 * @param {{ taskId?: number, crawlRunId?: string, commentIds?: string[] }} meta
 */
export function triggerCommentsFeishuSync(meta = {}) {
  if (!TRIGGER_ENABLED) {
    return Promise.resolve({ skipped: true, reason: 'disabled' });
  }
  if (!isFeishuCommentsSyncPrimary()) {
    return Promise.resolve({ skipped: true, reason: 'not_primary' });
  }
  return runCommentsFeishuSyncJob(meta).catch((err) => {
    console.warn('[feishu-comment-trigger] sync failed:', err.message, meta);
    return { ok: false, error: err.message };
  });
}
