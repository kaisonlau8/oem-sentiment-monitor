/**
 * 评论入库时自动生成阅后即焚短链（shared 层，可在 upsert 事务内调用）
 */

import { randomBytes } from 'node:crypto';
import { PROFILE_URL_SQL } from './profile-url.mjs';

function generateCode() {
  return randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10);
}

async function one(db, sql, params) {
  const res = await db.query(sql, params);
  return res.rows[0] ?? null;
}

async function oneOrNull(db, sql, params) {
  return one(db, sql, params);
}

async function getCommentProfile(db, commentId) {
  return oneOrNull(
    db,
    `select c.id, c.platform, c.author_account_id,
            (${PROFILE_URL_SQL}) as profile_url
     from comments c
     left join accounts a on a.id = c.author_account_id
     where c.id = $1`,
    [commentId],
  );
}

/**
 * 为单条评论确保存在短链；无主页 URL 时静默跳过。
 * @returns {Promise<{ created: boolean, link?: object, skipped?: string }>}
 */
export async function ensureShortLinkForComment(db, commentId, createdBy = 'auto') {
  if (!commentId) return { created: false, skipped: 'no_comment_id' };

  const existing = await oneOrNull(
    db,
    `select * from profile_short_links where comment_id = $1`,
    [commentId],
  );

  const profile = await getCommentProfile(db, commentId);
  if (!profile?.profile_url) {
    return { created: false, skipped: 'no_profile_url' };
  }

  if (existing) {
    if (existing.target_url !== profile.profile_url) {
      const updated = await one(
        db,
        `update profile_short_links
         set target_url = $1, account_id = $2, platform = $3
         where id = $4 returning *`,
        [profile.profile_url, profile.author_account_id, profile.platform, existing.id],
      );
      return { created: false, link: updated, updated: true };
    }
    return { created: false, link: existing };
  }

  for (let i = 0; i < 5; i++) {
    const code = generateCode();
    try {
      const link = await one(
        db,
        `insert into profile_short_links (code, target_url, comment_id, account_id, platform, created_by)
         values ($1, $2, $3, $4, $5, $6) returning *`,
        [code, profile.profile_url, commentId, profile.author_account_id, profile.platform, createdBy],
      );
      return { created: true, link };
    } catch (e) {
      if (e.code === '23505') {
        if (String(e.constraint || '').includes('comment')) {
          const again = await oneOrNull(db, `select * from profile_short_links where comment_id = $1`, [commentId]);
          if (again) return { created: false, link: again };
        }
        continue;
      }
      throw e;
    }
  }
  return { created: false, skipped: 'code_collision' };
}

/** 账号主页信息补全后，为该账号下尚无短链的评论批量生成 */
export async function ensureShortLinksForAccount(db, accountId, createdBy = 'auto') {
  if (!accountId) return { ensured: 0 };
  const comments = await db.query(
    `select c.id
     from comments c
     left join profile_short_links psl on psl.comment_id = c.id
     where c.author_account_id = $1 and psl.id is null`,
    [accountId],
  );
  let ensured = 0;
  for (const row of comments.rows) {
    const r = await ensureShortLinkForComment(db, row.id, createdBy);
    if (r.link) ensured += 1;
  }
  return { ensured };
}
