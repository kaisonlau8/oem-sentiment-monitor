# TikHub JSON 导入脚本与数据库设计方案

本文档是后续实现导入脚本和建库迁移的设计蓝图。范围覆盖当前目录中的 17 类 JSON：

- 1 个采集批次索引：`00_manifest.json`
- 8 个抖音原始/模拟产物：`01` 到 `09`
- 8 个小红书原始/模拟产物：`11` 到 `16`，其中 `12` 有两个详情接口样本

设计目标：

1. 任何文件只要符合这 17 类 JSON 的结构之一，即使文件名不同，也能识别并落库。
2. 原始 JSON 完整保留，字段解析失败也不能丢数据。
3. 同一业务对象从 search、user_id、detail、pipeline 多个来源进入时，可以用平台 ID 去重合并。
4. 后续可以对账号、内容、评论、线索用 LLM 打标签、做摘要、做意向判断，并保留多模型/多 prompt 版本。

## 一、总体架构

导入分三层：

```text
JSON files
  -> classifier 识别 JSON 类型
  -> parser 拆出标准 NormalizedRecord
  -> raw layer 保存原始响应和单条 raw item
  -> business layer upsert 账号/内容/评论/话题/线索
  -> intelligence layer 创建 LLM 任务、保存 LLM 标注
```

### 数据层

推荐 PostgreSQL。数据库分为 4 组表，共 14 张：

| 分组 | 表 | 用途 |
|---|---|---|
| 采集与原始层 | `crawl_runs` | 一次批量采集或一次目录导入 |
| 采集与原始层 | `crawl_files` | 每个 JSON 文件/API 响应 |
| 采集与原始层 | `raw_items` | 从 API 响应中拆出的单条原始对象 |
| 业务层 | `accounts` | 抖音/小红书账号、作者、评论用户 |
| 业务层 | `contents` | 视频、笔记、直播间 |
| 业务层 | `comments` | 视频/笔记评论，含二级评论 |
| 业务层 | `topics` | 抖音话题、小红书标签，当前主要是抖音 hashtag |
| 业务层 | `content_topics` | 内容与话题多对多关系 |
| 业务层 | `media_assets` | 图片、视频、封面、字幕、流地址等媒体资源 |
| 业务层 | `search_queries` | 搜索词与搜索结果的关系，用于回看关键词来源 |
| 业务层 | `pipeline_batches` | 竞品监控 pipeline 一次运行 |
| 业务层 | `leads` | 已识别线索 |
| 智能层 | `llm_jobs` | 待处理/已处理的 LLM 任务队列 |
| 智能层 | `llm_annotations` | LLM 标签、摘要、结构化抽取结果 |
| 运维层 | `import_errors` | 文件级/单条级解析或落库错误 |

> 如果希望第一版更轻，可以先实现前 10 张表：`crawl_runs`、`crawl_files`、`raw_items`、`accounts`、`contents`、`comments`、`topics`、`content_topics`、`media_assets`、`llm_annotations`。`search_queries`、`pipeline_batches`、`leads`、`llm_jobs`、`import_errors` 可以随后补上，但本文档按完整方案设计。

## 二、核心实体关系

```text
crawl_runs 1 -> N crawl_files 1 -> N raw_items

accounts 1 -> N contents
accounts 1 -> N comments
contents 1 -> N comments
contents N -> N topics through content_topics
contents 1 -> N media_assets

pipeline_batches 1 -> N leads
contents/comments/accounts/topics/leads 1 -> N llm_annotations
```

关键去重键：

| 实体 | 唯一键 |
|---|---|
| `accounts` | `(platform, platform_account_id)` |
| `contents` | `(platform, platform_content_id)` |
| `comments` | `(platform, platform_comment_id)` |
| `topics` | `(platform, platform_topic_id)` |
| `leads` | `(platform, lead_key)` |
| `raw_items` | `(platform, item_type, external_id, parent_external_id)`，`external_id` 为空时只保存不去重 |

平台 ID 全部用 `text`，不能用数字类型。抖音和小红书 ID 经常超过 JavaScript 安全整数范围。

## 三、完整表结构

### 1. `crawl_runs`

