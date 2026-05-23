import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import pg from 'pg';

const { Client } = pg;

const databaseUrl = process.env.DATABASE_URL || 'postgres://leadshunter:leadshunter@localhost:55432/leadshunter';
const args = parseArgs(process.argv.slice(2));
const inputPath = resolve(args.input || '../tikhub_search_validation');
const createLlmJobs = String(args['create-llm-jobs'] ?? 'false') === 'true';
const promptVersion = args['prompt-version'] || 'v1';
const defaultModel = args.model || 'pending';

const counters = {
  files: 0,
  rawItems: 0,
  accounts: 0,
  contents: 0,
  comments: 0,
  topics: 0,
  media: 0,
  searchQueries: 0,
  pipelineBatches: 0,
  leads: 0,
  llmJobs: 0,
  warnings: 0,
  errors: 0,
};

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  const files = await listJsonFiles(inputPath);
  const manifestPath = files.find((file) => basename(file) === '00_manifest.json');
  const manifest = manifestPath ? await readJsonFile(manifestPath) : null;
  const runId = await createCrawlRun(inputPath, manifest);

  const orderedFiles = [
    ...files.filter((file) => basename(file) === '00_manifest.json'),
    ...files.filter((file) => basename(file) !== '00_manifest.json').sort(),
  ];

  for (const file of orderedFiles) {
    await importFile(runId, file);
  }

  console.log(JSON.stringify(counters, null, 2));
} finally {
  await client.end();
}

function parseArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith('--')) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      parsed[key] = true;
    } else {
      parsed[key] = next;
      i += 1;
    }
  }
  return parsed;
}

async function listJsonFiles(path) {
  const s = await stat(path);
  if (s.isFile()) return path.endsWith('.json') ? [path] : [];

  const entries = await readdir(path, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...await listJsonFiles(child));
    if (entry.isFile() && entry.name.endsWith('.json')) files.push(child);
  }
  return files.sort();
}

async function readJsonFile(path) {
  const text = await readFile(path, 'utf8');
  return JSON.parse(text);
}

async function importFile(runId, filePath) {
  const sourceFile = resolve(filePath);
  const rawText = await readFile(sourceFile, 'utf8');
  const fileHash = sha256(rawText);
  const json = JSON.parse(rawText);
  const jsonType = classifyJson(sourceFile, json);
  const platform = platformForType(jsonType);
  const metadata = fileMetadata(jsonType, json);

  await client.query('begin');
  try {
    const crawlFileId = await upsertCrawlFile({
      crawlRunId: runId,
      platform,
      jsonType,
      sourceFile,
      fileHash,
      rawResponse: json,
      ...metadata,
    });

    const ctx = { crawlFileId, sourceFile, jsonType, platform, keyword: metadata.keyword };
    await dispatchParser(ctx, json);
    await client.query('commit');
    counters.files += 1;
  } catch (error) {
    await client.query('rollback');
    counters.errors += 1;
    console.error(`Failed to import ${sourceFile}: ${error.stack || error.message}`);
  }
}

async function dispatchParser(ctx, json) {
  switch (ctx.jsonType) {
    case 'manifest':
      return;
    case 'douyin_video_search_v2':
      return parseDouyinVideoSearch(ctx, json, (row) => row?.data?.aweme_info);
    case 'douyin_web_video_search_result_v2':
      return parseDouyinVideoSearch(ctx, json, (row) => row?.aweme_info);
    case 'douyin_live_search_v1':
      return parseDouyinLives(ctx, json);
    case 'douyin_video_comments':
      return parseDouyinComments(ctx, json);
    case 'douyin_user_post_videos':
      return parseDouyinUserPosts(ctx, json);
    case 'douyin_user_profile':
      return parseDouyinUserProfile(ctx, json);
    case 'douyin_challenge_search_v2':
      return parseDouyinChallenges(ctx, json);
    case 'douyin_user_search_v2':
      return parseDouyinUserSearch(ctx, json);
    case 'douyin_competitor_pipeline':
      return parseCompetitorPipeline(ctx, json, 'douyin');
    case 'xhs_search_notes':
      return parseXhsSearchNotes(ctx, json);
    case 'xhs_web_get_note_info_v2':
    case 'xhs_web_v3_note_detail':
      return parseXhsNoteDetail(ctx, json);
    case 'xhs_note_comments':
      return parseXhsComments(ctx, json);
    case 'xhs_user_info':
      return parseXhsUserInfo(ctx, json);
    case 'xhs_user_posted_notes':
      return parseXhsUserPostedNotes(ctx, json);
    case 'xhs_competitor_pipeline':
      return parseCompetitorPipeline(ctx, json, 'xhs');
    default:
      counters.warnings += 1;
      await recordImportError(ctx.crawlFileId, null, 'classify', 'unknown_json_type', `Unknown JSON type for ${ctx.sourceFile}`, { jsonType: ctx.jsonType });
  }
}

