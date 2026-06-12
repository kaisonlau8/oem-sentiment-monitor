/**
 * 本地用户账号（用户名 + 密码）
 */

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { one, oneOrNull, query } from '../db/pool.mjs';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  if (!stored || !password) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  const actual = scryptSync(password, salt, expected.length, SCRYPT_PARAMS);
  return timingSafeEqual(actual, expected);
}

export function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name || row.username,
    role: row.role,
    is_active: row.is_active,
    has_password: Boolean(row.password_hash),
    created_at: row.created_at,
  };
}

export async function countUsers() {
  const row = await one(`select count(*)::int as n from app_users`);
  return row.n;
}

export async function findUserByUsername(username) {
  return oneOrNull(
    `select * from app_users where lower(username) = lower($1) and is_active = true`,
    [username.trim()],
  );
}

export async function findUserById(id) {
  return oneOrNull(`select * from app_users where id = $1 and is_active = true`, [id]);
}

export async function listUsers() {
  const rows = await query(
    `select id, username, display_name, role, is_active, password_hash, created_at
     from app_users order by created_at asc`,
  );
  return rows.map(toPublicUser);
}

export async function authenticateUser(username, password) {
  const user = await findUserByUsername(username);
  if (!user?.password_hash) return null;
  if (!verifyPassword(password, user.password_hash)) return null;
  return user;
}

export async function createUser({ username, password, display_name, role = 'user' }) {
  const name = String(username || '').trim();
  if (!name) throw new Error('用户名不能为空');
  if (!password || String(password).length < 8) {
    throw new Error('密码至少 8 位');
  }
  const existing = await findUserByUsername(name);
  if (existing) throw new Error('用户名已存在');
  const row = await one(
    `insert into app_users (username, display_name, password_hash, role)
     values ($1, $2, $3, $4)
     returning id, username, display_name, role, is_active, password_hash, created_at`,
    [name, display_name?.trim() || name, hashPassword(String(password)), role === 'admin' ? 'admin' : 'user'],
  );
  return toPublicUser(row);
}

export async function deactivateUser(id) {
  const row = await oneOrNull(
    `update app_users set is_active = false, updated_at = now()
     where id = $1 returning id`,
    [id],
  );
  if (!row) throw new Error('用户不存在');
}

export async function bootstrapAdminIfEmpty() {
  const n = await countUsers();
  if (n > 0) return null;
  const username = process.env.AUTH_BOOTSTRAP_USERNAME?.trim();
  const password = process.env.AUTH_BOOTSTRAP_PASSWORD;
  if (!username || !password) {
    console.warn('[auth] 无用户且未设置 AUTH_BOOTSTRAP_USERNAME/PASSWORD，请通过环境变量创建首个管理员');
    return null;
  }
  const name = String(username).trim();
  const row = await one(
    `insert into app_users (username, display_name, password_hash, role)
     values ($1, $2, $3, 'admin')
     returning id, username, display_name, role, is_active, password_hash, created_at`,
    [name, name, hashPassword(String(password))],
  );
  const user = toPublicUser(row);
  console.info(`[auth] 已创建首个管理员账号: ${user.username}`);
  return user;
}
