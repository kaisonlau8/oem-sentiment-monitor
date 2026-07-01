/**
 * 任务引擎 — 管理爬虫任务的生命周期
 * P0 修复：AbortController 取消、共享速率控制、并发上限 3、import_errors 写入
 */

import pool, { query, one, oneOrNull } from '../db/pool.mjs';
import { TikHubClient, ENDPOINTS, getSharedRateLimiter } from '../../shared/tikhub-api.mjs';
import { createCrawlRun, upsertCrawlFile, recordImportError } from '../../shared/upserts.mjs';
import * as parsers from '../../shared/parsers.mjs';
import { sha256 } from '../../shared/utils.mjs';
import { triggerAgentEvaluation } from './agent-trigger.mjs';
import {
  enrichDouyinProfilesForSecUids,
  enrichXhsProfilesForUserIds,
  enrichXhsProfilesForKeyword,
} from './account-handle-backfill.mjs';

const MAX_CONCURRENT_TASKS = 3;

// 正在运行的任务：taskId → { promise, abortController }
const runningTasks = new Map();

// json type → parser 函数映射
const PARSER_MAP = {
  douyin_video_search_v2: parsers.parseDouyinVideoSearch,
  douyin_web_video_search_v2: parsers.parseDouyinVideoSearch,
  douyin_live_search_v1: parsers.parseDouyinLives,
  douyin_video_comments: parsers.parseDouyinComments,
  douyin_user_post_videos: parsers.parseDouyinUserPosts,
  douyin_user_profile: parsers.parseDouyinUserProfile,
  douyin_challenge_search_v2: parsers.parseDouyinChallenges,
  douyin_user_search_v2: parsers.parseDouyinUserSearch,
  xhs_search_notes: parsers.parseXhsSearchNotes,
  xhs_web_v3_note_detail: parsers.parseXhsNoteDetail,
  xhs_note_comments: parsers.parseXhsComments,
  xhs_user_info: parsers.parseXhsUserInfo,
  xhs_user_posted_notes: parsers.parseXhsUserPostedNotes,
};

export async function createTask(taskType, params) {
  const row = await one(
    `insert into tasks (task_type, status, params) values ($1, 'pending', $2) returning *`,
    [taskType, JSON.stringify(params)],
  );
  return row;
}

export async function getTask(taskId) {
  return oneOrNull(`select * from tasks where id = $1`, [taskId]);
}

export async function listTasks(filters = {}) {
  const conditions = [];
  const values = [];
  let idx = 1;

  if (filters.status) {
    conditions.push(`status = $${idx++}`);
    values.push(filters.status);
  }
  if (filters.task_type) {
    conditions.push(`task_type = $${idx++}`);
    values.push(filters.task_type);
  }

  const where = conditions.length > 0 ? `where ${conditions.join(' and ')}` : '';
  const limit = Math.min(parseInt(filters.limit ?? 20, 10), 100);
  const offset = parseInt(filters.offset ?? 0, 10);

  const rows = await query(`select * from tasks ${where} order by created_at desc limit $${idx++} offset $${idx++}`, [...values, limit, offset]);
  const countRow = await one(`select count(*)::int as total from tasks ${where}`, values);
  return { rows, total: countRow.total };
}

export async function startTask(taskId) {
  const task = await getTask(taskId);
  if (!task) throw new Error('task not found');
  if (task.status !== 'pending' && task.status !== 'paused') {
    throw new Error(`cannot start task in status: ${task.status}`);
  }

  // 并发上限检查
  if (runningTasks.size >= MAX_CONCURRENT_TASKS) {
    throw new Error(`concurrency limit reached (${MAX_CONCURRENT_TASKS} tasks max)`);
  }

  await query(`update tasks set status = 'running', started_at = coalesce(started_at, now()), updated_at = now() where id = $1`, [taskId]);

  // 为每个任务创建独立的 AbortController
  const abortController = new AbortController();

  // 异步执行任务
  const promise = executeTask(taskId, abortController.signal).catch(async (err) => {
    if (err.message === 'cancelled') {
      await query(`update tasks set status = 'cancelled', finished_at = now(), updated_at = now() where id = $1`, [taskId]);
    } else {
      await query(`update tasks set status = 'failed', error_message = $1, finished_at = now(), updated_at = now() where id = $2`, [err.message, taskId]);
    }
    runningTasks.delete(taskId);
  });

  runningTasks.set(taskId, { promise, abortController });
  return getTask(taskId);
}

