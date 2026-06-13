/**
 * 将评论数据同步到飞书多维表格「评论总表」
 */

import { query } from '../db/pool.mjs';
import { getFeishuConfig, saveFeishuConfig } from './settings-store.mjs';
import {
  FeishuBitableClient,
  parseBitableUrl,
  EXPORT_TABLE_NAMES,
} from '../../shared/feishu-bitable.mjs';
import {
  fetchEnrichedCommentsByIds,
  fetchCommentIdsForCrawlRun,
  fetchCommentIdsForTask,
  fetchCommentIdsNeedingFeishuSync,
} from './comments-query.mjs';

const PLATFORM_TO_LABEL = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  xhs: '小红书',
};

const COMMENT_ID_FIELD = '评论ID';
const BATCH_SIZE = 100;

let running = false;
let cachedRecordMap = null;
let cachedRecordMapAt = 0;
const RECORD_MAP_TTL_MS = 5 * 60 * 1000;

export function isFeishuCommentsSyncPrimary() {
  return process.env.FEISHU_COMMENTS_SYNC_PRIMARY === 'true';
}

async function createClient() {
  const config = await getFeishuConfig();
  const { app_id, app_secret } = config;
  if (!app_id || !app_secret) {
    throw new Error('请先在系统设置中配置飞书 App ID 和 App Secret');
  }
  const appToken = config.app_token || parseBitableUrl(config.bitable_url);
  if (!appToken) {
    throw new Error('请先在系统设置中配置多维表格链接');
  }
  return { client: new FeishuBitableClient(app_id, app_secret), appToken, config };
}

export function formatCommentTime(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function joinGroupIds(groups) {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  return groups
    .map((g) => g?.id)
    .filter((id) => id != null && String(id).trim())
    .join(', ') || null;
}

function feishuUrlField(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  return { link: s, text: s };
}

export function mapCommentToFeishuFields(row) {
  return {
    [COMMENT_ID_FIELD]: String(row.id),
    内容: row.body ?? null,
    帖子标题: row.content_title ?? null,
    竞品组ID: joinGroupIds(row.competitor_groups),
    关键词组ID: joinGroupIds(row.keyword_groups),
    线索意向: row.lead_intent_level ?? null,
    评论者: row.author_nickname ?? null,
    短链: feishuUrlField(row.shortlink_url),
    平台: PLATFORM_TO_LABEL[row.platform] ?? row.platform ?? null,
    赞: row.like_count != null ? String(row.like_count) : null,
    时间: formatCommentTime(row.published_at),
  };
}

async function resolveCommentsTable(client, appToken) {
  const tables = await client.listTables(appToken);
  const tableIds = client.resolveTableIds(tables, EXPORT_TABLE_NAMES);
  if (!tableIds.commentsMaster) {
    throw new Error('多维表格中未找到「评论总表」数据表');
  }
  return tableIds.commentsMaster;
}

async function buildFeishuRecordMap(client, appToken, tableId) {
  const records = await client.listRecords(appToken, tableId);
  const map = new Map();
  for (const rec of records) {
    const commentId = rec.fields?.[COMMENT_ID_FIELD];
    if (commentId) map.set(String(commentId), rec.record_id ?? rec.id);
  }
  return map;
}

async function persistFeishuRecordIds(pairs) {
  if (!pairs.length) return;
  const recordIds = [];
  const commentIds = [];
  for (const { commentId, recordId } of pairs) {
    if (!commentId || !recordId) continue;
    recordIds.push(recordId);
    commentIds.push(commentId);
  }
  if (!commentIds.length) return;
  await query(
    `update comments c
     set feishu_record_id = v.record_id
     from unnest($1::uuid[], $2::text[]) as v(comment_id, record_id)
     where c.id = v.comment_id
       and c.feishu_record_id is distinct from v.record_id`,
    [commentIds, recordIds],
  );
}

export async function backfillFeishuRecordIds() {
  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);
  const feishuMap = await buildFeishuRecordMap(client, appToken, tableId);
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pairs = [...feishuMap.entries()]
    .filter(([commentId]) => uuidRe.test(commentId))
    .map(([commentId, recordId]) => ({ commentId, recordId }));
  await persistFeishuRecordIds(pairs);
  return { linked: pairs.length };
}

