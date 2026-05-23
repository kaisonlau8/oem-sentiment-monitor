/**
 * DB 写入层（upsert/merge 逻辑复用自 tikhub_importer）
 * 接收 pg Client（支持事务），所有函数在有事务的 client 上操作
 */

import { s, n, bool, toTs, jsonb, sha256, firstUrl, firstNestedStreamUrl } from './utils.mjs';

// ---- 账号 ----

export async function maybeUpsertAccount(client, account, counters) {
  if (!account?.platformAccountId) return null;
  const row = await one(client,
    `insert into accounts
      (platform, platform_account_id, alternate_platform_id, handle, nickname, avatar_url, bio, city, province, ip_location, verified, verification_text, follower_count, following_count, content_count, total_liked_count, profile_url, raw_profile)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     on conflict (platform, platform_account_id) do update set
      alternate_platform_id = coalesce(excluded.alternate_platform_id, accounts.alternate_platform_id),
      handle = coalesce(excluded.handle, accounts.handle),
      nickname = coalesce(excluded.nickname, accounts.nickname),
      avatar_url = coalesce(excluded.avatar_url, accounts.avatar_url),
      bio = coalesce(excluded.bio, accounts.bio),
      city = coalesce(excluded.city, accounts.city),
      province = coalesce(excluded.province, accounts.province),
      ip_location = coalesce(excluded.ip_location, accounts.ip_location),
      verified = coalesce(excluded.verified, accounts.verified),
      verification_text = coalesce(excluded.verification_text, accounts.verification_text),
      follower_count = coalesce(excluded.follower_count, accounts.follower_count),
      following_count = coalesce(excluded.following_count, accounts.following_count),
      content_count = coalesce(excluded.content_count, accounts.content_count),
      total_liked_count = coalesce(excluded.total_liked_count, accounts.total_liked_count),
      profile_url = coalesce(excluded.profile_url, accounts.profile_url),
      raw_profile = coalesce(excluded.raw_profile, accounts.raw_profile),
      last_seen_at = now()
     returning id`,
    [account.platform, account.platformAccountId, account.alternatePlatformId, account.handle, account.nickname, account.avatarUrl, account.bio, account.city, account.province, account.ipLocation, account.verified, account.verificationText, account.followerCount, account.followingCount, account.contentCount, account.totalLikedCount, account.profileUrl, jsonb(account.rawProfile)],
  );
  if (counters) counters.accounts += 1;
  return row.id;
}

// ---- 内容 ----

export async function upsertContent(client, input, counters) {
  if (!input.platformContentId) return null;
  const row = await one(client,
    `insert into contents
      (platform, platform_content_id, content_type, author_account_id, title, body, canonical_url, published_at, city, metrics, source_keyword, xsec_token, raw_item_id, raw_latest)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     on conflict (platform, platform_content_id) do update set
      content_type = coalesce(excluded.content_type, contents.content_type),
      author_account_id = coalesce(excluded.author_account_id, contents.author_account_id),
      title = coalesce(excluded.title, contents.title),
      body = coalesce(excluded.body, contents.body),
      canonical_url = coalesce(excluded.canonical_url, contents.canonical_url),
      published_at = coalesce(excluded.published_at, contents.published_at),
      city = coalesce(excluded.city, contents.city),
      metrics = case when excluded.metrics = '{}'::jsonb then contents.metrics else excluded.metrics end,
      source_keyword = coalesce(contents.source_keyword, excluded.source_keyword),
      xsec_token = coalesce(excluded.xsec_token, contents.xsec_token),
      raw_item_id = coalesce(excluded.raw_item_id, contents.raw_item_id),
      raw_latest = coalesce(excluded.raw_latest, contents.raw_latest),
      last_seen_at = now()
     returning id`,
    [input.platform, input.platformContentId, input.contentType, input.authorAccountId, input.title, input.body, input.canonicalUrl, input.publishedAt, input.city, jsonb(input.metrics || {}), input.sourceKeyword, input.xsecToken, input.rawItemId, jsonb(input.rawLatest)],
  );
  if (counters) counters.contents += 1;
  return row.id;
}

