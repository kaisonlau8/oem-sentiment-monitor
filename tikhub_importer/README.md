# TikHub Importer (OEM)

> 子项目之一，本仓库为 OEM 舆情监控独立部署。**本机同时部署 LeadsHunter，端口/容器名与其完全隔离**（见下方连接信息，端口为 55434，非 LeadsHunter 的 55432）。

导入 `tikhub_search_validation` 这类 TikHub JSON 到 PostgreSQL。这个模块遵照 `tikhub_search_validation/IMPORT_SCRIPT_AND_SCHEMA_DESIGN.md` 实现：先完整保存原始 JSON，再把账号、内容、评论、话题、媒体、线索等对象归一到业务表，最后可选创建 LLM 处理任务。

> **重要（2026-07-03 P0 事故后新增）**：务必使用 `docker compose -p skyeye-tikhub-importer up -d` 显式指定 project 名启动，不要省略 `-p`。本目录与 LeadsHunter 仓库中同名的 `tikhub_importer/` 目录曾经共享完全相同的容器名/端口/volume 配置，一旦省略 `-p` 且两边目录名相同，会导致 compose project 命名空间冲突，重演 2026-07-03 的数据丢失事故（详见 `../docs/incident-2026-07-03-oem-data-loss-postmortem.md`）。

## 连接信息

TablePlus 选择 PostgreSQL：

```text
Host/Address: 127.0.0.1
Port: 55434
User: leadshunter
Password: leadshunter
Database: leadshunter
```

默认连接串：

```bash
postgres://leadshunter:leadshunter@localhost:55434/leadshunter
```

## 运行

启动数据库（务必带 `-p` 指定独立 project 名）：

```bash
docker compose -p skyeye-tikhub-importer up -d
```

建表：

```bash
npm install
DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55434/leadshunter npm run schema:apply
```

导入样本：

```bash
DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55434/leadshunter npm run import:samples
```

导入任意目录：

```bash
DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55434/leadshunter \
  npm run import -- --input /path/to/json-dir --create-llm-jobs true
```

## 数据库总览

| 表 | 作用 |
|---|---|
| `crawl_runs` | 一次目录导入/爬虫采集批次 |
| `crawl_files` | 每个 JSON 文件或 API 响应的完整原文 |
| `raw_items` | 从 API 响应里拆出的单条原始对象 |
| `accounts` | 抖音/小红书账号、作者、评论用户 |
| `contents` | 抖音视频、抖音直播间、小红书笔记 |
| `comments` | 抖音/小红书评论，含小红书二级评论 |
| `topics` | 抖音话题/hashtag，预留小红书标签 |
| `content_topics` | 内容与话题的多对多关系 |
| `media_assets` | 内容关联的封面、图片、视频、直播流 |
| `search_queries` | 搜索词和搜索结果的关系 |
| `pipeline_batches` | 竞品监控 pipeline 的一次运行 |
| `leads` | 已识别的业务线索 |
| `llm_jobs` | 待执行的 LLM 摘要/标签/意向判断任务 |
| `llm_annotations` | LLM 已产出的摘要、标签、结构化结果 |
| `import_errors` | 导入过程中的 warning/error |

核心关系：

```text
crawl_runs 1 -> N crawl_files 1 -> N raw_items
accounts 1 -> N contents
contents 1 -> N comments
contents N -> N topics via content_topics
contents 1 -> N media_assets
pipeline_batches 1 -> N leads
accounts/contents/comments/topics/leads 1 -> N llm_jobs 或 llm_annotations
```

## 字段字典

### `crawl_runs`

一次导入批次。导入目录时会先创建一条记录。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 批次主键，被 `crawl_files.crawl_run_id` 引用 |
| `source` | 固定值 `tikhub` | 标记数据来源 |
| `run_type` | 导入脚本参数/默认值 `directory_import` | 区分目录导入、正式爬虫运行、手动导入 |
| `keyword` | `00_manifest.json.keyword` | 本批样本或爬虫批次的搜索词 |
| `generated_at` | `00_manifest.json.generated_at` | 样本生成时间 |
| `seed_aweme_id` | `00_manifest.json.seed_aweme_id` | 抖音评论抓取/顺藤摸瓜的种子视频 ID |
| `seed_sec_uid` | `00_manifest.json.seed_sec_uid` | 抖音用户作品流/主页抓取的种子账号 ID |
| `xhs_seed_note_id` | `00_manifest.json.xhs_seed_note_id` | 小红书评论/详情抓取的种子笔记 ID |
| `xhs_seed_user_id` | `00_manifest.json.xhs_seed_user_id` | 小红书用户主页作品流的种子用户 ID |
| `input_path` | CLI `--input` | 记录本次导入的目录或文件路径 |
| `manifest` | `00_manifest.json` 完整 JSON | 保留批次索引原文，方便复查 |
| `created_at` | 数据库默认时间 | 入库时间 |

