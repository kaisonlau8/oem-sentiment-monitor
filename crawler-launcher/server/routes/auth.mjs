/**
 * 账号密码 + Passkey 鉴权
 */

import {
  authenticateUser,
  bootstrapAdminIfEmpty,
  createUser,
  deactivateUser,
  getUserPublicById,
  listUsers,
  toPublicUser,
  updateUserNotes,
  updateUserPassword,
} from '../services/auth-users.mjs';
import {
  clearSessionCookie,
  extractSessionCookie,
  isAuthConfigured,
  setSessionCookie,
  signAuthSession,
  verifyAuthSession,
} from '../services/auth-session.mjs';
import {
  getPasskeyLoginOptions,
  getPasskeyRegistrationOptions,
  listUserPasskeys,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
} from '../services/webauthn-service.mjs';
import {
  assertRoleForContext,
  AUTH_CONTEXT_CONSOLE,
  AUTH_CONTEXT_SHORTLINK,
  normalizeAuthContext,
} from '../services/auth-context.mjs';

function requireSession(req) {
  if (!req.authUser) throw req.server.httpErrors.unauthorized('请先登录');
  return req.authUser;
}

function requireAdmin(req) {
  const user = requireSession(req);
  if (user.role !== 'admin') throw req.server.httpErrors.forbidden('需要管理员权限');
  return user;
}