// ---- 评论 ----

export async function upsertComment(client, input, counters) {
  if (!input.platformCommentId) return null;
  const row = await one(client,
    `insert into comments
      (platform, platform_comment_id, content_id, parent_comment_id, author_account_id, comment_type, body, like_count, reply_count, published_at, raw_item_id, raw_latest)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     on conflict (platform, platform_comment_id) do update set
      content_id = coalesce(excluded.content_id, comments.content_id),
      parent_comment_id = coalesce(excluded.parent_comment_id, comments.parent_comment_id),
      author_account_id = coalesce(excluded.author_account_id, comments.author_account_id),
      comment_type = coalesce(excluded.comment_type, comments.comment_type),
      body = coalesce(excluded.body, comments.body),
      like_count = coalesce(excluded.like_count, comments.like_count),
      reply_count = coalesce(excluded.reply_count, comments.reply_count),
      published_at = coalesce(excluded.published_at, comments.published_at),
      raw_item_id = coalesce(excluded.raw_item_id, comments.raw_item_id),
      raw_latest = coalesce(excluded.raw_latest, comments.raw_latest),
      last_seen_at = now()
     returning id`,
    [input.platform, input.platformCommentId, input.contentId, input.parentCommentId, input.authorAccountId, input.commentType || 'comment', input.body, input.likeCount, input.replyCount, input.publishedAt, input.rawItemId, jsonb(input.rawLatest)],
  );
  if (counters) counters.comments += 1;
  return row.id;
}

// ---- 话题 ----

export async function upsertTopic(client, input, counters) {
  if (!input.platformTopicId || !input.name) return null;
  const row = await one(client,
    `insert into topics
      (platform, platform_topic_id, topic_type, name, description, canonical_url, metrics, raw)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (platform, platform_topic_id) do update set
      topic_type = coalesce(excluded.topic_type, topics.topic_type),
      name = coalesce(excluded.name, topics.name),
      description = coalesce(excluded.description, topics.description),
      canonical_url = coalesce(excluded.canonical_url, topics.canonical_url),
      metrics = case when excluded.metrics = '{}'::jsonb then topics.metrics else excluded.metrics end,
      raw = coalesce(excluded.raw, topics.raw),
      last_seen_at = now()
     returning id`,
    [input.platform, input.platformTopicId, input.topicType, input.name, input.description, input.canonicalUrl, jsonb(input.metrics || {}), jsonb(input.raw)],
  );
  if (counters) counters.topics += 1;
  return row.id;
}

export async function upsertContentTopic(client, contentId, topicId, source) {
  if (!contentId || !topicId) return;
  await client.query(
    `insert into content_topics (content_id, topic_id, source) values ($1, $2, $3)
     on conflict (content_id, topic_id) do update set source = coalesce(excluded.source, content_topics.source)`,
    [contentId, topicId, source],
  );
}

// ---- 媒体 ----

