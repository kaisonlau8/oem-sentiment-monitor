/**
 * 统计路由
 */

import { query } from '../db/pool.mjs';
import { enrichBrandVolumeRow, isPostDongfengRelated, listDongfengMatchKeys, listCompetitorMatchKeys } from '../../shared/brand-registry.mjs';
import { resolveContentUrl } from '../../shared/utils.mjs';

const dongfengKeys = listDongfengMatchKeys();
const competitorKeys = listCompetitorMatchKeys();

export default async function statsRoutes(fastify) {
  fastify.get('/api/sentiment/export.csv', async (req, reply) => {
    const { platform, sentiment, risk_level, keyword, limit = '1000' } = req.query;
    const conditions = [];
    const values = [];
    let idx = 1;
    if (platform) { conditions.push(`c.platform = $${idx++}`); values.push(platform); }
    if (sentiment) { conditions.push(`latest.result->>'sentiment' = $${idx++}`); values.push(sentiment); }
    if (risk_level) { conditions.push(`latest.result->>'risk_level' = $${idx++}`); values.push(risk_level); }
    if (keyword) {
      conditions.push(`(c.title ilike $${idx} or c.body ilike $${idx + 1} or c.source_keyword ilike $${idx + 2})`);
      values.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
      idx += 3;
    }
    const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
    const limitVal = Math.min(parseInt(limit, 10) || 1000, 5000);
    const rows = await query(`
      select c.platform, c.platform_content_id, c.content_type, c.title, c.body, c.canonical_url,
             c.xsec_token, c.source_keyword, c.published_at, c.first_seen_at,
             latest.result->>'sentiment' as sentiment,
             latest.result->>'risk_level' as risk_level,
             latest.result->>'summary' as summary,
             latest.result->>'reason' as reason,
             latest.result->'brands_mentioned' as brands_mentioned,
             latest.result->'topics' as topics
      from contents c
      left join lateral (
        select la.*
        from llm_annotations la
        where la.subject_table = 'contents'
          and la.subject_id = c.id
          and la.task_type = 'post_sentiment'
        order by la.created_at desc
        limit 1
      ) latest on true
      ${where}
      order by c.last_seen_at desc
      limit $${idx++}
    `, [...values, limitVal]);
    const csv = toCsv(rows);
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="sentiment-posts.csv"')
      .send(`\ufeff${csv}`);
  });

  fastify.get('/api/sentiment/stats', async (req) => {
    const days = Math.min(parseInt(req.query.days ?? '7', 10), 30);
    const latestSql = `
      select distinct on (subject_id)
        subject_id,
        result,
        summary,
        confidence,
        created_at
      from llm_annotations
      where task_type = 'post_sentiment'
        and subject_table = 'contents'
      order by subject_id, created_at desc
    `;

    const riskTopSelect = `
        select c.id, c.platform, c.platform_content_id, c.title, c.body, c.canonical_url,
               c.xsec_token, c.metrics, c.published_at, c.first_seen_at, c.last_seen_at,
               a.nickname as author_nickname,
               latest.summary,
               latest.confidence,
               latest.result
        from (${latestSql}) latest
        join contents c on c.id = latest.subject_id
        left join accounts a on a.id = c.author_account_id
        where latest.result->>'risk_level' = $1
        order by
          coalesce((c.metrics->>'like_count')::bigint, 0) desc,
          c.last_seen_at desc
        limit $2
    `;

    const [contents, annotated, sentimentBreakdown, riskBreakdown, brandVolume, brandVolumeMeta, trend, highRiskTop, mediumRiskTop, platformBreakdown, topicBreakdown, hotContents, regionBreakdown, contentTypeBreakdown, escalationSummary, engagementSummary] = await Promise.all([
      query(`
        select count(*)::int as total,
               count(*) filter (where first_seen_at > now() - interval '1 day')::int as today
        from contents
      `),
      query(`select count(*)::int as total from (${latestSql}) latest`),
      query(`
        select coalesce(result->>'sentiment', '未标注') as sentiment, count(*)::int as count
        from (${latestSql}) latest
        group by 1
        order by count desc
      `),
      query(`
        select coalesce(result->>'risk_level', '未标注') as risk_level, count(*)::int as count
        from (${latestSql}) latest
        group by 1
        order by
          case coalesce(result->>'risk_level', '未标注')
            when '高' then 1 when '中' then 2 when '低' then 3 else 4
          end
      `),
      query(`
        with brand_rows as (
          select brand.value as brand,
                 latest.subject_id,
                 latest.result
          from (${latestSql}) latest
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'brands_mentioned', '[]'::jsonb)) as brand(value)
        ),
        brand_stats as (
          select brand,
                 count(*)::int as mention_count,
                 count(distinct subject_id)::int as post_count,
                 count(*) filter (where result->>'sentiment' = '正面')::int as positive_count,
                 count(*) filter (where result->>'sentiment' = '中性')::int as neutral_count,
                 count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
                 count(*) filter (where result->>'risk_level' = '高')::int as high_risk_count,
                 count(*) filter (where result->>'risk_level' = '中')::int as medium_risk_count,
                 count(*) filter (where result->>'needs_escalation' = 'true')::int as escalation_count
          from brand_rows
          group by brand
        ),
        totals as (
          select coalesce(sum(mention_count), 0)::int as total_mentions,
                 count(*)::int as brand_count
          from brand_stats
        )
        select b.brand,
               b.mention_count,
               b.post_count,
               b.positive_count,
               b.neutral_count,
               b.negative_count,
               b.high_risk_count,
               b.medium_risk_count,
               b.escalation_count,
               round(100.0 * b.mention_count / nullif(t.total_mentions, 0), 1) as share_pct
        from brand_stats b
        cross join totals t
        order by b.mention_count desc, b.brand
        limit 12
      `),
      query(`
        with brand_rows as (
          select brand.value as brand, latest.subject_id
          from (${latestSql}) latest
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'brands_mentioned', '[]'::jsonb)) as brand(value)
        )
        select count(distinct brand)::int as brand_count,
               count(*)::int as total_mentions,
               count(distinct subject_id)::int as covered_posts
        from brand_rows
      `),
      query(`
        with days as (
          select generate_series(
            current_date - ($1::int - 1),
            current_date,
            interval '1 day'
          )::date as date
        ),
        latest as (${latestSql})
        select d.date,
               count(c.id)::int as posts,
               count(c.id) filter (where latest.result->>'sentiment' = '负面')::int as negative_posts,
               count(c.id) filter (where latest.result->>'risk_level' = '高')::int as high_risk_posts
        from days d
        left join contents c on date(c.first_seen_at) = d.date
        left join latest on latest.subject_id = c.id
        group by d.date
        order by d.date
      `, [days]),
      query(riskTopSelect, ['高', 30]),
      query(riskTopSelect, ['中', 30]),
      query(`
        select c.platform,
               count(c.id)::int as post_count,
               count(*) filter (where latest.result->>'sentiment' = '正面')::int as positive_count,
               count(*) filter (where latest.result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where latest.result->>'risk_level' = '高')::int as high_risk_count,
               count(*) filter (where latest.result->>'risk_level' = '中')::int as medium_risk_count
        from contents c
        left join lateral (
          select la.result
          from llm_annotations la
          where la.subject_table = 'contents'
            and la.subject_id = c.id
            and la.task_type = 'post_sentiment'
          order by la.created_at desc
          limit 1
        ) latest on true
        group by c.platform
        order by post_count desc
      `),
      query(`
        with topic_rows as (
          select topic.value as topic, latest.result
          from (${latestSql}) latest
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'topics', '[]'::jsonb)) as topic(value)
        )
        select topic,
               count(*)::int as mention_count,
               count(*) filter (where result->>'sentiment' = '正面')::int as positive_count,
               count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where result->>'risk_level' = '高')::int as high_risk_count,
               count(*) filter (where result->>'risk_level' = '中')::int as medium_risk_count
        from topic_rows
        group by topic
        order by mention_count desc
      `),
      query(`
        select c.id, c.platform, c.platform_content_id, c.title, c.body,
               c.canonical_url, c.xsec_token, c.metrics, c.source_keyword,
               c.published_at, c.first_seen_at, c.last_seen_at,
               a.nickname as author_nickname,
               latest.summary,
               latest.confidence,
               latest.result
        from contents c
        left join lateral (
          select la.result, la.summary, la.confidence
          from llm_annotations la
          where la.subject_table = 'contents'
            and la.subject_id = c.id
            and la.task_type = 'post_sentiment'
          order by la.created_at desc
          limit 1
        ) latest on true
        left join accounts a on a.id = c.author_account_id
        order by
          coalesce((c.metrics->>'like_count')::bigint, 0) desc,
          c.last_seen_at desc
        limit 10
      `),
      // 地域分布（按省级聚合）
      query(`
        with prov as (
          select
            case
              when left(c.city, 2) = '11' then '北京'
              when left(c.city, 2) = '12' then '天津'
              when left(c.city, 2) = '13' then '河北'
              when left(c.city, 2) = '14' then '山西'
              when left(c.city, 2) = '15' then '内蒙古'
              when left(c.city, 2) = '21' then '辽宁'
              when left(c.city, 2) = '22' then '吉林'
              when left(c.city, 2) = '23' then '黑龙江'
              when left(c.city, 2) = '31' then '上海'
              when left(c.city, 2) = '32' then '江苏'
              when left(c.city, 2) = '33' then '浙江'
              when left(c.city, 2) = '34' then '安徽'
              when left(c.city, 2) = '35' then '福建'
              when left(c.city, 2) = '36' then '江西'
              when left(c.city, 2) = '37' then '山东'
              when left(c.city, 2) = '41' then '河南'
              when left(c.city, 2) = '42' then '湖北'
              when left(c.city, 2) = '43' then '湖南'
              when left(c.city, 2) = '44' then '广东'
              when left(c.city, 2) = '45' then '广西'
              when left(c.city, 2) = '46' then '海南'
              when left(c.city, 2) = '50' then '重庆'
              when left(c.city, 2) = '51' then '四川'
              when left(c.city, 2) = '52' then '贵州'
              when left(c.city, 2) = '53' then '云南'
              when left(c.city, 2) = '54' then '西藏'
              when left(c.city, 2) = '61' then '陕西'
              when left(c.city, 2) = '62' then '甘肃'
              when left(c.city, 2) = '63' then '青海'
              when left(c.city, 2) = '64' then '宁夏'
              when left(c.city, 2) = '65' then '新疆'
              when left(c.city, 2) = '71' then '台湾'
              when left(c.city, 2) = '81' then '香港'
              when left(c.city, 2) = '82' then '澳门'
              else '未知'
            end as region,
            latest.result
          from contents c
          left join lateral (
            select la.result from llm_annotations la
            where la.subject_table = 'contents' and la.subject_id = c.id and la.task_type = 'post_sentiment'
            order by la.created_at desc limit 1
          ) latest on true
          where c.city is not null and trim(c.city) ~ '^[0-9]{6}$' and left(c.city, 2) <> '00'
        )
        select region,
               count(*)::int as post_count,
               count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where result->>'risk_level' = '高')::int as high_risk_count
        from prov
        where region <> '未知'
        group by region order by post_count desc limit 15
      `),
      // 内容类型分布
      query(`
        select c.content_type,
               count(*)::int as post_count,
               count(*) filter (where latest.result->>'sentiment' = '正面')::int as positive_count,
               count(*) filter (where latest.result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where latest.result->>'risk_level' = '高')::int as high_risk_count
        from contents c
        left join lateral (
          select la.result from llm_annotations la
          where la.subject_table = 'contents' and la.subject_id = c.id and la.task_type = 'post_sentiment'
          order by la.created_at desc limit 1
        ) latest on true
        group by c.content_type order by post_count desc
      `),
      // 预警专项汇总
      query(`
        select
          count(*) filter (where latest.result->>'needs_escalation' = 'true')::int as escalation_count,
          count(*) filter (where latest.result->>'risk_level' = '高' and latest.result->>'needs_escalation' = 'true')::int as high_escalation_count,
          count(*) filter (where latest.result->>'is_dongfeng_related' = 'true' and latest.result->>'needs_escalation' = 'true')::int as dongfeng_escalation_count,
          count(*) filter (where latest.result->>'risk_level' = '高')::int as total_high_risk,
          count(*) filter (where latest.result->>'sentiment' = '负面')::int as total_negative
        from (${latestSql}) latest
      `),
      // 传播力汇总
      query(`
        select
          sum(coalesce((c.metrics->>'like_count')::bigint, coalesce((c.metrics->>'digg_count')::bigint, 0)))::bigint as total_likes,
          sum(coalesce((c.metrics->>'comment_count')::bigint, 0))::bigint as total_comments,
          sum(coalesce((c.metrics->>'share_count')::bigint, coalesce((c.metrics->>'shared_count')::bigint, 0)))::bigint as total_shares,
          sum(coalesce((c.metrics->>'collect_count')::bigint, coalesce((c.metrics->>'collected_count')::bigint, 0)))::bigint as total_collects,
          sum(coalesce((c.metrics->>'play_count')::bigint, 0))::bigint as total_plays,
          avg(coalesce((c.metrics->>'like_count')::bigint, coalesce((c.metrics->>'digg_count')::bigint, 0)))::bigint as avg_likes,
          max(coalesce((c.metrics->>'like_count')::bigint, coalesce((c.metrics->>'digg_count')::bigint, 0)))::bigint as max_likes
        from contents c
      `),
    ]);

    const brandMeta = brandVolumeMeta[0] ?? {};

    return {
      contents: {
        total: contents[0]?.total ?? 0,
        today: contents[0]?.today ?? 0,
      },
      annotated: { total: annotated[0]?.total ?? 0 },
      sentimentBreakdown,
      riskBreakdown,
      brandVolume: brandVolume.map(enrichBrandVolumeRow),
      brandVolumeMeta: {
        brandCount: brandMeta.brand_count ?? 0,
        totalMentions: brandMeta.total_mentions ?? 0,
        coveredPosts: brandMeta.covered_posts ?? 0,
      },
      trend,
      highRiskTop: highRiskTop.map(enrichRiskPostRow),
      mediumRiskTop: mediumRiskTop.map(enrichRiskPostRow),
      platformBreakdown,
      topicBreakdown,
      hotContents: hotContents.map(enrichRiskPostRow),
      regionBreakdown,
      contentTypeBreakdown,
      escalationSummary: escalationSummary[0] ?? {},
      engagementSummary: engagementSummary[0] ?? {},
    };
  });

  // 总览统计
  fastify.get('/api/stats/overview', async () => {
    const [accounts, contents, comments, leads, tasks] = await Promise.all([
      query(`select count(*)::int as total from accounts`),
      query(`select count(*)::int as total, count(*) filter (where first_seen_at > now() - interval '1 day') as today from contents`),
      query(`select count(*)::int as total, count(*) filter (where first_seen_at > now() - interval '1 day') as today from comments`),
      query(`select count(*)::int as total, count(*) filter (where created_at > now() - interval '1 day') as today from leads`),
      query(`select count(*)::int as total, count(*) filter (where status = 'running') as running, count(*) filter (where status = 'pending') as pending from tasks`),
    ]);

    const apiUsage = await query(`select count(*)::int as total, count(*) filter (where created_at > now() - interval '1 day') as today from api_usage`);

    const intentFromLeads = await query(`
      select coalesce(intent_level, '待复核') as intent_level, count(*)::int as count
      from leads group by 1 order by count desc
    `);
    const intentFromScores = await query(`
      select coalesce(result->>'intent_level', '待复核') as intent_level, count(*)::int as count
      from (
        select distinct on (subject_id) result
        from llm_annotations
        where task_type = 'comment_intent' and subject_table = 'comments'
        order by subject_id, created_at desc
      ) latest_scores
      group by 1 order by count desc
    `);

    return {
      accounts: accounts[0]?.total ?? 0,
      contents: { total: contents[0]?.total ?? 0, today: contents[0]?.today ?? 0 },
      comments: { total: comments[0]?.total ?? 0, today: comments[0]?.today ?? 0 },
      leads: { total: leads[0]?.total ?? 0, today: leads[0]?.today ?? 0 },
      tasks: { total: tasks[0]?.total ?? 0, running: tasks[0]?.running ?? 0, pending: tasks[0]?.pending ?? 0 },
      apiUsage: { total: apiUsage[0]?.total ?? 0, today: apiUsage[0]?.today ?? 0 },
      intentBreakdown: {
        leads: intentFromLeads,
        scores: intentFromScores,
      },
    };
  });

  // 趋势数据（最近 N 天）
  fastify.get('/api/stats/trend', async (req) => {
    const days = Math.min(parseInt(req.query.days ?? '7', 10), 30);
    const contents = await query(`
      select date(first_seen_at) as date, count(*)::int as count
      from contents
      where first_seen_at > now() - ($1 || ' days')::interval
      group by date(first_seen_at) order by date
    `, [days]);
    const comments = await query(`
      select date(first_seen_at) as date, count(*)::int as count
      from comments
      where first_seen_at > now() - ($1 || ' days')::interval
      group by date(first_seen_at) order by date
    `, [days]);
    const leads = await query(`
      select date(created_at) as date, count(*)::int as count
      from leads
      where created_at > now() - ($1 || ' days')::interval
      group by date(created_at) order by date
    `, [days]);
    return { contents, comments, leads };
  });

  // API 调用统计
  fastify.get('/api/api-usage', async (req) => {
    const days = Math.min(parseInt(req.query.days ?? '7', 10), 30);
    const byEndpoint = await query(`
      select endpoint, count(*)::int as total, avg(response_ms)::int as avg_ms,
             count(*) filter (where cached) as cached_count
      from api_usage
      where created_at > now() - ($1 || ' days')::interval
      group by endpoint order by total desc
    `, [days]);
    const daily = await query(`
      select date(created_at) as date, count(*)::int as total,
             count(*) filter (where cached) as cached
      from api_usage
      where created_at > now() - ($1 || ' days')::interval
      group by date(created_at) order by date
    `, [days]);
    return { byEndpoint, daily };
  });

  // ---- 品牌维度深度分析 ----
  fastify.get('/api/sentiment/brand-analysis', async () => {
    const latestSql = `
      select distinct on (subject_id)
        subject_id, result, summary, confidence, created_at
      from llm_annotations
      where task_type = 'post_sentiment' and subject_table = 'contents'
      order by subject_id, created_at desc
    `;

    const [brandDetail, groupComparison, brandRiskMatrix, topEscalationPosts, sentimentWeightStats] = await Promise.all([
      // 每个品牌的详细指标（含权重均值）
      query(`
        with brand_rows as (
          select brand.value as brand,
                 latest.subject_id,
                 latest.result,
                 c.metrics,
                 c.platform,
                 latest.result->>'sentiment' as sentiment,
                 latest.result->>'risk_level' as risk_level,
                 coalesce((latest.result->>'post_positive_weight')::int, 0) as raw_ppw,
                 coalesce((latest.result->>'post_negative_weight')::int, 0) as raw_pnw,
                 coalesce((latest.result->>'comment_positive_weight')::int, 0) as raw_cpw,
                 coalesce((latest.result->>'comment_negative_weight')::int, 0) as raw_cnw
          from (${latestSql}) latest
          join contents c on c.id = latest.subject_id
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'brands_mentioned', '[]'::jsonb)) as brand(value)
        )
        select brand,
               count(*)::int as mention_count,
               count(distinct subject_id)::int as post_count,
               count(*) filter (where result->>'sentiment' = '正面')::int as positive_count,
               count(*) filter (where result->>'sentiment' = '中性')::int as neutral_count,
               count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where result->>'risk_level' = '高')::int as high_risk_count,
               count(*) filter (where result->>'risk_level' = '中')::int as medium_risk_count,
               count(*) filter (where result->>'risk_level' = '低')::int as low_risk_count,
               count(*) filter (where result->>'needs_escalation' = 'true')::int as escalation_count,
               round(avg(case
                 when raw_ppw > 0 then raw_ppw
                 when sentiment = '正面' then case when risk_level = '低' then 50 when risk_level = '中' then 65 else 75 end
                 else 0
               end)::numeric, 1) as avg_post_positive_weight,
               round(avg(case
                 when raw_pnw > 0 then raw_pnw
                 when sentiment = '负面' then case when risk_level = '低' then 40 when risk_level = '中' then 60 else 80 end
                 else 0
               end)::numeric, 1) as avg_post_negative_weight,
               round(avg(case
                 when raw_cpw > 0 then raw_cpw
                 when sentiment = '正面' then case when risk_level = '低' then 30 when risk_level = '中' then 40 else 50 end
                 else 0
               end)::numeric, 1) as avg_comment_positive_weight,
               round(avg(case
                 when raw_cnw > 0 then raw_cnw
                 when sentiment = '负面' then case when risk_level = '低' then 25 when risk_level = '中' then 40 else 55 end
                 else 0
               end)::numeric, 1) as avg_comment_negative_weight,
               sum(coalesce((metrics->>'like_count')::bigint, coalesce((metrics->>'digg_count')::bigint, 0)))::bigint as total_likes,
               sum(coalesce((metrics->>'comment_count')::bigint, 0))::bigint as total_comments,
               sum(coalesce((metrics->>'share_count')::bigint, coalesce((metrics->>'shared_count')::bigint, 0)))::bigint as total_shares
        from brand_rows
        group by brand
        order by mention_count desc
      `),
      // 东风系 vs 竞品 分组对比
      query(`
        with brand_rows as (
          select brand.value as brand, latest.result
          from (${latestSql}) latest
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'brands_mentioned', '[]'::jsonb)) as brand(value)
        )
        select
          case
            when brand = any($1) then 'dongfeng'
            when brand = any($2) then 'competitor'
            else 'other'
          end as brand_group,
          count(*)::int as mention_count,
          count(distinct brand)::int as brand_count,
          count(*) filter (where result->>'sentiment' = '正面')::int as positive_count,
          count(*) filter (where result->>'sentiment' = '中性')::int as neutral_count,
          count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
          count(*) filter (where result->>'risk_level' = '高')::int as high_risk_count,
          count(*) filter (where result->>'risk_level' = '中')::int as medium_risk_count,
          count(*) filter (where result->>'needs_escalation' = 'true')::int as escalation_count
        from brand_rows
        group by 1
        order by mention_count desc
      `, [dongfengKeys, competitorKeys]),
      // 品牌风险矩阵（品牌 × 风险等级）
      query(`
        with brand_rows as (
          select brand.value as brand, latest.result
          from (${latestSql}) latest
          cross join lateral jsonb_array_elements_text(coalesce(latest.result->'brands_mentioned', '[]'::jsonb)) as brand(value)
        )
        select brand,
               count(*) filter (where result->>'risk_level' = '高')::int as high_count,
               count(*) filter (where result->>'risk_level' = '中')::int as medium_count,
               count(*) filter (where result->>'risk_level' = '低')::int as low_count,
               count(*) filter (where result->>'sentiment' = '负面')::int as negative_count,
               count(*) filter (where result->>'sentiment' = '正面')::int as positive_count,
               count(*)::int as total
        from brand_rows
        group by brand
        order by high_count desc, negative_count desc
        limit 20
      `),
      // 需升级预警帖子
      query(`
        select c.id, c.platform, c.platform_content_id, c.title, c.body,
               c.canonical_url, c.xsec_token, c.metrics, c.source_keyword,
               c.published_at, c.first_seen_at, c.last_seen_at,
               a.nickname as author_nickname,
               latest.summary, latest.confidence, latest.result
        from (${latestSql}) latest
        join contents c on c.id = latest.subject_id
        left join accounts a on a.id = c.author_account_id
        where latest.result->>'needs_escalation' = 'true'
        order by
          coalesce((c.metrics->>'like_count')::bigint, coalesce((c.metrics->>'digg_count')::bigint, 0)) desc,
          c.last_seen_at desc
        limit 30
      `),
      // 情感权重统计（按情感分组，算各权重均值）
      // LLM 权重为 0 时根据 sentiment+risk_level 派生默认权重
      query(`
        with weighted as (
          select
            coalesce(result->>'sentiment', '未标注') as sentiment,
            coalesce((result->>'post_positive_weight')::int, 0) as raw_ppw,
            coalesce((result->>'post_negative_weight')::int, 0) as raw_pnw,
            coalesce((result->>'comment_positive_weight')::int, 0) as raw_cpw,
            coalesce((result->>'comment_negative_weight')::int, 0) as raw_cnw,
            result->>'risk_level' as risk_level
          from (${latestSql}) latest
        ),
        derived as (
          select
            sentiment,
            case
              when raw_ppw > 0 then raw_ppw
              when sentiment = '正面' then case when risk_level = '低' then 50 when risk_level = '中' then 65 else 75 end
              else 0
            end as ppw,
            case
              when raw_pnw > 0 then raw_pnw
              when sentiment = '负面' then case when risk_level = '低' then 40 when risk_level = '中' then 60 else 80 end
              else 0
            end as pnw,
            case
              when raw_cpw > 0 then raw_cpw
              when sentiment = '正面' then case when risk_level = '低' then 30 when risk_level = '中' then 40 else 50 end
              else 0
            end as cpw,
            case
              when raw_cnw > 0 then raw_cnw
              when sentiment = '负面' then case when risk_level = '低' then 25 when risk_level = '中' then 40 else 55 end
              else 0
            end as cnw
          from weighted
        )
        select sentiment,
               count(*)::int as count,
               round(avg(ppw)::numeric, 1) as avg_post_positive,
               round(avg(pnw)::numeric, 1) as avg_post_negative,
               round(avg(cpw)::numeric, 1) as avg_comment_positive,
               round(avg(cnw)::numeric, 1) as avg_comment_negative
        from derived
        group by sentiment
        order by count desc
      `),
    ]);

    return {
      brandDetail: brandDetail.map(enrichBrandVolumeRow),
      groupComparison,
      brandRiskMatrix: brandRiskMatrix.map(enrichBrandVolumeRow),
      escalationPosts: topEscalationPosts.map(enrichRiskPostRow),
      sentimentWeightStats,
    };
  });

  // ---- 品牌 AI 洞察 ----
  fastify.get('/api/sentiment/brand-insights', async () => {
    const rows = await query(`
      select subject_id, result, summary, created_at
      from llm_annotations
      where task_type = 'brand_insight' and subject_table = 'brands'
      order by created_at desc
    `);
    const seen = new Set();
    const insights = [];
    for (const row of rows) {
      const brand = row.result?.brand;
      if (!brand || seen.has(brand)) continue;
      seen.add(brand);
      insights.push({
        brand,
        summary: row.summary,
        result: row.result,
        updated_at: row.created_at,
      });
    }
    return { insights };
  });
}