export async function cancelTask(taskId) {
  const task = await getTask(taskId);
  if (!task) throw new Error('task not found');

  // 触发 AbortController 使运行中的任务真正停止
  const entry = runningTasks.get(taskId);
  if (entry) {
    entry.abortController.abort();
    runningTasks.delete(taskId);
  }

  // 只更新非终态的任务
  if (!['completed', 'failed', 'cancelled'].includes(task.status)) {
    await query(`update tasks set status = 'cancelled', finished_at = now(), updated_at = now() where id = $1`, [taskId]);
  }
  return getTask(taskId);
}

export async function pauseTask(taskId) {
  // 暂停也触发 abort，区别是状态设为 paused
  const entry = runningTasks.get(taskId);
  if (entry) {
    entry.abortController.abort();
    runningTasks.delete(taskId);
  }
  await query(`update tasks set status = 'paused', updated_at = now() where id = $1`, [taskId]);
  return getTask(taskId);
}

export async function deleteTask(taskId) {
  const task = await getTask(taskId);
  if (!task) throw new Error('task not found');
  if (task.status === 'running') throw new Error('cannot delete running task');
  await query(`delete from tasks where id = $1`, [taskId]);
}

export function getRunningTaskIds() {
  return [...runningTasks.keys()];
}

// ============================================================
// 任务执行
// ============================================================

async function executeTask(taskId, signal) {
  const task = await getTask(taskId);
  const params = typeof task.params === 'string' ? JSON.parse(task.params) : task.params;
  const token = process.env.TIKHUB_API_TOKEN || '';

  // 所有任务共享同一个速率控制器
  const sharedLimiter = getSharedRateLimiter(parseInt(process.env.TIKHUB_RPM ?? '30', 10));

  const client = new TikHubClient(token, {
    limiter: sharedLimiter,
    signal,
    onApiCall: (info) => logApiUsage(info, taskId),
  });

  const dbClient = await pool.connect();
  try {
    const runId = await createCrawlRun(dbClient, { keyword: params.keyword });

    const counters = { rawItems: 0, accounts: 0, contents: 0, comments: 0, topics: 0, media: 0, searchQueries: 0, pipelineBatches: 0, leads: 0, llmJobs: 0, warnings: 0, errors: 0 };
    const llmOpts = { createLlmJobs: false, promptVersion: 'v1', model: 'pending' };

    switch (task.task_type) {
      case 'keyword_search':
        await executeKeywordSearch(dbClient, client, runId, params, counters, llmOpts, signal);
        break;
      case 'competitor_monitor':
        await executeCompetitorMonitor(dbClient, client, runId, params, counters, llmOpts, signal);
        break;
      case 'deep_crawl':
        await executeDeepCrawl(dbClient, client, runId, params, counters, llmOpts, signal);
        break;
      default:
        throw new Error(`unknown task_type: ${task.task_type}`);
    }

    // 如果被取消了，不要标记为 completed
    if (signal.aborted) throw new Error('cancelled');

    await query(`update tasks set status = 'completed', result = $1, crawl_run_id = $2, finished_at = now(), updated_at = now() where id = $3`, [JSON.stringify(counters), runId, taskId]);

    if (counters.contents > 0) {
      await query(`update tasks set agent_status = 'pending', updated_at = now() where id = $1`, [taskId]);
      triggerAgentEvaluation({
        taskId,
        crawlRunId: runId,
        comments: counters.comments,
        contents: counters.contents,
        subjectTable: 'contents',
        analysisType: 'post_sentiment',
        taskType: task.task_type,
        taskStartedAt: task.started_at,
      }).catch(() => {});
    } else {
      await query(`update tasks set agent_status = 'skipped', updated_at = now() where id = $1`, [taskId]);
    }
  } catch (err) {
    if (err.message === 'cancelled') throw err;
    await query(`update tasks set status = 'failed', error_message = $1, finished_at = now(), updated_at = now() where id = $2`, [err.message, taskId]);
    throw err;
  } finally {
    dbClient.release();
    runningTasks.delete(taskId);
  }
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new Error('cancelled');
}

