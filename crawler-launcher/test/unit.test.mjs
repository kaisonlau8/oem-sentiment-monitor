/**
 * 单元测试（无需数据库）
 * 覆盖：速率器 setRpm 边界、端点定义完整性、deep_crawl 平台校验
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, ENDPOINTS, getSharedRateLimiter, setSharedRpm, resetSharedRateLimiter } from '../shared/tikhub-api.mjs';
import { executeDeepCrawl } from '../server/services/task-engine.mjs';
import { isDouyinSecUid, normalizeDouyinAccountInput } from '../shared/douyin-account-resolver.mjs';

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

test('ENDPOINTS 含 13 个端点且字段完整', () => {
  const keys = Object.keys(ENDPOINTS);
  assert.equal(keys.length, 13);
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