export async function upsertMediaAsset(client, contentId, media, counters) {
  if (!contentId || (!media.url && !media.thumbnailUrl)) return null;
  const existing = await oneOrNull(client,
    `select id from media_assets where content_id = $1 and media_type = $2 and coalesce(url, '') = coalesce($3, '') and coalesce(sort_order, -1) = coalesce($4, -1) limit 1`,
    [contentId, media.mediaType, media.url || null, media.sortOrder ?? null],
  );
  if (existing) {
    await client.query(
      `update media_assets set thumbnail_url = coalesce($1, thumbnail_url), width = coalesce($2, width), height = coalesce($3, height), duration_ms = coalesce($4, duration_ms), raw = coalesce($5, raw) where id = $6`,
      [media.thumbnailUrl || null, media.width || null, media.height || null, media.durationMs || null, jsonb(media.raw), existing.id],
    );
    return existing.id;
  }
  const row = await one(client,
    `insert into media_assets (content_id, media_type, url, thumbnail_url, width, height, duration_ms, sort_order, raw) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [contentId, media.mediaType, media.url || null, media.thumbnailUrl || null, media.width || null, media.height || null, media.durationMs || null, media.sortOrder ?? null, jsonb(media.raw)],
  );
  if (counters) counters.media += 1;
  return row.id;
}

// ---- 搜索记录 ----

export async function upsertSearchQuery(client, ctx, searchType, resultTable, resultId, rank, rawContext, counters) {
  if (!ctx.keyword || !resultId) return;
  const existing = await oneOrNull(client,
    `select id from search_queries where crawl_file_id = $1 and result_table = $2 and result_id = $3 and coalesce(rank, -1) = coalesce($4, -1) limit 1`,
    [ctx.crawlFileId, resultTable, resultId, rank ?? null],
  );
  if (existing) return existing.id;
  const row = await one(client,
    `insert into search_queries (crawl_file_id, platform, keyword, search_type, result_table, result_id, rank, raw_context) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [ctx.crawlFileId, ctx.platform, ctx.keyword, searchType, resultTable, resultId, rank ?? null, jsonb(rawContext || {})],
  );
  if (counters) counters.searchQueries += 1;
  return row.id;
}

// ---- 管线批次 ----

export async function upsertPipelineBatch(client, ctx, platform, competitorAccountId, json, counters) {
  const meta = json.simulation_meta || {};
  const stats = platform === 'douyin'
    ? { posts_scanned_count: meta.posts_scanned_count, total_comments_fetched: meta.total_comments_fetched, potential_leads_identified: meta.potential_leads_identified }
    : { scanned_notes_count: meta.scanned_notes_count, total_comments_fetched: meta.total_comments_fetched, potential_leads_identified: meta.potential_leads_identified, note_live_stream_status: meta.note_live_stream_status };
  const row = await one(client,
    `insert into pipeline_batches (crawl_file_id, platform, batch_type, competitor_account_id, generated_at, stats, raw) values ($1,$2,'competitor_monitoring',$3,$4,$5,$6)
     on conflict (crawl_file_id, platform, batch_type) do update set
      competitor_account_id = coalesce(excluded.competitor_account_id, pipeline_batches.competitor_account_id),
      generated_at = coalesce(excluded.generated_at, pipeline_batches.generated_at),
      stats = excluded.stats, raw = excluded.raw returning id`,
    [ctx.crawlFileId, platform, competitorAccountId, toTs(meta.generated_at), jsonb(stats), jsonb(json)],
  );
  if (counters) counters.pipelineBatches += 1;
  return row.id;
}

// ---- 线索 ----

