/**
 * 历史数据修复：platform 统一、pipeline 重解析、profile 列同步、leads 上下文补全
 */

import { query, getClient } from '../db/pool.mjs';
import * as parsers from '../../shared/parsers.mjs';
import { normalizePlatform } from '../../shared/utils.mjs';
import { normalizeDouyinAccount, normalizeXhsAccount } from '../../shared/normalizers.mjs';
import { upsertRawItem, markRawNormalized } from '../../shared/upserts.mjs';
import { backfillDouyinHandles, enrichDouyinProfilesFromTikhub, backfillXhsProfileLinks } from './account-handle-backfill.mjs';

const PLATFORM_TABLES = [
  'accounts', 'contents', 'comments', 'leads', 'crawl_files',
  'raw_items', 'topics', 'search_queries', 'pipeline_batches',
];

const LLM_OPTS = { createLlmJobs: false, promptVersion: 'v1', model: 'pending' };

function newCounters() {
  return {
    accounts: 0, contents: 0, comments: 0, topics: 0, raw_items: 0,
    media_assets: 0, search_queries: 0, pipeline_batches: 0, llm_jobs: 0, errors: 0,
  };
}

export async function migratePlatformXhsToXiaohongshu() {
  const byTable = {};
  for (const table of PLATFORM_TABLES) {
    const rows = await query(
      `update ${table} set platform = 'xiaohongshu' where platform = 'xhs' returning id`,
    );
    byTable[table] = rows.length;
  }
  return { ok: true, by_table: byTable, total: Object.values(byTable).reduce((a, b) => a + b, 0) };
}

export async function reparsePipelineCrawlFiles() {
  const files = await query(`
    select id, platform, raw_response, keyword
    from crawl_files
    where json_type in ('douyin_competitor_pipeline', 'xhs_competitor_pipeline')
    order by id
  `);

  let parsed = 0;
  let errors = 0;
  const counters = newCounters();

  for (const file of files) {
    const client = await getClient();
    try {
      await client.query('BEGIN');
      const platform = normalizePlatform(file.platform);
      const ctx = { crawlFileId: file.id, platform, keyword: file.keyword };
      await parsers.parseCompetitorPipeline(client, ctx, file.raw_response, platform, counters, LLM_OPTS);
      await client.query('COMMIT');
      parsed += 1;
    } catch {
      await client.query('ROLLBACK');
      errors += 1;
    } finally {
      client.release();
    }
  }

  return { ok: true, parsed, errors, total_files: files.length, counters };
}

export async function syncAccountProfileColumnsFromRaw() {
  const rows = await query(`
    select id, platform, raw_profile, nickname, handle
    from accounts
    where raw_profile is not null and raw_profile != '{}'::jsonb
  `);

  let updated = 0;
  for (const row of rows) {
    const platform = normalizePlatform(row.platform);
    const normalizer = platform === 'douyin' ? normalizeDouyinAccount : normalizeXhsAccount;
    const account = normalizer(row.raw_profile);
    if (!account) continue;

    const result = await query(`
      update accounts set
        handle = coalesce(nullif(trim($1), ''), nullif(trim(handle), '')),
        nickname = coalesce($2, nickname),
        avatar_url = coalesce($3, avatar_url),
        bio = coalesce($4, bio),
        city = coalesce($5, city),
        province = coalesce($6, province),
        ip_location = coalesce($7, ip_location),
        verified = coalesce($8, verified),
        verification_text = coalesce($9, verification_text),
        follower_count = coalesce($10, follower_count),
        following_count = coalesce($11, following_count),
        content_count = coalesce($12, content_count),
        total_liked_count = coalesce($13, total_liked_count),
        profile_url = coalesce($14, profile_url),
        last_seen_at = now()
      where id = $15
        and (
          avatar_url is null or follower_count is null or bio is null
          or city is null or ip_location is null
        )
      returning id
    `, [
      account.handle || row.handle,
      account.nickname || row.nickname,
      account.avatarUrl,
      account.bio,
      account.city,
      account.province,
      account.ipLocation,
      account.verified,
      account.verificationText,
      account.followerCount,
      account.followingCount,
      account.contentCount,
      account.totalLikedCount,
      account.profileUrl,
      row.id,
    ]);
    updated += result.length;
  }

  return { ok: true, updated, scanned: rows.length };
}

export async function backfillLeadsPostContextFromContents() {
  const updated = await query(`
    update leads l
    set raw = coalesce(l.raw, '{}'::jsonb) || jsonb_build_object(
      'source_post_title', coalesce(nullif(trim(l.raw->>'source_post_title'), ''), c.title),
      'source_post_url', coalesce(nullif(trim(l.raw->>'source_post_url'), ''), c.canonical_url)
    )
    from comments cm
    join contents c on c.id = cm.content_id
    where l.source_comment_id = cm.id
      and (
        nullif(trim(l.raw->>'source_post_title'), '') is null
        or nullif(trim(l.raw->>'source_post_url'), '') is null
      )
      and (c.title is not null or c.canonical_url is not null)
    returning l.id
  `);
  return { ok: true, updated: updated.length };
}

export async function backfillCommentRawItemsFromRawLatest() {
  const comments = await query(`
    select c.id, c.platform, c.platform_comment_id, c.content_id, c.body, c.published_at, c.raw_latest,
      ct.platform_content_id as parent_external_id
    from comments c
    left join contents ct on ct.id = c.content_id
    where c.raw_item_id is null and c.raw_latest is not null
    limit 5000
  `);

  const client = await getClient();
  let updated = 0;
  try {
    await client.query('BEGIN');
    const ctx = { crawlFileId: null, platform: null, keyword: null };
    for (const row of comments) {
      const platform = normalizePlatform(row.platform);
      const rawItemId = await upsertRawItem(client, ctx, {
        platform,
        itemType: 'comment',
        externalId: row.platform_comment_id,
        parentExternalId: row.parent_external_id,
        contentText: row.body,
        publishedAt: row.published_at,
        raw: row.raw_latest,
      }, null);
      if (!rawItemId) continue;
      await markRawNormalized(client, rawItemId, 'comments', row.id);
      const linked = await client.query(
        `update comments set raw_item_id = $1 where id = $2 and raw_item_id is null returning id`,
        [rawItemId, row.id],
      );
      updated += linked.rowCount;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  return { ok: true, updated, scanned: comments.length };
}

export async function runAllDataRepairs({ tikhubLimit = 50 } = {}) {
  const platform = await migratePlatformXhsToXiaohongshu();
  const pipeline = await reparsePipelineCrawlFiles();
  const profilesFromRaw = await syncAccountProfileColumnsFromRaw();
  const rawItems = await backfillCommentRawItemsFromRawLatest();
  const leadsContext = await backfillLeadsPostContextFromContents();
  const handles = await backfillDouyinHandles({ tikhubLimit: 0 });
  const profilesFromTikhub = await enrichDouyinProfilesFromTikhub({ limit: tikhubLimit });
  const xhsProfiles = await backfillXhsProfileLinks({ limit: tikhubLimit });

  return {
    ok: true,
    platform,
    pipeline,
    profiles_from_raw: profilesFromRaw,
    comment_raw_items: rawItems,
    leads_context: leadsContext,
    handles,
    profiles_from_tikhub: profilesFromTikhub,
    xhs_profile_links: xhsProfiles,
  };
}
