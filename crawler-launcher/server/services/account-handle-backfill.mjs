/**
 * 补全抖音账号 handle（抖音号 / unique_id）及 profile 列
 */

import { query, one, oneOrNull } from '../db/pool.mjs';
import pool from '../db/pool.mjs';
import { ensureShortLinksForAccount } from '../../shared/short-link-auto.mjs';
import TikHubClient, { getSharedRateLimiter } from '../../shared/tikhub-api.mjs';
import { normalizeDouyinAccount, normalizeXhsAccount } from '../../shared/normalizers.mjs';
import { jsonb, s } from '../../shared/utils.mjs';

function createTikHubClient() {
  const token = process.env.TIKHUB_API_TOKEN || '';
  if (!token) return null;
  return new TikHubClient(token, {
    limiter: getSharedRateLimiter(parseInt(process.env.TIKHUB_RPM ?? '30', 10)),
  });
}

/** TikHub 无 unique_id 时：昵称「用户123」→ 123；否则短 uid */
export function fallbackDouyinHandle(user, storedNickname) {
  const fromProfile = s(user?.unique_id || user?.short_id || user?.display_id);
  if (fromProfile) return fromProfile;
  const nick = String(storedNickname || user?.nickname || '');
  const nickMatch = nick.match(/^用户(\d{5,})$/);
  if (nickMatch) return nickMatch[1];
  const uid = s(user?.uid);
  if (uid && uid.length <= 20) return uid;
  return null;
}

async function afterAccountProfileUpdated(accountId) {
  try {
    await ensureShortLinksForAccount(pool, accountId);
  } catch {
    // 短链补全失败不阻断账号更新
  }
}

async function applyDouyinProfileColumns(accountId, account, rawUser) {
  await one(
    `update accounts
     set handle = coalesce(nullif(trim($1), ''), nullif(trim(handle), '')),
         nickname = coalesce(nullif(trim($2), ''), nickname),
         avatar_url = coalesce($3, avatar_url),
         bio = coalesce($4, bio),
         city = coalesce($5, city),
         province = coalesce($6, province),
         ip_location = coalesce($7, ip_location),
         verified = coalesce($8, verified),
         verification_text = coalesce($9, verification_text),
         follower_count = coalesce($10, follower_count),
         following_count = coalesce($11, following_count),
         content_count = coalesce($12, content_count),
         total_liked_count = coalesce($13, total_liked_count),
         profile_url = coalesce($14, profile_url),
         raw_profile = coalesce(raw_profile, '{}'::jsonb) || coalesce($15::jsonb, '{}'::jsonb) || '{\"_tikhub_profile_enriched\":\"true\"}'::jsonb,
         last_seen_at = now()
     where id = $16
     returning id`,
    [
      account?.handle,
      account?.nickname,
      account?.avatarUrl,
      account?.bio,
      account?.city,
      account?.province,
      account?.ipLocation,
      account?.verified,
      account?.verificationText,
      account?.followerCount,
      account?.followingCount,
      account?.contentCount,
      account?.totalLikedCount,
      account?.profileUrl,
      jsonb(rawUser || account?.rawProfile || {}),
      accountId,
    ],
  );
  await afterAccountProfileUpdated(accountId);
}

export async function backfillDouyinHandlesFromComments() {
  const rows = await query(`
    update accounts a
    set
      handle = coalesce(nullif(trim(a.handle), ''), src.handle),
      raw_profile = coalesce(a.raw_profile, '{}'::jsonb) || coalesce(src.raw_profile, '{}'::jsonb),
      last_seen_at = now()
    from (
      select distinct on (c.author_account_id)
        c.author_account_id,
        coalesce(
          nullif(trim(c.raw_latest->'user'->>'unique_id'), ''),
          nullif(trim(c.raw_latest->>'user_unique_id'), ''),
          nullif(trim(c.raw_latest->'user'->>'short_id'), ''),
          nullif(trim(c.raw_latest->>'user_short_id'), '')
        ) as handle,
        coalesce(c.raw_latest->'user', '{}'::jsonb) as raw_profile
      from comments c
      where c.platform = 'douyin'
        and c.author_account_id is not null
        and (
          nullif(trim(c.raw_latest->'user'->>'unique_id'), '') is not null
          or nullif(trim(c.raw_latest->>'user_unique_id'), '') is not null
          or nullif(trim(c.raw_latest->'user'->>'short_id'), '') is not null
          or nullif(trim(c.raw_latest->>'user_short_id'), '') is not null
        )
      order by c.author_account_id, c.last_seen_at desc
    ) src
    where a.id = src.author_account_id
      and a.platform = 'douyin'
      and (a.handle is null or trim(a.handle) = '')
      and src.handle is not null
    returning a.id
  `);
  return rows.length;
}