function isSyncableComment(row) {
  return Boolean(row?.id) && Boolean(String(row.body ?? '').trim());
}

async function resolveRecordIdsAfterCreate(client, appToken, tableId, chunk, created, feishuMap) {
  const persistPairs = [];
  const missing = [];

  for (let j = 0; j < chunk.length; j++) {
    const commentId = chunk[j].commentId;
    let recordId = created[j]?.record_id ?? created[j]?.id ?? null;
    if (recordId) {
      feishuMap.set(String(commentId), recordId);
      persistPairs.push({ commentId, recordId });
    } else {
      missing.push(chunk[j]);
    }
  }

  for (const item of missing) {
    const found = await client.searchRecordsByField(appToken, tableId, COMMENT_ID_FIELD, item.commentId);
    const recordId = found[0]?.record_id ?? found[0]?.id ?? null;
    if (recordId) {
      feishuMap.set(String(item.commentId), recordId);
      persistPairs.push({ commentId: item.commentId, recordId });
    }
  }

  await persistFeishuRecordIds(persistPairs);
  return persistPairs.length;
}

async function getFeishuRecordMap(client, appToken, tableId, { force = false } = {}) {
  if (!force && cachedRecordMap && Date.now() - cachedRecordMapAt < RECORD_MAP_TTL_MS) {
    return cachedRecordMap;
  }
  cachedRecordMap = await buildFeishuRecordMap(client, appToken, tableId);
  cachedRecordMapAt = Date.now();
  return cachedRecordMap;
}

async function syncCommentRows(rows, { recordMap, refreshMap = false } = {}) {
  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);
  const feishuMap = recordMap ?? (await getFeishuRecordMap(client, appToken, tableId, { force: refreshMap }));
  const results = { synced: 0, created: 0, updated: 0, skipped: 0, errors: [] };

  const toCreate = [];
  const toUpdate = [];

  for (const row of rows) {
    if (!isSyncableComment(row)) {
      results.skipped++;
      continue;
    }
    const fields = mapCommentToFeishuFields(row);
    const recordId = row.feishu_record_id || feishuMap.get(String(row.id)) || null;
    if (recordId) toUpdate.push({ commentId: row.id, recordId, fields });
    else toCreate.push({ commentId: row.id, fields });
  }

  for (let i = 0; i < toCreate.length; i += 500) {
    const chunk = toCreate.slice(i, i + 500);
    try {
      const created = await client.batchCreateRecords(
        appToken,
        tableId,
        chunk.map((item) => item.fields),
      );
      const linked = await resolveRecordIdsAfterCreate(client, appToken, tableId, chunk, created, feishuMap);
      results.synced += linked;
      results.created += linked;
      const linkedIds = new Set(
        (await query(
          `select id::text from comments where id = any($1::uuid[]) and feishu_record_id is not null`,
          [chunk.map((item) => item.commentId)],
        )).map((r) => r.id),
      );
      for (const item of chunk) {
        if (!linkedIds.has(String(item.commentId))) {
          results.errors.push({
            comment_id: item.commentId,
            error: 'batch_create 后未能确认飞书记录 ID',
          });
        }
      }
    } catch (e) {
      for (const item of chunk) {
        try {
          const createdRecord = await client.createRecord(appToken, tableId, item.fields);
          const recordId = createdRecord?.record_id ?? createdRecord?.id;
          if (recordId) {
            feishuMap.set(String(item.commentId), recordId);
            await persistFeishuRecordIds([{ commentId: item.commentId, recordId }]);
            results.synced++;
            results.created++;
          } else {
            results.errors.push({ comment_id: item.commentId, error: e.message });
          }
        } catch (err) {
          results.errors.push({ comment_id: item.commentId, error: err.message });
        }
      }
    }
  }

  for (let i = 0; i < toUpdate.length; i += 500) {
    const chunk = toUpdate.slice(i, i + 500);
    try {
      await client.batchUpdateRecords(
        appToken,
        tableId,
        chunk.map((item) => ({ recordId: item.recordId, fields: item.fields })),
      );
      results.synced += chunk.length;
      results.updated += chunk.length;
      await persistFeishuRecordIds(chunk.map((item) => ({
        commentId: item.commentId,
        recordId: item.recordId,
      })));
    } catch (e) {
      for (const item of chunk) {
        try {
          await client.updateRecord(appToken, tableId, item.recordId, item.fields);
          results.synced++;
          results.updated++;
        } catch (err) {
          results.errors.push({ comment_id: item.commentId, error: err.message });
        }
      }
    }
  }

  return results;
}

