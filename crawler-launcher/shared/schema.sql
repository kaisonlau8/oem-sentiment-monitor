create extension if not exists pgcrypto;

-- ============================================================
-- RAW LAYER
-- ============================================================

create table if not exists crawl_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'tikhub',
  run_type text not null default 'api_crawl',
  keyword text,
  generated_at timestamptz,
  seed_aweme_id text,
  seed_sec_uid text,
  xhs_seed_note_id text,
  xhs_seed_user_id text,
  input_path text,
  manifest jsonb,
  created_at timestamptz not null default now()
);

create table if not exists crawl_files (
  id uuid primary key default gen_random_uuid(),
  crawl_run_id uuid references crawl_runs(id) on delete cascade,
  platform text not null default 'unknown',
  json_type text not null,
  api_name text,
  method text,
  endpoint text,
  source_file text not null,
  keyword text,
  http_status int,
  ok boolean,
  business_status text,
  request_params jsonb,
  raw_response jsonb not null,
  file_hash text,
  cache_url text,
  created_at timestamptz not null default now(),
  unique (source_file, file_hash)
);

-- 兼容旧库（tikhub_importer 早期建表时无 cache_url 列）
alter table crawl_files add column if not exists cache_url text;

create table if not exists raw_items (
  id uuid primary key default gen_random_uuid(),
  crawl_file_id uuid references crawl_files(id) on delete cascade,
  platform text not null,
  item_type text not null,
  external_id text,
  parent_external_id text,
  author_external_id text,
  content_text text,
  published_at timestamptz,
  raw jsonb not null,
  normalized_table text,
  normalized_id uuid,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_raw_items_external
  on raw_items(platform, item_type, external_id, coalesce(parent_external_id, ''))
  where external_id is not null;

-- ============================================================
-- BUSINESS LAYER
-- ============================================================

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  platform_account_id text not null,
  alternate_platform_id text,
  handle text,
  nickname text,
  avatar_url text,
  bio text,
  city text,
  province text,
  ip_location text,
  verified boolean,
  verification_text text,
  follower_count bigint,
  following_count bigint,
  content_count bigint,
  total_liked_count bigint,
  profile_url text,
  raw_profile jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_account_id)
);

create table if not exists contents (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  platform_content_id text not null,
  content_type text not null,
  author_account_id uuid references accounts(id) on delete set null,
  title text,
  body text,
  canonical_url text,
  published_at timestamptz,
  city text,
  metrics jsonb not null default '{}'::jsonb,
  source_keyword text,
  xsec_token text,
  raw_item_id uuid references raw_items(id) on delete set null,
  raw_latest jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_content_id)
);

create table if not exists comments (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  platform_comment_id text not null,
  content_id uuid references contents(id) on delete cascade,
  parent_comment_id uuid references comments(id) on delete cascade,
  author_account_id uuid references accounts(id) on delete set null,
  comment_type text not null default 'comment',
  body text not null,
  like_count bigint,
  reply_count bigint,
  published_at timestamptz,
  raw_item_id uuid references raw_items(id) on delete set null,
  raw_latest jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_comment_id)
);

create table if not exists topics (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  platform_topic_id text not null,
  topic_type text not null default 'hashtag',
  name text not null,
  description text,
  canonical_url text,
  metrics jsonb not null default '{}'::jsonb,
  raw jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_topic_id)
);

create table if not exists content_topics (
  content_id uuid references contents(id) on delete cascade,
  topic_id uuid references topics(id) on delete cascade,
  source text,
  primary key (content_id, topic_id)
);

