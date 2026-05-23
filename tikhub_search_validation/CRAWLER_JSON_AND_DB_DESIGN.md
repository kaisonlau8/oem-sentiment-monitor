# TikHub 爬虫 JSON 说明与数据库结构建议

本文档基于本目录 `README.md` 和当前样本 JSON 编写。目标有两个：

1. 说明每类 JSON 是什么爬取结果、从哪里解析、适合落到哪些表。
2. 给出一套便于后续用 LLM 做标签、摘要、意向判断、线索提炼的数据库结构。

建议数据库使用 PostgreSQL。核心原则是：**原始 JSON 必须完整保留，业务常用字段做结构化冗余，LLM 结果单独版本化保存**。

## 一、文件类型说明

| 文件 | 平台 | 爬取类型 | 解析入口 | 样本条数 | 建议落库 |
|---|---|---:|---|---:|---|
| `00_manifest.json` | 通用 | 采集批次索引 | 顶层字段、`files[]` | 16 个文件记录 | `crawl_runs`、`crawl_requests` |
| `01_douyin_fetch_video_search_v2.json` | 抖音 | 视频关键词主搜索 | `body.data.business_data[].data.aweme_info` | 8 | `raw_items`、`accounts`、`contents`、`topics` |
| `02_douyin_web_fetch_video_search_result_v2.json` | 抖音 | Web 视频搜索兜底 | `body.data.business_data[].aweme_info` | 12 | 同上。注意样本里部分 `business_data` 不含 `aweme_info`，导入时要跳过空项 |
| `03_douyin_search_fetch_live_search_v1.json` | 抖音 | 直播搜索 | `body.data.data[].lives` | 2 | `raw_items`、`accounts`、`contents(content_type=live_room)` |
| `04_douyin_web_fetch_video_comments.json` | 抖音 | 视频评论 | `body.data.comments[]` | 15 | `raw_items`、`comments`、评论用户写入 `accounts` |
| `05_douyin_web_fetch_user_post_videos.json` | 抖音 | 用户主页作品流 | `body.data.aweme_list[]` | 23 | `contents`，作者写入 `accounts` |
| `06_douyin_web_handler_user_profile.json` | 抖音 | 用户主页详情 | `body.data.user` | 1 | `accounts` |
| `07_douyin_search_fetch_challenge_search_v2.json` | 抖音 | 话题搜索 | `body.data.business_data[].data.challenge_info` | 20 | `topics`，话题创建者/关联作者写入 `accounts` |
| `08_douyin_search_fetch_user_search_v2.json` | 抖音 | 关键词搜账号 | `body.data.data.user_list[]` | 30 | `accounts` |
| `09_competitor_monitoring_simulation.json` | 抖音 | 竞品监控模拟产物 | `scanned_posts[]`、`all_comments_sample[]`、`leads_identified[]` | 1 条 lead | `pipeline_batches`、`leads`，也可回填 `contents/comments` |
| `11_xhs_app_v2_search_notes.json` | 小红书 | 笔记关键词主搜索 | `body.data.data.items[].note` | 20 | `raw_items`、`accounts`、`contents(content_type=note)` |
| `12_xhs_web_get_note_info_v2.json` | 小红书 | 旧版笔记详情 | 样本 `body.data=null` | 0 | 仅保留 `crawl_requests.raw_response`，不进入业务表 |
| `12_xhs_web_v3_fetch_note_detail.json` | 小红书 | 新版笔记详情 | 理想入口 `body.data.data` | 0 | 样本 HTTP 成功但业务返回 `data=null`，目前仅原样保存；成功时可补全 `contents.body/media` |
| `13_xhs_app_v2_get_note_comments.json` | 小红书 | 笔记评论 | `body.data.data.comments[]`，以及 `sub_comments[]` | 4 个一级评论 | `comments`，二级评论记录 `parent_comment_id` |
| `14_xhs_app_v2_get_user_info.json` | 小红书 | 博主/车商主页详情 | `body.data.data` | 1 | `accounts` |
| `15_xhs_app_v2_get_user_posted_notes.json` | 小红书 | 用户历史笔记流 | `body.data.data.notes[]` | 20 | `contents` |
| `16_xhs_competitor_monitoring_simulation.json` | 小红书 | 竞品轮询模拟产物 | `scanned_notes[]`、`all_comments_sample[]`、`leads_identified[]` | 4 条 lead | `pipeline_batches`、`leads`，也可回填 `contents/comments` |