export async function executeKeywordSearch(dbClient, tikhub, runId, params, counters, llmOpts, signal) {
  const keyword = params.keyword;
  const platforms = params.platforms || ['douyin', 'xiaohongshu'];
  const maxPages = params.max_pages ?? 1;
  const maxCommentPages = params.max_comment_pages ?? 5;
  const crawlComments = shouldCrawlComments(params);

  if (platforms.includes('douyin')) {
    checkCancelled(signal);
    // 01 视频搜索
    for await (const result of tikhub.requestPaginated('douyin_video_search', { keyword }, { maxPages })) {
      checkCancelled(signal);
      await importApiResponse(dbClient, runId, 'douyin', 'douyin_video_search_v2', keyword, result, counters, llmOpts);
    }

    if (crawlComments) {
      checkCancelled(signal);
      const douyinContentIds = await query(
        `SELECT platform_content_id, xsec_token FROM contents WHERE platform = 'douyin' AND source_keyword = $1`,
        [keyword],
      );
      for (const row of douyinContentIds) {
        checkCancelled(signal);
        let commentCursor = 0;
        let pages = 0;
        while (pages < maxCommentPages) {
          const commentsResult = await tikhub.request('douyin_video_comments', { aweme_id: row.platform_content_id, cursor: commentCursor });
          await importApiResponse(dbClient, runId, 'douyin', 'douyin_video_comments', row.platform_content_id, commentsResult, counters, llmOpts);
          pages += 1;
          if (!tikhub._extractHasMore('douyin_video_comments', commentsResult.body)) break;
          commentCursor = tikhub._extractNextCursor('douyin_video_comments', commentsResult.body);
          if (!commentCursor && commentCursor !== 0) break;
        }
      }
    }
  }

  if (platforms.includes('xiaohongshu')) {
    checkCancelled(signal);
    // 11 笔记搜索
    for await (const result of tikhub.requestPaginated('xhs_search_notes', { keyword }, { maxPages })) {
      checkCancelled(signal);
      await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_search_notes', keyword, result, counters, llmOpts);
    }

    if (crawlComments) {
      checkCancelled(signal);
      const xhsContentIds = await query(
        `SELECT platform_content_id, xsec_token FROM contents WHERE platform = 'xiaohongshu' AND source_keyword = $1`,
        [keyword],
      );
      for (const row of xhsContentIds) {
        checkCancelled(signal);
        let commentCursor = '';
        let pages = 0;
        while (pages < maxCommentPages) {
          const commentsResult = await tikhub.request('xhs_note_comments', { note_id: row.platform_content_id, cursor: commentCursor, index: pages });
          await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_note_comments', row.platform_content_id, commentsResult, counters, llmOpts);
          pages += 1;
          if (!tikhub._extractHasMore('xhs_note_comments', commentsResult.body)) break;
          commentCursor = tikhub._extractNextCursor('xhs_note_comments', commentsResult.body) ?? '';
        }
      }

      checkCancelled(signal);
      const profileEnrich = await enrichXhsProfilesForKeyword(keyword, { tikhub, limit: 500 });
      counters.profileEnriched = profileEnrich.updated ?? 0;
      counters.profileEnrichFailed = profileEnrich.failed ?? 0;
    }
  }
}