export async function upsertLead(client, platform, pipelineBatchId, lead, counters, llmOpts) {
  const sourceContentId = await getContentId(client, platform, s(lead.source_post_id));
  const sourceCommentId = await getCommentId(client, platform, lead.comment_id || lead.lead_key?.split('_').at(-1));
  const commenterExternalId = platform === 'douyin' ? lead.commenter_sec_uid : lead.commenter_id;
  const commenterAccountId = commenterExternalId ? await getAccountId(client, platform, s(commenterExternalId)) : null;
  const row = await one(client,
    `insert into leads (platform, lead_key, pipeline_batch_id, source_content_id, source_comment_id, commenter_account_id, city, own_brand, own_series, competitor_brand, competitor_series, intent_level, judgement, next_action, captured_at, monitoring_batch, raw)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     on conflict (platform, lead_key) do update set
      pipeline_batch_id = coalesce(excluded.pipeline_batch_id, leads.pipeline_batch_id),
      source_content_id = coalesce(excluded.source_content_id, leads.source_content_id),
      source_comment_id = coalesce(excluded.source_comment_id, leads.source_comment_id),
      commenter_account_id = coalesce(excluded.commenter_account_id, leads.commenter_account_id),
      city = coalesce(excluded.city, leads.city), own_brand = coalesce(excluded.own_brand, leads.own_brand),
      own_series = coalesce(excluded.own_series, leads.own_series), competitor_brand = coalesce(excluded.competitor_brand, leads.competitor_brand),
      competitor_series = coalesce(excluded.competitor_series, leads.competitor_series), intent_level = coalesce(excluded.intent_level, leads.intent_level),
      judgement = coalesce(excluded.judgement, leads.judgement), next_action = coalesce(excluded.next_action, leads.next_action),
      captured_at = coalesce(excluded.captured_at, leads.captured_at), monitoring_batch = coalesce(excluded.monitoring_batch, leads.monitoring_batch),
      raw = excluded.raw returning id`,
    [platform, lead.lead_key, pipelineBatchId, sourceContentId, sourceCommentId, commenterAccountId, lead.city || null, lead.own_brand || null, lead.own_series || null, lead.competitor_brand || null, lead.competitor_series || null, lead.intent_level || null, lead.judgement || null, lead.next_action || null, toTs(lead.captured_at), lead.monitoring_batch || null, jsonb(lead)],
  );
  if (counters) counters.leads += 1;
  if (llmOpts?.createLlmJobs) {
    await ensureLlmJobs(client, 'leads', row.id, ['lead_verify'], llmOpts, counters);
  }
  return row.id;
}

// ---- LLM Jobs ----

export async function ensureLlmJobs(client, subjectTable, subjectId, jobTypes, opts, counters) {
  if (!opts?.createLlmJobs || !subjectId) return;
  const promptVersion = opts.promptVersion || 'v1';
  const defaultModel = opts.model || 'pending';
  for (const jobType of jobTypes) {
    const existing = await oneOrNull(client,
      `select id from llm_jobs where job_type = $1 and subject_table = $2 and subject_id = $3 and coalesce(prompt_version, '') = coalesce($4, '') limit 1`,
      [jobType, subjectTable, subjectId, promptVersion],
    );
    if (existing) continue;
    await client.query(
      `insert into llm_jobs (job_type, subject_table, subject_id, status, priority, model, prompt_version, input_hash) values ($1,$2,$3,'pending',100,$4,$5,$6)`,
      [jobType, subjectTable, subjectId, defaultModel, promptVersion, sha256(`${jobType}:${subjectTable}:${subjectId}:${promptVersion}`)],
    );
    if (counters) counters.llmJobs += 1;
  }
}

// ---- Raw Items ----