## 二、各 JSON 的字段说明

### 00 Manifest

用途：描述一次采样运行的关键词、种子视频/账号/笔记 ID，以及每个文件的 HTTP 状态。

关键字段：

- `keyword`：本批次搜索词，例如“武汉 二手车 现车”。
- `generated_at`：生成时间。
- `seed_aweme_id`、`seed_sec_uid`：后续评论和用户作品流的种子。
- `xhs_seed_note_id`、`xhs_seed_user_id`：小红书链路种子。
- `files[]`：每个输出文件对应的 API、状态和路径。

落库建议：创建一条 `crawl_runs`，每个 `files[]` 创建一条 `crawl_requests`。

### 01/02 抖音视频搜索

用途：通过关键词找到相关视频，用于发现竞品内容、作者账号、话题和后续评论抓取目标。

主字段：

- 内容 ID：`aweme_id`
- 标题/文案：`desc`
- 发布时间：`create_time`
- 作者：`author.uid`、`author.sec_uid`、`author.unique_id`、`author.nickname`
- 指标：`statistics.comment_count`、`digg_count`、`share_count`、`collect_count`
- 话题：`text_extra[].hashtag_id`、`hashtag_name`

落库建议：

- `accounts`：按 `platform='douyin' + platform_account_id=author.sec_uid` upsert。
- `contents`：按 `platform='douyin' + platform_content_id=aweme_id` upsert，`content_type='video'`。
- `topics`/`content_topics`：保存 hashtag。
- `raw_items`：每个 `aweme_info` 原样保存一份，便于字段变动后重放解析。

LLM 处理建议：对 `desc`、话题、作者认证、评论统计做“内容摘要、车型/城市/价格信号、竞品类型”标签。

### 03 抖音直播搜索

用途：通过关键词找到当前在播直播间和主播账号。

主字段：

- 直播间/内容 ID：`lives.aweme_id`、`lives.room_id_str`
- 标题：`rawdata` 内有 `title`，外层常见 `author.nickname + 正在直播`
- 主播：`lives.author.sec_uid`、`nickname`、`uid`、`enterprise_verify_reason`
- 直播指标：`rawdata` 内 `stats.total_user`、`room_view_stats`

注意：README 写作 `lives.{...}` 是准确的；当前样本中 `lives` 是对象，不是数组。

落库建议：直播也写入 `contents`，`content_type='live_room'`，`platform_content_id=room_id_str`。主播写入 `accounts`。

LLM 处理建议：直播标题和认证信息可以用于判断是否是车商、城市、品牌/车型意图；弹幕 REST 不完整，后续若有浏览器观测结果，可作为 `comments/comment_type=live_chat` 落库。

### 04 抖音视频评论

用途：对指定 `aweme_id` 抓评论，是线索识别最重要的数据源。

主字段：

- 评论 ID：`cid`
- 父内容：顶层 `aweme_id` 或评论内 `aweme_id`
- 文本：`text`
- 时间：`create_time`
- 点赞：`digg_count`
- 回复数量：`reply_comment_total`
- 评论人：`user.sec_uid`、`user.unique_id`、`user.nickname`

落库建议：评论写入 `comments`，评论人写入 `accounts`。`comments.raw_item_id` 指向对应 `raw_items`。

LLM 处理建议：重点做“购车/卖车/询价/金融/月供/首付/置换/到店”意向识别，并提取城市、预算、车型、联系方式暗示。

### 05/06/08 抖音账号与主页内容

`05` 是指定账号的作品列表，`06` 是账号主页详情，`08` 是关键词搜账号。

账号关键字段：

- 抖音账号主键建议用 `sec_uid`，因为多数接口稳定返回它。
- 展示 ID：`unique_id` 或 `short_id`
- 昵称：`nickname`、`nick_name`
- 认证：`enterprise_verify_reason`
- 简介：`signature`
- 指标：`follower_count`/`fans_cnt`、`aweme_count`/`publish_cnt`、`total_favorited`/`like_cnt`
- 城市/IP：`ip_location`、`city`、`location`

落库建议：所有账号入口都 upsert 到同一张 `accounts`，字段不足时保留旧值，`raw_profile` 保存最新完整 JSON。

LLM 处理建议：对账号做“是否车商、主营城市、主营品牌/车型、竞品优先级、是否企业认证”等画像。

### 07 抖音话题搜索

用途：根据关键词发现 hashtag，后续可用话题 ID 扩展内容池。