function classifyJson(filePath, json) {
  const name = basename(filePath);
  const byName = [
    ['00_manifest', 'manifest'],
    ['01_douyin_fetch_video_search_v2', 'douyin_video_search_v2'],
    ['02_douyin_web_fetch_video_search_result_v2', 'douyin_web_video_search_result_v2'],
    ['03_douyin_search_fetch_live_search_v1', 'douyin_live_search_v1'],
    ['04_douyin_web_fetch_video_comments', 'douyin_video_comments'],
    ['05_douyin_web_fetch_user_post_videos', 'douyin_user_post_videos'],
    ['06_douyin_web_handler_user_profile', 'douyin_user_profile'],
    ['07_douyin_search_fetch_challenge_search_v2', 'douyin_challenge_search_v2'],
    ['08_douyin_search_fetch_user_search_v2', 'douyin_user_search_v2'],
    ['09_competitor_monitoring_simulation', 'douyin_competitor_pipeline'],
    ['11_xhs_app_v2_search_notes', 'xhs_search_notes'],
    ['12_xhs_web_get_note_info_v2', 'xhs_web_get_note_info_v2'],
    ['12_xhs_web_v3_fetch_note_detail', 'xhs_web_v3_note_detail'],
    ['13_xhs_app_v2_get_note_comments', 'xhs_note_comments'],
    ['14_xhs_app_v2_get_user_info', 'xhs_user_info'],
    ['15_xhs_app_v2_get_user_posted_notes', 'xhs_user_posted_notes'],
    ['16_xhs_competitor_monitoring_simulation', 'xhs_competitor_pipeline'],
  ];
  const named = byName.find(([prefix]) => name.startsWith(prefix));
  if (named) return named[1];

  if (Array.isArray(json.files) && json.generated_at) return 'manifest';
  if (get(json, ['body', 'data', 'business_data', 0, 'data', 'aweme_info'])) return 'douyin_video_search_v2';
  if (get(json, ['body', 'data', 'business_data', 0, 'aweme_info'])) return 'douyin_web_video_search_result_v2';
  if (get(json, ['body', 'data', 'data', 0, 'lives'])) return 'douyin_live_search_v1';
  if (get(json, ['body', 'data', 'comments', 0, 'cid'])) return 'douyin_video_comments';
  if (get(json, ['body', 'data', 'aweme_list', 0, 'aweme_id'])) return 'douyin_user_post_videos';
  if (get(json, ['body', 'data', 'user', 'sec_uid'])) return 'douyin_user_profile';
  if (get(json, ['body', 'data', 'business_data', 0, 'data', 'challenge_info'])) return 'douyin_challenge_search_v2';
  if (get(json, ['body', 'data', 'data', 'user_list', 0, 'user_id'])) return 'douyin_user_search_v2';
  if (Array.isArray(json.scanned_posts) && Array.isArray(json.leads_identified)) return 'douyin_competitor_pipeline';
  if (get(json, ['body', 'data', 'data', 'items', 0, 'note'])) return 'xhs_search_notes';
  if (json.note_id || get(json, ['body', 'router'])?.includes('fetch_note_detail')) return 'xhs_web_v3_note_detail';
  if (get(json, ['body', 'data', 'data', 'comments', 0, 'id'])) return 'xhs_note_comments';
  if (get(json, ['body', 'data', 'data', 'userid'])) return 'xhs_user_info';
  if (get(json, ['body', 'data', 'data', 'notes', 0, 'id'])) return 'xhs_user_posted_notes';
  if (Array.isArray(json.scanned_notes) && Array.isArray(json.leads_identified)) return 'xhs_competitor_pipeline';
  return 'unknown';
}

function platformForType(jsonType) {
  if (jsonType.startsWith('douyin')) return 'douyin';
  if (jsonType.startsWith('xhs')) return 'xhs';
  if (jsonType === 'manifest') return 'mixed';
  return 'unknown';
}

function fileMetadata(jsonType, json) {
  const meta = json.meta || {};
  const body = json.body || {};
  const endpoint = meta.url || body.router || null;
  const apiName = meta.url ? meta.url.split('/').pop() : body.router ? body.router.split('/').pop() : jsonType;
  const requestParams = meta.request_body || body.params || null;
  const httpStatus = meta.http_status ?? body.code ?? null;
  const ok = meta.ok ?? (body.code ? body.code === 200 : null);
  let businessStatus = null;
  if (get(json, ['body', 'data', 'error'])) businessStatus = String(get(json, ['body', 'data', 'error'])).slice(0, 200);
  return {
    apiName,
    method: meta.method || (jsonType.includes('pipeline') ? 'PIPELINE' : jsonType === 'manifest' ? 'MANIFEST' : null),
    endpoint,
    keyword: json.keyword || requestParams?.keyword || null,
    httpStatus,
    ok,
    businessStatus,
    requestParams,
  };
}

async function createCrawlRun(input, manifest) {
  const row = await one(
    `insert into crawl_runs
      (source, run_type, keyword, generated_at, seed_aweme_id, seed_sec_uid, xhs_seed_note_id, xhs_seed_user_id, input_path, manifest)
     values ('tikhub', 'directory_import', $1, $2, $3, $4, $5, $6, $7, $8)
     returning id`,
    [
      manifest?.keyword || null,
      toTs(manifest?.generated_at),
      manifest?.seed_aweme_id || null,
      manifest?.seed_sec_uid || null,
      manifest?.xhs_seed_note_id || null,
      manifest?.xhs_seed_user_id || null,
      input,
      jsonb(manifest),
    ],
  );
  return row.id;
}

async function upsertCrawlFile(input) {
  const row = await one(
    `insert into crawl_files
      (crawl_run_id, platform, json_type, api_name, method, endpoint, source_file, keyword, http_status, ok, business_status, request_params, raw_response, file_hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     on conflict (source_file, file_hash) do update set
      crawl_run_id = excluded.crawl_run_id,
      platform = excluded.platform,
      json_type = excluded.json_type,
      api_name = excluded.api_name,
      method = excluded.method,
      endpoint = excluded.endpoint,
      keyword = excluded.keyword,
      http_status = excluded.http_status,
      ok = excluded.ok,
      business_status = excluded.business_status,
      request_params = excluded.request_params,
      raw_response = excluded.raw_response
     returning id`,
    [
      input.crawlRunId,
      input.platform,
      input.jsonType,
      input.apiName,
      input.method,
      input.endpoint,
      input.sourceFile,
      input.keyword,
      input.httpStatus,
      input.ok,
      input.businessStatus,
      jsonb(input.requestParams),
      jsonb(input.rawResponse),
      input.fileHash,
    ],
  );
  return row.id;
}

async function parseDouyinVideoSearch(ctx, json, pickAweme) {
  const rows = get(json, ['body', 'data', 'business_data']) || [];
  for (let index = 0; index < rows.length; index += 1) {
    const aweme = pickAweme(rows[index]);
    if (!aweme?.aweme_id) {
      counters.warnings += 1;
      continue;
    }
    const ids = await upsertDouyinAweme(ctx, aweme, index, true);
    await upsertSearchQuery(ctx, 'video', 'contents', ids.contentId, index, pickSearchContext(rows[index]));
  }
}

async function parseDouyinUserPosts(ctx, json) {
  const rows = get(json, ['body', 'data', 'aweme_list']) || [];
  for (let index = 0; index < rows.length; index += 1) {
    if (!rows[index]?.aweme_id) continue;
    await upsertDouyinAweme(ctx, rows[index], index, false);
  }
}