/** 对仍缺 handle 的账号调 TikHub 用户主页补全（按 RPM 限速） */
export async function backfillDouyinHandlesFromTikhub({ limit = 50 } = {}) {
  const tikhub = createTikHubClient();
  if (!tikhub) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }

  const candidates = await query(`
    select id, platform_account_id, nickname
    from accounts
    where platform = 'douyin'
      and (handle is null or trim(handle) = '')
      and platform_account_id is not null
    order by last_seen_at desc
    limit $1
  `, [limit]);

  let updated = 0;
  let failed = 0;

  for (const row of candidates) {
    try {
      const resp = await tikhub.request('douyin_user_profile', { sec_user_id: row.platform_account_id });
      const user = resp.body?.data?.user;
      if (!user) {
        failed += 1;
        continue;
      }
      const account = normalizeDouyinAccount(user);
      const handle = account?.handle || fallbackDouyinHandle(user, row.nickname);
      if (!handle) {
        failed += 1;
        continue;
      }
      await applyDouyinProfileColumns(row.id, { ...account, handle }, user);
      updated += 1;
    } catch {
      failed += 1;
    }
  }

  return { updated, failed, attempted: candidates.length, skipped: false };
}

/** 按需调 TikHub 用户主页补全 avatar/粉丝/认证/IP 等列 */
export async function enrichDouyinProfilesFromTikhub({ limit = 50 } = {}) {
  const tikhub = createTikHubClient();
  if (!tikhub) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }

  const candidates = await query(`
    select id, platform_account_id, nickname
    from accounts
    where platform = 'douyin'
      and platform_account_id is not null
      and coalesce(raw_profile->>'_tikhub_profile_enriched', '') != 'true'
      and (
        avatar_url is null
        or follower_count is null
        or ip_location is null
      )
    order by last_seen_at desc
    limit $1
  `, [limit]);

  let updated = 0;
  let failed = 0;

  for (const row of candidates) {
    try {
      const resp = await tikhub.request('douyin_user_profile', { sec_user_id: row.platform_account_id });
      const user = resp.body?.data?.user;
      if (!user) {
        failed += 1;
        continue;
      }
      const account = normalizeDouyinAccount(user);
      const handle = account?.handle || fallbackDouyinHandle(user, row.nickname);
      if (!account?.bio) account.bio = '';
      await applyDouyinProfileColumns(row.id, { ...account, handle }, user);
      updated += 1;
    } catch {
      failed += 1;
    }
  }

  return { updated, failed, attempted: candidates.length, skipped: false };
}

async function applyXhsProfileColumns(accountId, account, rawUser) {
  const profileUserId = /^[0-9a-f]{24}$/i.test(s(account?.platformAccountId))
    ? s(account.platformAccountId)
    : null;
  await one(
    `update accounts
     set handle = coalesce(nullif(trim($1), ''), nullif(trim(handle), '')),
         nickname = coalesce(nullif(trim($2), ''), nickname),
         avatar_url = coalesce($3, avatar_url),
         bio = coalesce($4, bio),
         city = coalesce($5, city),
         ip_location = coalesce($6, ip_location),
         verified = coalesce($7, verified),
         verification_text = coalesce($8, verification_text),
         follower_count = coalesce($9, follower_count),
         following_count = coalesce($10, following_count),
         content_count = coalesce($11, content_count),
         total_liked_count = coalesce($12, total_liked_count),
         profile_url = coalesce($13, profile_url),
         alternate_platform_id = coalesce($14, alternate_platform_id),
         raw_profile = coalesce(raw_profile, '{}'::jsonb) || coalesce($15::jsonb, '{}'::jsonb) || '{\"_tikhub_profile_enriched\":\"true\"}'::jsonb,
         last_seen_at = now()
     where id = $16
     returning id`,
    [
      account?.handle,
      account?.nickname,
      account?.avatarUrl,
      account?.bio ?? '',
      account?.city,
      account?.ipLocation,
      account?.verified,
      account?.verificationText,
      account?.followerCount,
      account?.followingCount,
      account?.contentCount,
      account?.totalLikedCount,
      account?.profileUrl,
      profileUserId,
      jsonb(rawUser || account?.rawProfile || {}),
      accountId,
    ],
  );
  await afterAccountProfileUpdated(accountId);
}