主字段：

- 话题 ID：`challenge_info.cid`
- 话题名：`challenge_info.cha_name`
- 描述：`challenge_info.desc`
- 浏览量：`challenge_info.view_count`
- 参与用户数：`challenge_info.user_count`
- 分享链接：`challenge_info.share_info.share_url`

落库建议：写入 `topics(topic_type='hashtag')`。如果话题里有作者信息，也可 upsert `accounts`。

LLM 处理建议：给话题打行业相关性、城市相关性、竞品监控价值标签。

### 09/16 竞品监控模拟产物

用途：这两个文件已经把“竞品账号、扫描内容、评论样本、线索识别结果”组织成业务 pipeline 输出。它们不是单一 API 返回，而是端到端流程样例。

主字段：

- `simulation_meta`：批次时间、竞品账号、扫描内容数量、评论数量、识别线索数。
- `competitor_profile`：竞品账号快照。
- `scanned_posts[]` / `scanned_notes[]`：本次扫描到的内容摘要。
- `all_comments_sample[]`：用于识别的评论样本。
- `leads_identified[]`：已经提炼出的线索。

落库建议：

- `pipeline_batches`：保存一次竞品监控运行。
- `leads`：保存 `leads_identified[]`。
- `contents/comments/accounts`：可以从模拟产物回填，但要以平台原始 ID 做 upsert，避免重复。

LLM 处理建议：这类文件可以作为 prompt/评测样本，验证新的 LLM 标签体系是否能复现 `intent_level` 和 `judgement`。

### 11/12/15 小红书笔记

`11` 是关键词搜索笔记，`15` 是用户主页笔记流，`12` 是详情接口。

笔记关键字段：

- 笔记 ID：`id`
- 标题：`title` 或 `display_title`
- 正文：`desc`
- 类型：`type`，例如 `normal`、`video`
- 发布时间：`timestamp` 或 `create_time`
- 作者：`user.userid`、`user.nickname`、`user.red_id`
- 指标：`comments_count`、`liked_count`/`likes`、`shared_count`、`collected_count`
- 图片：`images_list[]`
- 视频：`video_info_v2`、`widgets_context` 中的视频信息
- XSec：`xsec_token`，详情接口需要

注意：

- `12_xhs_web_get_note_info_v2.json` 当前 HTTP 400，业务数据为空。
- `12_xhs_web_v3_fetch_note_detail.json` 当前 HTTP 200，但 TikHub 返回小红书业务错误 `code=300031`，`body.data.data=null`。导入时只保存原始请求，不写业务表；等接口成功后再用它补充正文和高清媒体。

落库建议：笔记统一写入 `contents`，`platform='xhs'`，`content_type='note'` 或 `video_note`。

LLM 处理建议：对标题、正文、图片/视频 OCR、评论指标做“卖车内容、车型、价格、城市、是否竞品广告、获客价值”标签。

### 13 小红书评论

用途：抓取笔记评论和二级回复。

主字段：

- 评论 ID：`id`
- 父笔记：`note_id`
- 评论正文：`content`
- 时间：`time`
- 点赞：`like_count`
- 评论人：`user.userid`、`user.red_id`、`user.nickname`
- 二级评论：`sub_comments[]`

落库建议：一级评论写 `comments.parent_comment_id=null`，二级评论写 `parent_comment_id` 指向一级评论。评论人写 `accounts`。

LLM 处理建议：小红书评论往往有“多少、首付、月供、在哪、私信”等短文本，建议用评论上下文一起送入 LLM：`评论文本 + 笔记标题 + 笔记正文摘要 + 作者账号画像`。

### 14 小红书用户详情

用途：补全博主/车商主页画像。

主字段：

- 用户 ID：`userid`
- 小红书号：`red_id`
- 昵称：`nickname`
- 简介：`desc`
- 粉丝/关注：`fans`、`follows`
- 获赞收藏互动：`interactions`
- 位置/IP：`location`、`ip_location`
- 认证：`red_official_verified`、`red_official_full_name`、`red_official_verify_content`

落库建议：upsert `accounts`，`platform_account_id=userid`，`handle=red_id`。

## 三、推荐数据库结构

### 设计分层

建议分三层：