async function upsertDouyinAweme(ctx, aweme, index, fromSearch) {
  const author = aweme.author || {};
  const authorAccount = normalizeDouyinAccount(author);
  const accountId = await maybeUpsertAccount(authorAccount);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'douyin',
    itemType: 'content.video',
    externalId: s(aweme.aweme_id),
    authorExternalId: authorAccount?.platformAccountId,
    contentText: aweme.desc || null,
    publishedAt: toTs(aweme.create_time),
    raw: aweme,
  });

  const contentId = await upsertContent({
    platform: 'douyin',
    platformContentId: s(aweme.aweme_id),
    contentType: 'video',
    authorAccountId: accountId,
    title: truncateTitle(aweme.desc),
    body: aweme.desc || null,
    canonicalUrl: aweme.share_url || aweme.share_info?.share_url || `https://www.douyin.com/video/${aweme.aweme_id}`,
    publishedAt: toTs(aweme.create_time),
    city: aweme.city || author.city || null,
    metrics: aweme.statistics || {},
    sourceKeyword: fromSearch ? ctx.keyword : null,
    rawItemId,
    rawLatest: aweme,
  });
  await markRawNormalized(rawItemId, 'contents', contentId);

  await upsertDouyinMedia(contentId, aweme);
  await upsertDouyinTopics(contentId, aweme.text_extra || []);
  await ensureLlmJobs('contents', contentId, ['content_summary']);
  return { accountId, contentId, rawItemId };
}

async function parseDouyinLives(ctx, json) {
  const groups = get(json, ['body', 'data', 'data']) || [];
  let rank = 0;
  for (const group of groups) {
    const lives = Array.isArray(group?.lives) ? group.lives : group?.lives ? [group.lives] : [];
    for (const live of lives) {
      const rawdata = parseJsonString(live.rawdata) || {};
      const author = live.author || rawdata.owner || {};
      const authorAccount = normalizeDouyinAccount(author);
      const accountId = await maybeUpsertAccount(authorAccount);
      const roomId = s(live.room_id_str || author.room_id_str || rawdata.id_str || live.aweme_id);
      if (!roomId) continue;
      const title = rawdata.title || `${author.nickname || '抖音主播'}正在直播`;
      const rawItemId = await upsertRawItem(ctx, {
        platform: 'douyin',
        itemType: 'content.live_room',
        externalId: roomId,
        authorExternalId: authorAccount?.platformAccountId,
        contentText: title,
        publishedAt: toTs(rawdata.create_time),
        raw: live,
      });
      const contentId = await upsertContent({
        platform: 'douyin',
        platformContentId: roomId,
        contentType: 'live_room',
        authorAccountId: accountId,
        title,
        body: author.enterprise_verify_reason || rawdata.owner?.signature || null,
        canonicalUrl: roomId ? `https://live.douyin.com/${roomId}` : null,
        publishedAt: toTs(rawdata.create_time),
        city: rawdata.owner?.city || author.city || null,
        metrics: rawdata.stats || live.room_view_stats || {},
        sourceKeyword: ctx.keyword,
        rawItemId,
        rawLatest: live,
      });
      await markRawNormalized(rawItemId, 'contents', contentId);
      await upsertLiveMedia(contentId, rawdata);
      await upsertSearchQuery(ctx, 'live', 'contents', contentId, rank, { group_type: group.type });
      await ensureLlmJobs('contents', contentId, ['content_summary']);
      rank += 1;
    }
  }
}

async function parseDouyinComments(ctx, json) {
  const rows = get(json, ['body', 'data', 'comments']) || [];
  const parentAwemeId = s(json.aweme_id);
  for (const comment of rows) {
    if (!comment?.cid) continue;
    await upsertDouyinComment(ctx, comment, parentAwemeId);
  }
}

async function upsertDouyinComment(ctx, comment, parentAwemeId) {
  const userAccount = normalizeDouyinAccount(comment.user || {});
  const accountId = await maybeUpsertAccount(userAccount);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'douyin',
    itemType: 'comment',
    externalId: s(comment.cid),
    parentExternalId: s(comment.aweme_id || parentAwemeId),
    authorExternalId: userAccount?.platformAccountId,
    contentText: comment.text || null,
    publishedAt: toTs(comment.create_time),
    raw: comment,
  });
  const contentId = await getOrCreateContentPlaceholder('douyin', s(comment.aweme_id || parentAwemeId), 'video');
  const commentId = await upsertComment({
    platform: 'douyin',
    platformCommentId: s(comment.cid),
    contentId,
    parentCommentId: null,
    authorAccountId: accountId,
    commentType: 'comment',
    body: comment.text || '',
    likeCount: n(comment.digg_count),
    replyCount: n(comment.reply_comment_total),
    publishedAt: toTs(comment.create_time),
    rawItemId,
    rawLatest: comment,
  });
  await markRawNormalized(rawItemId, 'comments', commentId);
  await ensureLlmJobs('comments', commentId, ['comment_intent']);
  return commentId;
}

async function parseDouyinUserProfile(ctx, json) {
  const user = get(json, ['body', 'data', 'user']);
  if (!user) return;
  const account = normalizeDouyinAccount(user);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'douyin',
    itemType: 'account.profile',
    externalId: account.platformAccountId,
    contentText: account.bio,
    raw: user,
  });
  const accountId = await maybeUpsertAccount(account);
  await markRawNormalized(rawItemId, 'accounts', accountId);
  await ensureLlmJobs('accounts', accountId, ['account_profile']);
}

async function parseDouyinUserSearch(ctx, json) {
  const rows = get(json, ['body', 'data', 'data', 'user_list']) || [];
  for (let index = 0; index < rows.length; index += 1) {
    const account = normalizeDouyinSearchAccount(rows[index]);
    if (!account) continue;
    const rawItemId = await upsertRawItem(ctx, {
      platform: 'douyin',
      itemType: 'account.search_result',
      externalId: account.platformAccountId,
      contentText: account.nickname,
      raw: rows[index],
    });
    const accountId = await maybeUpsertAccount(account);
    await markRawNormalized(rawItemId, 'accounts', accountId);
    await upsertSearchQuery(ctx, 'user', 'accounts', accountId, index, {});
    await ensureLlmJobs('accounts', accountId, ['account_profile']);
  }
}