function loginPageHtml(nextPath, context, errorMsg) {
  const ctx = normalizeAuthContext(context);
  const title = ctx === AUTH_CONTEXT_SHORTLINK ? '销售登录 · 查看线索' : '管理员登录 · 控制台';
  const err = errorMsg ? `<p style="color:#c00">${errorMsg}</p>` : '';
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:400px;margin:60px auto;padding:0 20px;color:#333}
h1{font-size:20px}p.hint{font-size:13px;color:#666;margin:-8px 0 16px}
label{display:block;margin:12px 0 4px;font-size:14px}
input{width:100%;padding:10px;font-size:16px;box-sizing:border-box}
button{width:100%;padding:12px;margin-top:16px;font-size:16px;cursor:pointer}
.secondary{background:#f5f5f5;border:1px solid #ddd;margin-top:8px}
</style></head><body>
<h1>${title}</h1>
<p class="hint">${ctx === AUTH_CONTEXT_SHORTLINK ? '请使用运营分配的销售账号' : '请使用管理员账号'}</p>
${err}
<form id="pwForm">
<label>用户名</label><input name="username" autocomplete="username" required/>
<label>密码</label><input name="password" type="password" autocomplete="current-password" required/>
<button type="submit">密码登录</button>
</form>
<button class="secondary" id="passkeyBtn" type="button">Passkey 登录</button>
<script>
const next = ${JSON.stringify(nextPath || '/')};
const context = ${JSON.stringify(ctx)};
document.getElementById('pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ username: fd.get('username'), password: fd.get('password'), context }),
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); alert(j.message || '登录失败'); return; }
  location.href = next;
});
document.getElementById('passkeyBtn').addEventListener('click', async () => {
  try {
    const optRes = await fetch('/api/auth/passkey/login/options', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ context }) });
    if (!optRes.ok) throw new Error((await optRes.json()).message || '无法获取 Passkey 选项');
    const options = await optRes.json();
    const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
    const verifyRes = await fetch('/api/auth/passkey/login/verify', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...cred.toJSON(), context }),
    });
    if (!verifyRes.ok) throw new Error((await verifyRes.json()).message || 'Passkey 登录失败');
    location.href = next;
  } catch (err) { alert(err.message || 'Passkey 不可用'); }
});
</script></body></html>`;
}

async function completeLogin(reply, user, context) {
  assertRoleForContext(user.role, context);
  const token = await signAuthSession({
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    role: user.role,
  });
  setSessionCookie(reply, token);
  return { ok: true, user: toPublicUser(user) };
}

function safeNextPath(n) {
  if (!n || typeof n !== 'string') return '/';
  if (!n.startsWith('/') || n.includes('//') || n.includes('\\')) return '/';
  return n;
}

export default async function authRoutes(fastify) {
  fastify.get('/login', async (req, reply) => {
    const context = normalizeAuthContext(req.query.context);
    const next = safeNextPath(req.query.next);
    const token = extractSessionCookie(req.headers.cookie);
    const session = await verifyAuthSession(token);
    if (session) {
      try {
        assertRoleForContext(session.role, context);
        return reply.redirect(next);
      } catch (e) {
        clearSessionCookie(reply);
        return reply.type('text/html').send(loginPageHtml(next, context, e.message));
      }
    }
    return reply.type('text/html').send(loginPageHtml(next, context));
  });

  fastify.post('/api/auth/login', {
    config: {
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
  }, async (req, reply) => {
    if (!isAuthConfigured()) throw fastify.httpErrors.serviceUnavailable('AUTH_SECRET 未配置');
    const { username, password, context } = req.body || {};
    if (!username || !password) throw fastify.httpErrors.badRequest('用户名和密码必填');
    const user = await authenticateUser(String(username), String(password));
    if (!user) throw fastify.httpErrors.unauthorized('用户名或密码错误');
    try {
      return await completeLogin(reply, user, context);
    } catch (e) {
      throw fastify.httpErrors.forbidden(e.message);
    }
  });

  fastify.post('/api/auth/logout', async (req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });

  fastify.get('/api/auth/me', async (req) => {
    const token = extractSessionCookie(req.headers.cookie);
    const session = await verifyAuthSession(token);
    if (!session) return { authenticated: false };
    return { authenticated: true, user: session };
  });

  fastify.post('/api/auth/passkey/login/options', {
    config: {
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
  }, async (req) => {
    const { username } = req.body || {};
    return getPasskeyLoginOptions(req, username ? String(username) : undefined);
  });

  fastify.post('/api/auth/passkey/login/verify', {
    config: {
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
  }, async (req, reply) => {
    const { context, ...credential } = req.body || {};
    const user = await verifyPasskeyLogin(req, credential);
    try {
      return await completeLogin(reply, user, context);
    } catch (e) {
      throw fastify.httpErrors.forbidden(e.message);
    }
  });

  fastify.post('/api/auth/passkey/register/options', async (req) => {
    requireSession(req);
    return getPasskeyRegistrationOptions(req, req.authUser);
  });

  fastify.post('/api/auth/passkey/register/verify', async (req) => {
    requireSession(req);
    const { credential, device_name } = req.body || {};
    if (!credential) throw fastify.httpErrors.badRequest('credential required');
    await verifyPasskeyRegistration(req, req.authUser, credential, device_name);
    return { ok: true };
  });

  fastify.get('/api/auth/passkeys', async (req) => {
    const user = requireSession(req);
    return listUserPasskeys(user.user_id);
  });

  fastify.get('/api/auth/users', async (req) => {
    requireAdmin(req);
    return listUsers();
  });

  fastify.post('/api/auth/users', async (req) => {
    requireAdmin(req);
    const { username, password, display_name, role, notes } = req.body || {};
    const user = await createUser({ username, password, display_name, role, notes });
    return user;
  });

  fastify.patch('/api/auth/users/:id', async (req) => {
    requireAdmin(req);
    const { password, notes } = req.body || {};
    if (password != null && password !== '') {
      await updateUserPassword(req.params.id, String(password));
    }
    if (notes !== undefined) {
      await updateUserNotes(req.params.id, notes);
    }
    if ((password == null || password === '') && notes === undefined) {
      throw fastify.httpErrors.badRequest('请提供 password 或 notes');
    }
    const user = await getUserPublicById(req.params.id);
    if (!user) throw fastify.httpErrors.notFound('用户不存在');
    return user;
  });

  fastify.delete('/api/auth/users/:id', async (req) => {
    const admin = requireAdmin(req);
    if (admin.user_id === req.params.id) {
      throw fastify.httpErrors.badRequest('不能禁用当前登录账号');
    }
    await deactivateUser(req.params.id);
    return { ok: true };
  });

  fastify.addHook('onReady', async () => {
    if (isAuthConfigured()) {
      await bootstrapAdminIfEmpty();
    }
  });
}
