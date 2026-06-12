/**
 * 系统设置持久化（PostgreSQL key-value）
 */

import { query, oneOrNull } from '../db/pool.mjs';

export async function getSetting(key) {
  const row = await oneOrNull(`select value from system_settings where key = $1`, [key]);
  return row?.value ?? null;
}

export async function setSetting(key, value) {
  await query(
    `insert into system_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

export async function getFeishuConfig() {
  return (await getSetting('feishu')) ?? {};
}

export async function saveFeishuConfig(partial) {
  const current = await getFeishuConfig();
  const next = { ...current, ...partial };
  if (next.bitable_url && !next.app_token) {
    const { parseBitableUrl } = await import('../../shared/feishu-bitable.mjs');
    next.app_token = parseBitableUrl(next.bitable_url);
  }
  await setSetting('feishu', next);
  return next;
}

export async function getShortlinkConfig() {
  return (await getSetting('shortlink')) ?? {};
}

export async function saveShortlinkConfig(partial) {
  const { normalizeShortlinkDomain } = await import('./short-link.mjs');
  const current = await getShortlinkConfig();
  const next = { ...current, ...partial };
  if (next.domain !== undefined) {
    next.domain = normalizeShortlinkDomain(next.domain);
  }
  if (next.protocol !== undefined) {
    next.protocol = String(next.protocol).trim().replace(/:$/, '') || 'https';
  }
  if (Array.isArray(next.admin_emails)) {
    next.admin_emails = next.admin_emails.map((e) => String(e).trim()).filter(Boolean);
  }
  await setSetting('shortlink', next);
  return next;
}