function toCsv(rows) {
  const headers = ['平台', '类型', '标题', '正文', '链接', '搜索词', '发布时间', '入库时间', '情感', '风险', '品牌', '话题', '摘要', '依据'];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push([
      row.platform,
      row.content_type,
      row.title,
      row.body,
      resolveContentUrl(row) || row.canonical_url,
      row.source_keyword,
      row.published_at,
      row.first_seen_at,
      row.sentiment,
      row.risk_level,
      jsonArrayText(row.brands_mentioned),
      jsonArrayText(row.topics),
      row.summary,
      row.reason,
    ].map(csvCell).join(','));
  }
  return lines.join('\n');
}

function jsonArrayText(value) {
  if (Array.isArray(value)) return value.join('、');
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.join('、') : value;
    } catch {
      return value;
    }
  }
  return '';
}

function csvCell(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function parseBrandsMentioned(result) {
  const raw = result?.brands_mentioned;
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function fallbackTitle(row) {
  if (row.title) return row.title;
  const body = typeof row.body === 'string' ? row.body.trim() : '';
  if (body) return body.slice(0, 60) + (body.length > 60 ? '…' : '');
  return row.platform_content_id || '-';
}

function enrichRiskPostRow(row) {
  const brands = parseBrandsMentioned(row.result);
  const canonical_url = resolveContentUrl(row) || row.canonical_url;
  return {
    ...row,
    title: fallbackTitle(row),
    canonical_url,
    is_dongfeng_post: isPostDongfengRelated(brands),
  };
}
