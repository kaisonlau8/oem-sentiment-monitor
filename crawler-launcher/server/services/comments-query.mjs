/**
 * 评论列表查询（数据浏览 / 飞书同步共用）
 */

import { query } from '../db/pool.mjs';
import { toTs, platformFilterSql } from '../../shared/utils.mjs';
import { PROFILE_URL_SQL, XHS_CANONICAL_USER_ID_REGEX } from '../../shared/profile-url.mjs';
import { buildShortlinkUrl } from './short-link.mjs';
import { getShortlinkConfig } from './settings-store.mjs';

export const COMMENT_SOURCE_GROUPS_LATERAL = `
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

const ENRICHED_COMMENT_SELECT = `
  c.id,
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
  c.feishu_record_id,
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
  psl.code as shortlink_code`;

export function buildCommentsListFilters(query) {
  const { platform, content_id, since, first_seen_since, has_lead, keyword } = query;
  const conditions = [];
  const values = [];
  let idx = 1;
  let needsAccountContentJoin = false;

  if (platform) {
    const filter = platformFilterSql('c.platform', platform, idx);
    conditions.push(filter.sql);
    values.push(...filter.values);
    idx = filter.nextIdx;
  }
  if (content_id) {
    conditions.push(`c.content_id = $${idx++}`);
    values.push(content_id);
  }
  if (since) {
    conditions.push(`c.published_at >= $${idx++}`);
    values.push(toTs(since));
  }
  if (first_seen_since) {
    conditions.push(`c.first_seen_at >= $${idx++}`);
    values.push(toTs(first_seen_since));
  }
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

function attachShortlinkUrl(rows, shortlinkConfig) {
  return rows.map(({ shortlink_code, ...row }) => ({
    ...row,
    shortlink_url: shortlink_code ? buildShortlinkUrl(shortlinkConfig, shortlink_code) : null,
  }));
}

async function fetchEnrichedCommentRows({ fromClause, where, values, orderBy, limit, offset }) {
  const params = [...values];
  let limitClause = '';
  if (limit != null) {
    params.push(limit);
    limitClause = `limit $${params.length}`;
  }
  if (offset != null) {
    params.push(offset);
    limitClause += `${limitClause ? ' ' : ''}offset $${params.length}`;
  }

  const [rows, shortlinkConfig] = await Promise.all([
    query(
      `select ${ENRICHED_COMMENT_SELECT}
       from (
         select c.id
         ${fromClause}
         ${where}
         order by ${orderBy}
         ${limitClause}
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
       order by ${orderBy}`,
      params,
    ),
    getShortlinkConfig(),
  ]);

  return attachShortlinkUrl(rows, shortlinkConfig);
}

export async function fetchEnrichedComments(filters = {}, { limit = 20, offset = 0 } = {}) {
  const { where, values, fromClause } = buildCommentsListFilters(filters);
  const limitVal = Math.min(parseInt(limit, 10) || 20, 100);
  const offsetVal = parseInt(offset, 10) || 0;

  const [rows, countRow] = await Promise.all([
    fetchEnrichedCommentRows({
      fromClause,
      where,
      values,
      orderBy: 'c.last_seen_at desc',
      limit: limitVal,
      offset: offsetVal,
    }),
    query(`select count(*)::int as total ${fromClause} ${where}`, values),
  ]);

  return { rows, total: countRow[0]?.total ?? 0 };
}

export async function fetchEnrichedCommentsByIds(commentIds) {
  if (!commentIds?.length) return [];
  return fetchEnrichedCommentRows({
    fromClause: 'from comments c',
    where: 'where c.id = any($1::uuid[])',
    values: [commentIds],
    orderBy: 'c.last_seen_at desc',
  });
}

export async function fetchCommentIdsForCrawlRun(crawlRunId) {
  const rows = await query(
    `select distinct comment_id as id from (
       select c.id as comment_id
       from comments c
       join raw_items ri on ri.id = c.raw_item_id
       join crawl_files cf on cf.id = ri.crawl_file_id
       where cf.crawl_run_id = $1
       union
       select ccs.comment_id
       from comment_crawl_sources ccs
       join crawl_files cf on cf.id = ccs.crawl_file_id
       where cf.crawl_run_id = $1
     ) t`,
    [crawlRunId],
  );
  return rows.map((r) => r.id);
}

export async function fetchCommentIdsForTask(taskId) {
  const rows = await query(`select crawl_run_id from tasks where id = $1`, [taskId]);
  const crawlRunId = rows[0]?.crawl_run_id;
  if (!crawlRunId) return [];
  return fetchCommentIdsForCrawlRun(crawlRunId);
}

export async function fetchCommentIdsNeedingFeishuSync({ since, limit = 500, offset = 0 } = {}) {
  const conditions = [];
  const values = [];
  let idx = 1;

  if (since) {
    conditions.push(`(c.feishu_record_id is null or c.last_seen_at >= $${idx++})`);
    values.push(toTs(since));
  }

  const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
  values.push(limit, offset);

  const rows = await query(
    `select c.id
     from comments c
     ${where}
     order by c.last_seen_at desc
     limit $${idx++} offset $${idx++}`,
    values,
  );
  return rows.map((r) => r.id);
}