/** 竞品监控评论者：评论 API 的 user 无粉丝/IP，需调用户主页补全 */
export async function enrichDouyinProfilesForSecUids(secUids, { tikhub, maxEnrich = 50 } = {}) {
  const client = tikhub || createTikHubClient();
  if (!client) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }

  const unique = [...new Set((secUids || []).map(s).filter(Boolean))];
  const toEnrich = unique.slice(0, maxEnrich);
  const skippedCount = unique.length - toEnrich.length;
  let updated = 0;
  let failed = 0;

  for (const secUid of toEnrich) {
    const row = await oneOrNull(
      `select id, nickname, raw_profile->>'_tikhub_profile_enriched' as enriched
       from accounts where platform = 'douyin' and platform_account_id = $1`,
      [secUid],
    );
    if (!row) {
      failed += 1;
      continue;
    }
    if (row.enriched === 'true') {
      continue;
    }
    try {
      const resp = await client.request('douyin_user_profile', { sec_user_id: secUid });
      const user = resp.body?.data?.user;
      if (!user) {
        failed += 1;
        continue;
      }
      const account = normalizeDouyinAccount(user);
      const handle = account?.handle || fallbackDouyinHandle(user, row.nickname);
      if (!account?.bio) account.bio = '';
      await applyDouyinProfileColumns(row.id, { ...account, handle }, user);
      updated += 1;
    } catch {
      failed += 1;
    }
  }

  return { updated, failed, attempted: toEnrich.length, skipped: skippedCount > 0, skippedCount, totalSecUids: unique.length };
}

async function markXhsProfileEnrichFailed(accountId) {
  await query(
    `update accounts
     set raw_profile = coalesce(raw_profile, '{}'::jsonb) || '{"_tikhub_profile_enrich_failed":"true"}'::jsonb
     where id = $1`,
    [accountId],
  );
}

function isTikhubQuotaError(body) {
  const code = body?.detail?.code ?? body?.code;
  return code === 402 || code === 401;
}

/** 单账号：评论 userid 常不可直开主页，优先 user_info；失败则用 red_id 搜索解析 */
async function enrichXhsAccountRow(client, row) {
  let userId = row.platform_account_id;
  let resp;
  try {
    resp = await client.request('xhs_user_info', { user_id: userId });
  } catch {
    if (!row.handle) {
      await markXhsProfileEnrichFailed(row.id);
      return { ok: false, reason: 'no_handle' };
    }
    const resolved = await client.resolveXhsUserId(row.handle);
    userId = resolved.user_id;
    resp = await client.request('xhs_user_info', { user_id: userId });
  }
  if (isTikhubQuotaError(resp.body)) {
    return {
      ok: false,
      quota: true,
      message: resp.body?.detail?.message_zh || resp.body?.detail?.message,
    };
  }
  const user = resp.body?.data?.data;
  if (!user) {
    await markXhsProfileEnrichFailed(row.id);
    return { ok: false, reason: 'empty_user' };
  }
  const account = normalizeXhsAccount(user);
  if (!account?.bio) account.bio = '';
  await applyXhsProfileColumns(row.id, account, user);
  return { ok: true };
}

/** 将某关键词下评论的短链 target_url 与账号 profile_url 对齐（修复错误 userid 拼链） */
export async function repairShortLinksForKeyword(keyword, { limit = 500 } = {}) {
  const { rows } = await pool.query(
    `select distinct a.id
     from accounts a
     join comments c on c.author_account_id = a.id
     join contents ct on ct.id = c.content_id
     where ct.source_keyword = $1 and a.platform = 'xiaohongshu'
     limit $2`,
    [keyword, limit],
  );
  let ensured = 0;
  let updated = 0;
  for (const row of rows) {
    const r = await ensureShortLinksForAccount(pool, row.id, 'repair');
    ensured += r.ensured ?? 0;
    updated += r.updated ?? 0;
  }
  return { keyword, accounts: rows.length, ensured, updated };
}

/** 小红书评论者 profile 补全（评论 user 通常无粉丝/IP） */
export async function enrichXhsProfilesForUserIds(userIds, { tikhub, maxEnrich = 50 } = {}) {
  const client = tikhub || createTikHubClient();
  if (!client) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }

  const unique = [...new Set((userIds || []).map(s).filter(Boolean))];
  const toEnrich = unique.slice(0, maxEnrich);
  const skippedCount = unique.length - toEnrich.length;
  let updated = 0;
  let failed = 0;

  for (const userId of toEnrich) {
    const row = await oneOrNull(
      `select id, platform_account_id, handle, raw_profile->>'_tikhub_profile_enriched' as enriched
       from accounts where platform = 'xiaohongshu' and platform_account_id = $1`,
      [userId],
    );
    if (!row) {
      failed += 1;
      continue;
    }
    if (row.enriched === 'true' && row.handle) {
      continue;
    }
    try {
      const result = await enrichXhsAccountRow(client, row);
      if (result.quota) {
        return {
          updated,
          failed,
          attempted: toEnrich.length,
          skipped: true,
          reason: 'tikhub_quota_exhausted',
          message: result.message,
        };
      }
      if (result.ok) updated += 1;
      else failed += 1;
    } catch {
      failed += 1;
      await markXhsProfileEnrichFailed(row.id);
    }
  }

  return { updated, failed, attempted: toEnrich.length, skipped: skippedCount > 0, skippedCount, totalUserIds: unique.length };
}