一次目录导入或一次爬虫采集批次。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `source` | text | 默认 `tikhub` |
| `run_type` | text | `directory_import`、`crawler_run`、`manual_import` |
| `keyword` | text | 搜索关键词 |
| `generated_at` | timestamptz | manifest 或文件中的生成时间 |
| `seed_aweme_id` | text | 抖音种子视频 |
| `seed_sec_uid` | text | 抖音种子账号 |
| `xhs_seed_note_id` | text | 小红书种子笔记 |
| `xhs_seed_user_id` | text | 小红书种子用户 |
| `input_path` | text | 导入目录或文件路径 |
| `manifest` | jsonb | manifest 原文 |
| `created_at` | timestamptz | 入库时间 |

### 2. `crawl_files`

每个 JSON 文件/API 响应。即使业务解析失败，也必须有这一层。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `crawl_run_id` | uuid FK | 所属批次 |
| `platform` | text | `douyin`、`xhs`、`mixed`、`unknown` |
| `json_type` | text | 17 类 JSON 的类型编码 |
| `api_name` | text | 接口名或 pipeline 名 |
| `method` | text | GET/POST/PIPELINE/MANIFEST |
| `endpoint` | text | API 路径 |
| `source_file` | text | 文件路径 |
| `keyword` | text | 文件中的关键词 |
| `http_status` | int | HTTP 状态 |
| `ok` | boolean | HTTP 或业务是否成功 |
| `business_status` | text | 例如 TikHub 业务错误码 |
| `request_params` | jsonb | query/body 参数 |
| `raw_response` | jsonb | 完整 JSON |
| `file_hash` | text | 文件内容 hash，避免重复导入 |
| `created_at` | timestamptz | 入库时间 |

### 3. `raw_items`

从 API 响应中拆出的“单条对象”。这是后续重放解析和排查字段变动的保险层。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `crawl_file_id` | uuid FK | 来源文件 |
| `platform` | text | 平台 |
| `item_type` | text | `account`、`content`、`comment`、`topic`、`lead`、`pipeline_post` 等 |
| `external_id` | text | 平台原始 ID |
| `parent_external_id` | text | 父内容/父评论 ID |
| `author_external_id` | text | 作者/评论人平台 ID |
| `content_text` | text | 便于全文检索的正文 |
| `published_at` | timestamptz | 发布时间 |
| `raw` | jsonb | 单条原始 JSON |
| `normalized_table` | text | 已归一到哪张业务表 |
| `normalized_id` | uuid | 业务表 ID |
| `created_at` | timestamptz | 入库时间 |

### 4. `accounts`

平台账号统一表，包含内容作者、直播主播、评论用户、搜索出来的用户。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `platform` | text | `douyin` 或 `xhs` |
| `platform_account_id` | text | 抖音优先 `sec_uid`，小红书 `userid` |
| `alternate_platform_id` | text | 抖音 `uid`、小红书其它内部 ID |
| `handle` | text | 抖音 `unique_id/short_id`，小红书 `red_id` |
| `nickname` | text | 昵称 |
| `avatar_url` | text | 头像 |
| `bio` | text | 简介 |
| `city` | text | 城市 |
| `province` | text | 省份 |
| `ip_location` | text | IP 属地 |
| `verified` | boolean | 是否认证 |
| `verification_text` | text | 企业/官方认证文案 |
| `follower_count` | bigint | 粉丝数 |
| `following_count` | bigint | 关注数 |
| `content_count` | bigint | 作品数/笔记数 |
| `total_liked_count` | bigint | 总获赞 |
| `profile_url` | text | 主页 URL |
| `raw_profile` | jsonb | 最近一次完整账号 JSON |
| `first_seen_at` | timestamptz | 首次发现 |
| `last_seen_at` | timestamptz | 最近发现 |

账号字段映射要“谁有值谁补充”。例如 `08` 账号搜索只有粗略字段，`06` 主页详情更完整；导入时应保留已有非空值，用更详细来源更新。

### 5. `contents`

视频、笔记、直播间统一表。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `platform` | text | `douyin`、`xhs` |
| `platform_content_id` | text | 抖音 `aweme_id/room_id_str`，小红书 `note.id` |
| `content_type` | text | `video`、`note`、`video_note`、`live_room` |
| `author_account_id` | uuid FK | 作者账号 |
| `title` | text | 标题 |
| `body` | text | 正文/描述 |
| `canonical_url` | text | 标准 URL |
| `published_at` | timestamptz | 发布时间 |
| `city` | text | 内容城市或推断城市 |
| `metrics` | jsonb | 点赞/评论/收藏/分享/播放等 |
| `source_keyword` | text | 首次发现关键词 |
| `xsec_token` | text | 小红书详情所需 token |
| `raw_item_id` | uuid FK | 来源 raw item |
| `raw_latest` | jsonb | 最近一次内容完整 JSON |
| `first_seen_at` | timestamptz | 首次发现 |
| `last_seen_at` | timestamptz | 最近发现 |

