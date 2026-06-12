import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './pool.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, '../../shared/schema.sql');

export async function backfillCommentCrawlSources() {
  const kw = await pool.query(`
    insert into comment_crawl_sources (comment_id, source_type, group_name)
    select distinct c.id, 'keyword_group', k.group_name
    from comments c
    join contents ct on ct.id = c.content_id
    join keywords k on k.keyword = ct.source_keyword
    where nullif(trim(ct.source_keyword), '') is not null
      and nullif(trim(k.group_name), '') is not null
      and (k.platform is null or k.platform = ct.platform)
    on conflict (comment_id, source_type, group_name) do nothing
  `);
  const comp = await pool.query(`
    insert into comment_crawl_sources (comment_id, source_type, group_name, crawl_file_id)
    select distinct ri.normalized_id, 'competitor_group', comp.group_name, ri.crawl_file_id
    from raw_items ri
    join pipeline_batches pb on pb.crawl_file_id = ri.crawl_file_id
    join accounts a on a.id = pb.competitor_account_id
    join competitors comp on comp.platform = a.platform
      and comp.platform_account_id = a.platform_account_id
    where ri.normalized_table = 'comments'
      and nullif(trim(comp.group_name), '') is not null
    on conflict (comment_id, source_type, group_name) do nothing
  `);
  console.log(`[schema] backfill comment_crawl_sources: keyword=${kw.rowCount ?? 0}, competitor=${comp.rowCount ?? 0}`);
}

export async function applySchema() {
  const sql = await readFile(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
  await backfillCommentCrawlSources();
  console.log('[schema] applied successfully');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  applySchema().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