- 原始层：`crawl_runs`、`crawl_requests`、`raw_items`。保证所有 JSON 可追溯、可重放。
- 业务层：`accounts`、`contents`、`comments`、`topics`、`media_assets`、`leads`。给产品查询和运营看板使用。
- 智能层：`llm_jobs`、`llm_annotations`。保存模型、prompt 版本、标签、摘要、置信度和结构化抽取结果。

### PostgreSQL DDL 建议

```sql
create extension if not exists pgcrypto;

create table crawl_runs (
  id uuid primary key default gen_random_uuid(),
  source varchar(50) not null default 'tikhub',
  keyword text,
  generated_at timestamptz,
  seed_aweme_id text,
  seed_sec_uid text,
  xhs_seed_note_id text,
  xhs_seed_user_id text,
  manifest jsonb not null,
  created_at timestamptz not null default now()
);

create table crawl_requests (
  id uuid primary key default gen_random_uuid(),
  crawl_run_id uuid references crawl_runs(id) on delete set null,
  platform varchar(20),
  api_name text,
  method varchar(10),
  endpoint text,
  source_file text,
  http_status int,
  ok boolean,
  request_params jsonb,
  raw_response jsonb not null,
  requested_at timestamptz,
  created_at timestamptz not null default now(),
  unique (source_file)
);

create table raw_items (
  id uuid primary key default gen_random_uuid(),
  crawl_request_id uuid references crawl_requests(id) on delete cascade,
  platform varchar(20) not null,
  item_type varchar(40) not null,
  external_id text,
  parent_external_id text,
  author_external_id text,
  content_text text,
  published_at timestamptz,
  captured_at timestamptz not null default now(),
  raw jsonb not null,
  normalized_table text,
  normalized_id uuid
);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  platform_account_id text not null,
  handle text,
  nickname text,
  avatar_url text,
  bio text,
  city text,
  ip_location text,
  verified boolean,
  verification_text text,
  follower_count bigint,
  following_count bigint,
  content_count bigint,
  total_liked_count bigint,
  raw_profile jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_account_id)
);

create table contents (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  platform_content_id text not null,
  content_type varchar(30) not null,
  author_account_id uuid references accounts(id) on delete set null,
  title text,
  body text,
  canonical_url text,
  published_at timestamptz,
  city text,
  metrics jsonb not null default '{}'::jsonb,
  raw_item_id uuid references raw_items(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_content_id)
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  platform_comment_id text not null,
  content_id uuid references contents(id) on delete cascade,
  parent_comment_id uuid references comments(id) on delete cascade,
  author_account_id uuid references accounts(id) on delete set null,
  body text not null,
  like_count bigint,
  reply_count bigint,
  published_at timestamptz,
  raw_item_id uuid references raw_items(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_comment_id)
);

create table topics (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  platform_topic_id text not null,
  topic_type varchar(30) not null default 'hashtag',
  name text not null,
  description text,
  metrics jsonb not null default '{}'::jsonb,
  raw jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (platform, platform_topic_id)
);

create table content_topics (
  content_id uuid references contents(id) on delete cascade,
  topic_id uuid references topics(id) on delete cascade,
  primary key (content_id, topic_id)
);

create table media_assets (
  id uuid primary key default gen_random_uuid(),
  content_id uuid references contents(id) on delete cascade,
  media_type varchar(20) not null,
  url text,
  thumbnail_url text,
  width int,
  height int,
  duration_ms int,
  sort_order int,
  raw jsonb,
  created_at timestamptz not null default now()
);

create table pipeline_batches (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  batch_type varchar(50) not null,
  competitor_account_id uuid references accounts(id) on delete set null,
  generated_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  raw jsonb not null,
  created_at timestamptz not null default now()
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  platform varchar(20) not null,
  lead_key text not null,
  source_content_id uuid references contents(id) on delete set null,
  source_comment_id uuid references comments(id) on delete set null,
  commenter_account_id uuid references accounts(id) on delete set null,
  city text,
  own_brand text,
  own_series text,
  competitor_brand text,
  competitor_series text,
  intent_level varchar(20),
  judgement text,
  captured_at timestamptz,
  monitoring_batch text,
  raw jsonb not null,
  created_at timestamptz not null default now(),
  unique (platform, lead_key)
);

create table llm_jobs (
  id uuid primary key default gen_random_uuid(),
  job_type varchar(50) not null,
  subject_type varchar(30) not null,
  subject_id uuid not null,
  status varchar(20) not null default 'pending',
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
  subject_type varchar(30) not null,
  subject_id uuid not null,
  task_type varchar(50) not null,
  model text not null,
  prompt_version text not null,
  language varchar(20),
  summary text,
  tags text[] not null default '{}',
  confidence numeric(5,4),
  result jsonb not null,
  input_snapshot jsonb,
  created_at timestamptz not null default now(),
  unique (subject_type, subject_id, task_type, model, prompt_version)
);
```