### 6. `comments`

评论统一表，兼容抖音评论、小红书一级/二级评论、未来直播弹幕。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `platform` | text | 平台 |
| `platform_comment_id` | text | 评论 ID |
| `content_id` | uuid FK | 所属内容 |
| `parent_comment_id` | uuid FK | 二级评论父评论 |
| `author_account_id` | uuid FK | 评论人 |
| `comment_type` | text | `comment`、`reply`、`live_chat` |
| `body` | text | 评论正文 |
| `like_count` | bigint | 点赞数 |
| `reply_count` | bigint | 回复数 |
| `published_at` | timestamptz | 评论时间 |
| `raw_item_id` | uuid FK | 来源 raw item |
| `raw_latest` | jsonb | 最近一次完整评论 JSON |
| `first_seen_at` | timestamptz | 首次发现 |
| `last_seen_at` | timestamptz | 最近发现 |

### 7. `topics`

话题/标签表。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `platform` | text | 平台 |
| `platform_topic_id` | text | 抖音 `hashtag_id/challenge_info.cid` |
| `topic_type` | text | `hashtag`、`challenge`、`tag` |
| `name` | text | 话题名 |
| `description` | text | 描述 |
| `canonical_url` | text | 话题链接 |
| `metrics` | jsonb | 浏览量、用户数等 |
| `raw` | jsonb | 原始话题 JSON |
| `first_seen_at` | timestamptz | 首次发现 |
| `last_seen_at` | timestamptz | 最近发现 |

### 8. `content_topics`

内容和话题多对多。

| 字段 | 类型 | 说明 |
|---|---|---|
| `content_id` | uuid FK | 内容 |
| `topic_id` | uuid FK | 话题 |
| `source` | text | `text_extra`、`challenge_search`、`llm_extracted` |

### 9. `media_assets`

图片、视频、封面、字幕、直播流等媒体资源。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `content_id` | uuid FK | 所属内容 |
| `media_type` | text | `image`、`video`、`cover`、`subtitle`、`live_stream` |
| `url` | text | URL |
| `thumbnail_url` | text | 缩略图 |
| `width` | int | 宽 |
| `height` | int | 高 |
| `duration_ms` | int | 时长 |
| `sort_order` | int | 顺序 |
| `raw` | jsonb | 原始媒体 JSON |
| `created_at` | timestamptz | 入库时间 |

### 10. `search_queries`

记录关键词搜索和结果的关系。一个内容可以被多个关键词搜索到。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `crawl_file_id` | uuid FK | 来源搜索文件 |
| `platform` | text | 平台 |
| `keyword` | text | 搜索词 |
| `search_type` | text | `video`、`live`、`user`、`topic`、`note` |
| `result_table` | text | `contents`、`accounts`、`topics` |
| `result_id` | uuid | 对应业务 ID |
| `rank` | int | 搜索结果顺序 |
| `raw_context` | jsonb | 搜索上下文，如 `search_id`、`position` |
| `created_at` | timestamptz | 入库时间 |

### 11. `pipeline_batches`

竞品监控模拟或正式运行批次。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `crawl_file_id` | uuid FK | 来源文件 |
| `platform` | text | 平台 |
| `batch_type` | text | `competitor_monitoring` |
| `competitor_account_id` | uuid FK | 竞品账号 |
| `generated_at` | timestamptz | 批次时间 |
| `stats` | jsonb | 扫描内容数、评论数、线索数 |
| `raw` | jsonb | 完整 pipeline JSON |
| `created_at` | timestamptz | 入库时间 |

### 12. `leads`

