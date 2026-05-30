/**
 * ⚠️ 临时全局 API 鉴权（INTERIM ONLY）
 *
 * 单 token 全权限，守护所有 /api/* 调用。仅用于正式鉴权方案落地前的过渡期。
 * 正式上线必须移除本文件并替换为完整鉴权（多租户/按角色/可轮换）。
 *
 * 开关与配置（环境变量）：
 *   API_AUTH_TOKEN     全权限令牌。为空 → 鉴权关闭（放行所有请求）。
 *   API_AUTH_ENABLED   设为 'false' 可在 token 存在时强制关闭鉴权（一键摘除）。
 *
 * 调用方携带方式（二选一）：
 *   Authorization: Bearer <token>
 *   X-Api-Token: <token>
 *
 * 放行项：非 /api/ 的静态前端、健康检查 /api/health。
 */

const AUTH_TOKEN = (process.env.API_AUTH_TOKEN || '').trim();
const AUTH_ENABLED = AUTH_TOKEN !== '' && process.env.API_AUTH_ENABLED !== 'false';
const OPEN_PATHS = new Set(['/api/health', '/api/tasks/agent-callback']);

export function authStatus() {
  return { enabled: AUTH_ENABLED, tokenConfigured: AUTH_TOKEN !== '' };
}

export function registerAuth(app) {
  if (!AUTH_ENABLED) {
    app.log.warn('[auth] 临时 API 鉴权已关闭（设置 API_AUTH_TOKEN 且 API_AUTH_ENABLED!=false 可开启）');
    return;
  }
  app.log.info('[auth] 临时全局 API token 鉴权已开启（INTERIM）');

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;          // 放行静态前端
    const path = req.url.split('?')[0];
    if (OPEN_PATHS.has(path)) return;                  // 放行健康检查

    const authHeader = req.headers['authorization'] || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || (req.headers['x-api-token'] || '').trim();

    if (token !== AUTH_TOKEN) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'missing or invalid API token (temporary auth). Send "Authorization: Bearer <token>" or "X-Api-Token: <token>".',
      });
    }
  });
}
