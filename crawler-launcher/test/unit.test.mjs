/**
 * 单元测试（无需数据库）
 * 覆盖：速率器 setRpm 边界、端点定义完整性、deep_crawl 平台校验
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, ENDPOINTS, getSharedRateLimiter, setSharedRpm, resetSharedRateLimiter } from '../shared/tikhub-api.mjs';
import { executeDeepCrawl } from '../server/services/task-engine.mjs';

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