业务线索表。它保存最终可跟进结果，不替代 LLM 原始标注。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `platform` | text | 平台 |
| `lead_key` | text | 原始或计算出的线索唯一键 |
| `pipeline_batch_id` | uuid FK | 来源 pipeline 批次 |
| `source_content_id` | uuid FK | 来源内容 |
| `source_comment_id` | uuid FK | 来源评论 |
| `commenter_account_id` | uuid FK | 评论人 |
| `city` | text | 城市 |
| `own_brand` | text | 我方品牌 |
| `own_series` | text | 我方车系 |
| `competitor_brand` | text | 竞品品牌/账号 |
| `competitor_series` | text | 竞品车系 |
| `intent_level` | text | `强`、`中`、`弱`、`无` |
| `judgement` | text | 判断理由 |
| `next_action` | text | 建议动作 |
| `captured_at` | timestamptz | 线索捕获时间 |
| `monitoring_batch` | text | 业务批次 |
| `raw` | jsonb | 原始 lead JSON |
| `created_at` | timestamptz | 入库时间 |

### 13. `llm_jobs`

LLM 待处理任务队列。脚本导入后可以只创建任务，不立即调用模型。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `job_type` | text | `account_profile`、`content_summary`、`comment_intent`、`lead_extract` |
| `subject_table` | text | `accounts`、`contents`、`comments`、`topics`、`leads` |
| `subject_id` | uuid | 目标记录 |
| `status` | text | `pending`、`running`、`done`、`failed` |
| `priority` | int | 优先级 |
| `model` | text | 模型名 |
| `prompt_version` | text | prompt 版本 |
| `input_hash` | text | 输入快照 hash |
| `error` | text | 错误 |
| `created_at` | timestamptz | 创建时间 |
| `started_at` | timestamptz | 开始时间 |
| `finished_at` | timestamptz | 完成时间 |

### 14. `llm_annotations`

LLM 标注结果。每个对象可以有多个模型/prompt 版本。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `subject_table` | text | 目标表 |
| `subject_id` | uuid | 目标记录 |
| `task_type` | text | 任务类型 |
| `model` | text | 模型 |
| `prompt_version` | text | prompt 版本 |
| `summary` | text | 摘要 |
| `tags` | text[] | 标签 |
| `confidence` | numeric | 置信度 |
| `result` | jsonb | 结构化结果 |
| `input_snapshot` | jsonb | LLM 输入快照 |
| `created_at` | timestamptz | 创建时间 |

### 15. `import_errors`

导入错误记录。不要因为一条坏数据中断整个目录导入。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid PK | 内部 ID |
| `crawl_file_id` | uuid FK | 文件 |
| `raw_item_id` | uuid FK | 单条对象，可空 |
| `stage` | text | `classify`、`parse`、`normalize`、`upsert` |
| `error_code` | text | 错误码 |
| `message` | text | 错误信息 |
| `context` | jsonb | 附加上下文 |
| `created_at` | timestamptz | 创建时间 |

## 四、DDL 草案

```sql
create extension if not exists pgcrypto;

create table crawl_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'tikhub',
  run_type text not null default 'directory_import',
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

create table crawl_files (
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
  created_at timestamptz not null default now(),
  unique (source_file, file_hash)
);

create table raw_items (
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

create unique index uq_raw_items_external
  on raw_items(platform, item_type, external_id, coalesce(parent_external_id, ''))
  where external_id is not null;

create table accounts (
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

create table contents (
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

create table comments (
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

create table topics (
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

create table content_topics (
  content_id uuid references contents(id) on delete cascade,
  topic_id uuid references topics(id) on delete cascade,
  source text,
  primary key (content_id, topic_id)
);

create table media_assets (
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

create table search_queries (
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

create table pipeline_batches (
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

create table leads (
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

create table llm_jobs (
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

create table llm_annotations (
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

create table import_errors (
  id uuid primary key default gen_random_uuid(),
  crawl_file_id uuid references crawl_files(id) on delete cascade,
  raw_item_id uuid references raw_items(id) on delete set null,
  stage text not null,
  error_code text,
  message text not null,
  context jsonb,
  created_at timestamptz not null default now()
);
```

推荐索引：