export async function executeCompetitorMonitor(dbClient, tikhub, runId, params, counters, llmOpts, signal) {
  const platform = params.platform || 'douyin';
  const competitorIds = params.competitor_ids || [];
  const crawlComments = shouldCrawlComments(params);

  for (const id of competitorIds) {
    checkCancelled(signal);

    if (platform === 'douyin') {
      const resolved = await tikhub.resolveDouyinSecUid(id);
      const secUid = resolved.sec_uid;
      if (!crawlComments) {
        const postsResult = await tikhub.request('douyin_user_posts', { sec_user_id: secUid });
        await importApiResponse(dbClient, runId, 'douyin', 'douyin_user_post_videos', secUid, postsResult, counters, llmOpts);
        continue;
      }
      const result = await tikhub.runDouyinCompetitorMonitor(secUid, {
        maxPosts: params.max_posts ?? 20,
        maxCommentPages: Math.ceil((params.max_comments_per_post ?? 300) / 20),
      });
      const pipelineJson = {
        simulation_meta: {
          generated_at: new Date().toISOString(),
          competitor_sec_uid: secUid,
          competitor_input: resolved.input,
          resolved_from_input: resolved.resolved,
        },
        competitor_profile: {
          sec_uid: secUid,
          nickname: resolved.nickname,
          unique_id: resolved.unique_id,
        },
        scanned_posts: result.posts,
        all_comments_sample: result.comments.map(c => ({
          parent_post_id: c.aweme_id,
          comment_id: c.cid,
          text: c.text,
          commenter_nickname: c.user?.nickname,
          user_sec_uid: c.user?.sec_uid,
          user_unique_id: c.user?.unique_id,
          user_short_id: c.user?.short_id,
          user_uid: c.user?.uid,
          user: c.user,
          create_time: c.create_time,
          digg_count: c.digg_count,
        })),
      };
      const sourceFile = `api:douyin_competitor_pipeline:sec_uid=${secUid}`;
      const fileHash = sha256(JSON.stringify(pipelineJson));
      const crawlFileId = await upsertCrawlFile(dbClient, runId, {
        platform: 'douyin', jsonType: 'douyin_competitor_pipeline', apiName: 'competitor_monitor',
        method: 'ORCHESTRATION', endpoint: 'multi-step', sourceFile, keyword: secUid,
        httpStatus: 200, ok: true, businessStatus: 'ok',
        requestParams: { sec_user_id: secUid, input: resolved.input, resolved: resolved.resolved },
        rawResponse: pipelineJson, fileHash,
      });
      const ctx = { crawlFileId, platform: 'douyin', keyword: secUid };
      await dbClient.query('BEGIN');
      try {
        await parsers.parseCompetitorPipeline(dbClient, ctx, pipelineJson, 'douyin', counters, llmOpts);
        await dbClient.query('COMMIT');

        const commenterSecUids = [
          secUid,
          ...result.comments.map((c) => c.user?.sec_uid).filter(Boolean),
        ];
        const profileEnrich = await enrichDouyinProfilesForSecUids(commenterSecUids, { tikhub });
        counters.profileEnriched = profileEnrich.updated ?? 0;
        counters.profileEnrichFailed = profileEnrich.failed ?? 0;
      } catch (e) {
        await dbClient.query('ROLLBACK');
        await recordImportError(dbClient, crawlFileId, null, 'pipeline', 'parse_error', e.message, { platform: 'douyin', competitor_id: secUid, input: resolved.input });
        counters.errors += 1;
      }
    } else {
      // XHS 竞品监控：先解析小红书号 → user_id，再拉用户信息/笔记/评论
      checkCancelled(signal);
      const resolved = await tikhub.resolveXhsUserId(id);
      const xhsUserId = resolved.user_id;

      const userInfoResult = await tikhub.request('xhs_user_info', { user_id: xhsUserId });
      await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_user_info', xhsUserId, userInfoResult, counters, llmOpts);

      checkCancelled(signal);
      if (!crawlComments) {
        const notesResult = await tikhub.request('xhs_user_notes', { user_id: xhsUserId });
        await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_user_posted_notes', xhsUserId, notesResult, counters, llmOpts);
        continue;
      }
      const result = await tikhub.runXhsCompetitorMonitor(xhsUserId, {
        maxNotes: params.max_posts ?? 20,
        maxCommentPages: Math.ceil((params.max_comments_per_post ?? 300) / 20),
      });
      const pipelineJson = {
        simulation_meta: { generated_at: new Date().toISOString(), competitor_user_id: xhsUserId, competitor_input: resolved.input, resolved_from_input: resolved.resolved },
        competitor_profile: result.userInfo ? { userid: xhsUserId, ...result.userInfo } : { userid: xhsUserId },
        scanned_notes: result.notes,
        all_comments_sample: result.comments.map(c => ({
          parent_note_id: c.note_id,
          comment_id: c.id,
          content: c.content,
          commenter_nickname: c.user?.nickname,
          commenter_id: c.user?.userid,
          user: c.user,
          time: c.time,
          like_count: c.like_count,
        })),
      };
      const sourceFile = `api:xhs_competitor_pipeline:user_id=${xhsUserId}`;
      const fileHash = sha256(JSON.stringify(pipelineJson));
      const crawlFileId = await upsertCrawlFile(dbClient, runId, {
        platform: 'xiaohongshu', jsonType: 'xhs_competitor_pipeline', apiName: 'competitor_monitor',
        method: 'ORCHESTRATION', endpoint: 'multi-step', sourceFile, keyword: xhsUserId,
        httpStatus: 200, ok: true, businessStatus: 'ok', requestParams: { user_id: xhsUserId },
        rawResponse: pipelineJson, fileHash,
      });
      const ctx = { crawlFileId, platform: 'xiaohongshu', keyword: xhsUserId };
      await dbClient.query('BEGIN');
      try {
        await parsers.parseCompetitorPipeline(dbClient, ctx, pipelineJson, 'xiaohongshu', counters, llmOpts);
        await dbClient.query('COMMIT');

        const commenterUserIds = [
          xhsUserId,
          ...result.comments.map((c) => c.user?.userid || c.user?.user_id).filter(Boolean),
        ];
        const profileEnrich = await enrichXhsProfilesForUserIds(commenterUserIds, { tikhub });
        counters.profileEnriched = profileEnrich.updated ?? 0;
        counters.profileEnrichFailed = profileEnrich.failed ?? 0;
      } catch (e) {
        await dbClient.query('ROLLBACK');
        await recordImportError(dbClient, crawlFileId, null, 'pipeline', 'parse_error', e.message, { platform: 'xiaohongshu', competitor_id: id });
        counters.errors += 1;
      }
    }
  }
}

