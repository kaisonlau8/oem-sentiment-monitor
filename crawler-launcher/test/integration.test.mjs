/**
 * 集成测试（需要数据库）
 * 覆盖：schema 幂等、13 个 parser 对真实样本解析入库、keyword_search 编排冒烟
 * 样本来源：../tikhub_search_validation
 * 每条用例在独立事务内执行并 ROLLBACK，互不污染。
 * 若数据库不可达，整组跳过（不视为失败）。
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import pool from '../server/db/pool.mjs';
import { applySchema } from '../server/db/apply-schema.mjs';
import { createCrawlRun, upsertCrawlFile } from '../shared/upserts.mjs';
import * as parsers from '../shared/parsers.mjs';
import { executeKeywordSearch } from '../server/services/task-engine.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = resolve(__dirname, '../../tikhub_search_validation');

function newCounters() {
  return { rawItems: 0, accounts: 0, contents: 0, comments: 0, topics: 0, media: 0, searchQueries: 0, pipelineBatches: 0, leads: 0, llmJobs: 0, warnings: 0, errors: 0 };
}
const LLM_OPTS = { createLlmJobs: true, promptVersion: 'v1', model: 'pending' };
const sum = (c) => c.rawItems + c.accounts + c.contents + c.comments + c.topics + c.leads + c.llmJobs;

async function loadFixture(file) {
  return JSON.parse(await readFile(resolve(FIXTURE_DIR, file), 'utf8'));
}

let dbAvailable = false;
before(async () => {
  try {
    await pool.query('select 1');
    dbAvailable = true;
    await applySchema();
    await applySchema(); // 第二次：验证幂等
  } catch (err) {
    console.warn(`[integration] 数据库不可达，跳过集成测试: ${err.message}`);
  }
});
after(async () => { await pool.end(); });

// jsonType / platform / fixture / { isComment, allowEmpty }
// allowEmpty: 该样本本身无业务数据（如 12 web_v3 是 code 300031 错误响应），只验证不抛错
const PARSER_CASES = [
  ['douyin_video_search_v2', 'douyin', '01_douyin_fetch_video_search_v2.json', parsers.parseDouyinVideoSearch, {}],
  ['douyin_web_video_search_v2', 'douyin', '02_douyin_web_fetch_video_search_result_v2.json', parsers.parseDouyinVideoSearch, {}],
  ['douyin_live_search_v1', 'douyin', '03_douyin_search_fetch_live_search_v1.json', parsers.parseDouyinLives, {}],
  ['douyin_video_comments', 'douyin', '04_douyin_web_fetch_video_comments.json', parsers.parseDouyinComments, { isComment: true }],
  ['douyin_user_post_videos', 'douyin', '05_douyin_web_fetch_user_post_videos.json', parsers.parseDouyinUserPosts, {}],
  ['douyin_user_profile', 'douyin', '06_douyin_web_handler_user_profile.json', parsers.parseDouyinUserProfile, {}],
  ['douyin_challenge_search_v2', 'douyin', '07_douyin_search_fetch_challenge_search_v2.json', parsers.parseDouyinChallenges, {}],
  ['douyin_user_search_v2', 'douyin', '08_douyin_search_fetch_user_search_v2.json', parsers.parseDouyinUserSearch, {}],
  ['xhs_search_notes', 'xiaohongshu', '11_xhs_app_v2_search_notes.json', parsers.parseXhsSearchNotes, {}],
  ['xhs_web_v3_note_detail', 'xiaohongshu', '12_xhs_web_v3_fetch_note_detail.json', parsers.parseXhsNoteDetail, { allowEmpty: true }],
  ['xhs_note_comments', 'xiaohongshu', '13_xhs_app_v2_get_note_comments.json', parsers.parseXhsComments, { isComment: true }],
  ['xhs_user_info', 'xiaohongshu', '14_xhs_app_v2_get_user_info.json', parsers.parseXhsUserInfo, {}],
  ['xhs_user_posted_notes', 'xiaohongshu', '15_xhs_app_v2_get_user_posted_notes.json', parsers.parseXhsUserPostedNotes, {}],
];

for (const [jsonType, platform, file, parserFn, opts] of PARSER_CASES) {
  test(`parser ${jsonType} 解析样本入库`, async (t) => {
    if (!dbAvailable) return t.skip('no db');
    const fixture = await loadFixture(file);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const runId = await createCrawlRun(client, { keyword: 'test' });
      const crawlFileId = await upsertCrawlFile(client, runId, {
        platform, jsonType, apiName: jsonType, method: 'GET', endpoint: '/test',
        sourceFile: `test:${jsonType}`, keyword: 'test', httpStatus: 200, ok: true,
        businessStatus: 'ok', requestParams: {}, rawResponse: fixture.body, fileHash: `h_${jsonType}`,
      });
      const ctx = { crawlFileId, platform, keyword: 'test' };
      if (opts.isComment) ctx.parentExternalId = 'test_parent';
      const counters = newCounters();
      await parserFn(client, ctx, { body: fixture.body }, counters, LLM_OPTS);
      assert.equal(counters.errors, 0, `解析不应有 error: ${JSON.stringify(counters)}`);
      if (!opts.allowEmpty) {
        assert.ok(sum(counters) > 0, `应至少落库一行: ${JSON.stringify(counters)}`);
      }
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });
}

test('编排冒烟：keyword_search (douyin)', async (t) => {
  if (!dbAvailable) return t.skip('no db');
  const [videoFx, userFx, challengeFx] = await Promise.all([
    loadFixture('01_douyin_fetch_video_search_v2.json'),
    loadFixture('08_douyin_search_fetch_user_search_v2.json'),
    loadFixture('07_douyin_search_fetch_challenge_search_v2.json'),
  ]);
  const bodyByEndpoint = {
    douyin_video_search: videoFx.body,
    douyin_user_search: userFx.body,
    douyin_challenge_search: challengeFx.body,
  };
  const wrap = (endpoint, params) => ({
    body: bodyByEndpoint[endpoint],
    meta: { ok: true, businessStatus: 'ok', httpStatus: 200, method: 'POST', endpoint, params },
  });
  const fakeClient = {
    async *requestPaginated(endpoint, params) { yield wrap(endpoint, params); },
    async request(endpoint, params) { return wrap(endpoint, params); },
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const runId = await createCrawlRun(client, { keyword: 'wuhan' });
    const counters = newCounters();
    await executeKeywordSearch(client, fakeClient, runId, { keyword: 'wuhan', platforms: ['douyin'], max_pages: 1 }, counters, LLM_OPTS, { aborted: false });
    assert.equal(counters.errors, 0, `编排不应有 error: ${JSON.stringify(counters)}`);
    assert.ok(counters.contents > 0, `应抓到内容: ${JSON.stringify(counters)}`);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

// 回归：stats 接口的 SQL 列名必须与 schema 一致（曾因 contents/comments 用 created_at 而非 first_seen_at 报 500）
test('stats 接口不 500（列名与 schema 一致）', async (t) => {
  if (!dbAvailable) return t.skip('no db');
  const Fastify = (await import('fastify')).default;
  const sensible = (await import('@fastify/sensible')).default;
  const statsRoutes = (await import('../server/routes/stats.mjs')).default;
  const app = Fastify();
  await app.register(sensible);
  await app.register(statsRoutes);
  try {
    for (const url of ['/api/stats/overview', '/api/stats/trend?days=7', '/api/api-usage?days=7']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, `${url} 应 200，实际 ${res.statusCode}: ${res.body}`);
    }
    const body = (await app.inject({ method: 'GET', url: '/api/stats/overview' })).json();
    for (const k of ['accounts', 'contents', 'comments', 'leads', 'tasks', 'apiUsage']) {
      assert.ok(k in body, `overview 缺字段 ${k}`);
    }
  } finally {
    await app.close();
  }
});
