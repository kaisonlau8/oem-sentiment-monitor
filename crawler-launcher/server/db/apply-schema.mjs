import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './pool.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, '../../shared/schema.sql');

/** group_name → group_id 列迁移（幂等） */
export async function migrateCommentCrawlSourcesGroupId() {
  const col = await pool.query(`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'comment_crawl_sources'
  `);
  const names = new Set(col.rows.map((r) => r.column_name));
  if (!names.has('group_id')) {
    await pool.query(`alter table comment_crawl_sources add column group_id text`);
  }
  if (!names.has('group_name')) return;

  await pool.query(`
    update comment_crawl_sources ccs
    set group_id = k.group_id
    from keywords k
    where ccs.source_type = 'keyword_group'
      and ccs.group_id is null
      and k.group_name = ccs.group_name
      and nullif(trim(k.group_id), '') is not null
  `);
  await pool.query(`
    update comment_crawl_sources ccs
    set group_id = comp.group_id
    from competitors comp
    where ccs.source_type = 'competitor_group'
      and ccs.group_id is null
      and comp.group_name = ccs.group_name
      and nullif(trim(comp.group_id), '') is not null
  `);
  await pool.query(`
    update comment_crawl_sources
    set group_id = group_name
    where group_id is null and nullif(trim(group_name), '') is not null
  `);
  await pool.query(`delete from comment_crawl_sources where group_id is null`);

  await pool.query(`
    alter table comment_crawl_sources
    drop constraint if exists comment_crawl_sources_comment_id_source_type_group_name_key
  `);
  await pool.query(`
    create unique index if not exists uq_comment_crawl_sources_group_id
    on comment_crawl_sources (comment_id, source_type, group_id)
  `);
  await pool.query(`alter table comment_crawl_sources drop column if exists group_name`);
}

export async function backfillCommentCrawlSources() {
  const kw = await pool.query(`
    insert into comment_crawl_sources (comment_id, source_type, group_id)
    select distinct c.id, 'keyword_group', coalesce(nullif(trim(k.group_id), ''), k.group_name)
    from comments c
    join contents ct on ct.id = c.content_id
    join keywords k on k.keyword = ct.source_keyword
    where nullif(trim(ct.source_keyword), '') is not null
      and coalesce(nullif(trim(k.group_id), ''), nullif(trim(k.group_name), '')) is not null
      and (k.platform is null or k.platform = ct.platform)
    on conflict (comment_id, source_type, group_id) do nothing
  `);
  const comp = await pool.query(`
    insert into comment_crawl_sources (comment_id, source_type, group_id, crawl_file_id)
    select distinct ri.normalized_id, 'competitor_group',
           coalesce(nullif(trim(comp.group_id), ''), comp.group_name), ri.crawl_file_id
    from raw_items ri
    join pipeline_batches pb on pb.crawl_file_id = ri.crawl_file_id
    join accounts a on a.id = pb.competitor_account_id
    join competitors comp on comp.platform = a.platform
      and comp.platform_account_id = a.platform_account_id
    where ri.normalized_table = 'comments'
      and coalesce(nullif(trim(comp.group_id), ''), nullif(trim(comp.group_name), '')) is not null
    on conflict (comment_id, source_type, group_id) do nothing
  `);
  console.log(`[schema] backfill comment_crawl_sources: keyword=${kw.rowCount ?? 0}, competitor=${comp.rowCount ?? 0}`);
}

export async function applySchema() {
  const sql = await readFile(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
  await migrateCommentCrawlSourcesGroupId();
  await backfillCommentCrawlSources();
  console.log('[schema] applied successfully');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  applySchema().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
