/**
 * 单元测试（无需数据库）
 * 覆盖：速率器 setRpm 边界、端点定义完整性、deep_crawl 平台校验
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RateLimiter, ENDPOINTS, TikHubClient, getSharedRateLimiter, setSharedRpm, resetSharedRateLimiter } from '../shared/tikhub-api.mjs';
import { executeDeepCrawl } from '../server/services/task-engine.mjs';
import { isDouyinSecUid, normalizeDouyinAccountInput } from '../shared/douyin-account-resolver.mjs';
import { douyinUserFromPipelineComment, normalizeDouyinAccount } from '../shared/normalizers.mjs';
import { normalizePlatform } from '../shared/utils.mjs';

test('RateLimiter.setRpm 钳制到 [1,100]', () => {
  const l = new RateLimiter(30);
  l.setRpm(0);
  assert.equal(l.rpm, 1);
  l.setRpm(999);
  assert.equal(l.rpm, 100);
  l.setRpm(50);
  assert.equal(l.rpm, 50);
  assert.equal(l.interval, 60_000 / 50);
});

test('setSharedRpm 热更共享单例', () => {
  resetSharedRateLimiter();
  const before = getSharedRateLimiter(30);
  const applied = setSharedRpm(12);
  assert.equal(applied, 12);
  assert.equal(getSharedRateLimiter(30).rpm, 12);
  assert.equal(getSharedRateLimiter(30), before, '应复用同一实例');
});

test('ENDPOINTS 含 14 个端点且字段完整', () => {
  const keys = Object.keys(ENDPOINTS);
  assert.equal(keys.length, 14);
  for (const [key, def] of Object.entries(ENDPOINTS)) {
    assert.ok(def.id, `${key} 缺 id`);
    assert.ok(['douyin', 'xiaohongshu'].includes(def.platform), `${key} 平台非法`);
    assert.ok(['GET', 'POST'].includes(def.method), `${key} method 非法`);
    assert.ok(def.path?.startsWith('/api/'), `${key} path 非法`);
    assert.ok(Array.isArray(def.requiredParams), `${key} requiredParams 非数组`);
  }
});

test('executeDeepCrawl 缺/错 platform 抛错', async () => {
  const counters = {};
  await assert.rejects(
    () => executeDeepCrawl({}, {}, 'run', { target_type: 'content', target_ids: ['x'] }, counters, {}, { aborted: false }),
    /requires params\.platform/,
  );
  await assert.rejects(
    () => executeDeepCrawl({}, {}, 'run', { platform: 'weibo', target_type: 'content', target_ids: ['x'] }, counters, {}, { aborted: false }),
    /requires params\.platform/,
  );
});

test('isDouyinSecUid 识别 sec_uid 格式', () => {
  assert.equal(isDouyinSecUid('MS4wLjABAAAADt-BPHFi1N0M2KvXdBqs9kJAmtf_okrc873lPijIbA5w5-hdnNejkTzM7XYrqXnc'), true);
  assert.equal(isDouyinSecUid('22006317586'), false);
  assert.equal(isDouyinSecUid(''), false);
});

test('normalizeDouyinAccountInput 提取链接与 @ 前缀', () => {
  assert.equal(
    normalizeDouyinAccountInput('https://www.douyin.com/user/MS4wLjABAAAA_abc'),
    'MS4wLjABAAAA_abc',
  );
  assert.equal(normalizeDouyinAccountInput('@22006317586'), '22006317586');
  assert.equal(normalizeDouyinAccountInput(' 22006317586 '), '22006317586');
});

test('douyinUserFromPipelineComment 保留抖音号字段', () => {
  const user = douyinUserFromPipelineComment({
    commenter_nickname: '鸿升祥和，全国帮提车！',
    user_sec_uid: 'MS4wLjABAAAAutIvAcY4yUP-X5-GXJ4mgvIUw-qPZ1TmpgP4S3WFZmBXeNzx-U8wEUEEDOWIXJTG',
    user_unique_id: 'hongsx888',
    user_short_id: '12345678',
    user_uid: '999',
  });
  const account = normalizeDouyinAccount(user);
  assert.equal(account.handle, 'hongsx888');
  assert.equal(account.platformAccountId, 'MS4wLjABAAAAutIvAcY4yUP-X5-GXJ4mgvIUw-qPZ1TmpgP4S3WFZmBXeNzx-U8wEUEEDOWIXJTG');
});

test('formatIpLocation 去掉 IP属地 前缀', async () => {
  const { formatIpLocation, resolveLeadCity } = await import('../shared/utils.mjs');
  assert.equal(formatIpLocation('IP属地：山东'), '山东');
  assert.equal(formatIpLocation('IP属地:北京'), '北京');
  assert.equal(formatIpLocation('广东'), '广东');
  assert.equal(resolveLeadCity({ commenterIpLocation: 'IP属地：黑龙江' }), '黑龙江');
});

test('normalizePlatform 统一 xhs → xiaohongshu', () => {
  assert.equal(normalizePlatform('xhs'), 'xiaohongshu');
  assert.equal(normalizePlatform('xiaohongshu'), 'xiaohongshu');
  assert.equal(normalizePlatform('douyin'), 'douyin');
  assert.equal(normalizePlatform('dy'), 'douyin');
});

test('buildTaskPipeline 展示爬取与 Agent 阶段', async () => {
  const { buildTaskPipeline } = await import('../server/services/task-progress.mjs');

  const running = buildTaskPipeline({
    id: 1,
    status: 'running',
    task_type: 'competitor_monitor',
    params: { competitor_ids: ['x'] },
    result: null,
  }, { apiCalls: 4 });
  assert.equal(running.phase, 'crawling');
  assert.equal(running.label, '爬取中…');
  assert.equal(running.active, true);

  const agentRunning = buildTaskPipeline({
    id: 2,
    status: 'completed',
    task_type: 'competitor_monitor',
    params: {},
    result: { comments: 13 },
    agent_status: 'running',
    agent_triggered_at: '2026-05-30T15:15:33Z',
  });
  assert.equal(agentRunning.phase, 'agent_running');
  assert.equal(agentRunning.label, 'Agent 分析中…');
});

test('brand-registry 正确识别东风系与竞品', async () => {
  const {
    resolveBrand,
    isDongfengBrand,
    isCompetitorBrand,
    normalizeBrandList,
    enrichBrandVolumeRow,
  } = await import('../shared/brand-registry.mjs');

  assert.equal(resolveBrand('岚图').group, 'dongfeng');
  assert.equal(resolveBrand('eπ').canonical, '奕派');
  assert.equal(resolveBrand('日产').canonical, '东风日产');
  assert.equal(resolveBrand('本田').canonical, '东风本田');
  assert.equal(resolveBrand('日产').group, 'dongfeng');
  assert.equal(resolveBrand('本田').group, 'dongfeng');
  assert.equal(resolveBrand('极氪').group, 'competitor');
  assert.equal(resolveBrand('智己').group, 'competitor');
  assert.equal(isDongfengBrand('岚图'), true);
  assert.equal(isDongfengBrand('极氪'), false);
  assert.equal(isCompetitorBrand('智己'), true);
  assert.deepEqual(normalizeBrandList(['岚图汽车', '岚图', '极氪']), ['岚图', '极氪']);

  const enriched = enrichBrandVolumeRow({ brand: '智己', mention_count: 2 });
  assert.equal(enriched.is_dongfeng_brand, false);
  assert.equal(enriched.is_competitor_brand, true);
  assert.equal(enriched.brand_group_label, '竞品');

  const voyah = enrichBrandVolumeRow({ brand: 'VOYAH', mention_count: 5 });
  assert.equal(voyah.brand, '岚图');
  assert.equal(voyah.is_dongfeng_brand, true);
});

const __testDir = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = (...parts) => path.join(__testDir, '..', '..', 'tikhub_search_validation', ...parts);

function loadFixture(name) {
  return JSON.parse(readFileSync(fixturePath(name), 'utf8')).body;
}

test('抖音关键词搜索 has_more / cursor / search_id 解析', () => {
  const client = new TikHubClient('test-token');
  const body = loadFixture('01_douyin_fetch_video_search_v2.json');
  assert.equal(client._extractHasMore('douyin_video_search', body), true);
  assert.equal(client._extractNextCursor('douyin_video_search', body), 8);
  assert.equal(client._extractSearchId('douyin_video_search', body), '20260521003626BDACA4EE3DB19EA32F1C');
  assert.ok(client._extractBacktrace('douyin_video_search', body));
});

test('小红书笔记搜索 has_more / next_page 解析', () => {
  const client = new TikHubClient('test-token');
  const body = loadFixture('11_xhs_app_v2_search_notes.json');
  assert.equal(client._extractHasMore('xhs_search_notes', body), true);
  assert.equal(client._extractNextCursor('xhs_search_notes', body), 2);
});

test('requestPaginated 抖音关键词搜索按 max_pages 翻页', async () => {
  const client = new TikHubClient('test-token');
  const body = loadFixture('01_douyin_fetch_video_search_v2.json');
  const calls = [];
  client.request = async (endpoint, params) => {
    calls.push({ endpoint, params });
    if (calls.length === 1) return { body, meta: { ok: true } };
    return { body: { data: { business_config: { has_more: 0 } } }, meta: { ok: true } };
  };

  const pages = [];
  for await (const result of client.requestPaginated('douyin_video_search', { keyword: '武汉 二手车' }, { maxPages: 3 })) {
    pages.push(result);
  }

  assert.equal(pages.length, 2);
  assert.equal(calls[0].params.cursor, 0);
  assert.equal(calls[1].params.cursor, 8);
  assert.equal(calls[1].params.search_id, '20260521003626BDACA4EE3DB19EA32F1C');
  assert.ok(calls[1].params.backtrace);
});

test('buildXhsNoteUrl 拼接 xsec_token 供浏览器打开', async () => {
  const { buildXhsNoteUrl, resolveContentUrl } = await import('../shared/utils.mjs');
  const url = buildXhsNoteUrl('6a0eb0f70000000035027496', 'YBUheTxT9c44TSJVNo1hMDPe7iNZBIuY5b82l6yqM__hQ=');
  assert.match(url, /xsec_token=/);
  assert.match(url, /xsec_source=pc_search/);
  const resolved = resolveContentUrl({
    platform: 'xiaohongshu',
    platform_content_id: '6a0eb0f70000000035027496',
    canonical_url: 'https://www.xiaohongshu.com/explore/6a0eb0f70000000035027496',
    xsec_token: 'YBUheTxT9c44TSJVNo1hMDPe7iNZBIuY5b82l6yqM__hQ=',
  });
  assert.match(resolved, /xsec_token=/);
});

test('requestPaginated 小红书笔记搜索按 max_pages 翻页', async () => {
  const client = new TikHubClient('test-token');
  const body = loadFixture('11_xhs_app_v2_search_notes.json');
  const calls = [];
  client.request = async (endpoint, params) => {
    calls.push({ endpoint, params });
    if (calls.length === 1) return { body, meta: { ok: true } };
    return { body: { data: { page: 2 } }, meta: { ok: true } };
  };

  const pages = [];
  for await (const result of client.requestPaginated('xhs_search_notes', { keyword: '武汉 二手车' }, { maxPages: 3 })) {
    pages.push(result);
  }

  assert.equal(pages.length, 2);
  assert.equal(calls[0].params.page, 1);
  assert.equal(calls[1].params.page, 2);
});