```sql
create index idx_crawl_files_type on crawl_files(json_type);
create index idx_crawl_files_hash on crawl_files(file_hash);
create index idx_raw_items_type on raw_items(platform, item_type);
create index idx_raw_items_raw_gin on raw_items using gin(raw);

create index idx_accounts_nickname on accounts(platform, nickname);
create index idx_accounts_handle on accounts(platform, handle);

create index idx_contents_author on contents(author_account_id);
create index idx_contents_published on contents(platform, published_at desc);
create index idx_contents_metrics_gin on contents using gin(metrics);

create index idx_comments_content on comments(content_id);
create index idx_comments_author on comments(author_account_id);
create index idx_comments_published on comments(platform, published_at desc);

create index idx_topics_name on topics(platform, name);
create index idx_search_queries_keyword on search_queries(platform, keyword);

create index idx_llm_jobs_status on llm_jobs(status, priority, created_at);
create index idx_llm_annotations_subject on llm_annotations(subject_table, subject_id);
create index idx_llm_annotations_tags on llm_annotations using gin(tags);
create index idx_llm_annotations_result on llm_annotations using gin(result);
```

## 五、17 类 JSON 解析与落库映射

脚本应同时支持两种识别方式：

1. 文件名识别：例如 `01_douyin_fetch_video_search_v2.json`。
2. 结构签名识别：例如存在 `body.data.business_data[].data.aweme_info` 就识别为抖音视频搜索。

| 编号 | JSON 类型编码 | 结构签名 | 拆出的 raw item | 业务落库 |
|---|---|---|---|---|
| 00 | `manifest` | 顶层有 `files[]`、`generated_at` | 不拆单条业务 item | `crawl_runs`、`crawl_files` 预登记 |
| 01 | `douyin_video_search_v2` | `body.data.business_data[].data.aweme_info` | `content:video`、`account:author`、`topic:hashtag` | `accounts`、`contents`、`topics`、`content_topics`、`search_queries` |
| 02 | `douyin_web_video_search_result_v2` | `body.data.business_data[].aweme_info` | 同 01，空项跳过 | 同 01 |
| 03 | `douyin_live_search_v1` | `body.data.data[].lives` | `content:live_room`、`account:anchor` | `accounts`、`contents`、`media_assets`、`search_queries` |
| 04 | `douyin_video_comments` | `body.data.comments[]` | `comment`、`account:commenter` | `accounts`、`comments` |
| 05 | `douyin_user_post_videos` | `body.data.aweme_list[]` | `content:video`、`account:author`、`topic:hashtag` | `accounts`、`contents`、`topics`、`content_topics` |
| 06 | `douyin_user_profile` | `body.data.user` | `account:profile` | `accounts` |
| 07 | `douyin_challenge_search_v2` | `body.data.business_data[].data.challenge_info` | `topic:challenge`、可选 `account:topic_author` | `topics`、`accounts`、`search_queries` |
| 08 | `douyin_user_search_v2` | `body.data.data.user_list[]` | `account:search_result` | `accounts`、`search_queries` |
| 09 | `douyin_competitor_pipeline` | 顶层有 `simulation_meta`、`leads_identified[]`、`scanned_posts[]` | `pipeline_batch`、`lead`、可选 `content/comment/account` | `pipeline_batches`、`leads`，可回填业务表 |
| 11 | `xhs_search_notes` | `body.data.data.items[].note` | `content:note`、`account:author`、`media` | `accounts`、`contents`、`media_assets`、`search_queries` |
| 12a | `xhs_web_get_note_info_v2` | `body.data` 为空或旧详情结构 | 成功时 `content:note_detail`；当前样本为空 | 当前样本只存 `crawl_files` |
| 12b | `xhs_web_v3_note_detail` | `body.data.data` 或业务错误 `data=null` | 成功时 `content:note_detail`、`media`；当前样本为空 | 当前样本只存 `crawl_files` |
| 13 | `xhs_note_comments` | `body.data.data.comments[]` | `comment`、`comment:reply`、`account:commenter` | `accounts`、`comments` |
| 14 | `xhs_user_info` | `body.data.data.userid` | `account:profile` | `accounts` |
| 15 | `xhs_user_posted_notes` | `body.data.data.notes[]` | `content:note`、`account:author`、`media` | `accounts`、`contents`、`media_assets` |
| 16 | `xhs_competitor_pipeline` | 顶层有 `simulation_meta`、`leads_identified[]`、`scanned_notes[]` | `pipeline_batch`、`lead`、可选 `content/comment/account` | `pipeline_batches`、`leads`，可回填业务表 |

## 六、字段归一规则

### 抖音账号归一

