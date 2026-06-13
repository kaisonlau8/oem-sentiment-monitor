/**
 * Crawler Launcher — API Server 入口
 */

import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import taskRoutes from './routes/tasks.mjs';
import dataRoutes from './routes/data.mjs';
import statsRoutes from './routes/stats.mjs';
import configRoutes from './routes/config.mjs';
import feishuRoutes from './routes/feishu.mjs';
import authRoutes from './routes/auth.mjs';
import shortLinkRoutes from './routes/short-links.mjs';
import intelligenceRoutes from './routes/intelligence.mjs';
import { registerAccess } from './access.mjs';
import { startScheduler } from './services/scheduler.mjs';
import { startFeishuScheduler } from './services/feishu-scheduler.mjs';
import { backfillMissingShortLinks } from './services/short-link.mjs';
import { applySchema } from './db/apply-schema.mjs';
import { startAgentStatusSync } from './services/agent-status-sync.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT ?? '3000', 10);

const app = Fastify({
  logger: {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true, translateTime: 'SYS:standard' },
    },
  },
});

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

await app.register(cors, {
  origin: ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : true,
  credentials: true,
});
await app.register(helmet, {
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
});
await app.register(rateLimit, {
  max: 120,
  timeWindow: '1 minute',
  keyGenerator: (req) => req.ip,
});
await app.register(sensible);
await app.register(cookie);

// 生产环境隐藏 5xx 内部错误细节
app.setErrorHandler((err, req, reply) => {
  const statusCode = err.statusCode ?? 500;
  if (statusCode >= 500) {
    req.log.error(err);
    return reply.code(statusCode).send({
      error: 'Internal Server Error',
      message: '服务器内部错误',
    });
  }
  return reply.code(statusCode).send({
    error: err.name || 'Error',
    message: err.message,
  });
});

// 鉴权 hook（应用 Session + 可选 CF Access）——必须在路由注册前挂载
registerAccess(app);

// API 路由
await app.register(authRoutes);
await app.register(taskRoutes);
await app.register(dataRoutes);
await app.register(statsRoutes);
await app.register(configRoutes);
await app.register(feishuRoutes);
await app.register(shortLinkRoutes);
await app.register(intelligenceRoutes);

// 健康检查
app.get('/api/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

// 静态前端（生产模式）——/p/:code 短链路由已在 shortLinkRoutes 中注册，须先于 static
const webDist = path.join(__dirname, '..', 'web', 'dist');
try {
  const { default: staticPlugin } = await import('@fastify/static');
  await app.register(staticPlugin, { root: webDist, prefix: '/' });
  app.setNotFoundHandler((req, reply) => {
    reply.type('text/html').sendFile('index.html');
  });
} catch {
  app.log.info('no web/dist found, skipping static file serving');
}

// 启动
try {
  // 启动时自动建表（schema 幂等，create/alter ... if not exists）。
  // 这样首次 `docker compose up` 无需手动 apply-schema，server 也不会因缺表崩溃重启。
  await applySchema();
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`crawler-launcher API listening on :${PORT}`);
  startAgentStatusSync();
  await startScheduler();
  await startFeishuScheduler();
  backfillMissingShortLinks({ limit: 3000 }).then((r) => {
    app.log.info(`[shortlink] backfill scanned=${r.scanned} created=${r.created} skipped=${r.skipped}`);
  }).catch((e) => app.log.warn(`[shortlink] backfill failed: ${e.message}`));
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
