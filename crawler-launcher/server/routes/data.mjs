/**
 * 数据查询路由
 */

import { query, one, oneOrNull } from '../db/pool.mjs';
import { jsonb, toTs, platformFilterSql, resolveLeadCity, formatIpLocation } from '../../shared/utils.mjs';
import { PROFILE_URL_SQL, XHS_CANONICAL_USER_ID_REGEX } from '../../shared/profile-url.mjs';
import { buildShortlinkUrl } from '../services/short-link.mjs';
import { getShortlinkConfig } from '../services/settings-store.mjs';
import {
  backfillDouyinHandles,
  backfillXhsProfileLinks,
  enrichXhsProfilesForKeyword,
  repairShortLinksForKeyword,
} from '../services/account-handle-backfill.mjs';
import { runAllDataRepairs } from '../services/data-repair.mjs';

const COMMENT_SOURCE_GROUPS_LATERAL = `
  left join lateral (
    select
      (select coalesce(json_agg(json_build_object(
         'id', t.group_id,
         'name', t.group_name,
         'created_by', t.created_by
       ) order by t.group_id), '[]'::json)
       from (
         select distinct comp.group_id, comp.group_name, comp.created_by
         from comment_crawl_sources ccs
         join competitors comp on comp.group_id = ccs.group_id
         where ccs.comment_id = c.id
           and ccs.source_type = 'competitor_group'
           and nullif(trim(comp.group_id), '') is not null
       ) t) as competitor_groups,
      (select coalesce(json_agg(json_build_object(
         'id', t.group_id,
         'name', t.group_name,
         'created_by', t.created_by
       ) order by t.group_id), '[]'::json)
       from (
         select distinct k.group_id, k.group_name, k.created_by
         from contents ct2
         join keywords k on k.keyword = ct2.source_keyword
           and (k.platform is null or k.platform = ct2.platform)
         where ct2.id = c.content_id
           and nullif(trim(k.group_id), '') is not null
         union
         select distinct k.group_id, k.group_name, k.created_by
         from comment_crawl_sources ccs
         join keywords k on k.group_id = ccs.group_id
         where ccs.comment_id = c.id
           and ccs.source_type = 'keyword_group'
           and nullif(trim(k.group_id), '') is not null
       ) t) as keyword_groups
  ) src on true`;

function buildCommentsListFilters(query) {
  const { platform, content_id, since, first_seen_since, has_lead, keyword } = query;
  const conditions = [];
  const values = [];
  let idx = 1;
  let needsAccountContentJoin = false;

  if (platform) { idx = applyPlatformFilter(conditions, values, idx, platform, 'c.platform'); }
  if (content_id) { conditions.push(`c.content_id = $${idx++}`); values.push(content_id); }
  if (since) { conditions.push(`c.published_at >= $${idx++}`); values.push(toTs(since)); }
  if (first_seen_since) { conditions.push(`c.first_seen_at >= $${idx++}`); values.push(toTs(first_seen_since)); }
  if (keyword) {
    needsAccountContentJoin = true;
    conditions.push(`(
      c.body ilike $${idx}
      or a.nickname ilike $${idx + 1}
      or ct.title ilike $${idx + 2}
    )`);
    values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    idx += 3;
  }
  if (has_lead === 'false') {
    conditions.push(`not exists (select 1 from leads l where l.source_comment_id = c.id)`);
  }
  if (has_lead === 'true') {
    conditions.push(`exists (select 1 from leads l where l.source_comment_id = c.id)`);
  }

  const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
  const fromClause = needsAccountContentJoin
    ? `from comments c
       left join accounts a on a.id = c.author_account_id
       left join contents ct on ct.id = c.content_id`
    : 'from comments c';

  return { where, values, fromClause, needsAccountContentJoin, nextIdx: idx };
}

function applyPlatformFilter(conditions, values, idx, platform, column = 'platform') {
  if (!platform) return idx;
  const filter = platformFilterSql(column, platform, idx);
  conditions.push(filter.sql);
  values.push(...filter.values);
  return filter.nextIdx;
}