create table if not exists media_assets (
  id uuid primary key default gen_random_uuid(),
  content_id uuid references contents(id) on delete cascade,
  media_type text not null,
  url text,
  thumbnail_url text,
  width int,
  height int,
  duration_ms int,
  sort_order int,
  raw jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_media_assets
  on media_assets(content_id, media_type, coalesce(url, ''), coalesce(sort_order, -1));

create table if not exists search_queries (
  id uuid primary key default gen_random_uuid(),
  crawl_file_id uuid references crawl_files(id) on delete cascade,
  platform text not null,
  keyword text,
  search_type text not null,
  result_table text not null,
  result_id uuid not null,
  rank int,
  raw_context jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_search_queries
  on search_queries(crawl_file_id, result_table, result_id, coalesce(rank, -1));

create table if not exists pipeline_batches (
  id uuid primary key default gen_random_uuid(),
  crawl_file_id uuid references crawl_files(id) on delete cascade,
  platform text not null,
  batch_type text not null,
  competitor_account_id uuid references accounts(id) on delete set null,
  generated_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  raw jsonb not null,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_pipeline_batches_file
  on pipeline_batches(crawl_file_id, platform, batch_type);

create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  lead_key text not null,
  pipeline_batch_id uuid references pipeline_batches(id) on delete set null,
  source_content_id uuid references contents(id) on delete set null,
  source_comment_id uuid references comments(id) on delete set null,
  commenter_account_id uuid references accounts(id) on delete set null,
  city text,
  own_brand text,
  own_series text,
  competitor_brand text,
  competitor_series text,
  intent_level text,
  judgement text,
  next_action text,
  captured_at timestamptz,
  monitoring_batch text,
  raw jsonb not null,
  created_at timestamptz not null default now(),
  unique (platform, lead_key)
);

create index if not exists idx_leads_source_comment_created
  on leads (source_comment_id, created_at desc)
  where source_comment_id is not null;

-- ============================================================
-- INTELLIGENCE LAYER
-- ============================================================

create table if not exists llm_jobs (
  id uuid primary key default gen_random_uuid(),
  job_type text not null,
  subject_table text not null,
  subject_id uuid not null,
  status text not null default 'pending',
  priority int not null default 100,
  model text,
  prompt_version text,
  input_hash text,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create unique index if not exists uq_llm_jobs_subject
  on llm_jobs(job_type, subject_table, subject_id, coalesce(prompt_version, ''));

create table if not exists llm_annotations (
  id uuid primary key default gen_random_uuid(),
  subject_table text not null,
  subject_id uuid not null,
  task_type text not null,
  model text not null,
  prompt_version text not null,
  summary text,
  tags text[] not null default '{}',
  confidence numeric(5,4),
  result jsonb not null,
  input_snapshot jsonb,
  created_at timestamptz not null default now(),
  unique (subject_table, subject_id, task_type, model, prompt_version)
);

-- ============================================================
-- OPERATIONS LAYER
-- ============================================================

create table if not exists import_errors (
  id uuid primary key default gen_random_uuid(),
  crawl_file_id uuid references crawl_files(id) on delete cascade,
  raw_item_id uuid references raw_items(id) on delete set null,
  stage text not null,
  error_code text,
  message text not null,
  context jsonb,
  created_at timestamptz not null default now()
);

-- ============================================================
-- CRAWLER LAUNCHER — 新增表
-- ============================================================

create table if not exists tasks (
  id serial primary key,
  task_type text not null,
  status text not null default 'pending',
  params jsonb not null,
  result jsonb,
  crawl_run_id uuid references crawl_runs(id),
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tasks_status on tasks(status);
create index if not exists idx_tasks_type on tasks(task_type);

alter table tasks add column if not exists agent_status text;
alter table tasks add column if not exists agent_run_id text;
alter table tasks add column if not exists agent_error text;
alter table tasks add column if not exists agent_result jsonb;
alter table tasks add column if not exists agent_triggered_at timestamptz;
alter table tasks add column if not exists agent_finished_at timestamptz;

create table if not exists scheduled_jobs (
  id serial primary key,
  name text not null,
  cron text not null,
  enabled boolean not null default true,
  task_template jsonb not null,
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists api_usage (
  id serial primary key,
  endpoint text not null,
  method text not null,
  http_status int,
  cached boolean default false,
  charged boolean default false,
  response_ms int,
  task_id int references tasks(id),
  crawl_file_id uuid references crawl_files(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_api_usage_created on api_usage(created_at);
create index if not exists idx_api_usage_endpoint on api_usage(endpoint);

create table if not exists competitors (
  id serial primary key,
  platform text not null,
  platform_account_id text not null,
  nickname text,
  group_name text,
  group_id text,
  created_by text,
  notes text,
  last_monitored_at timestamptz,
  created_at timestamptz not null default now(),
  unique (platform, platform_account_id)
);

alter table competitors add column if not exists group_id text;
alter table competitors add column if not exists created_by text;

create index if not exists idx_competitors_platform on competitors(platform);
create index if not exists idx_competitors_group on competitors(group_name);
create index if not exists idx_competitors_group_id on competitors(group_id);

create table if not exists keywords (
  id serial primary key,
  keyword text not null,
  group_name text,
  group_id text,
  created_by text,
  platform text,
  notes text,
  last_searched_at timestamptz,
  created_at timestamptz not null default now()
);

alter table keywords add column if not exists group_id text;
alter table keywords add column if not exists created_by text;

create unique index if not exists uq_keywords_keyword_group on keywords (keyword, coalesce(group_name, ''));
create index if not exists idx_keywords_group on keywords(group_name);
create index if not exists idx_keywords_group_id on keywords(group_id);
create index if not exists idx_keywords_platform on keywords(platform);

create table if not exists system_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  display_name text,
  password_hash text,
  role text not null default 'user' check (role in ('admin', 'user')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_app_users_username on app_users(username);

alter table app_users add column if not exists notes text;

create table if not exists webauthn_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  credential_id text not null unique,
  public_key bytea not null,
  counter bigint not null default 0,
  device_name text,
  created_at timestamptz not null default now()
);

create index if not exists idx_webauthn_credentials_user on webauthn_credentials(user_id);

create table if not exists profile_short_links (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  target_url text not null,
  comment_id uuid references comments(id) on delete set null,
  account_id uuid references accounts(id) on delete set null,
  platform text,
  created_by text,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_profile_short_links_comment
  on profile_short_links (comment_id) where comment_id is not null;
create index if not exists idx_profile_short_links_code on profile_short_links(code);

create table if not exists profile_short_link_views (
  link_id uuid not null references profile_short_links(id) on delete cascade,
  viewer_key text not null,
  viewer_email text,
  viewed_at timestamptz not null default now(),
  primary key (link_id, viewer_key)
);

-- ============================================================
-- INDEXES
-- ============================================================

create index if not exists idx_crawl_files_type on crawl_files(json_type);
create index if not exists idx_crawl_files_hash on crawl_files(file_hash);
create index if not exists idx_raw_items_type on raw_items(platform, item_type);
create index if not exists idx_raw_items_raw_gin on raw_items using gin(raw);
create index if not exists idx_accounts_nickname on accounts(platform, nickname);
create index if not exists idx_accounts_handle on accounts(platform, handle);
create index if not exists idx_contents_author on contents(author_account_id);
create index if not exists idx_contents_published on contents(platform, published_at desc);
create index if not exists idx_contents_last_seen on contents(last_seen_at desc);
create index if not exists idx_contents_platform_last_seen on contents(platform, last_seen_at desc);
create index if not exists idx_contents_metrics_gin on contents using gin(metrics);
create index if not exists idx_comments_content on comments(content_id);
create index if not exists idx_comments_author on comments(author_account_id);
create index if not exists idx_comments_published on comments(platform, published_at desc);
create index if not exists idx_comments_last_seen on comments(last_seen_at desc);
create index if not exists idx_comments_platform_last_seen on comments(platform, last_seen_at desc);

-- 评论爬取来源（竞品组 / 关键词组 ID，可多组关联）
create table if not exists comment_crawl_sources (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references comments(id) on delete cascade,
  source_type text not null check (source_type in ('competitor_group', 'keyword_group')),
  group_id text not null,
  crawl_file_id uuid references crawl_files(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (comment_id, source_type, group_id)
);

alter table comment_crawl_sources add column if not exists group_id text;

create index if not exists idx_comment_crawl_sources_comment on comment_crawl_sources(comment_id);
create index if not exists idx_comment_crawl_sources_group on comment_crawl_sources(source_type, group_id);

create table if not exists content_crawl_sources (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references contents(id) on delete cascade,
  source_type text not null check (source_type in ('competitor_group', 'keyword_group', 'keyword', 'competitor')),
  group_id text,
  group_name text,
  crawl_file_id uuid references crawl_files(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_content_crawl_sources_content on content_crawl_sources(content_id);
create index if not exists idx_content_crawl_sources_group on content_crawl_sources(source_type, group_id, group_name);
create unique index if not exists uq_content_crawl_sources_group
  on content_crawl_sources(content_id, source_type, coalesce(group_id, ''), coalesce(group_name, ''));
create index if not exists idx_topics_name on topics(platform, name);
create index if not exists idx_search_queries_keyword on search_queries(platform, keyword);
create index if not exists idx_llm_jobs_status on llm_jobs(status, priority, created_at);
create index if not exists idx_llm_annotations_subject on llm_annotations(subject_table, subject_id);
create index if not exists idx_llm_annotations_task_subject_created
  on llm_annotations(task_type, subject_table, subject_id, created_at desc);
create index if not exists idx_llm_annotations_tags on llm_annotations using gin(tags);
create index if not exists idx_llm_annotations_result on llm_annotations using gin(result);
