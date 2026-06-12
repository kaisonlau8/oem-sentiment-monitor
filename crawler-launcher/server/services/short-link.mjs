/**
 * 阅后即焚短链：生成、解析、一次性查看记录
 */

import { one, oneOrNull, query } from '../db/pool.mjs';
import pool from '../db/pool.mjs';
import { ensureShortLinkForComment, ensureShortLinksForAccount } from '../../shared/short-link-auto.mjs';
import { getShortlinkConfig } from './settings-store.mjs';

/** 去掉协议、路径与尾部斜杠，避免生成 https://host//p/xxx */
export function normalizeShortlinkDomain(domain) {
  let d = String(domain || 'link.example.com').trim();
  d = d.replace(/^https?:\/\//i, '');
  d = d.replace(/\/.*$/, '');
  d = d.replace(/\/+$/, '');
  return d || 'link.example.com';
}

export function buildShortlinkUrl(config, code) {
  const protocol = (config.protocol || 'https').replace(/:$/, '');
  const domain = normalizeShortlinkDomain(config.domain);
  return `${protocol}://${domain}/p/${code}`;
}

export async function createOrGetShortLinkForComment(commentId, createdBy) {
  const result = await ensureShortLinkForComment(pool, commentId, createdBy || 'manual');
  if (!result.link) {
    if (result.skipped === 'no_profile_url') {
      throw new Error('该评论暂无个人主页链接，无法生成短链');
    }
    throw new Error('短链生成失败，请重试');
  }
  return result.link;
}

/** 启动时或运维：为历史评论补生成短链 */
export async function backfillMissingShortLinks({ limit = 2000 } = {}) {
  const rows = await query(
    `select c.id
     from comments c
     left join profile_short_links psl on psl.comment_id = c.id
     where psl.id is null
     order by c.first_seen_at desc nulls last
     limit $1`,
    [limit],
  );
  let created = 0;
  let skipped = 0;
  for (const row of rows) {
    const r = await ensureShortLinkForComment(pool, row.id, 'backfill');
    if (r.created) created += 1;
    else if (!r.link) skipped += 1;
  }
  return { scanned: rows.length, created, skipped };
}

export { ensureShortLinksForAccount };

export async function getShortLinkByCode(code) {
  return oneOrNull(`select * from profile_short_links where code = $1`, [code]);
}

export async function hasUserViewedLink(linkId, viewerKey) {
  const row = await oneOrNull(
    `select 1 from profile_short_link_views where link_id = $1 and viewer_key = $2`,
    [linkId, viewerKey],
  );
  return Boolean(row);
}

export async function recordLinkView(link, session) {
  const viewerKey = session.user_id || session.username;
  if (!viewerKey) throw new Error('无效的用户身份');

  const inserted = await oneOrNull(
    `insert into profile_short_link_views (link_id, viewer_key, viewer_email)
     values ($1, $2, $3)
     on conflict (link_id, viewer_key) do nothing
     returning link_id`,
    [link.id, viewerKey, session.username || null],
  );
  return Boolean(inserted);
}

export async function resolveShortLinkForSession(code, session) {
  const link = await getShortLinkByCode(code);
  if (!link) return { status: 'not_found' };

  if (session.is_admin) {
    return { status: 'redirect', url: link.target_url };
  }

  const viewerKey = session.user_id || session.username;

  const viewed = await hasUserViewedLink(link.id, viewerKey);
  if (viewed) {
    return { status: 'burned' };
  }

  const ok = await recordLinkView(link, session);
  if (!ok) {
    return { status: 'burned' };
  }

  return { status: 'redirect', url: link.target_url };
}

export async function listShortLinksByCommentIds(commentIds) {
  if (!commentIds?.length) return [];
  return query(
    `select * from profile_short_links where comment_id = any($1::uuid[])`,
    [commentIds],
  );
}
