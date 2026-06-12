/**
 * 登录场景：控制台（admin）与短链阅后即焚（user）分离
 */

export const AUTH_CONTEXT_CONSOLE = 'console';
export const AUTH_CONTEXT_SHORTLINK = 'shortlink';

export function normalizeAuthContext(raw) {
  const v = String(raw || AUTH_CONTEXT_CONSOLE).toLowerCase();
  if (v === AUTH_CONTEXT_SHORTLINK || v === 'user' || v === 'sales') {
    return AUTH_CONTEXT_SHORTLINK;
  }
  return AUTH_CONTEXT_CONSOLE;
}

export function assertRoleForContext(role, context) {
  const ctx = normalizeAuthContext(context);
  if (ctx === AUTH_CONTEXT_CONSOLE && role !== 'admin') {
    const err = new Error('请使用管理员账号登录控制台');
    err.statusCode = 403;
    throw err;
  }
  if (ctx === AUTH_CONTEXT_SHORTLINK && role !== 'user' && role !== 'admin') {
    const err = new Error('请使用销售或管理员账号登录查看线索');
    err.statusCode = 403;
    throw err;
  }
}

export function isShortlinkPublicPath(path) {
  return path.startsWith('/p/');
}