function shouldCrawlComments(params = {}) {
  if (params.posts_only === true) return false;
  if (params.max_comments_per_post === 0 || params.max_comment_pages === 0) return false;
  const mode = String(process.env.PRODUCT_MODE || 'sentiment').toLowerCase();
  if (mode === 'sentiment') return false;
  return String(process.env.CRAWL_COMMENTS || 'false').toLowerCase() === 'true';
}

export async function executeDeepCrawl(dbClient, tikhub, runId, params, counters, llmOpts, signal) {
  const targetType = params.target_type;
  const platform = params.platform;
  const targetIds = params.target_ids || [];

  if (platform !== 'douyin' && platform !== 'xiaohongshu') {
    throw new Error(`deep_crawl requires params.platform to be 'douyin' or 'xiaohongshu', got: ${platform}`);
  }
  const isXhs = platform === 'xiaohongshu';

  for (const id of targetIds) {
    checkCancelled(signal);

    if (targetType === 'content') {
      if (isXhs) {
        const commentsResult = await tikhub.request('xhs_note_comments', { note_id: id });
        await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_note_comments', id, commentsResult, counters, llmOpts);
      } else {
        const commentsResult = await tikhub.request('douyin_video_comments', { aweme_id: id });
        await importApiResponse(dbClient, runId, 'douyin', 'douyin_video_comments', id, commentsResult, counters, llmOpts);
      }
    } else if (targetType === 'account') {
      if (isXhs) {
        const infoResult = await tikhub.request('xhs_user_info', { user_id: id });
        await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_user_info', id, infoResult, counters, llmOpts);
        const notesResult = await tikhub.request('xhs_user_notes', { user_id: id });
        await importApiResponse(dbClient, runId, 'xiaohongshu', 'xhs_user_posted_notes', id, notesResult, counters, llmOpts);
      } else {
        const profileResult = await tikhub.request('douyin_user_profile', { sec_user_id: id });
        await importApiResponse(dbClient, runId, 'douyin', 'douyin_user_profile', id, profileResult, counters, llmOpts);
        const postsResult = await tikhub.request('douyin_user_posts', { sec_user_id: id });
        await importApiResponse(dbClient, runId, 'douyin', 'douyin_user_post_videos', id, postsResult, counters, llmOpts);
      }
    }
  }
}