| 来源 | 平台账号 ID | handle | 昵称 | 指标 |
|---|---|---|---|---|
| 视频作者 `author` | `sec_uid` 优先，兜底 `uid` | `unique_id`/`short_id` | `nickname` | `follower_count` 等 |
| 评论用户 `user` | `sec_uid` 优先，兜底 `uid` | `unique_id` | `nickname` | 评论接口通常较少 |
| 用户搜索 `08` | `user_id` 当前样本实际是 sec_uid | 空或无 | `nick_name` | `fans_cnt`、`like_cnt`、`publish_cnt` |
| 用户详情 `06` | `sec_uid` | `unique_id`/`short_id` | `nickname` | `follower_count`、`aweme_count`、`total_favorited` |

### 小红书账号归一

| 来源 | 平台账号 ID | handle | 昵称 | 指标 |
|---|---|---|---|---|
| 笔记作者 `user` | `userid` | `red_id` | `nickname` | 少量 |
| 评论用户 `user` | `userid` | `red_id` | `nickname` | 少量 |
| 用户详情 `14` | `userid` | `red_id` | `nickname` | `fans`、`follows`、`interactions` |

### 内容归一

| 平台 | 来源 | 内容 ID | 类型 | 标题 | 正文 | 时间 | 指标 |
|---|---|---|---|---|---|---|---|
| 抖音 | `01/02/05` | `aweme_id` | `video` | `desc` 前 80 字或空 | `desc` | `create_time` 秒 | `statistics` |
| 抖音 | `03` | `room_id_str` 或 `aweme_id` | `live_room` | `rawdata.title` 或主播名 | 直播标题/认证信息 | `rawdata.create_time` | `stats`、`room_view_stats` |
| 小红书 | `11/15` | `id` | `note` 或 `video_note` | `title/display_title` | `desc` | `timestamp/create_time` 秒 | likes/comments/share/view |
| 小红书 | `12` 成功详情 | `note_id/id` | `note` | 详情标题 | 详情正文 | 详情时间 | 详情指标 |

### 评论归一

| 平台 | 评论 ID | 父内容 ID | 正文 | 时间 | 评论人 |
|---|---|---|---|---|---|
| 抖音 `04` | `cid` | `aweme_id` | `text` | `create_time` 秒 | `user.sec_uid` |
| 小红书 `13` 一级 | `id` | `note_id` | `content` | `time` 秒 | `user.userid` |
| 小红书 `13` 二级 | `sub_comments[].id` | `note_id` | `content` | `time` 秒 | `user.userid`，`parent_comment_id` 指向一级评论 |

## 七、导入脚本设计方案

### 命令形态

建议先做一个 CLI：

```bash
node scripts/import-tikhub-json.mjs \
  --input ./tikhub_search_validation \
  --database-url "$DATABASE_URL" \
  --dry-run false \
  --create-llm-jobs true
```

也可以用 Python 实现，关键是模块边界不变。

### 模块拆分

```text
scripts/import-tikhub-json.mjs
  lib/db.js                 数据库连接、事务、upsert helper
  lib/classify-json.js      按文件名和结构签名识别 JSON 类型
  lib/time.js               秒/毫秒时间戳归一
  lib/hash.js               文件 hash、LLM input hash
  parsers/
    manifest.js
    douyin-video-search.js
    douyin-live-search.js
    douyin-comments.js
    douyin-user-posts.js
    douyin-user-profile.js
    douyin-challenge-search.js
    douyin-user-search.js
    douyin-pipeline.js
    xhs-search-notes.js
    xhs-note-detail.js
    xhs-comments.js
    xhs-user-info.js
    xhs-user-posted-notes.js
    xhs-pipeline.js
  normalizers/
    account.js
    content.js
    comment.js
    topic.js
    media.js
    lead.js
```

### 标准中间结构

每个 parser 不直接写数据库，而是输出统一的 `NormalizedRecord[]`：

```ts
type NormalizedRecord =
  | AccountRecord
  | ContentRecord
  | CommentRecord
  | TopicRecord
  | MediaRecord
  | SearchResultRecord
  | PipelineBatchRecord
  | LeadRecord;

type BaseRecord = {
  kind: string;
  platform: 'douyin' | 'xhs';
  externalId?: string;
  parentExternalId?: string;
  raw: unknown;
  rawItem?: {
    itemType: string;
    contentText?: string;
    publishedAt?: string;
  };
};
```