### `crawl_files`

每个 JSON 文件/API 响应一条。即使业务解析失败，也会保存完整 `raw_response`。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 文件主键，被 `raw_items`、`search_queries`、`pipeline_batches`、`import_errors` 引用 |
| `crawl_run_id` | 当前 `crawl_runs.id` | 归属导入批次 |
| `platform` | classifier 根据 JSON 类型判断 | `douyin`、`xhs`、`mixed`、`unknown` |
| `json_type` | 文件名或结构签名 | 17 类 JSON 类型编码，如 `douyin_video_search_v2` |
| `api_name` | `meta.url`、`body.router` 或类型名 | 展示接口/产物名称 |
| `method` | `meta.method` 或脚本推断 | GET、POST、PIPELINE、MANIFEST |
| `endpoint` | `meta.url` 或 `body.router` | API 路径/URL |
| `source_file` | 本地文件路径 | 定位原始文件 |
| `keyword` | 顶层 `keyword`、`meta.request_body.keyword`、`body.params.keyword` | 搜索类 JSON 的关键词 |
| `http_status` | `meta.http_status` 或 `body.code` | HTTP/API 状态码 |
| `ok` | `meta.ok` 或 `body.code === 200` | HTTP/API 层是否成功 |
| `business_status` | `body.data.error` 等业务错误 | 记录 HTTP 成功但业务失败的原因，例如小红书详情为空 |
| `request_params` | `meta.request_body` 或 `body.params` | 请求参数，便于重放 |
| `raw_response` | 当前 JSON 完整内容 | 原始层，字段解析失败时仍可追溯 |
| `file_hash` | 文件内容 sha256 | 幂等导入，同一文件不重复建 `crawl_files` |
| `created_at` | 数据库默认时间 | 入库时间 |

### `raw_items`

从文件中拆出来的单条原始对象，例如一条视频、一条评论、一个账号、一个话题。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | raw item 主键，被业务表的 `raw_item_id` 引用 |
| `crawl_file_id` | 当前 `crawl_files.id` | 指回来源 JSON 文件 |
| `platform` | parser 输出 | 平台 |
| `item_type` | parser 输出 | 原始对象类型，如 `content.video`、`comment`、`account.profile` |
| `external_id` | 平台原始 ID | 该 raw item 的去重 ID，如 `aweme_id`、`note.id`、`cid` |
| `parent_external_id` | 父对象平台 ID | 评论所属内容 ID、二级评论父级关系等 |
| `author_external_id` | 作者/评论人平台 ID | 后续关联账号 |
| `content_text` | 原文正文/标题/评论文本 | 便于全文检索和调试 |
| `published_at` | 原始时间字段归一 | 内容发布时间或评论时间 |
| `raw` | 单条原始 JSON | 保存拆出的原始对象 |
| `normalized_table` | 导入脚本回写 | 已归一到哪张业务表，如 `contents` |
| `normalized_id` | 导入脚本回写 | 对应业务表记录 ID |
| `created_at` | 数据库默认时间 | 入库时间 |

### `accounts`

