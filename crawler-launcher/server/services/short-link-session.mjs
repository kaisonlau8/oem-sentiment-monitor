/**
 * 短链域飞书登录 Session（JWT Cookie，与 Cloudflare Access 控制台鉴权分离）
 */

import { SignJWT, jwtVerify } from 'jose';
import { getShortlinkConfig } from './settings-store.mjs';

const COOKIE_NAME = 'lh_sl_session';
const DEFAULT_TTL_SEC = 7 * 24 * 3600;

function sessionSecret(config) {
  const secret = config.session_secret || config.feishu_app_secret;
  if (!secret) throw new Error('短链 Session 密钥未配置（请配置飞书 App Secret）');
  return new TextEncoder().encode(secret);
}

export function getSessionCookieName() {
  return COOKIE_NAME;
}

export async function signShortlinkSession(payload) {
  const config = await getShortlinkConfig();
  const secret = sessionSecret(config);
  return new SignJWT({
    open_id: payload.open_id,
    email: payload.email || null,
    name: payload.name || null,
    is_admin: Boolean(payload.is_admin),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${DEFAULT_TTL_SEC}s`)
    .sign(secret);
}

export async function verifyShortlinkSession(token) {
  if (!token) return null;
  try {
    const config = await getShortlinkConfig();
    const secret = sessionSecret(config);
    const { payload } = await jwtVerify(token, secret);
    return {
      open_id: payload.open_id,
      email: payload.email || null,
      name: payload.name || null,
      is_admin: Boolean(payload.is_admin),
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
  reply.setCookie(COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: DEFAULT_TTL_SEC,
    secure: process.env.SHORTLINK_COOKIE_SECURE === 'true',
  });
}

export function clearSessionCookie(reply) {
  reply.clearCookie(COOKIE_NAME, { path: '/' });
}