export async function upsertRawItem(client, ctx, item, counters) {
  if (item.externalId) {
    const existing = await oneOrNull(client,
      `select id from raw_items where platform = $1 and item_type = $2 and external_id = $3 and coalesce(parent_external_id, '') = coalesce($4, '') limit 1`,
      [item.platform, item.itemType, item.externalId, item.parentExternalId || null],
    );
    if (existing) {
      await client.query(
        `update raw_items set crawl_file_id = $1, author_external_id = coalesce($2, author_external_id), content_text = coalesce($3, content_text), published_at = coalesce($4, published_at), raw = $5 where id = $6`,
        [ctx.crawlFileId, item.authorExternalId || null, item.contentText || null, item.publishedAt || null, jsonb(item.raw), existing.id],
      );
      return existing.id;
    }
  }
  const row = await one(client,
    `insert into raw_items (crawl_file_id, platform, item_type, external_id, parent_external_id, author_external_id, content_text, published_at, raw) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [ctx.crawlFileId, item.platform, item.itemType, item.externalId || null, item.parentExternalId || null, item.authorExternalId || null, item.contentText || null, item.publishedAt || null, jsonb(item.raw)],
  );
  if (counters) counters.rawItems += 1;
  return row.id;
}

export async function markRawNormalized(client, rawItemId, table, id) {
  if (!rawItemId || !id) return;
  await client.query(`update raw_items set normalized_table = $1, normalized_id = $2 where id = $3`, [table, id, rawItemId]);
}

// ---- 辅助查找 ----

export async function getOrCreateContentPlaceholder(client, platform, platformContentId, contentType, counters) {
  if (!platformContentId) return null;
  const existing = await oneOrNull(client, `select id from contents where platform = $1 and platform_content_id = $2`, [platform, platformContentId]);
  if (existing) return existing.id;
  return upsertContent(client, { platform, platformContentId, contentType, metrics: {}, rawLatest: { placeholder: true, platform_content_id: platformContentId } }, counters);
}

export async function getContentId(client, platform, platformContentId) {
  if (!platformContentId) return null;
  const row = await oneOrNull(client, `select id from contents where platform = $1 and platform_content_id = $2`, [platform, platformContentId]);
  return row?.id || null;
}

export async function getCommentId(client, platform, platformCommentId) {
  if (!platformCommentId) return null;
  const row = await oneOrNull(client, `select id from comments where platform = $1 and platform_comment_id = $2`, [platform, platformCommentId]);
  return row?.id || null;
}

export async function getAccountId(client, platform, platformAccountId) {
  if (!platformAccountId) return null;
  const row = await oneOrNull(client, `select id from accounts where platform = $1 and platform_account_id = $2`, [platform, platformAccountId]);
  return row?.id || null;
}

export async function recordImportError(client, crawlFileId, rawItemId, stage, errorCode, message, context) {
  await client.query(
    `insert into import_errors (crawl_file_id, raw_item_id, stage, error_code, message, context) values ($1,$2,$3,$4,$5,$6)`,
    [crawlFileId, rawItemId, stage, errorCode, message, jsonb(context || {})],
  );
}

// ---- Crawl Run / Crawl File ----

export async function createCrawlRun(client, opts) {
  const row = await one(client,
    `insert into crawl_runs (source, run_type, keyword, seed_aweme_id, seed_sec_uid, xhs_seed_note_id, xhs_seed_user_id, manifest) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    ['tikhub', 'api_crawl', opts.keyword || null, opts.seedAwemeId || null, opts.seedSecUid || null, opts.xhsSeedNoteId || null, opts.xhsSeedUserId || null, jsonb(opts.manifest || {})],
  );
  return row.id;
}

export async function upsertCrawlFile(client, runId, fileInfo) {
  const row = await one(client,
    `insert into crawl_files (crawl_run_id, platform, json_type, api_name, method, endpoint, source_file, keyword, http_status, ok, business_status, request_params, raw_response, file_hash, cache_url)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     on conflict (source_file, file_hash) do update set
      http_status = excluded.http_status, ok = excluded.ok, business_status = excluded.business_status,
      raw_response = excluded.raw_response, cache_url = coalesce(excluded.cache_url, crawl_files.cache_url)
     returning id`,
    [runId, fileInfo.platform, fileInfo.jsonType, fileInfo.apiName, fileInfo.method, fileInfo.endpoint, fileInfo.sourceFile, fileInfo.keyword, fileInfo.httpStatus, fileInfo.ok, fileInfo.businessStatus, jsonb(fileInfo.requestParams), jsonb(fileInfo.rawResponse), fileInfo.fileHash, fileInfo.cacheUrl || null],
  );
  return row.id;
}

// ---- 查询辅助 ----

async function one(client, sql, params) {
  const result = await client.query(sql, params);
  if (result.rows.length !== 1) throw new Error(`expected 1 row, got ${result.rows.length}`);
  return result.rows[0];
}

async function oneOrNull(client, sql, params) {
  const result = await client.query(sql, params);
  return result.rows[0] || null;
}