账号统一表。内容作者、直播主播、评论用户、搜索出来的账号都进入这里。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 账号主键，被内容、评论、线索引用 |
| `platform` | parser 输出 | `douyin` 或 `xhs` |
| `platform_account_id` | 抖音优先 `sec_uid`，小红书 `userid` | 平台账号唯一键 |
| `alternate_platform_id` | 抖音 `uid/id_str`、小红书其它 ID | 辅助追踪不同接口里的账号 ID |
| `handle` | 抖音 `unique_id/short_id/display_id`，小红书 `red_id` | 用户可见账号号 |
| `nickname` | `author.nickname`、`user.nickname`、`nick_name` | 昵称展示和搜索 |
| `avatar_url` | 头像 URL 字段，如 `avatar_thumb.url_list[0]`、`images` | 展示头像 |
| `bio` | 抖音 `signature`，小红书 `desc` | 账号简介，用于账号画像 |
| `city` | `city`、`location_city`、小红书 `location` | 城市归属或展示城市 |
| `province` | 抖音 `province` | 省份 |
| `ip_location` | `ip_location` | IP 属地 |
| `verified` | 认证字段推断 | 是否认证账号 |
| `verification_text` | `enterprise_verify_reason`、小红书官方认证文案 | 企业/官方认证名称 |
| `follower_count` | `follower_count`、`fans_cnt`、小红书 `fans` | 粉丝数 |
| `following_count` | `following_count`、小红书 `follows` | 关注数 |
| `content_count` | `aweme_count`、`publish_cnt`、小红书笔记统计 | 作品/笔记数 |
| `total_liked_count` | `total_favorited`、`like_cnt`、小红书 `interactions` | 账号总获赞/互动 |
| `profile_url` | 小红书 `share_link` 等 | 主页链接 |
| `raw_profile` | 最近一次账号原始 JSON | 账号字段变动时可回放 |
| `first_seen_at` | 数据库默认时间 | 第一次发现 |
| `last_seen_at` | upsert 更新时间 | 最近一次发现/更新 |

账号来源包括：抖音 `01/03/04/05/06/08/09`，小红书 `11/13/14/15/16`。

### `contents`

内容统一表。抖音视频、抖音直播间、小红书图文/视频笔记都在这里。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 内容主键，被评论、媒体、话题、线索引用 |
| `platform` | parser 输出 | `douyin` 或 `xhs` |
| `platform_content_id` | 抖音 `aweme_id/room_id_str`，小红书 `note.id` | 平台内容唯一键 |
| `content_type` | parser 判断 | `video`、`live_room`、`note`、`video_note` |
| `author_account_id` | 作者账号 upsert 后的 `accounts.id` | 关联作者/主播 |
| `title` | 抖音 `desc` 截断，小红书 `title/display_title`，直播标题 | 列表展示和检索 |
| `body` | 抖音 `desc`，小红书 `desc`，直播认证/标题信息 | LLM 摘要、标签、线索判断输入 |
| `canonical_url` | 脚本拼接或原始 `share_url` | 标准访问链接 |
| `published_at` | `create_time`、`timestamp`、`publish_time` 等 | 发布时间 |
| `city` | 内容城市、作者城市、IP 属地 | 城市筛选/线索归属 |
| `metrics` | `statistics`、小红书互动字段、直播 stats | 点赞、评论、收藏、分享、播放等指标 |
| `source_keyword` | 搜索类文件里的关键词 | 首次通过哪个关键词发现 |
| `xsec_token` | 小红书搜索笔记 `xsec_token` | 后续调用小红书详情接口 |
| `raw_item_id` | 对应 `raw_items.id` | 指回单条原始内容 |
| `raw_latest` | 最近一次内容原始 JSON | 保存最新内容快照 |
| `first_seen_at` | 数据库默认时间 | 第一次发现 |
| `last_seen_at` | upsert 更新时间 | 最近一次发现/更新 |

内容来源包括：抖音 `01/02/03/05/09`，小红书 `11/12成功时/15/16`。当前两个 `12` 样本业务数据为空，只保存到 `crawl_files` 和 `import_errors`。

### `comments`

评论统一表，兼容一级评论、二级评论、未来直播弹幕。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 评论主键，被线索和 LLM 任务引用 |
| `platform` | parser 输出 | 平台 |
| `platform_comment_id` | 抖音 `cid`，小红书 `id` | 平台评论唯一键 |
| `content_id` | 通过父内容 ID 查 `contents.id` | 评论属于哪条视频/笔记/直播 |
| `parent_comment_id` | 小红书 `sub_comments[]` 的父评论 | 二级评论关系；一级评论为空 |
| `author_account_id` | 评论用户 upsert 后的 `accounts.id` | 评论人 |
| `comment_type` | parser 判断 | `comment`、`reply`、预留 `live_chat` |
| `body` | 抖音 `text`，小红书 `content` | 评论正文，是线索识别核心输入 |
| `like_count` | `digg_count`、`like_count` | 评论点赞数 |
| `reply_count` | `reply_comment_total`、`sub_comment_count` | 回复数 |
| `published_at` | `create_time`、`time` | 评论时间 |
| `raw_item_id` | 对应 `raw_items.id` | 指回单条原始评论 |
| `raw_latest` | 最近一次评论原始 JSON | 保存最新评论快照 |
| `first_seen_at` | 数据库默认时间 | 第一次发现 |
| `last_seen_at` | upsert 更新时间 | 最近一次发现/更新 |