async function parseDouyinChallenges(ctx, json) {
  const rows = get(json, ['body', 'data', 'business_data']) || [];
  for (let index = 0; index < rows.length; index += 1) {
    const challenge = rows[index]?.data?.challenge_info;
    if (!challenge?.cid) continue;
    const authorAccount = normalizeDouyinAccount(challenge.author || {});
    if (authorAccount) await maybeUpsertAccount(authorAccount);
    const rawItemId = await upsertRawItem(ctx, {
      platform: 'douyin',
      itemType: 'topic.challenge',
      externalId: s(challenge.cid),
      authorExternalId: authorAccount?.platformAccountId,
      contentText: challenge.cha_name || null,
      raw: challenge,
    });
    const topicId = await upsertTopic({
      platform: 'douyin',
      platformTopicId: s(challenge.cid),
      topicType: 'challenge',
      name: challenge.cha_name || s(challenge.cid),
      description: challenge.desc || null,
      canonicalUrl: challenge.share_info?.share_url || null,
      metrics: {
        view_count: challenge.view_count,
        user_count: challenge.user_count,
      },
      raw: challenge,
    });
    await markRawNormalized(rawItemId, 'topics', topicId);
    await upsertSearchQuery(ctx, 'topic', 'topics', topicId, index, { card_id: rows[index]?.card_id });
    await ensureLlmJobs('topics', topicId, ['topic_relevance']);
  }
}

async function parseXhsSearchNotes(ctx, json) {
  const items = get(json, ['body', 'data', 'data', 'items']) || [];
  for (let index = 0; index < items.length; index += 1) {
    const note = items[index]?.note;
    if (!note?.id) continue;
    const ids = await upsertXhsNote(ctx, note, index, true);
    await upsertSearchQuery(ctx, 'note', 'contents', ids.contentId, index, { model_type: items[index]?.model_type });
  }
}

async function parseXhsUserPostedNotes(ctx, json) {
  const notes = get(json, ['body', 'data', 'data', 'notes']) || [];
  for (let index = 0; index < notes.length; index += 1) {
    if (!notes[index]?.id) continue;
    await upsertXhsNote(ctx, notes[index], index, false);
  }
}

async function upsertXhsNote(ctx, note, index, fromSearch) {
  const authorAccount = normalizeXhsAccount(note.user || {});
  const accountId = await maybeUpsertAccount(authorAccount);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'xhs',
    itemType: 'content.note',
    externalId: s(note.id),
    authorExternalId: authorAccount?.platformAccountId,
    contentText: [note.title || note.display_title, note.desc].filter(Boolean).join('\n'),
    publishedAt: toTs(note.timestamp || note.create_time),
    raw: note,
  });
  const contentType = note.type === 'video' || note.video_info_v2 ? 'video_note' : 'note';
  const contentId = await upsertContent({
    platform: 'xhs',
    platformContentId: s(note.id),
    contentType,
    authorAccountId: accountId,
    title: note.title || note.display_title || null,
    body: note.desc || null,
    canonicalUrl: `https://www.xiaohongshu.com/explore/${note.id}`,
    publishedAt: toTs(note.timestamp || note.create_time),
    city: note.ip_location || null,
    metrics: xhsNoteMetrics(note),
    sourceKeyword: fromSearch ? ctx.keyword : null,
    xsecToken: note.xsec_token || null,
    rawItemId,
    rawLatest: note,
  });
  await markRawNormalized(rawItemId, 'contents', contentId);
  await upsertXhsMedia(contentId, note);
  await ensureLlmJobs('contents', contentId, ['content_summary']);
  return { accountId, contentId, rawItemId };
}

async function parseXhsNoteDetail(ctx, json) {
  const detail = get(json, ['body', 'data', 'data']);
  if (!detail) {
    counters.warnings += 1;
    await recordImportError(ctx.crawlFileId, null, 'parse', 'empty_xhs_note_detail', 'XHS note detail has no business data', {
      note_id: json.note_id || get(json, ['body', 'params', 'note_id']),
      json_type: ctx.jsonType,
    });
    return;
  }
  const note = detail.note || detail.note_info || detail;
  if (!note?.id && !json.note_id) return;
  await upsertXhsNote(ctx, { ...note, id: note.id || json.note_id }, 0, false);
}

async function parseXhsComments(ctx, json) {
  const comments = get(json, ['body', 'data', 'data', 'comments']) || [];
  const parentNoteId = s(json.note_id);
  for (const comment of comments) {
    if (!comment?.id) continue;
    const parentCommentId = await upsertXhsComment(ctx, comment, parentNoteId, null, 'comment');
    for (const reply of comment.sub_comments || []) {
      if (!reply?.id) continue;
      await upsertXhsComment(ctx, reply, parentNoteId || s(reply.note_id), parentCommentId, 'reply');
    }
  }
}

async function upsertXhsComment(ctx, comment, parentNoteId, parentCommentId, commentType) {
  const account = normalizeXhsAccount(comment.user || {});
  const accountId = await maybeUpsertAccount(account);
  const noteId = s(comment.note_id || parentNoteId);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'xhs',
    itemType: `comment.${commentType}`,
    externalId: s(comment.id),
    parentExternalId: noteId,
    authorExternalId: account?.platformAccountId,
    contentText: comment.content || null,
    publishedAt: toTs(comment.time),
    raw: comment,
  });
  const contentId = await getOrCreateContentPlaceholder('xhs', noteId, 'note');
  const commentId = await upsertComment({
    platform: 'xhs',
    platformCommentId: s(comment.id),
    contentId,
    parentCommentId,
    authorAccountId: accountId,
    commentType,
    body: comment.content || '',
    likeCount: n(comment.like_count),
    replyCount: n(comment.sub_comment_count),
    publishedAt: toTs(comment.time),
    rawItemId,
    rawLatest: comment,
  });
  await markRawNormalized(rawItemId, 'comments', commentId);
  await ensureLlmJobs('comments', commentId, ['comment_intent']);
  return commentId;
}

async function parseXhsUserInfo(ctx, json) {
  const user = get(json, ['body', 'data', 'data']);
  if (!user?.userid) return;
  const account = normalizeXhsAccount(user);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'xhs',
    itemType: 'account.profile',
    externalId: account.platformAccountId,
    contentText: account.bio,
    raw: user,
  });
  const accountId = await maybeUpsertAccount(account);
  await markRawNormalized(rawItemId, 'accounts', accountId);
  await ensureLlmJobs('accounts', accountId, ['account_profile']);
}