// ---- 通用 API 响应导入 ----

async function importApiResponse(dbClient, runId, platform, jsonType, keyword, apiResult, counters, llmOpts) {
  const def = Object.values(ENDPOINTS).find(e => e.jsonType === jsonType);
  const sourceFile = `api:${jsonType}:keyword=${keyword}`;
  const responseJson = apiResult.body;
  const fileHash = sha256(JSON.stringify(responseJson));

  // 检查业务数据是否为空（HTTP 200 但无数据）
  const businessDataEmpty = apiResult.meta?.ok && apiResult.meta?.businessStatus !== 'ok';

  const crawlFileId = await upsertCrawlFile(dbClient, runId, {
    platform, jsonType,
    apiName: jsonType,
    method: apiResult.meta?.method || def?.method || 'GET',
    endpoint: apiResult.meta?.endpoint || def?.path || '',
    sourceFile, keyword,
    httpStatus: apiResult.meta?.httpStatus,
    ok: apiResult.meta?.ok,
    businessStatus: apiResult.meta?.businessStatus,
    requestParams: apiResult.meta?.params,
    rawResponse: responseJson,
    fileHash,
    cacheUrl: apiResult.cacheUrl,
  });

  // HTTP 200 但业务数据异常，记录到 import_errors，不尝试解析
  if (businessDataEmpty) {
    await recordImportError(dbClient, crawlFileId, null, 'classify', 'empty_business_data', `business status: ${apiResult.meta?.businessStatus}`, { jsonType, keyword });
    counters.warnings += 1;
    return;
  }

  // HTTP 非 200，记录错误
  if (!apiResult.meta?.ok) {
    await recordImportError(dbClient, crawlFileId, null, 'classify', 'http_error', `HTTP ${apiResult.meta?.httpStatus}`, { jsonType, keyword });
    counters.errors += 1;
    return;
  }

  const ctx = { crawlFileId, platform, keyword };

  const parserFn = PARSER_MAP[jsonType];
  if (!parserFn) {
    counters.warnings += 1;
    return;
  }

  // 评论类型需要传入 parentExternalId
  if (jsonType === 'douyin_video_comments') {
    ctx.parentExternalId = keyword;
  } else if (jsonType === 'xhs_note_comments') {
    ctx.parentExternalId = keyword;
  }

  await dbClient.query('BEGIN');
  try {
    await parserFn(dbClient, ctx, { body: responseJson }, counters, llmOpts);
    await dbClient.query('COMMIT');
  } catch (err) {
    await dbClient.query('ROLLBACK');
    counters.errors += 1;
    // 记录解析错误到 import_errors
    await recordImportError(dbClient, crawlFileId, null, 'parse', err.code || 'parse_error', err.message, { jsonType, keyword });
    console.error(`[task-engine] parse error for ${jsonType}:`, err.message);
  }
}

async function logApiUsage(info, taskId) {
  try {
    await query(
      `insert into api_usage (endpoint, method, http_status, cached, charged, response_ms, task_id) values ($1,$2,$3,$4,$5,$6,$7)`,
      [info.endpoint, info.method, info.httpStatus, info.cached, info.charged, info.responseMs, taskId],
    );
  } catch {
    // 日志写入失败不影响主流程
  }
}
