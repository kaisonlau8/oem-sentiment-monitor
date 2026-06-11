/**
 * 小红书主页链接小批次全量补全（容器内运行，避免 HTTP 长连接超时）
 * 用法: node scripts/xhs-profile-backfill-loop.mjs
 */
import { backfillXhsProfileLinks } from '../server/services/account-handle-backfill.mjs';
import { query } from '../server/db/pool.mjs';

const BATCH_ROUNDS = 5;
const BATCH_LIMIT = 80;

async function pendingCount() {
  const rows = await query(`
    select count(*)::int as n from accounts
    where platform = 'xiaohongshu'
      and (profile_url is null or trim(profile_url) = '')
      and platform_account_id is not null
      and coalesce(raw_profile->>'_tikhub_profile_enrich_failed', '') <> 'true'
  `);
  return rows[0]?.n ?? 0;
}

async function stats() {
  const rows = await query(`
    select
      count(*)::int as total,
      count(*) filter (where profile_url is not null and trim(profile_url) <> '') as has_profile,
      count(*) filter (where profile_url is null or trim(profile_url) = '') as missing,
      count(*) filter (where coalesce(raw_profile->>'_tikhub_profile_enrich_failed', '') = 'true') as enrich_failed
    from accounts where platform = 'xiaohongshu'
  `);
  return rows[0];
}

const totals = { batches: 0, updated: 0, failed: 0, attempted: 0 };

console.log(JSON.stringify({ event: 'start', at: new Date().toISOString(), pending: await pendingCount(), stats: await stats() }));

while (true) {
  const before = await pendingCount();
  if (!before) break;

  let batchUpdated = 0;
  let batchFailed = 0;
  let batchAttempted = 0;

  for (let i = 0; i < BATCH_ROUNDS; i += 1) {
    if (!(await pendingCount())) break;
    const r = await backfillXhsProfileLinks({ limit: BATCH_LIMIT });
    batchUpdated += r.updated ?? 0;
    batchFailed += r.failed ?? 0;
    batchAttempted += r.attempted ?? 0;
    if (r.skipped) {
      console.log(JSON.stringify({ event: 'stopped', reason: r.reason, message: r.message, totals, stats: await stats() }));
      process.exit(0);
    }
    if (!r.attempted) break;
  }

  totals.batches += 1;
  totals.updated += batchUpdated;
  totals.failed += batchFailed;
  totals.attempted += batchAttempted;

  const after = await pendingCount();
  console.log(JSON.stringify({
    event: 'batch_done',
    at: new Date().toISOString(),
    batch: totals.batches,
    batchUpdated,
    batchFailed,
    batchAttempted,
    pending: after,
    totals,
    stats: await stats(),
  }));

  if (!batchAttempted || after >= before) break;
}

console.log(JSON.stringify({ event: 'done', at: new Date().toISOString(), totals, stats: await stats() }));