function enrichLeadRow(row) {
  const raw = typeof row.raw === 'object' && row.raw ? row.raw : {};
  const scoreResult = raw.score_result && typeof raw.score_result === 'object' ? raw.score_result : {};
  const rawNick = typeof raw.commenter_nickname === 'string' ? raw.commenter_nickname.trim() : '';
  const accountNick = typeof row.commenter_account_nickname === 'string' ? row.commenter_account_nickname.trim() : '';
  const commenter_nickname = rawNick || accountNick || null;
  const {
    commenter_account_nickname: _dropNick,
    commenter_ip_location: _dropIp,
    content_city: _dropContentCity,
    ...rest
  } = row;
  const city = resolveLeadCity({
    city: row.city,
    scoreCity: scoreResult.city,
    contentCity: row.content_city,
    commenterIpLocation: row.commenter_ip_location,
  });
  return { ...rest, commenter_nickname, city };
}

export default async function dataRoutes(fastify) {
  // 账号列表
  fastify.get('/api/accounts', async (req) => {
    const { platform, keyword, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { idx = applyPlatformFilter(conditions, values, idx, platform); }
    if (keyword) {
      conditions.push(`(nickname ilike $${idx} or handle ilike $${idx + 1} or platform_account_id ilike $${idx + 2})`);
      values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
      idx += 3;
    }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from accounts ${where} order by last_seen_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const formatted = rows.map((row) => ({
      ...row,
      ip_location: formatIpLocation(row.ip_location) ?? row.ip_location,
    }));
    const countRow = await query(`select count(*)::int as total from accounts ${where}`, values);
    return { rows: formatted, total: countRow[0]?.total ?? 0 };
  });

  // 内容列表
  fastify.get('/api/contents', async (req) => {
    const { id, platform, content_type, keyword, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (id) { conditions.push(`id = $${idx++}`); values.push(id); }
    if (platform) { idx = applyPlatformFilter(conditions, values, idx, platform); }
    if (content_type) { conditions.push(`content_type = $${idx++}`); values.push(content_type); }
    if (keyword) { conditions.push(`(title ilike $${idx++} or body ilike $${idx++} or source_keyword ilike $${idx++})`); values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`); }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(`select * from contents ${where} order by last_seen_at desc limit $${idx++} offset $${idx++}`, [...values, limitVal, offsetVal]);
    const countRow = await query(`select count(*)::int as total from contents ${where}`, values);
    return { rows, total: countRow[0]?.total ?? 0 };
  });

  // 评论列表
  // 额外过滤（为「评论→线索」Agent 增量处理而加）：
  //   content_id        只看某帖子下的评论
  //   since             只看 published_at 晚于该时间的评论（ISO 或时间戳）
  //   first_seen_since  只看 first_seen_at 晚于该时间的评论（爬虫新入库，与 published_at 无关）
  //   has_lead          'false' = 只看尚未生成线索的评论；'true' = 只看已生成的
  fastify.get('/api/comments', async (req) => {
    const { limit = '20', offset = '0' } = req.query;
    const { where, values, fromClause, nextIdx } = buildCommentsListFilters(req.query);
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);
    const limitParam = nextIdx;
    const offsetParam = nextIdx + 1;
    const listParams = [...values, limitVal, offsetVal];

    const [rows, countRow, shortlinkConfig] = await Promise.all([
      query(
        `select c.id,
                c.platform,
                c.platform_comment_id,
                c.content_id,
                c.comment_type,
                c.body,
                c.like_count,
                c.reply_count,
                c.published_at,
                c.first_seen_at,
                c.last_seen_at,
                a.nickname as author_nickname,
                a.handle as author_handle,
                a.platform_account_id as author_platform_account_id,
                coalesce(
                  nullif(substring(a.profile_url from '/user/profile/([^?]+)'), ''),
                  case when a.alternate_platform_id ~ '${XHS_CANONICAL_USER_ID_REGEX}' then a.alternate_platform_id end,
                  case when c.platform = 'douyin' then a.platform_account_id end
                ) as author_profile_user_id,
                (${PROFILE_URL_SQL}) as author_profile_url,
                ct.title as content_title,
                ld.intent_level as lead_intent_level,
                coalesce(src.competitor_groups, '[]'::json) as competitor_groups,
                coalesce(src.keyword_groups, '[]'::json) as keyword_groups,
                psl.code as shortlink_code
         from (
           select c.id
           ${fromClause}
           ${where}
           order by c.last_seen_at desc
           limit $${limitParam} offset $${offsetParam}
         ) page
         join comments c on c.id = page.id
         left join accounts a on a.id = c.author_account_id
         left join contents ct on ct.id = c.content_id
         left join profile_short_links psl on psl.comment_id = c.id
         left join lateral (
           select intent_level
           from leads
           where source_comment_id = c.id
           order by created_at desc
           limit 1
         ) ld on true
         ${COMMENT_SOURCE_GROUPS_LATERAL}
         order by c.last_seen_at desc`,
        listParams,
      ),
      query(
        `select count(*)::int as total
         ${fromClause}
         ${where}`,
        values,
      ),
      getShortlinkConfig(),
    ]);

    const enrichedRows = rows.map(({ shortlink_code, ...row }) => ({
      ...row,
      shortlink_url: shortlink_code ? buildShortlinkUrl(shortlinkConfig, shortlink_code) : null,
    }));

    return { rows: enrichedRows, total: countRow[0]?.total ?? 0 };
  });

  // 线索列表
  fastify.get('/api/leads', async (req) => {
    const { platform, intent_level, keyword, limit = '20', offset = '0' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;

    if (platform) { idx = applyPlatformFilter(conditions, values, idx, platform, 'l.platform'); }
    if (intent_level) { conditions.push(`l.intent_level = $${idx++}`); values.push(intent_level); }
    if (keyword) {
      conditions.push(`(
        l.judgement ilike $${idx}
        or l.raw->>'comment_text' ilike $${idx + 1}
        or l.raw->>'commenter_nickname' ilike $${idx + 2}
        or a.nickname ilike $${idx + 3}
      )`);
      values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
      idx += 4;
    }

    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10), 100);
    const offsetVal = parseInt(offset, 10);

    const rows = await query(
      `select l.*, a.nickname as commenter_account_nickname, a.ip_location as commenter_ip_location,
              ct.city as content_city
       from leads l
       left join accounts a on a.id = l.commenter_account_id
       left join contents ct on ct.id = l.source_content_id
       ${where}
       order by l.created_at desc limit $${idx++} offset $${idx++}`,
      [...values, limitVal, offsetVal],
    );
    const countRow = await query(
      `select count(*)::int as total
       from leads l
       left join accounts a on a.id = l.commenter_account_id
       left join contents ct on ct.id = l.source_content_id
       ${where}`,
      values,
    );
    return { rows: rows.map(enrichLeadRow), total: countRow[0]?.total ?? 0 };
  });

  // 线索详情
  fastify.get('/api/leads/:id', async (req) => {
    const rows = await query(
      `select l.*, a.nickname as commenter_account_nickname, a.ip_location as commenter_ip_location,
              ct.city as content_city
       from leads l
       left join accounts a on a.id = l.commenter_account_id
       left join contents ct on ct.id = l.source_content_id
       where l.id = $1`,
      [req.params.id],
    );
    if (!rows[0]) throw fastify.httpErrors.notFound('lead not found');
    return enrichLeadRow(rows[0]);
  });

  // 写入/更新线索（评论→线索 Agent 落库入口，按 (platform, lead_key) 幂等 upsert）
  // body: { platform*, lead_key?, source_comment_id, source_content_id, commenter_account_id,
  //         city, own_brand, own_series, competitor_brand, competitor_series,
  //         intent_level, judgement, next_action, captured_at, monitoring_batch, raw }
  // lead_key 缺省时取 source_comment_id（保证「一条评论一条线索」的幂等）。
  fastify.post('/api/leads', async (req) => {
    const b = req.body ?? {};
    if (!b.platform) throw fastify.httpErrors.badRequest('platform is required');
    const leadKey = b.lead_key || b.source_comment_id;
    if (!leadKey) throw fastify.httpErrors.badRequest('lead_key or source_comment_id is required');

    try {
      return await one(
        `insert into leads
           (platform, lead_key, source_content_id, source_comment_id, commenter_account_id,
            city, own_brand, own_series, competitor_brand, competitor_series,
            intent_level, judgement, next_action, captured_at, monitoring_batch, raw)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         on conflict (platform, lead_key) do update set
           source_content_id = coalesce(excluded.source_content_id, leads.source_content_id),
           source_comment_id = coalesce(excluded.source_comment_id, leads.source_comment_id),
           commenter_account_id = coalesce(excluded.commenter_account_id, leads.commenter_account_id),
           city = coalesce(excluded.city, leads.city), own_brand = coalesce(excluded.own_brand, leads.own_brand),
           own_series = coalesce(excluded.own_series, leads.own_series),
           competitor_brand = coalesce(excluded.competitor_brand, leads.competitor_brand),
           competitor_series = coalesce(excluded.competitor_series, leads.competitor_series),
           intent_level = coalesce(excluded.intent_level, leads.intent_level),
           judgement = coalesce(excluded.judgement, leads.judgement),
           next_action = coalesce(excluded.next_action, leads.next_action),
           captured_at = coalesce(excluded.captured_at, leads.captured_at),
           monitoring_batch = coalesce(excluded.monitoring_batch, leads.monitoring_batch),
           raw = excluded.raw
         returning *`,
        [
          b.platform, leadKey, b.source_content_id ?? null, b.source_comment_id ?? null, b.commenter_account_id ?? null,
          b.city ?? null, b.own_brand ?? null, b.own_series ?? null, b.competitor_brand ?? null, b.competitor_series ?? null,
          b.intent_level ?? null, b.judgement ?? null, b.next_action ?? null, toTs(b.captured_at), b.monitoring_batch ?? null,
          jsonb(b.raw ?? b),
        ],
      );
    } catch (e) {
      // 外键非法（source_comment_id / content_id / account_id 不存在）等
      if (e.code === '23503' || e.code === '22P02') throw fastify.httpErrors.badRequest(e.detail || e.message);
      throw e;
    }
  });

  // 按 id 局部更新线索
  fastify.put('/api/leads/:id', async (req) => {
    const b = req.body ?? {};
    const row = await oneOrNull(
      `update leads set
         city = coalesce($1, city), own_brand = coalesce($2, own_brand), own_series = coalesce($3, own_series),
         competitor_brand = coalesce($4, competitor_brand), competitor_series = coalesce($5, competitor_series),
         intent_level = coalesce($6, intent_level), judgement = coalesce($7, judgement),
         next_action = coalesce($8, next_action), monitoring_batch = coalesce($9, monitoring_batch),
         raw = coalesce($10, raw)
       where id = $11 returning *`,
      [
        b.city ?? null, b.own_brand ?? null, b.own_series ?? null, b.competitor_brand ?? null, b.competitor_series ?? null,
        b.intent_level ?? null, b.judgement ?? null, b.next_action ?? null, b.monitoring_batch ?? null,
        b.raw === undefined ? null : jsonb(b.raw), req.params.id,
      ],
    );
    if (!row) throw fastify.httpErrors.notFound('lead not found');
    return row;
  });

  // 删除线索（按 id）。受全局 token 鉴权保护，供清理测试数据用。
  fastify.delete('/api/leads/:id', async (req) => {
    const rows = await query(`delete from leads where id = $1 returning id`, [req.params.id]);
    if (!rows[0]) throw fastify.httpErrors.notFound('lead not found');
    return { ok: true, deleted: rows[0].id };
  });

  // 将已有评分（llm_annotations）补写入 leads 表，便于看板展示全部意向等级
  fastify.post('/api/leads/backfill-from-scores', async () => {
    const rows = await query(`
      select a.subject_id, a.result, a.input_snapshot, a.created_at
      from llm_annotations a
      where a.task_type = 'comment_intent' and a.subject_table = 'comments'
      order by a.created_at asc
    `);

    let upserted = 0;
    let skipped = 0;

    for (const row of rows) {
      const score = typeof row.result === 'string' ? JSON.parse(row.result) : (row.result || {});
      const snapshot = typeof row.input_snapshot === 'string' ? JSON.parse(row.input_snapshot) : (row.input_snapshot || {});
      const profile = snapshot.compact_profile || {};
      const comment = profile.comment || {};
      const content = profile.content || {};
      const contentId = content.id;
      const itemId = row.subject_id;
      const platform = comment.platform || content.platform;
      const intentLevel = score.intent_level;

      if (!platform || !contentId || !itemId || !intentLevel) {
        skipped += 1;
        continue;
      }

      const leadKey = `${contentId}_${itemId}`;
      try {
        await one(
          `insert into leads
             (platform, lead_key, source_content_id, source_comment_id, commenter_account_id,
              city, own_brand, own_series, competitor_brand, competitor_series,
              intent_level, judgement, next_action, captured_at, raw)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           on conflict (platform, lead_key) do update set
             intent_level = excluded.intent_level,
             judgement = coalesce(excluded.judgement, leads.judgement),
             next_action = coalesce(excluded.next_action, leads.next_action),
             city = coalesce(excluded.city, leads.city),
             raw = excluded.raw
           returning id`,
          [
            platform, leadKey, contentId, itemId, comment.author_account_id ?? null,
            score.city ?? null, score.own_brand ?? null, score.own_series ?? null,
            score.competitor_brand ?? null, score.competitor_series ?? null,
            intentLevel, score.reason ?? null, score.next_action ?? null, row.created_at,
            jsonb({
              score_result: score,
              lead_summary: score.lead_summary,
              prompt_version: snapshot.scoring_schema_version,
              input_hash: profile.input_hash,
              comment_text: comment.text,
              source_post_title: content.title,
              source_post_url: content.url || content.canonical_url,
              commenter_nickname: comment.commenter_nickname || comment.commenter_account_nickname || comment.nickname,
              backfilled_from: 'llm_annotations',
            }),
          ],
        );
        upserted += 1;
      } catch {
        skipped += 1;
      }
    }

    return { ok: true, upserted, skipped, total_annotations: rows.length };
  });

  // 补全 leads.raw.commenter_nickname（从 comments.raw_latest / accounts 回填）
  fastify.post('/api/leads/backfill-commenter-nicknames', async () => {
    const updated = await query(`
      update leads l
      set raw = coalesce(l.raw, '{}'::jsonb) || jsonb_build_object('commenter_nickname', src.nick)
      from (
        select l2.id,
          coalesce(
            nullif(trim(l2.raw->>'commenter_nickname'), ''),
            nullif(trim(c.raw_latest->>'commenter_nickname'), ''),
            nullif(trim(c.raw_latest->'user'->>'nickname'), ''),
            nullif(trim(c.raw_latest->>'commenter'), ''),
            nullif(trim(a.nickname), '')
          ) as nick
        from leads l2
        left join comments c on c.id = l2.source_comment_id
        left join accounts a on a.id = l2.commenter_account_id
        where nullif(trim(l2.raw->>'commenter_nickname'), '') is null
      ) src
      where l.id = src.id and src.nick is not null
      returning l.id
    `);
    return { ok: true, updated: updated.length };
  });

  // 补全抖音 handle：先 comments 已有字段，再 TikHub 用户主页（limit 默认 50，可多次调用）
  fastify.post('/api/accounts/backfill-douyin-handles', async (req) => {
    const tikhubLimit = Math.min(parseInt(req.body?.tikhub_limit ?? '50', 10) || 50, 200);
    return backfillDouyinHandles({ tikhubLimit });
  });

  // 历史数据修复：platform 统一、pipeline 重解析、profile/raw_items/leads 补全
  fastify.post('/api/data/repair-all', async (req) => {
    const tikhubLimit = Math.min(parseInt(req.body?.tikhub_limit ?? '50', 10) || 50, 5000);
    return runAllDataRepairs({ tikhubLimit });
  });

  // 全量补全小红书评论者主页链接（可多次调用直至 remaining=0）
  fastify.post('/api/accounts/backfill-xhs-profile-links', async (req) => {
    const limit = Math.min(parseInt(req.body?.limit ?? '100', 10) || 100, 500);
    const maxRounds = Math.min(parseInt(req.body?.max_rounds ?? '1', 10) || 1, 200);
    const summary = { rounds: [], total_updated: 0, total_failed: 0, total_attempted: 0 };
    for (let i = 0; i < maxRounds; i += 1) {
      const round = await backfillXhsProfileLinks({ limit });
      summary.rounds.push(round);
      summary.total_updated += round.updated ?? 0;
      summary.total_failed += round.failed ?? 0;
      summary.total_attempted += round.attempted ?? 0;
      if (!round.attempted) break;
    }
    const remaining = await query(`
      select count(*)::int as n from accounts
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
    `);
    summary.remaining = remaining[0]?.n ?? 0;
    return summary;
  });

  fastify.post('/api/accounts/backfill-xhs-profile-links-for-keyword', async (req) => {
    const keyword = String(req.body?.keyword || '').trim();
    if (!keyword) throw fastify.httpErrors.badRequest('keyword is required');
    const limit = Math.min(parseInt(req.body?.limit ?? '300', 10) || 300, 500);
    const profile = await enrichXhsProfilesForKeyword(keyword, { limit });
    const shortlinks = await repairShortLinksForKeyword(keyword, { limit });
    return { ...profile, shortlinks };
  });
}
