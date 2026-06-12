/**
 * 应用 Session（JWT Cookie）— 控制台与短链域统一鉴权
 */

import { SignJWT, jwtVerify } from 'jose';

const COOKIE_NAME = 'lh_session';
const DEFAULT_TTL_SEC = 7 * 24 * 3600;

function sessionSecret() {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) throw new Error('AUTH_SECRET 未配置');
  return new TextEncoder().encode(secret);
}

export function isAuthConfigured() {
  return Boolean(process.env.AUTH_SECRET?.trim());
}

export function getSessionCookieName() {
  return COOKIE_NAME;
}

export async function signAuthSession(user) {
  const secret = sessionSecret();
  return new SignJWT({
    sub: user.id,
    username: user.username,
    display_name: user.display_name || user.username,
    role: user.role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${DEFAULT_TTL_SEC}s`)
    .sign(secret);
}

export async function verifyAuthSession(token) {
  if (!token || !isAuthConfigured()) return null;
  try {
    const secret = sessionSecret();
    const { payload } = await jwtVerify(token, secret);
    if (!payload.sub || !payload.username) return null;
    return {
      user_id: String(payload.sub),
      username: String(payload.username),
      display_name: payload.display_name ? String(payload.display_name) : String(payload.username),
      role: payload.role === 'admin' ? 'admin' : 'user',
      is_admin: payload.role === 'admin',
    };
  } catch {
    return null;
  }
}

export function extractSessionCookie(cookieHeader) {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE_NAME) return decodeURIComponent(v.join('='));
  }
  return '';
}

export function setSessionCookie(reply, token) {
  const secure = process.env.AUTH_COOKIE_SECURE === 'true';
  reply.setCookie(COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: DEFAULT_TTL_SEC,
  });
}

export function clearSessionCookie(reply) {
  const secure = process.env.AUTH_COOKIE_SECURE === 'true';
  reply.clearCookie(COOKIE_NAME, { path: '/', secure });
}