示例：抖音视频搜索中的一条 `aweme_info` 输出：

```json
[
  {
    "kind": "account",
    "platform": "douyin",
    "externalId": "MS4wLjABAAAA...",
    "nickname": "武汉兵哥二手车批发商城",
    "raw": {"...": "..."}
  },
  {
    "kind": "content",
    "platform": "douyin",
    "externalId": "7641907132392722277",
    "contentType": "video",
    "authorExternalId": "MS4wLjABAAAA...",
    "title": "武汉二手车真实现状 #武汉二手车",
    "body": "武汉二手车真实现状 #武汉二手车",
    "metrics": {"comment_count": 19, "digg_count": 93},
    "raw": {"...": "..."}
  }
]
```

### 导入流程

1. 扫描输入路径，找到所有 `.json`。
2. 如果有 `00_manifest.json`，先创建 `crawl_runs`，并读入 seed、keyword、files。
3. 逐个文件计算 hash，读取 JSON。
4. `classifyJson(fileName, json)` 得到 `json_type/platform/api_name`。
5. 写入或更新 `crawl_files`，保存完整 `raw_response`。
6. 调用对应 parser，拆出 `raw_items` 和 `NormalizedRecord[]`。
7. 先写 `raw_items`，记录 `external_id/parent_external_id/raw`。
8. 按依赖顺序 upsert 业务表：
   - `accounts`
   - `contents`
   - `comments`
   - `topics`
   - `content_topics`
   - `media_assets`
   - `search_queries`
   - `pipeline_batches`
   - `leads`
9. 回写 `raw_items.normalized_table/normalized_id`。
10. 根据配置创建 `llm_jobs`：
    - 新内容：`content_summary`
    - 新评论：`comment_intent`
    - 新账号：`account_profile`
    - 新线索：`lead_extract` 或 `lead_verify`
11. 输出导入报告：文件数、raw_items 数、upsert 数、跳过数、错误数。

### 事务策略

建议“文件级事务”：

- 一个 JSON 文件解析和落库在一个事务内。
- 该文件失败时回滚该文件，不影响其它文件。
- 错误写入 `import_errors`，CLI 最终返回非 0 或返回 warning 取决于 `--strict`。

### 幂等策略

- `crawl_files` 用 `(source_file, file_hash)` 防止同一文件重复导入。
- 业务表用平台唯一键 upsert。
- `media_assets` 第一版可按 `(content_id, media_type, url)` 去重，或先删除该 content 的旧 media 后重建。
- `llm_jobs` 用 `(job_type, subject_table, subject_id, prompt_version)` 避免重复排队。

### 空数据和异常策略

- `02` 中没有 `aweme_info` 的 `business_data`：跳过该 item，记录 warning。
- `12_xhs_web_get_note_info_v2.json` 当前 `body.data=null`：只保存 `crawl_files`，不写业务表。
- `12_xhs_web_v3_fetch_note_detail.json` 当前 HTTP 200 但业务 `data=null`：只保存 `crawl_files`，`business_status='xhs_error_300031'`。
- 任何 ID 缺失但 raw 有价值：保存 `raw_items`，`external_id=null`，不进入业务表或进入待修复队列。

## 八、parser 设计细节

### classifier 规则优先级

1. 文件名强匹配。
2. `meta.url` 或 `body.router` 中的 API 路径。
3. JSON 结构签名。

伪代码：

```ts
function classifyJson(fileName, json) {
  if (has(json, 'files') && has(json, 'generated_at')) return 'manifest';
  if (has(json, 'body.data.business_data.0.data.aweme_info')) return 'douyin_video_search_v2';
  if (has(json, 'body.data.business_data.0.aweme_info')) return 'douyin_web_video_search_result_v2';
  if (has(json, 'body.data.data.0.lives')) return 'douyin_live_search_v1';
  if (has(json, 'body.data.comments.0.cid')) return 'douyin_video_comments';
  if (has(json, 'body.data.aweme_list.0.aweme_id')) return 'douyin_user_post_videos';
  if (has(json, 'body.data.user.sec_uid')) return 'douyin_user_profile';
  if (has(json, 'body.data.business_data.0.data.challenge_info')) return 'douyin_challenge_search_v2';
  if (has(json, 'body.data.data.user_list.0.user_id')) return 'douyin_user_search_v2';
  if (has(json, 'scanned_posts') && has(json, 'leads_identified')) return 'douyin_competitor_pipeline';
  if (has(json, 'body.data.data.items.0.note')) return 'xhs_search_notes';
  if (isXhsNoteDetail(json)) return 'xhs_note_detail';
  if (has(json, 'body.data.data.comments.0.id')) return 'xhs_note_comments';
  if (has(json, 'body.data.data.userid')) return 'xhs_user_info';
  if (has(json, 'body.data.data.notes.0.id')) return 'xhs_user_posted_notes';
  if (has(json, 'scanned_notes') && has(json, 'leads_identified')) return 'xhs_competitor_pipeline';
  return 'unknown';
}
```