评论来源包括：抖音 `04/09`，小红书 `13/16`。

### `topics`

话题/标签表。当前主要来自抖音 hashtag 和 challenge。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 话题主键 |
| `platform` | parser 输出 | 平台 |
| `platform_topic_id` | `text_extra[].hashtag_id` 或 `challenge_info.cid` | 平台话题唯一键 |
| `topic_type` | parser 判断 | `hashtag`、`challenge`、预留 `tag` |
| `name` | `hashtag_name`、`challenge_info.cha_name` | 话题名 |
| `description` | `challenge_info.desc` | 话题描述 |
| `canonical_url` | `challenge_info.share_info.share_url` | 话题链接 |
| `metrics` | `view_count`、`user_count` 等 | 话题热度指标 |
| `raw` | 原始话题 JSON | 便于字段扩展 |
| `first_seen_at` | 数据库默认时间 | 第一次发现 |
| `last_seen_at` | upsert 更新时间 | 最近一次发现/更新 |

话题来源包括：抖音 `01/05` 的 `text_extra`，以及 `07` 的 `challenge_info`。

### `content_topics`

内容和话题的多对多关系表。

| 字段 | 来源 | 用途 |
|---|---|---|
| `content_id` | `contents.id` | 关联内容 |
| `topic_id` | `topics.id` | 关联话题 |
| `source` | parser 输出 | 关系来源，如 `text_extra`、`challenge_search`、未来可用 `llm_extracted` |

### `media_assets`

媒体资源表。用于保存内容关联的封面、图片、视频流、直播流。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 媒体主键 |
| `content_id` | `contents.id` | 所属内容 |
| `media_type` | parser 判断 | `cover`、`image`、`video`、`live_stream`、预留 `subtitle` |
| `url` | 抖音 `url_list[0]`、小红书 `url_size_large/master_url`、直播流 URL | 原始媒体地址 |
| `thumbnail_url` | 小红书图片 `url`、视频缩略图等 | 缩略图 |
| `width` | 原始媒体宽度 | 展示/下载辅助 |
| `height` | 原始媒体高度 | 展示/下载辅助 |
| `duration_ms` | 抖音 `duration`、小红书视频 `duration` | 视频时长 |
| `sort_order` | parser 数组顺序 | 多图/多视频排序 |
| `raw` | 原始媒体 JSON | 保存完整媒体元数据 |
| `created_at` | 数据库默认时间 | 入库时间 |

媒体来源包括：抖音视频 `video.cover/play_addr/images`、抖音直播 `stream_url`、小红书 `images_list/video_info_v2`。

### `search_queries`

搜索词和搜索结果的关系表。因为同一个账号/内容可以被多个关键词搜到，所以不只存在 `contents.source_keyword`。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 搜索关系主键 |
| `crawl_file_id` | 搜索 JSON 的 `crawl_files.id` | 指向搜索来源文件 |
| `platform` | parser 输出 | 平台 |
| `keyword` | `crawl_files.keyword` | 搜索词 |
| `search_type` | parser 判断 | `video`、`live`、`user`、`topic`、`note` |
| `result_table` | parser 输出 | 搜索结果落在哪张表：`contents`、`accounts`、`topics` |
| `result_id` | 对应业务表 ID | 搜索结果 ID |
| `rank` | 搜索结果数组下标 | 搜索排序位置 |
| `raw_context` | 搜索结果外层上下文 | `card_id`、`data_id`、`model_type` 等搜索上下文 |
| `created_at` | 数据库默认时间 | 入库时间 |

来源包括：抖音 `01/02/03/07/08`，小红书 `11`。

### `pipeline_batches`

竞品监控 pipeline 的一次运行。当前对应 `09` 和 `16` 两个模拟产物。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | pipeline 批次主键 |
| `crawl_file_id` | pipeline JSON 的 `crawl_files.id` | 指向来源文件 |
| `platform` | parser 输出 | 抖音或小红书 |
| `batch_type` | 固定 `competitor_monitoring` | pipeline 类型 |
| `competitor_account_id` | `competitor_profile` upsert 后的 `accounts.id` | 被监控竞品账号 |
| `generated_at` | `simulation_meta.generated_at` | pipeline 生成时间 |
| `stats` | `simulation_meta` 摘要字段 | 扫描内容数、评论数、线索数等统计 |
| `raw` | pipeline 完整 JSON | 保留完整模拟/运行结果 |
| `created_at` | 数据库默认时间 | 入库时间 |