/** 关键词搜索任务：为本次入库的评论者解析可打开的小红书主页（share_link） */
export async function enrichXhsProfilesForKeyword(keyword, { tikhub, limit = 300 } = {}) {
  const client = tikhub || createTikHubClient();
  if (!client) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }
  const candidates = await query(
    `select distinct a.id, a.platform_account_id, a.handle
     from accounts a
     join comments c on c.author_account_id = a.id
     join contents ct on ct.id = c.content_id
     where ct.source_keyword = $1
       and a.platform = 'xiaohongshu'
       and a.platform_account_id is not null
       and coalesce(a.raw_profile->>'_tikhub_profile_enrich_failed', '') <> 'true'
     order by a.id
     limit $2`,
    [keyword, limit],
  );
  let updated = 0;
  let failed = 0;
  for (const row of candidates) {
    try {
      const result = await enrichXhsAccountRow(client, row);
      if (result.quota) {
        return {
          updated,
          failed,
          attempted: candidates.length,
          skipped: true,
          reason: 'tikhub_quota_exhausted',
          message: result.message,
        };
      }
      if (result.ok) updated += 1;
      else failed += 1;
    } catch {
      failed += 1;
      await markXhsProfileEnrichFailed(row.id);
    }
  }
  return { updated, failed, attempted: candidates.length, keyword };
}

/** 为缺/错 profile_url 的小红书账号调 TikHub，写入 share_link 中的 canonical user_id */
export async function backfillXhsProfileLinks({ limit = 100 } = {}) {
  const client = createTikHubClient();
  if (!client) {
    return { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'TIKHUB_API_TOKEN not configured' };
  }

  const candidates = await query(`
    select id, platform_account_id, handle
    from accounts
    where platform = 'xiaohongshu'
      and platform_account_id is not null
      and coalesce(raw_profile->>'_tikhub_profile_enrich_failed', '') <> 'true'
      and (
        profile_url is null or trim(profile_url) = ''
        or (
          length(platform_account_id) <> 24
          and profile_url = 'https://www.xiaohongshu.com/user/profile/' || platform_account_id
        )
      )
    order by last_seen_at desc
    limit $1
  `, [limit]);

  let updated = 0;
  let failed = 0;

  for (const row of candidates) {
    try {
      const result = await enrichXhsAccountRow(client, row);
      if (result.quota) {
        return {
          updated,
          failed,
          attempted: candidates.length,
          skipped: true,
          reason: 'tikhub_quota_exhausted',
          message: result.message,
        };
      }
      if (result.ok) updated += 1;
      else failed += 1;
    } catch {
      failed += 1;
      await markXhsProfileEnrichFailed(row.id);
    }
  }

  return { updated, failed, attempted: candidates.length };
}

export async function backfillDouyinHandlesFromNicknameFallback() {
  const rows = await query(`
    update accounts a
    set handle = src.handle,
        last_seen_at = now()
    from (
      select id,
        (regexp_match(nickname, '^用户(\\d{5,})$'))[1] as handle
      from accounts
      where platform = 'douyin'
        and (handle is null or trim(handle) = '')
        and nickname ~ '^用户\\d{5,}$'
    ) src
    where a.id = src.id and src.handle is not null
    returning a.id
  `);
  return rows.length;
}

export async function backfillDouyinHandles({ tikhubLimit = 50 } = {}) {
  const fromComments = await backfillDouyinHandlesFromComments();
  const fromTikhub = tikhubLimit > 0
    ? await backfillDouyinHandlesFromTikhub({ limit: tikhubLimit })
    : { updated: 0, failed: 0, attempted: 0, skipped: true, reason: 'tikhub_limit=0' };
  const fromNickname = await backfillDouyinHandlesFromNicknameFallback();
  const remaining = await oneOrNull(`
    select count(*)::int as total
    from accounts
    where platform = 'douyin' and (handle is null or trim(handle) = '')
  `);
  return {
    ok: true,
    from_comments: fromComments,
    from_tikhub: fromTikhub,
    from_nickname_fallback: fromNickname,
    remaining_without_handle: remaining?.total ?? 0,
  };
}