export async function syncCommentsByIds(commentIds, { recordMap } = {}) {
  if (!commentIds?.length) {
    return { synced: 0, created: 0, updated: 0, skipped: 0, errors: [] };
  }
  const rows = await fetchEnrichedCommentsByIds(commentIds);
  return syncCommentRows(rows, { recordMap });
}

export async function syncCommentsForCrawlRun(crawlRunId) {
  const commentIds = await fetchCommentIdsForCrawlRun(crawlRunId);
  return syncCommentsByIds(commentIds);
}

export async function syncCommentsForTask(taskId) {
  const commentIds = await fetchCommentIdsForTask(taskId);
  return syncCommentsByIds(commentIds);
}

export async function refreshAllCommentsToFeishu() {
  const aggregate = { synced: 0, created: 0, updated: 0, skipped: 0, errors: [], batches: 0 };

  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);
  const recordMap = await getFeishuRecordMap(client, appToken, tableId, { force: true });
  await backfillFeishuRecordIds();

  for (let offset = 0; ; offset += BATCH_SIZE) {
    const rows = await query(
      `select id from comments
       where body is not null and trim(body) <> ''
       order by last_seen_at desc
       limit $1 offset $2`,
      [BATCH_SIZE, offset],
    );
    const commentIds = rows.map((r) => r.id);
    if (!commentIds.length) break;

    const enriched = await fetchEnrichedCommentsByIds(commentIds);
    const batch = await syncCommentRows(enriched, { recordMap });
    aggregate.synced += batch.synced;
    aggregate.created += batch.created;
    aggregate.updated += batch.updated;
    aggregate.skipped += batch.skipped;
    aggregate.errors.push(...batch.errors);
    aggregate.batches++;

    if (commentIds.length < BATCH_SIZE) break;
  }

  const now = new Date().toISOString();
  await saveFeishuConfig({
    comments_last_sync_at: now,
    comments_sync_last_error: aggregate.errors.length ? aggregate.errors[0].error : null,
    comments_sync_last_result: aggregate,
  });

  return aggregate;
}

export async function syncPendingCommentsToFeishu() {
  const aggregate = { synced: 0, created: 0, updated: 0, skipped: 0, errors: [], batches: 0 };

  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);
  const recordMap = await getFeishuRecordMap(client, appToken, tableId, { force: true });
  await backfillFeishuRecordIds();

  for (;;) {
    const rows = await query(
      `select id from comments
       where feishu_record_id is null
         and body is not null
         and trim(body) <> ''
       order by last_seen_at desc
       limit $1`,
      [BATCH_SIZE],
    );
    const commentIds = rows.map((r) => r.id);
    if (!commentIds.length) break;

    const enriched = await fetchEnrichedCommentsByIds(commentIds);
    const batch = await syncCommentRows(enriched, { recordMap });
    aggregate.synced += batch.synced;
    aggregate.created += batch.created;
    aggregate.updated += batch.updated;
    aggregate.skipped += batch.skipped;
    aggregate.errors.push(...batch.errors);
    aggregate.batches++;

    if (commentIds.length < BATCH_SIZE) break;
  }

  const now = new Date().toISOString();
  await saveFeishuConfig({
    comments_last_sync_at: now,
    comments_sync_last_error: aggregate.errors.length ? aggregate.errors[0].error : null,
    comments_sync_last_result: aggregate,
  });

  return aggregate;
}