### `leads`

线索表。它是业务结果，不替代 `llm_annotations`；同一评论的多版本模型判断应该存在 LLM 表里。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 线索主键 |
| `platform` | parser 输出 | 平台 |
| `lead_key` | `leads_identified[].lead_key` | 线索唯一键 |
| `pipeline_batch_id` | `pipeline_batches.id` | 来源 pipeline 批次 |
| `source_content_id` | 通过 `source_post_id` 查 `contents.id` | 来源视频/笔记 |
| `source_comment_id` | 通过 lead/comment ID 查 `comments.id` | 来源评论 |
| `commenter_account_id` | 通过 `commenter_sec_uid/commenter_id` 查 `accounts.id` | 线索用户 |
| `city` | `leads_identified[].city` | 线索城市 |
| `own_brand` | `leads_identified[].own_brand` | 我方品牌 |
| `own_series` | `leads_identified[].own_series` | 我方车系 |
| `competitor_brand` | `leads_identified[].competitor_brand` | 竞品品牌/账号名 |
| `competitor_series` | `leads_identified[].competitor_series` | 竞品车系 |
| `intent_level` | `leads_identified[].intent_level` | 意向等级：强/中/弱等 |
| `judgement` | `leads_identified[].judgement` | 判断理由 |
| `next_action` | lead 或未来 LLM 输出 | 下一步跟进建议 |
| `captured_at` | `leads_identified[].captured_at` | 线索捕获时间 |
| `monitoring_batch` | `leads_identified[].monitoring_batch` | 业务批次 |
| `raw` | 单条 lead 原始 JSON | 保留完整业务输出 |
| `created_at` | 数据库默认时间 | 入库时间 |

来源：抖音 `09_competitor_monitoring_simulation.json`，小红书 `16_xhs_competitor_monitoring_simulation.json`。

### `llm_jobs`

LLM 任务队列表。导入时如果启用 `--create-llm-jobs true`，会为账号、内容、评论、线索创建待处理任务。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | LLM 任务主键 |
| `job_type` | 导入脚本生成 | `account_profile`、`content_summary`、`comment_intent`、`topic_relevance`、`lead_verify` |
| `subject_table` | 导入脚本生成 | 任务对象所在表，如 `comments` |
| `subject_id` | 业务表记录 ID | 任务对象 ID |
| `status` | 默认 `pending` | 任务状态 |
| `priority` | 默认 `100` | 执行优先级 |
| `model` | CLI `--model` 或默认 `pending` | 计划使用的模型 |
| `prompt_version` | CLI `--prompt-version` 或默认 `v1` | prompt 版本 |
| `input_hash` | 脚本生成 sha256 | 幂等和输入版本追踪 |
| `error` | LLM worker 写入 | 失败原因 |
| `created_at` | 数据库默认时间 | 任务创建时间 |
| `started_at` | LLM worker 写入 | 开始时间 |
| `finished_at` | LLM worker 写入 | 完成时间 |

### `llm_annotations`

LLM 结果表。当前导入脚本只创建 `llm_jobs`，不直接写 `llm_annotations`；后续 LLM worker 会写入这里。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | LLM 标注主键 |
| `subject_table` | LLM worker 写入 | 被标注对象所在表 |
| `subject_id` | LLM worker 写入 | 被标注对象 ID |
| `task_type` | LLM worker 写入 | 任务类型，如 `comment_intent` |
| `model` | LLM worker 写入 | 实际使用模型 |
| `prompt_version` | LLM worker 写入 | prompt 版本 |
| `summary` | LLM 输出 | 摘要文本 |
| `tags` | LLM 输出 | 标签数组 |
| `confidence` | LLM 输出或规则计算 | 置信度 |
| `result` | LLM 结构化输出 | 实体、意向等级、下一步动作等 JSON |
| `input_snapshot` | LLM worker 写入 | 送入模型的上下文快照 |
| `created_at` | 数据库默认时间 | 标注入库时间 |

### `import_errors`

导入 warning/error 表。设计目标是“坏数据不影响其它文件导入”。