### 推荐索引

```sql
create index idx_raw_items_platform_type on raw_items(platform, item_type);
create index idx_raw_items_raw_gin on raw_items using gin(raw);
create unique index idx_raw_items_unique_external
  on raw_items(platform, item_type, external_id, coalesce(parent_external_id, ''))
  where external_id is not null;

create index idx_accounts_platform_nickname on accounts(platform, nickname);
create index idx_contents_author on contents(author_account_id);
create index idx_contents_published_at on contents(platform, published_at desc);
create index idx_contents_metrics_gin on contents using gin(metrics);
create index idx_comments_content on comments(content_id);
create index idx_comments_published_at on comments(platform, published_at desc);
create index idx_topics_name on topics(platform, name);

create index idx_llm_jobs_status_priority on llm_jobs(status, priority, created_at);
create index idx_llm_annotations_subject on llm_annotations(subject_type, subject_id);
create index idx_llm_annotations_tags on llm_annotations using gin(tags);
create index idx_llm_annotations_result_gin on llm_annotations using gin(result);
```

## 四、LLM 标签与摘要设计

建议不要把 LLM 字段直接塞进 `contents` 或 `comments` 主表，因为 prompt 和模型会持续变化。使用 `llm_annotations` 可以保留多版本结果。

推荐的 `task_type`：

- `account_profile`：账号画像，判断是否车商、城市、主营品牌/车型、认证可信度。
- `content_summary`：视频/笔记/直播摘要，提取卖点、车型、价格、城市。
- `comment_intent`：评论意向识别，输出强/中/弱/无意向。
- `lead_extract`：从评论和上下文中提取线索字段。
- `topic_relevance`：话题与业务相关度。

推荐 `result` JSON 结构：

```json
{
  "summary": "用户询问首付和月供，存在明确购车金融方案需求。",
  "tags": ["询价", "首付", "月供", "强意向", "武汉"],
  "intent_level": "强",
  "entities": {
    "city": "武汉",
    "brand": null,
    "series": null,
    "budget": null,
    "finance_terms": ["首付", "月供"]
  },
  "next_action": "建议私信，优先询问预算和是否接受分期。",
  "confidence": 0.91
}
```

评论级 LLM 输入建议包含上下文：

```json
{
  "comment": {
    "text": "老哥，这款车首付大概多少钱？月供怎么算？",
    "published_at": "2026-05-20T16:06:42Z"
  },
  "content": {
    "title": "谁说国外没有信息差？",
    "summary": "二手车出口/批发相关内容",
    "platform": "xhs"
  },
  "author_account": {
    "nickname": "武汉天之渊汽车服务有限公司",
    "profile_tags": ["车商", "武汉"]
  }
}
```

## 五、导入顺序建议

1. 读取 `00_manifest.json`，创建 `crawl_runs` 和 `crawl_requests`。
2. 每个 API 文件先保存完整 `raw_response` 到 `crawl_requests`。
3. 按本文档的解析入口拆出单条 `raw_items`。
4. 从 `raw_items` upsert `accounts`、`contents`、`comments`、`topics`、`media_assets`。
5. 对 `contents`、`comments`、`accounts` 创建 `llm_jobs`。
6. LLM 任务完成后写入 `llm_annotations`；如果达到线索阈值，再写入 `leads`。

## 六、实现注意事项

- 平台 ID 必须用字符串保存，不能用数字；抖音和小红书 ID 经常超过 JavaScript 安全整数范围。
- 时间戳同时存在秒和毫秒：抖音 `create_time` 多为秒，小红书 `update_time` 可能是毫秒。
- `02`、`12` 这类“HTTP 成功但业务数据为空/局部为空”的文件不能直接判定为可入业务表，要以解析入口是否存在为准。
- `raw_items` 是抗接口变动的保险层。即使业务解析失败，也应保存原始单项或原始响应，方便之后重放。
- 评论线索最好以 `comment + source content + account profile` 联合判断，短评论单独送 LLM 容易误判。
- `leads` 是业务结果表，不建议替代 `llm_annotations`；同一评论可能经过多个模型/prompt 版本产生不同判断。