export async function syncAllCommentsToFeishu({ full = false } = {}) {
  if (full) {
    return syncPendingCommentsToFeishu();
  }
  const config = await getFeishuConfig();
  const since = full ? null : config.comments_last_sync_at ?? null;
  const aggregate = { synced: 0, created: 0, updated: 0, skipped: 0, errors: [], batches: 0 };

  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);
  const recordMap = await buildFeishuRecordMap(client, appToken, tableId);

  for (let offset = 0; ; offset += BATCH_SIZE) {
    let commentIds;
    if (since) {
      commentIds = await fetchCommentIdsNeedingFeishuSync({ since, limit: BATCH_SIZE, offset });
    } else {
      const rows = await query(
        `select id from comments order by last_seen_at desc limit $1 offset $2`,
        [BATCH_SIZE, offset],
      );
      commentIds = rows.map((r) => r.id);
    }
    if (!commentIds.length) break;

    const enriched = await fetchEnrichedCommentsByIds(commentIds);
    const batch = await syncCommentRows(enriched, { recordMap });
    aggregate.synced += batch.synced;
    aggregate.created += batch.created;
    aggregate.updated += batch.updated;
    aggregate.skipped += batch.skipped;
    aggregate.errors.push(...batch.errors);
    aggregate.batches++;

    if (commentIds.length < BATCH_SIZE) break;
  }

  const now = new Date().toISOString();
  await saveFeishuConfig({
    comments_last_sync_at: now,
    comments_sync_last_error: aggregate.errors.length ? aggregate.errors[0].error : null,
    comments_sync_last_result: aggregate,
  });

  return aggregate;
}

const COMMENT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 删除飞书评论总表中不在本地 DB 的遗留记录（如本机 example.com 同步残留） */
export async function deleteOrphanFeishuCommentRecords() {
  const { client, appToken } = await createClient();
  const tableId = await resolveCommentsTable(client, appToken);

  const dbRows = await query(`select id::text as id from comments`);
  const dbIds = new Set(dbRows.map((r) => r.id));

  const feishuRecords = await client.listRecords(appToken, tableId);
  const toDelete = [];

  for (const rec of feishuRecords) {
    const recordId = rec.record_id ?? rec.id;
    const commentId = rec.fields?.[COMMENT_ID_FIELD];
    const commentIdStr = commentId != null ? String(commentId).trim() : '';
    if (!recordId) continue;
    if (!commentIdStr || !COMMENT_UUID_RE.test(commentIdStr) || !dbIds.has(commentIdStr)) {
      toDelete.push({ recordId, commentId: commentIdStr || null });
    }
  }

  let deleted = 0;
  const errors = [];

  for (let i = 0; i < toDelete.length; i += 500) {
    const chunk = toDelete.slice(i, i + 500);
    try {
      await client.batchDeleteRecords(
        appToken,
        tableId,
        chunk.map((item) => item.recordId),
      );
      deleted += chunk.length;
    } catch (e) {
      for (const item of chunk) {
        errors.push({ record_id: item.recordId, comment_id: item.commentId, error: e.message });
      }
    }
  }

  cachedRecordMap = null;
  cachedRecordMapAt = 0;

  return { scanned: feishuRecords.length, orphans: toDelete.length, deleted, errors };
}

export async function runCommentsFeishuSyncJob(meta = {}) {
  if (running) {
    console.log('[feishu-comments-sync] already running, skip', meta);
    return { skipped: true, reason: 'running' };
  }

  running = true;
  try {
    if (meta.crawlRunId) {
      const result = await syncCommentsForCrawlRun(meta.crawlRunId);
      console.log('[feishu-comments-sync] crawl run done:', JSON.stringify({ ...meta, result }));
      return result;
    }
    if (meta.taskId) {
      const result = await syncCommentsForTask(meta.taskId);
      console.log('[feishu-comments-sync] task done:', JSON.stringify({ ...meta, result }));
      return result;
    }
    if (meta.commentIds?.length) {
      const result = await syncCommentsByIds(meta.commentIds);
      console.log('[feishu-comments-sync] batch done:', JSON.stringify({ ...meta, result }));
      return result;
    }
    const result = await syncAllCommentsToFeishu();
    console.log('[feishu-comments-sync] full sync done:', JSON.stringify(result));
    return result;
  } catch (err) {
    console.error('[feishu-comments-sync] failed:', err.message);
    await saveFeishuConfig({ comments_sync_last_error: err.message }).catch(() => {});
    throw err;
  } finally {
    running = false;
  }
}