async function parseCompetitorPipeline(ctx, json, platform) {
  const profile = json.competitor_profile || {};
  const account = platform === 'douyin'
    ? normalizeDouyinAccount({
      sec_uid: profile.sec_uid || get(json, ['simulation_meta', 'competitor_sec_uid']),
      nickname: profile.nickname || get(json, ['simulation_meta', 'competitor_nickname']),
      enterprise_verify_reason: profile.enterprise_verify_reason,
    })
    : normalizeXhsAccount({
      userid: profile.user_id || get(json, ['simulation_meta', 'competitor_user_id']),
      nickname: profile.nickname || get(json, ['simulation_meta', 'competitor_nickname']),
      desc: profile.desc,
    });
  const competitorAccountId = await maybeUpsertAccount(account);
  const batchId = await upsertPipelineBatch(ctx, platform, competitorAccountId, json);

  const scanned = platform === 'douyin' ? json.scanned_posts || [] : json.scanned_notes || [];
  for (const item of scanned) {
    if (platform === 'douyin') await upsertPipelineDouyinPost(ctx, item, competitorAccountId);
    else await upsertPipelineXhsNote(ctx, item, competitorAccountId);
  }

  for (const sample of json.all_comments_sample || []) {
    if (platform === 'douyin') await upsertPipelineDouyinComment(ctx, sample);
    else await upsertPipelineXhsComment(ctx, sample);
  }

  for (const lead of json.leads_identified || []) {
    await upsertLead(platform, batchId, lead);
  }
}

async function upsertPipelineDouyinPost(ctx, post, competitorAccountId) {
  if (!post?.post_id) return null;
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'douyin',
    itemType: 'pipeline.content.video',
    externalId: s(post.post_id),
    authorExternalId: post.author?.sec_uid,
    contentText: post.title || null,
    publishedAt: toTs(post.publish_time),
    raw: post,
  });
  const contentId = await upsertContent({
    platform: 'douyin',
    platformContentId: s(post.post_id),
    contentType: 'video',
    authorAccountId: competitorAccountId,
    title: post.title || null,
    body: post.title || null,
    canonicalUrl: `https://www.douyin.com/video/${post.post_id}`,
    publishedAt: toTs(post.publish_time),
    metrics: post.statistics || {},
    rawItemId,
    rawLatest: post,
  });
  await markRawNormalized(rawItemId, 'contents', contentId);
  return contentId;
}

async function upsertPipelineXhsNote(ctx, note, competitorAccountId) {
  if (!note?.note_id) return null;
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'xhs',
    itemType: 'pipeline.content.note',
    externalId: s(note.note_id),
    authorExternalId: note.author?.user_id,
    contentText: note.title || null,
    publishedAt: toTs(note.publish_time),
    raw: note,
  });
  const contentId = await upsertContent({
    platform: 'xhs',
    platformContentId: s(note.note_id),
    contentType: 'note',
    authorAccountId: competitorAccountId,
    title: note.title || null,
    body: note.title || null,
    canonicalUrl: `https://www.xiaohongshu.com/explore/${note.note_id}`,
    publishedAt: toTs(note.publish_time),
    metrics: note.statistics || {},
    rawItemId,
    rawLatest: note,
  });
  await markRawNormalized(rawItemId, 'contents', contentId);
  return contentId;
}

async function upsertPipelineDouyinComment(ctx, sample) {
  if (!sample?.comment_id) return null;
  const account = normalizeDouyinAccount({
    sec_uid: sample.user_sec_uid,
    nickname: sample.commenter,
  });
  const accountId = await maybeUpsertAccount(account);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'douyin',
    itemType: 'pipeline.comment',
    externalId: s(sample.comment_id),
    parentExternalId: s(sample.parent_post_id),
    authorExternalId: account?.platformAccountId,
    contentText: sample.text,
    publishedAt: toTs(sample.create_time),
    raw: sample,
  });
  const contentId = await getOrCreateContentPlaceholder('douyin', s(sample.parent_post_id), 'video');
  const commentId = await upsertComment({
    platform: 'douyin',
    platformCommentId: s(sample.comment_id),
    contentId,
    authorAccountId: accountId,
    commentType: 'comment',
    body: sample.text || '',
    likeCount: n(sample.digg_count),
    publishedAt: toTs(sample.create_time),
    rawItemId,
    rawLatest: sample,
  });
  await markRawNormalized(rawItemId, 'comments', commentId);
  await ensureLlmJobs('comments', commentId, ['comment_intent']);
  return commentId;
}

async function upsertPipelineXhsComment(ctx, sample) {
  if (!sample?.comment_id) return null;
  const account = normalizeXhsAccount({
    userid: sample.commenter_id,
    nickname: sample.commenter,
  });
  const accountId = await maybeUpsertAccount(account);
  const rawItemId = await upsertRawItem(ctx, {
    platform: 'xhs',
    itemType: 'pipeline.comment',
    externalId: s(sample.comment_id),
    parentExternalId: s(sample.parent_note_id),
    authorExternalId: account?.platformAccountId,
    contentText: sample.text,
    publishedAt: toTs(sample.create_time),
    raw: sample,
  });
  const contentId = await getOrCreateContentPlaceholder('xhs', s(sample.parent_note_id), 'note');
  const commentId = await upsertComment({
    platform: 'xhs',
    platformCommentId: s(sample.comment_id),
    contentId,
    authorAccountId: accountId,
    commentType: 'comment',
    body: sample.text || '',
    publishedAt: toTs(sample.create_time),
    rawItemId,
    rawLatest: sample,
  });
  await markRawNormalized(rawItemId, 'comments', commentId);
  await ensureLlmJobs('comments', commentId, ['comment_intent']);
  return commentId;
}