### upsert 合并规则

账号合并：

- `last_seen_at` 每次更新。
- 详细字段非空才覆盖旧值。
- `raw_profile` 用最新来源覆盖，但可另建历史表保存版本；第一版先保最新。

内容合并：

- `metrics` 使用最新值整体覆盖。
- `title/body` 新值非空时覆盖。
- `source_keyword` 只记录首次关键词，所有关键词关系写 `search_queries`。

评论合并：

- `body` 非空覆盖。
- `like_count/reply_count` 用最新值。
- 评论所属内容未导入时，可以先通过 `platform_content_id` 创建占位内容，后续详情再补。

线索合并：

- `lead_key` 唯一。
- 如果同一 comment 多次被判断为线索，`leads` 保存当前业务状态，`llm_annotations` 保存多版本判断。

## 九、LLM 标注设计

导入脚本本身只负责创建 LLM 任务，不建议在导入事务中直接调用模型。

### 任务创建策略

| 对象 | 任务 | 输入 |
|---|---|---|
| `accounts` | `account_profile` | 昵称、简介、认证、城市、粉丝、近期内容摘要 |
| `contents` | `content_summary` | 标题、正文、话题、作者画像、指标 |
| `comments` | `comment_intent` | 评论正文 + 内容标题/摘要 + 作者画像 |
| `topics` | `topic_relevance` | 话题名、描述、指标 |
| `leads` | `lead_verify` | lead 原文 + 来源评论 + 来源内容 |

### 推荐 `llm_annotations.result`

```json
{
  "summary": "评论人在询问首付和月供，属于明确购车金融方案咨询。",
  "tags": ["购车意向", "询价", "首付", "月供", "强意向"],
  "intent_level": "强",
  "entities": {
    "city": "武汉",
    "brand": null,
    "series": null,
    "budget": null,
    "finance_terms": ["首付", "月供"]
  },
  "next_action": "建议私信，询问预算、是否接受分期、意向车型。",
  "confidence": 0.91
}
```

## 十、验收标准

第一版导入脚本完成后，用当前 17 个 JSON 验收：

1. 17 个文件都能创建 `crawl_files`。
2. `12` 两个失败/空详情文件不会造成导入失败。
3. search 和 user_id 拉到的同类对象能进入同一业务表，但 parser 路径独立。
4. 重复执行导入不会制造重复账号、内容、评论、话题、线索。
5. 至少导入以下业务对象：
   - 抖音视频：来自 `01/02/05`
   - 抖音直播：来自 `03`
   - 抖音评论：来自 `04`
   - 抖音账号：来自 `01/03/04/05/06/08`
   - 抖音话题：来自 `01/05/07`
   - 抖音线索：来自 `09`
   - 小红书笔记：来自 `11/15`
   - 小红书评论：来自 `13`
   - 小红书账号：来自 `11/13/14/15`
   - 小红书线索：来自 `16`
6. 为内容、评论、账号创建可选 `llm_jobs`。
7. 导入报告能列出每类 JSON 的解析数量、业务 upsert 数、warning/error 数。

## 十一、后续实现顺序

建议分 4 步：

1. 建库迁移：先落 DDL 和索引。
2. 写导入骨架：文件扫描、classifier、`crawl_runs/crawl_files` 保存。
3. 写 parser 和 normalizer：先覆盖账号、内容、评论，再覆盖话题、媒体、pipeline、lead。
4. 加 LLM 队列和验收报告：确保导入后能马上进入标签/摘要流程。

这样做的好处是，即使 TikHub 后续字段变化，系统也只需要更新某个 parser；原始层和业务层都稳定。
