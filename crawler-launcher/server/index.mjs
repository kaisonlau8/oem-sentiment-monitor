/**
 * Crawler Launcher — API Server 入口
 */

import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import taskRoutes from './routes/tasks.mjs';
import dataRoutes from './routes/data.mjs';
import statsRoutes from './routes/stats.mjs';
import configRoutes from './routes/config.mjs';
import intelligenceRoutes from './routes/intelligence.mjs';
import { registerAuth } from './auth.mjs';
import { startScheduler } from './services/scheduler.mjs';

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

await app.register(cors, { origin: true });
await app.register(sensible);

// ⚠️ 临时全局 API 鉴权（INTERIM）——必须在路由注册前挂载
registerAuth(app);

// API 路由
await app.register(taskRoutes);
await app.register(dataRoutes);
await app.register(statsRoutes);
await app.register(configRoutes);
await app.register(intelligenceRoutes);

// 健康检查
app.get('/api/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

// 静态前端（生产模式）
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
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`crawler-launcher API listening on :${PORT}`);
  await startScheduler();
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