| 字段 | 来源 | 用途 |
|---|---|---|
| `id` | 数据库生成 | 错误记录主键 |
| `crawl_file_id` | 当前文件 ID | 错误属于哪个 JSON 文件 |
| `raw_item_id` | 可选 raw item ID | 错误属于哪条原始对象 |
| `stage` | 导入脚本写入 | `classify`、`parse`、`normalize`、`upsert` |
| `error_code` | 导入脚本写入 | 机器可读错误码 |
| `message` | 导入脚本写入 | 人类可读错误说明 |
| `context` | 导入脚本写入 | 附加上下文 JSON |
| `created_at` | 数据库默认时间 | 记录时间 |

当前样本中有 2 条预期 warning：两个小红书 `12` 详情接口 HTTP/API 层保存成功，但业务数据为空，所以只保存 `crawl_files`，并在这里记录 `empty_xhs_note_detail`。

## 17 类 JSON 到表的映射

| JSON | 主要入口 | 主要入库表 |
|---|---|---|
| `00_manifest.json` | 顶层 `files[]` | `crawl_runs`、`crawl_files` |
| `01_douyin_fetch_video_search_v2.json` | `body.data.business_data[].data.aweme_info` | `accounts`、`contents`、`topics`、`content_topics`、`media_assets`、`search_queries` |
| `02_douyin_web_fetch_video_search_result_v2.json` | `body.data.business_data[].aweme_info` | 同 `01`，空项跳过 |
| `03_douyin_search_fetch_live_search_v1.json` | `body.data.data[].lives` | `accounts`、`contents(content_type=live_room)`、`media_assets`、`search_queries` |
| `04_douyin_web_fetch_video_comments.json` | `body.data.comments[]` | `accounts`、`comments` |
| `05_douyin_web_fetch_user_post_videos.json` | `body.data.aweme_list[]` | `accounts`、`contents`、`topics`、`content_topics`、`media_assets` |
| `06_douyin_web_handler_user_profile.json` | `body.data.user` | `accounts` |
| `07_douyin_search_fetch_challenge_search_v2.json` | `body.data.business_data[].data.challenge_info` | `topics`、`accounts`、`search_queries` |
| `08_douyin_search_fetch_user_search_v2.json` | `body.data.data.user_list[]` | `accounts`、`search_queries` |
| `09_competitor_monitoring_simulation.json` | `simulation_meta`、`scanned_posts[]`、`all_comments_sample[]`、`leads_identified[]` | `pipeline_batches`、`accounts`、`contents`、`comments`、`leads` |
| `11_xhs_app_v2_search_notes.json` | `body.data.data.items[].note` | `accounts`、`contents`、`media_assets`、`search_queries` |
| `12_xhs_web_get_note_info_v2.json` | 当前样本 `body.data=null` | `crawl_files`、`import_errors`；成功时补 `contents/media_assets` |
| `12_xhs_web_v3_fetch_note_detail.json` | 当前样本 `body.data.data=null` | `crawl_files`、`import_errors`；成功时补 `contents/media_assets` |
| `13_xhs_app_v2_get_note_comments.json` | `body.data.data.comments[]`、`sub_comments[]` | `accounts`、`comments` |
| `14_xhs_app_v2_get_user_info.json` | `body.data.data` | `accounts` |
| `15_xhs_app_v2_get_user_posted_notes.json` | `body.data.data.notes[]` | `accounts`、`contents`、`media_assets` |
| `16_xhs_competitor_monitoring_simulation.json` | `simulation_meta`、`scanned_notes[]`、`all_comments_sample[]`、`leads_identified[]` | `pipeline_batches`、`accounts`、`contents`、`comments`、`leads` |

## 常用检查 SQL

查看表计数：

```sql
select 'crawl_files' table_name, count(*) from crawl_files
union all select 'raw_items', count(*) from raw_items
union all select 'accounts', count(*) from accounts
union all select 'contents', count(*) from contents
union all select 'comments', count(*) from comments
union all select 'topics', count(*) from topics
union all select 'media_assets', count(*) from media_assets
union all select 'search_queries', count(*) from search_queries
union all select 'pipeline_batches', count(*) from pipeline_batches
union all select 'leads', count(*) from leads
union all select 'llm_jobs', count(*) from llm_jobs
order by table_name;
```

查看导入 warning/error：

```sql
select stage, error_code, count(*)
from import_errors
group by stage, error_code
order by stage, error_code;
```