function normalizeDouyinAccount(user) {
  if (!user) return null;
  const platformAccountId = s(user.sec_uid || user.user_id || user.uid || user.id_str || user.id);
  if (!platformAccountId) return null;
  return {
    platform: 'douyin',
    platformAccountId,
    alternatePlatformId: s(user.uid || user.id_str || user.id),
    handle: s(user.unique_id || user.short_id || user.display_id),
    nickname: user.nickname || user.nick_name || null,
    avatarUrl: firstUrl(user.avatar_thumb || user.avatar_medium || user.avatar_larger || user.avatar_300x300 || user.avatar_168x168) || user.avatar_url || null,
    bio: user.signature || null,
    city: user.city || user.location_city || null,
    province: user.province || null,
    ipLocation: user.ip_location || null,
    verified: bool(user.verified ?? user.is_verified ?? user.enterprise_verify_reason),
    verificationText: user.enterprise_verify_reason || user.custom_verify || user.authentication_info?.enterprise_verify_reason || null,
    followerCount: n(user.follower_count ?? user.fans_cnt ?? user.follow_info?.follower_count),
    followingCount: n(user.following_count ?? user.follow_info?.following_count),
    contentCount: n(user.aweme_count ?? user.publish_cnt),
    totalLikedCount: n(user.total_favorited ?? user.like_cnt),
    profileUrl: null,
    rawProfile: user,
  };
}

function normalizeDouyinSearchAccount(user) {
  if (!user) return null;
  return normalizeDouyinAccount({
    ...user,
    sec_uid: user.user_id,
    nickname: user.nick_name,
    follower_count: user.fans_cnt,
    total_favorited: user.like_cnt,
    aweme_count: user.publish_cnt,
  });
}

function normalizeXhsAccount(user) {
  if (!user) return null;
  const platformAccountId = s(user.userid || user.user_id || user.id);
  if (!platformAccountId) return null;
  return {
    platform: 'xhs',
    platformAccountId,
    alternatePlatformId: s(user.id),
    handle: s(user.red_id),
    nickname: user.nickname || null,
    avatarUrl: user.images || user.image || user.imageb || null,
    bio: user.desc || null,
    city: user.location || null,
    province: null,
    ipLocation: user.ip_location || null,
    verified: bool(user.red_official_verified || user.show_red_official_verify_icon),
    verificationText: user.red_official_full_name || user.red_official_verify_content || null,
    followerCount: n(user.fans),
    followingCount: n(user.follows),
    contentCount: n(user.note_num_stat?.total),
    totalLikedCount: n(user.interactions),
    profileUrl: user.share_link || null,
    rawProfile: user,
  };
}

async function maybeUpsertAccount(account) {
  if (!account?.platformAccountId) return null;
  const row = await one(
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
    [
      account.platform,
      account.platformAccountId,
      account.alternatePlatformId,
      account.handle,
      account.nickname,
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
      jsonb(account.rawProfile),
    ],
  );
  counters.accounts += 1;
  return row.id;
}

async function upsertContent(input) {
  if (!input.platformContentId) return null;
  const row = await one(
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
    [
      input.platform,
      input.platformContentId,
      input.contentType,
      input.authorAccountId,
      input.title,
      input.body,
      input.canonicalUrl,
      input.publishedAt,
      input.city,
      jsonb(input.metrics || {}),
      input.sourceKeyword,
      input.xsecToken,
      input.rawItemId,
      jsonb(input.rawLatest),
    ],
  );
  counters.contents += 1;
  return row.id;
}

async function upsertComment(input) {
  if (!input.platformCommentId || !input.body) return null;
  const row = await one(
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
    [
      input.platform,
      input.platformCommentId,
      input.contentId,
      input.parentCommentId,
      input.authorAccountId,
      input.commentType || 'comment',
      input.body,
      input.likeCount,
      input.replyCount,
      input.publishedAt,
      input.rawItemId,
      jsonb(input.rawLatest),
    ],
  );
  counters.comments += 1;
  return row.id;
}

async function upsertTopic(input) {
  if (!input.platformTopicId || !input.name) return null;
  const row = await one(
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
  counters.topics += 1;
  return row.id;
}

async function upsertContentTopic(contentId, topicId, source) {
  if (!contentId || !topicId) return;
  await client.query(
    `insert into content_topics (content_id, topic_id, source)
     values ($1, $2, $3)
     on conflict (content_id, topic_id) do update set source = coalesce(excluded.source, content_topics.source)`,
    [contentId, topicId, source],
  );
}

async function upsertRawItem(ctx, item) {
  if (item.externalId) {
    const existing = await oneOrNull(
      `select id from raw_items
       where platform = $1 and item_type = $2 and external_id = $3 and coalesce(parent_external_id, '') = coalesce($4, '')
       limit 1`,
      [item.platform, item.itemType, item.externalId, item.parentExternalId || null],
    );
    if (existing) {
      await client.query(
        `update raw_items set
          crawl_file_id = $1,
          author_external_id = coalesce($2, author_external_id),
          content_text = coalesce($3, content_text),
          published_at = coalesce($4, published_at),
          raw = $5
         where id = $6`,
        [ctx.crawlFileId, item.authorExternalId || null, item.contentText || null, item.publishedAt || null, jsonb(item.raw), existing.id],
      );
      return existing.id;
    }
  }
  const row = await one(
    `insert into raw_items
      (crawl_file_id, platform, item_type, external_id, parent_external_id, author_external_id, content_text, published_at, raw)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     returning id`,
    [
      ctx.crawlFileId,
      item.platform,
      item.itemType,
      item.externalId || null,
      item.parentExternalId || null,
      item.authorExternalId || null,
      item.contentText || null,
      item.publishedAt || null,
      jsonb(item.raw),
    ],
  );
  counters.rawItems += 1;
  return row.id;
}

async function markRawNormalized(rawItemId, table, id) {
  if (!rawItemId || !id) return;
  await client.query(
    `update raw_items set normalized_table = $1, normalized_id = $2 where id = $3`,
    [table, id, rawItemId],
  );
}

async function getOrCreateContentPlaceholder(platform, platformContentId, contentType) {
  if (!platformContentId) return null;
  const existing = await oneOrNull(
    `select id from contents where platform = $1 and platform_content_id = $2`,
    [platform, platformContentId],
  );
  if (existing) return existing.id;
  return upsertContent({
    platform,
    platformContentId,
    contentType,
    metrics: {},
    rawLatest: { placeholder: true, platform_content_id: platformContentId },
  });
}

async function upsertDouyinTopics(contentId, textExtra) {
  for (const extra of textExtra) {
    if (!extra?.hashtag_id || !extra?.hashtag_name) continue;
    const topicId = await upsertTopic({
      platform: 'douyin',
      platformTopicId: s(extra.hashtag_id),
      topicType: 'hashtag',
      name: extra.hashtag_name,
      metrics: {},
      raw: extra,
    });
    await upsertContentTopic(contentId, topicId, 'text_extra');
  }
}

async function upsertDouyinMedia(contentId, aweme) {
  const covers = [
    aweme.video?.cover,
    aweme.video?.origin_cover,
    aweme.video?.dynamic_cover,
  ].filter(Boolean);
  let order = 0;
  for (const cover of covers) {
    await upsertMediaAsset(contentId, {
      mediaType: 'cover',
      url: firstUrl(cover),
      width: n(cover.width),
      height: n(cover.height),
      sortOrder: order,
      raw: cover,
    });
    order += 1;
  }
  if (aweme.video?.play_addr) {
    await upsertMediaAsset(contentId, {
      mediaType: 'video',
      url: firstUrl(aweme.video.play_addr),
      width: n(aweme.video.width),
      height: n(aweme.video.height),
      durationMs: n(aweme.duration),
      sortOrder: 0,
      raw: aweme.video,
    });
  }
  for (let i = 0; i < (aweme.images || []).length; i += 1) {
    await upsertMediaAsset(contentId, {
      mediaType: 'image',
      url: firstUrl(aweme.images[i]?.url_list ? aweme.images[i] : aweme.images[i]?.url),
      sortOrder: i,
      raw: aweme.images[i],
    });
  }
}

async function upsertLiveMedia(contentId, rawdata) {
  const stream = rawdata.stream_url;
  if (!stream) return;
  await upsertMediaAsset(contentId, {
    mediaType: 'live_stream',
    url: stream.rtmp_pull_url || firstNestedStreamUrl(stream.flv_pull_url),
    raw: stream,
  });
}

async function upsertXhsMedia(contentId, note) {
  const images = note.images_list || [];
  for (let i = 0; i < images.length; i += 1) {
    await upsertMediaAsset(contentId, {
      mediaType: 'image',
      url: images[i].url_size_large || images[i].url || images[i].original || null,
      thumbnailUrl: images[i].url || null,
      width: n(images[i].width),
      height: n(images[i].height),
      sortOrder: i,
      raw: images[i],
    });
  }
  const streams = note.video_info_v2?.media?.stream;
  if (streams) {
    const candidates = [...(streams.h265 || []), ...(streams.h264 || []), ...(streams.av1 || []), ...(streams.h266 || [])];
    for (let i = 0; i < candidates.length; i += 1) {
      await upsertMediaAsset(contentId, {
        mediaType: 'video',
        url: candidates[i].master_url || null,
        width: n(candidates[i].width),
        height: n(candidates[i].height),
        durationMs: n(candidates[i].duration),
        sortOrder: i,
        raw: candidates[i],
      });
    }
  }
}

async function upsertMediaAsset(contentId, media) {
  if (!contentId || (!media.url && !media.thumbnailUrl)) return null;
  const existing = await oneOrNull(
    `select id from media_assets
     where content_id = $1 and media_type = $2 and coalesce(url, '') = coalesce($3, '') and coalesce(sort_order, -1) = coalesce($4, -1)
     limit 1`,
    [contentId, media.mediaType, media.url || null, media.sortOrder ?? null],
  );
  if (existing) {
    await client.query(
      `update media_assets set thumbnail_url = coalesce($1, thumbnail_url), width = coalesce($2, width), height = coalesce($3, height), duration_ms = coalesce($4, duration_ms), raw = coalesce($5, raw) where id = $6`,
      [media.thumbnailUrl || null, media.width || null, media.height || null, media.durationMs || null, jsonb(media.raw), existing.id],
    );
    return existing.id;
  }
  const row = await one(
    `insert into media_assets
      (content_id, media_type, url, thumbnail_url, width, height, duration_ms, sort_order, raw)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     returning id`,
    [
      contentId,
      media.mediaType,
      media.url || null,
      media.thumbnailUrl || null,
      media.width || null,
      media.height || null,
      media.durationMs || null,
      media.sortOrder ?? null,
      jsonb(media.raw),
    ],
  );
  counters.media += 1;
  return row.id;
}

async function upsertSearchQuery(ctx, searchType, resultTable, resultId, rank, rawContext) {
  if (!ctx.keyword || !resultId) return;
  const existing = await oneOrNull(
    `select id from search_queries
     where crawl_file_id = $1 and result_table = $2 and result_id = $3 and coalesce(rank, -1) = coalesce($4, -1)
     limit 1`,
    [ctx.crawlFileId, resultTable, resultId, rank ?? null],
  );
  if (existing) return existing.id;
  const row = await one(
    `insert into search_queries
      (crawl_file_id, platform, keyword, search_type, result_table, result_id, rank, raw_context)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     returning id`,
    [ctx.crawlFileId, ctx.platform, ctx.keyword, searchType, resultTable, resultId, rank ?? null, jsonb(rawContext || {})],
  );
  counters.searchQueries += 1;
  return row.id;
}

async function upsertPipelineBatch(ctx, platform, competitorAccountId, json) {
  const meta = json.simulation_meta || {};
  const stats = platform === 'douyin'
    ? {
      posts_scanned_count: meta.posts_scanned_count,
      total_comments_fetched: meta.total_comments_fetched,
      potential_leads_identified: meta.potential_leads_identified,
    }
    : {
      scanned_notes_count: meta.scanned_notes_count,
      total_comments_fetched: meta.total_comments_fetched,
      potential_leads_identified: meta.potential_leads_identified,
      note_live_stream_status: meta.note_live_stream_status,
    };
  const row = await one(
    `insert into pipeline_batches
      (crawl_file_id, platform, batch_type, competitor_account_id, generated_at, stats, raw)
     values ($1,$2,'competitor_monitoring',$3,$4,$5,$6)
     on conflict (crawl_file_id, platform, batch_type) do update set
      competitor_account_id = coalesce(excluded.competitor_account_id, pipeline_batches.competitor_account_id),
      generated_at = coalesce(excluded.generated_at, pipeline_batches.generated_at),
      stats = excluded.stats,
      raw = excluded.raw
     returning id`,
    [ctx.crawlFileId, platform, competitorAccountId, toTs(meta.generated_at), jsonb(stats), jsonb(json)],
  );
  counters.pipelineBatches += 1;
  return row.id;
}

async function upsertLead(platform, pipelineBatchId, lead) {
  const sourceContentId = await getContentId(platform, s(lead.source_post_id));
  const sourceCommentId = await getCommentId(platform, lead.comment_id || lead.lead_key?.split('_').at(-1));
  const commenterExternalId = platform === 'douyin' ? lead.commenter_sec_uid : lead.commenter_id;
  const commenterAccountId = commenterExternalId ? await getAccountId(platform, s(commenterExternalId)) : null;
  const row = await one(
    `insert into leads
      (platform, lead_key, pipeline_batch_id, source_content_id, source_comment_id, commenter_account_id, city, own_brand, own_series, competitor_brand, competitor_series, intent_level, judgement, next_action, captured_at, monitoring_batch, raw)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     on conflict (platform, lead_key) do update set
      pipeline_batch_id = coalesce(excluded.pipeline_batch_id, leads.pipeline_batch_id),
      source_content_id = coalesce(excluded.source_content_id, leads.source_content_id),
      source_comment_id = coalesce(excluded.source_comment_id, leads.source_comment_id),
      commenter_account_id = coalesce(excluded.commenter_account_id, leads.commenter_account_id),
      city = coalesce(excluded.city, leads.city),
      own_brand = coalesce(excluded.own_brand, leads.own_brand),
      own_series = coalesce(excluded.own_series, leads.own_series),
      competitor_brand = coalesce(excluded.competitor_brand, leads.competitor_brand),
      competitor_series = coalesce(excluded.competitor_series, leads.competitor_series),
      intent_level = coalesce(excluded.intent_level, leads.intent_level),
      judgement = coalesce(excluded.judgement, leads.judgement),
      next_action = coalesce(excluded.next_action, leads.next_action),
      captured_at = coalesce(excluded.captured_at, leads.captured_at),
      monitoring_batch = coalesce(excluded.monitoring_batch, leads.monitoring_batch),
      raw = excluded.raw
     returning id`,
    [
      platform,
      lead.lead_key,
      pipelineBatchId,
      sourceContentId,
      sourceCommentId,
      commenterAccountId,
      lead.city || null,
      lead.own_brand || null,
      lead.own_series || null,
      lead.competitor_brand || null,
      lead.competitor_series || null,
      lead.intent_level || null,
      lead.judgement || null,
      lead.next_action || null,
      toTs(lead.captured_at),
      lead.monitoring_batch || null,
      jsonb(lead),
    ],
  );
  counters.leads += 1;
  await ensureLlmJobs('leads', row.id, ['lead_verify']);
  return row.id;
}

async function ensureLlmJobs(subjectTable, subjectId, jobTypes) {
  if (!createLlmJobs || !subjectId) return;
  for (const jobType of jobTypes) {
    const existing = await oneOrNull(
      `select id from llm_jobs
       where job_type = $1 and subject_table = $2 and subject_id = $3 and coalesce(prompt_version, '') = coalesce($4, '')
       limit 1`,
      [jobType, subjectTable, subjectId, promptVersion],
    );
    if (existing) continue;
    await client.query(
      `insert into llm_jobs
        (job_type, subject_table, subject_id, status, priority, model, prompt_version, input_hash)
       values ($1,$2,$3,'pending',100,$4,$5,$6)`,
      [jobType, subjectTable, subjectId, defaultModel, promptVersion, sha256(`${jobType}:${subjectTable}:${subjectId}:${promptVersion}`)],
    );
    counters.llmJobs += 1;
  }
}

async function recordImportError(crawlFileId, rawItemId, stage, errorCode, message, context) {
  await client.query(
    `insert into import_errors (crawl_file_id, raw_item_id, stage, error_code, message, context)
     values ($1,$2,$3,$4,$5,$6)`,
    [crawlFileId, rawItemId, stage, errorCode, message, jsonb(context || {})],
  );
}

async function getContentId(platform, platformContentId) {
  if (!platformContentId) return null;
  const row = await oneOrNull(`select id from contents where platform = $1 and platform_content_id = $2`, [platform, platformContentId]);
  return row?.id || null;
}

async function getCommentId(platform, platformCommentId) {
  if (!platformCommentId) return null;
  const row = await oneOrNull(`select id from comments where platform = $1 and platform_comment_id = $2`, [platform, platformCommentId]);
  return row?.id || null;
}

async function getAccountId(platform, platformAccountId) {
  if (!platformAccountId) return null;
  const row = await oneOrNull(`select id from accounts where platform = $1 and platform_account_id = $2`, [platform, platformAccountId]);
  return row?.id || null;
}

async function one(sql, params) {
  const result = await client.query(sql, params);
  if (result.rows.length !== 1) throw new Error(`Expected one row, got ${result.rows.length}`);
  return result.rows[0];
}

async function oneOrNull(sql, params) {
  const result = await client.query(sql, params);
  return result.rows[0] || null;
}

function get(obj, path) {
  let current = obj;
  for (const key of path) {
    if (current == null) return undefined;
    current = current[key];
  }
  return current;
}

function s(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function n(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function bool(value) {
  if (value === null || value === undefined || value === '') return null;
  return Boolean(value);
}

function toTs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && value.trim() !== '') return toTs(asNumber);
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === 'number') {
    const millis = value > 10_000_000_000 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function jsonb(value) {
  return value === undefined ? null : JSON.stringify(value);
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function truncateTitle(text) {
  if (!text) return null;
  return String(text).slice(0, 120);
}

function firstUrl(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] || null;
  if (Array.isArray(value.url_list)) return value.url_list[0] || null;
  if (value.url) return firstUrl(value.url);
  return null;
}

function firstNestedStreamUrl(value) {
  if (!value) return null;
  for (const stream of Object.values(value)) {
    if (typeof stream === 'string') return stream;
  }
  return null;
}

function parseJsonString(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function pickSearchContext(row) {
  return {
    card_id: row?.card_id,
    data_id: row?.data_id,
    type: row?.type,
    log: row?.log,
  };
}

function xhsNoteMetrics(note) {
  return {
    comment_count: note.comments_count,
    like_count: note.liked_count ?? note.likes,
    nice_count: note.nice_count,
    shared_count: note.shared_count ?? note.share_count,
    collected_count: note.collected_count,
    view_count: note.view_count,
    click_score: note.click_score,
  };
}
