# 线索猎手 — 爬虫启动器需求文档（as-built 实况）

> 版本：v2.2（as-built） | 更新：2026-06-13 | 状态：M1–M5 已实现，M6 收尾中；阿里云生产已上线

本文档已从"需求规格"改写为 **as-built 实况**：正文描述当前真实实现，而非原始规划口径。整体项目架构见 [项目总览 README](../README.md)。

**关键架构决策（覆盖 2026-05-20 会议原方案）：**

- **数据库 = PostgreSQL**（非会议纪要里的 MySQL/阿里云）。
- **交付分两层**：本项目的 Vue 仪表板是**对内运营控制台**；面向客户的线索交付走**飞书（Lark）**，不在本仓库范围。
- **LLM 意向分析 agent 由他人（Jeff）负责**，不属于本项目交付物。本项目只负责把待分析对象写入 `llm_jobs` 队列（status=pending）供其消费。

**实现状态速览：**

| 模块 | 状态 |
|------|------|
| 后端 API（任务/数据/统计/配置） | ✅ 已实现 |
| TikHub 13 端点封装 + 速率/重试/分页/缓存 | ✅ 已实现 |
| 数据入库（解析器 + upsert，API 直通） | ✅ 已实现 |
| 任务引擎 + 状态机 + 三种编排 | ✅ 已实现 |
| 定时调度（node-cron + next_run_at + 失败兜底） | ✅ 已实现 |
| Vue 仪表板（8 页面） | ✅ 已实现 |
| 飞书多维表格配置同步（竞品/关键词） | ✅ 已实现（2026-06-11） |
| 飞书评论总表导出（评论 → Bitable） | ✅ 已实现（2026-06-13） |
| 阅后即焚短链（账号/Passkey + 一次性查看） | ✅ 已实现（2026-06-11）；域名规范化防 `//p/` 404（2026-06-12） |
| 评论来源组（竞品组/关键词组 ID） | ✅ 已实现（2026-06-12） |
| 阿里云 Ubuntu 生产迁移 | ✅ 已切流（2026-06-12） |
| 集成 + 单元测试（`npm test`，19 例） | ✅ 已实现 |
| 备用 API + JSON mapping + 报警 | ⏳ 未实现（头号风险，主责王远隆） |
| 线索池（一线索多卖 / 故障缓冲） | ⏳ 第二阶段 |
| 飞书客户交付面（线索推送） | ⏳ 规划中（他处） |

---

## 1. 产品定位

爬虫启动器（Crawler Launcher）是线索猎手系统的**运行中枢**，负责：

1. 调用 TikHub API 从抖音/小红书抓取公域数据
2. 将抓取结果实时写入 PostgreSQL（复用 `shared/` schema）
3. 提供 REST API 供仪表板操控爬虫任务
4. 提供 Web 仪表板（**对内运营控制台**）实现可视化监控与手动/自动调度

它是连接"数据采集"和"AI 分析"的桥梁——上游是 TikHub API，下游是 LLM 意向分析 agent（他人负责，经 `llm_jobs` 队列对接）。

---

## 2. 核心用例

### UC-1 关键词搜索爬取

```
用户在仪表板输入关键词（如"武汉 二手车 现车"）
→ 选择平台（抖音 / 小红书 / 全部）
→ 点击"启动搜索"
→ 系统依次调用视频搜索/笔记搜索 API
→ 搜索结果实时入库
→ 仪表板显示进度和结果统计
```

### UC-2 竞品账号监控

```
用户在仪表板配置竞品账号列表（sec_uid / user_id）
→ 选择监控深度（最近 N 条内容 + 评论）
→ 点击"启动监控"
→ 系统编排多步 API 调用：拉作品 → 拉评论 → 规则筛线索
→ 线索实时入库，仪表板显示识别到的线索
```

### UC-3 深度抓取（搜索结果的二次展开）

```
关键词搜索完成后
→ 用户在仪表板看到搜索结果列表
→ 勾选需要深挖的内容/账号
→ 点击"深度抓取"
→ 系统自动调用评论/作者主页/作者作品等 API
→ 全部数据入库
```

### UC-4 定时任务

```
用户配置定时规则（如每天 9:00 / 每 4 小时）
→ 选择任务模板（关键词搜索 / 竞品监控）
→ 系统按调度自动执行
→ 仪表板展示历史执行记录
```

### UC-5 仪表板总览

```
打开仪表板
→ 查看今日抓取统计（新增内容数/评论数/线索数）
→ 查看任务运行状态（运行中/排队/失败）
→ 查看最近识别的线索列表
→ 查看API 调用次数与配额
```

### UC-6 飞书多维表格配置同步

```
运营在飞书多维表格维护竞品组/竞品账号/关键词组/关键词
→ 在系统设置配置飞书 App ID、App Secret、多维表格链接
→ 可选：启用定时同步（Cron，默认每天 9:00）
→ 测试连接确认配置表 +「评论总表」齐全
→ 手动「同步全部」：拉取竞品/关键词 + 全量刷新评论到「评论总表」
→ 或在竞品/关键词页分别「从飞书同步」
→ 竞品/关键词写入本地 competitors / keywords 表
→ 评论由爬虫任务完成、Agent 评分完成后实时推送；Cron 兜底补未同步记录
```

**生产约束**：评论导出仅 `FEISHU_COMMENTS_SYNC_PRIMARY=true` 的实例执行（阿里云生产）；本机勿开启。

---

## 3. 功能规格

### 3.1 后端 API

#### 3.1.1 任务管理

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/tasks` | GET | 任务列表（支持筛选、分页） |
| `/api/tasks` | POST | 创建任务 |
| `/api/tasks/:id` | GET | 任务详情（含子步骤状态） |
| `/api/tasks/:id` | PATCH | 更新任务（暂停/恢复/取消） |
| `/api/tasks/:id` | DELETE | 删除任务（仅已完成/已取消的可删） |
| `/api/tasks/:id/logs` | GET | 任务执行日志 |
| `/api/tasks/:id/stats` | GET | 任务统计（新增账号/内容/评论/线索数） |

**任务类型（task_type）：**

| 类型 | 说明 | 输入参数 |
|------|------|---------|
| `keyword_search` | 关键词搜索 | `keyword`, `platform[]`, `max_pages` |
| `competitor_monitor` | 竞品账号监控 | `competitor_ids[]`, `platform`, `max_posts`, `fetch_comments` |
| `deep_crawl` | 深度抓取 | `platform`（douyin/xiaohongshu，**必填**）, `target_type`（content/account）, `target_ids[]` |
| `scheduled` | 定时任务 | `cron`, `task_template`（上述任一类型的参数模板） |

#### 3.1.2 爬虫控制

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/crawl/run` | POST | 立即执行一次抓取（同步/异步） |
| `/api/crawl/status` | GET | 当前运行状态 |
| `/api/crawl/cancel` | POST | 取消正在运行的抓取 |

#### 3.1.3 数据查询

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/accounts` | GET | 账号列表 |
| `/api/contents` | GET | 内容列表 |
| `/api/comments` | GET | 评论列表 |
| `/api/leads` | GET | 线索列表 |
| `/api/leads/:id` | GET | 线索详情 |
| `/api/stats/overview` | GET | 总览统计 |
| `/api/stats/trend` | GET | 趋势数据（按日/周/月） |

#### 3.1.4 配置管理

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/config/tikhub-token` | GET/PUT | TikHub API Token（GET 返回掩码） |
| `/api/config/rpm` | GET/PUT | API 速率上限（PUT 后热更，立即生效，1–100） |
| `/api/config/competitors` | GET/POST/PUT/DELETE | 竞品账号列表管理（含 `/import`、`/groups`） |
| `/api/config/keywords` | GET/POST/PUT/DELETE | 关键词列表管理（含 `/groups`） |
| `/api/config/schedules` | GET/POST/PUT/DELETE | 定时任务配置（含 `/:id/toggle`） |
| `/api/config/feishu` | GET/PUT | 飞书应用与多维表格配置（含定时同步 Cron；Secret 脱敏） |
| `/api/config/feishu/test` | POST | 测试飞书连接，返回数据表识别结果 |
| `/api/config/feishu/sync` | POST | 手动同步（`type`: `all` / `competitors` / `keywords` / `comments` / `cleanup-orphans`） |

#### 3.1.5 系统

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/health` | GET | 健康检查 |
| `/api/api-usage` | GET | TikHub API 调用量统计 |

### 3.2 TikHub API 调用层

封装 13 个 API 端点为可编程调用单元（见下表），每个端点包含：

- **请求构造**：参数校验 + HTTP 请求发送
- **响应处理**：状态码检查 + 业务状态检查 + 数据提取
- **分页迭代**：自动处理 `has_more` + `cursor`，支持 `max_pages` 上限
- **缓存利用**：记录 `cache_url`，24h 内重复请求优先走缓存
- **错误重试**：HTTP 400/429/5xx 自动重试（指数退避，最多 3 次）
- **速率控制**：可配置 RPM（每分钟请求数），默认 30 RPM

**端点清单：**

| 编号 | 平台 | 端点 | 方法 | 用途 | 依赖 |
|------|------|------|------|------|------|
| 01 | 抖音 | `/api/v1/douyin/search/fetch_video_search_v2` | POST | 视频搜索 | keyword |
| 02 | 抖音 | `/api/v1/douyin/web/fetch_video_search_result_v2` | GET | 视频搜索兜底 | keyword |
| 03 | 抖音 | `/api/v1/douyin/search/fetch_live_search_v1` | POST | 直播搜索 | keyword (8字段必填) |
| 04 | 抖音 | `/api/v1/douyin/web/fetch_video_comments` | GET | 视频评论 | aweme_id |
| 05 | 抖音 | `/api/v1/douyin/web/fetch_user_post_videos` | GET | 作者作品 | sec_user_id |
| 06 | 抖音 | `/api/v1/douyin/web/handler_user_profile` | GET | 作者主页 | sec_user_id |
| 07 | 抖音 | `/api/v1/douyin/search/fetch_challenge_search_v2` | POST | 话题搜索 | keyword |
| 08 | 抖音 | `/api/v1/douyin/search/fetch_user_search_v2` | POST | 账号搜索 | keyword |
| 11 | 小红书 | `/api/v1/xiaohongshu/app_v2/search_notes` | GET | 笔记搜索 | keyword |
| 12 | 小红书 | `/api/v1/xiaohongshu/web_v3/fetch_note_detail` | GET | 笔记详情 | note_id + xsec_token |
| 13 | 小红书 | `/api/v1/xiaohongshu/app_v2/get_note_comments` | GET | 笔记评论 | note_id |
| 14 | 小红书 | `/api/v1/xiaohongshu/app_v2/get_user_info` | GET | 用户信息 | user_id |
| 15 | 小红书 | `/api/v1/xiaohongshu/app_v2/get_user_posted_notes` | GET | 用户笔记 | user_id |

**编排流程（非单次 API，由多步组合）：**

| 编号 | 编排名称 | 步骤 |
|------|---------|------|
| 09 | 抖音竞品监控 | 05(拉作品) → 04(拉评论) → 规则筛线索 |
| 16 | 小红书竞品监控 | 11(搜索) → 13(评论) + 14(用户) + 15(用户笔记) → 规则筛线索 |

### 3.3 数据入库层

复用 `tikhub_importer` 已有的 schema 和解析逻辑，改造为 API 直通模式：

- **输入来源**：从 TikHub API 实时接收的 HTTP 响应 JSON（而非磁盘文件）
- **分类策略**：根据 API 端点直接映射 json_type（无需文件名探测）
- **解析器**：复用 `shared/parsers.mjs` 的 parser 函数（按 json_type 分发）
- **写入逻辑**：复用已有 upsert/merge 逻辑（coalesce 策略，幂等安全）
- **事务边界**：每个 API 响应一个事务，失败不影响其他

**关键改造点：**

| 原设计 | 新设计 | 原因 |
|--------|--------|------|
| 从磁盘读 JSON 文件 | 从 HTTP 响应获取 JSON | API 直通，无需落盘 |
| 文件名前缀分类 | API 端点映射分类 | 已知调用哪个 API，无需探测 |
| `crawl_files.source_file` 存文件路径 | 存储 API 端点标识符 | `api:douyin_video_search_v2:keyword=XXX` |
| `crawl_files.file_hash` 存文件 SHA-256 | 存储 HTTP 响应体 SHA-256 | 去重逻辑不变，只是输入来源变了 |
| 手动 `--input` 参数 | 由任务引擎自动驱动 | 自动化调度 |

### 3.4 前端仪表板

**技术栈**：Vue 3 + Vite + Element Plus + ECharts

**页面结构：**

```
┌─────────────────────────────────────────────────┐
│  线索猎手 · 仪表板                    [状态指示灯] │
├──────────┬──────────────────────────────────────┤
│          │                                      │
│  侧边栏   │  主内容区                             │
│          │                                      │
│ ▸ 总览    │  ┌────────────────────────────────┐  │
│ ▸ 爬虫任务 │  │  统计卡片                       │  │
│ ▸ 线索    │  │  今日内容 | 今日评论 | 今日线索   │  │
│ ▸ 数据浏览 │  │  运行中任务 | API 余额          │  │
│ ▸ 竞品配置 │  └────────────────────────────────┘  │
│ ▸ 关键词   │  ┌────────────────────────────────┐  │
│ ▸ 定时任务 │  │  趋势图表 (ECharts)             │  │
│ ▸ 系统设置 │  │  7天抓取量趋势 / 线索转化漏斗    │  │
│          │  └────────────────────────────────┘  │
│          │  ┌────────────────────────────────┐  │
│          │  │  最近线索 / 最近任务             │  │
│          │  └────────────────────────────────┘  │
│          │                                      │
└──────────┴──────────────────────────────────────┘
```

**页面明细：**

| 页面 | 核心功能 |
|------|---------|
| **总览** | 4 张统计卡片 + 7 日趋势图 + 最近线索表 + 运行中任务 |
| **爬虫任务** | 任务列表（筛选/搜索）、创建任务弹窗、任务详情抽屉（含子步骤进度和日志） |
| **线索** | 线索列表（意向分级筛选）、线索详情（关联内容+评论+AI分析） |
| **数据浏览** | 账号/内容/评论三 Tab 浏览，支持平台筛选和关键词搜索；评论 Tab 展示短链及 **竞品组ID / 关键词组ID**（`comment_crawl_sources`） |
| **竞品配置** | 竞品账号 CRUD、分组管理、导入/导出、**从飞书同步** |
| **关键词** | 关键词 CRUD、分组（按门店/车型）、**从飞书同步** |
| **定时任务** | Cron 配置、任务模板选择、执行历史 |
| **系统设置** | TikHub Token、**飞书多维表格**（App 凭证/链接/定时同步）、API 调用统计、数据库状态 |

### 3.5 非功能性需求

| 项目 | 要求 |
|------|------|
| **部署方式** | Docker Compose 一键启动（PostgreSQL + 后端 + 前端） |
| **鉴权** | 应用层账号/Passkey（`lh_session`）；控制台仅 admin；短链销售阅后即焚（2026-06-11） |
| **并发** | 单实例支持 3 个爬虫任务并行 |
| **速率控制** | TikHub API 默认 30 RPM，可配置 |
| **幂等性** | 同一任务重复运行不产生重复数据（基于 upsert 逻辑） |
| **可观测** | 每个任务有结构化日志，API 调用次数可查 |
| **容错** | 单个 API 调用失败不中断整个任务，错误记入 import_errors 表 |

---

## 4. 技术架构

```
┌──────────────────────────────────────────────────────────┐
│                    Vue 3 + Element Plus                   │
│                    (前端仪表板 :5173)                      │
└──────────────────────────┬───────────────────────────────┘
                           │ HTTP REST
┌──────────────────────────▼───────────────────────────────┐
│                  Fastify API Server (:3000)               │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌────────────┐  │
│  │ 任务引擎  │ │ 调度器    │ │ 数据查询  │ │ 配置管理   │  │
│  └─────┬────┘ └─────┬────┘ └─────┬────┘ └────────────┘  │
│        │            │            │                        │
│  ┌─────▼────────────▼────────────▼────────────────────┐  │
│  │              共享核心层 (shared)                      │  │
│  │  ┌────────────┐ ┌────────────┐ ┌────────────────┐  │  │
│  │  │ TikHub API │ │  解析器     │ │  Upsert 写入   │  │  │
│  │  │ 调用层      │ │  (17 type) │ │  (复用已有)     │  │  │
│  │  └──────┬─────┘ └──────┬─────┘ └───────┬────────┘  │  │
│  └─────────┼──────────────┼────────────────┼───────────┘  │
└────────────┼──────────────┼────────────────┼──────────────┘
             │              │                │
     ┌───────▼──────┐      │        ┌───────▼────────┐
     │  TikHub API  │      │        │  PostgreSQL 16  │
     │  (api.tikhub) │      │        │  (:55432)      │
     └──────────────┘      │        └────────────────┘
                           │
                    复用自 tikhub_importer:
                    schema.sql / parsers / normalizers / upserts
```

**项目结构：**

```
crawler-launcher/
├── server/                    # Fastify 后端
│   ├── index.mjs              # 入口（cors/sensible/路由/静态/调度器）
│   ├── routes/
│   │   ├── tasks.mjs          # 任务 CRUD + logs/stats + crawl run/status/cancel
│   │   ├── data.mjs           # 数据查询（accounts/contents/comments/leads）
│   │   ├── stats.mjs          # 统计总览/趋势/API 用量
│   │   ├── config.mjs         # 配置管理（token/rpm/竞品/关键词/定时）
│   │   └── feishu.mjs         # 飞书多维表格配置与同步 API
│   ├── services/
│   │   ├── task-engine.mjs    # 任务引擎（创建/状态机/编排/入库）
│   │   ├── scheduler.mjs      # 定时调度器（node-cron + next_run_at）
│   │   ├── feishu-sync.mjs    # 飞书 → 本地竞品/关键词同步
│   │   ├── feishu-scheduler.mjs # 飞书定时同步（独立 Cron，与 scheduled_jobs 解耦）
│   │   └── settings-store.mjs # system_settings 键值持久化
│   └── db/
│       ├── pool.mjs           # pg 连接池
│       └── apply-schema.mjs   # 建表脚本
├── test/                      # node:test（unit + integration）
├── shared/                    # 共享核心（与 tikhub_importer 共用；速率器在 tikhub-api.mjs 内）
│   ├── tikhub-api.mjs         # TikHub API 调用封装（13 端点）
│   ├── parsers.mjs            # JSON 解析器（按 json_type 分发）
│   ├── normalizers.mjs        # 账号/内容/评论规范化
│   ├── upserts.mjs            # DB 写入逻辑（upsert/merge）
│   └── utils.mjs              # 工具函数（get/s/n/toTs/sha256 等）
├── web/                       # Vue 3 前端
│   ├── package.json
│   ├── vite.config.ts
│   ├── src/
│   │   ├── App.vue
│   │   ├── main.ts
│   │   ├── router/
│   │   ├── views/
│   │   │   ├── Dashboard.vue  # 总览
│   │   │   ├── Tasks.vue      # 爬虫任务
│   │   │   ├── Leads.vue      # 线索
│   │   │   ├── DataBrowser.vue# 数据浏览
│   │   │   ├── Competitors.vue# 竞品配置
│   │   │   ├── Keywords.vue   # 关键词
│   │   │   ├── Schedules.vue  # 定时任务
│   │   │   └── Settings.vue   # 系统设置
│   │   │   # 创建弹窗/详情抽屉/图表均内联在各 view 中（无独立 components/）
│   │   ├── api/               # axios 封装
│   │   └── stores/            # Pinia 状态
│   └── index.html
├── docker-compose.yml         # PostgreSQL + 后端 + 前端
├── Dockerfile.server          # 后端镜像
├── Dockerfile.web             # 前端镜像（nginx 托管）
├── package.json
└── README.md
```

---

## 5. 数据模型

### 5.1 新增表：tasks

```sql
CREATE TABLE IF NOT EXISTS tasks (
  id              SERIAL PRIMARY KEY,
  task_type       TEXT NOT NULL,            -- keyword_search / competitor_monitor / deep_crawl / scheduled
  status          TEXT NOT NULL DEFAULT 'pending',  -- pending / running / paused / completed / failed / cancelled
  params          JSONB NOT NULL,           -- 任务参数（keyword, platform, competitor_ids 等）
  result          JSONB,                    -- 执行结果统计
  crawl_run_id    INTEGER REFERENCES crawl_runs(id),
  error_message   TEXT,
  started_at      TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tasks_status ON tasks(status);
CREATE INDEX idx_tasks_type ON tasks(task_type);
```

### 5.2 新增表：scheduled_jobs

```sql
CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  cron            TEXT NOT NULL,            -- cron 表达式
  enabled         BOOLEAN NOT NULL DEFAULT true,
  task_template   JSONB NOT NULL,           -- 任务参数模板
  last_run_at     TIMESTAMPTZ,
  next_run_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 5.3 新增表：api_usage

```sql
CREATE TABLE IF NOT EXISTS api_usage (
  id              SERIAL PRIMARY KEY,
  endpoint        TEXT NOT NULL,
  method          TEXT NOT NULL,
  http_status     INTEGER,
  cached          BOOLEAN DEFAULT false,     -- 是否命中 TikHub 24h 缓存
  charged         BOOLEAN DEFAULT false,     -- 是否计费
  response_ms     INTEGER,                  -- 响应耗时
  task_id         INTEGER REFERENCES tasks(id),
  crawl_file_id   INTEGER REFERENCES crawl_files(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_api_usage_created ON api_usage(created_at);
CREATE INDEX idx_api_usage_endpoint ON api_usage(endpoint);
```

### 5.4 新增表：competitors / keywords

竞品账号表与关键词表也是本项目新增（DDL 见 §10.2、§11.2）。`system_settings` 用于持久化飞书等系统配置（见 §13.2）。连同 §5.1–5.3，本项目共新增 **6 张表**：`tasks`、`scheduled_jobs`、`api_usage`、`competitors`、`keywords`、`system_settings`。

### 5.5 已有表（复用，含兼容迁移）

crawl_runs, crawl_files, raw_items, accounts, contents, comments, topics, content_topics, media_assets, search_queries, pipeline_batches, leads, llm_jobs, llm_annotations, import_errors

**迁移注意**：早期由 `tikhub_importer` 建的 `crawl_files` 表可能缺 `cache_url` 列。`schema.sql` 用 `alter table crawl_files add column if not exists cache_url text;` 做幂等补列，`apply-schema` 会自动迁移。

> Schema 全库共 **21 张表**（15 复用 + 6 新增）。所有 DDL 与迁移均 `IF NOT EXISTS`，可安全重复执行。

---

## 6. 任务状态机

```
                    ┌──────────┐
        创建任务 ──→ │ pending  │
                    └────┬─────┘
                         │ 启动
                    ┌────▼─────┐
               ┌──→ │ running  │ ←──┐
               │    └────┬─────┘    │
               │ 恢复    │          │
               │         │ 暂停     │
               │    ┌────▼─────┐    │
               │    │  paused  │ ───┘
               │    └──────────┘
               │         │ 取消
               │    ┌────▼─────┐
               │    │cancelled │
               │    └──────────┘
               │         │ 完成/失败
               │    ┌────▼─────┐
               └────│completed │ or │ failed  │
                    └──────────┘    └─────────┘
```

---

## 7. API 调用策略

### 7.1 速率控制

- 默认 30 RPM（TikHub 免费层），可配置
- 令牌桶算法实现，跨任务共享限额
- 高优先级任务（手动触发）优先于定时任务

### 7.2 缓存利用

- TikHub 每次响应返回 `cache_url`，24h 内免费重访
- 系统记录 `cache_url` 到 `crawl_files` 表
- 重复请求优先走 `cache_url`，避免重复计费

### 7.3 错误重试

| 错误类型 | 重试策略 |
|---------|---------|
| HTTP 429 (Rate Limit) | 等待 Retry-After 头指定时间，最多 3 次 |
| HTTP 400 (抖音直播) | 重试 1 次，仍失败则跳过 |
| HTTP 5xx | 指数退避，最多 3 次（1s / 2s / 4s） |
| HTTP 200 但业务数据为空 | 不重试，记录到 import_errors |
| 网络超时 (10s) | 重试 2 次 |

### 7.4 分页策略

| API | 分页方式 | 默认上限 |
|-----|---------|---------|
| 01/02 抖音视频搜索 | cursor / page | 3 页 |
| 04 抖音评论 | cursor + has_more | 全部拉取 |
| 05 抖音用户作品 | max_cursor + has_more | 5 页 |
| 08 抖音用户搜索 | cursor + has_more | 3 页 |
| 11 小红书笔记搜索 | page (1-based) | 3 页 |
| 13 小红书评论 | cursor (JSON) + has_more | 全部拉取 |
| 15 小红书用户笔记 | cursor + has_more | 5 页 |

---

## 8. 里程碑

| 阶段 | 内容 | 状态 |
|------|------|------|
| **M1 骨架** | 项目初始化 + Docker + DB + 后端 + 前端 Shell | ✅ 完成 |
| **M2 API 调用层** | TikHub 13 端点封装 + 速率控制 + 分页 + 重试 + 缓存 | ✅ 完成 |
| **M3 数据入库** | parsers/normalizers/upserts（与 tikhub_importer 共享）+ API 直通 DB | ✅ 完成 |
| **M4 任务引擎** | 任务 CRUD + 状态机 + 竞品监控/关键词搜索/深度抓取编排 | ✅ 完成 |
| **M5 仪表板** | Vue 8 页面 + ECharts 图表 + 任务详情抽屉（日志/统计） | ✅ 完成 |
| **M6 定时+打磨** | 定时调度 + API 用量统计 + 错误处理 + 集成测试 | 🟡 收尾中 |

> 端点数从规划的 17 收敛为实际封装的 **13 个**（02 兜底搜索、03 直播搜索、12 笔记详情等少数端点已定义但未纳入主编排）。备用 API + JSON mapping + 报警机制（M6 风险项）尚未落地。

---

## 9. 与现有组件的关系

```
tikhub_search_validation/     →  爬虫启动器的 API 参考和样本数据
tikhub_importer/schema.sql    →  共享数据库 Schema（新增 3 张表）
tikhub_importer/src/*.mjs     →  提取 parsers/normalizers/upserts 到 shared/
crawler-launcher/             →  新插件，独立目录，独立 Docker Compose
```

**复用策略**：不是 copy-paste，而是将 tikhub_importer 的核心逻辑提取到 `shared/` 目录，crawler-launcher 和 tikhub_importer 都可引用。tikhub_importer 仍保留作为"离线 JSON 导入"工具。

---

## 10. 竞品配置模块 — 详细规格

### 10.1 用例

用户需要管理一批竞品账号（抖音 sec_uid / 小红书 user_id），按门店或车型分组，便于一键启动竞品监控任务。

### 10.2 数据模型

```sql
CREATE TABLE IF NOT EXISTS competitors (
  id SERIAL PRIMARY KEY,
  platform TEXT NOT NULL,           -- douyin / xiaohongshu
  platform_account_id TEXT NOT NULL, -- sec_uid 或 user_id
  nickname TEXT,                    -- 账号昵称（手动填写或从 API 回填）
  group_name TEXT,                  -- 分组（如"武汉门店"、"东风日产"）
  notes TEXT,                       -- 备注
  last_monitored_at TIMESTAMPTZ,    -- 上次监控时间
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (platform, platform_account_id)
);
```

### 10.3 API

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/config/competitors` | GET | 列表（支持 `platform`、`group_name` 筛选） |
| `/api/config/competitors` | POST | 新增（body: `{ platform, platform_account_id, nickname?, group_name?, notes? }`） |
| `/api/config/competitors/:id` | PUT | 修改 |
| `/api/config/competitors/:id` | DELETE | 删除 |
| `/api/config/competitors/import` | POST | 批量导入（body: `{ platform, items: [{id, nickname?, group_name?}] }`） |
| `/api/config/competitors/groups` | GET | 获取全部分组名列表 |

### 10.4 前端页面

- 顶部：平台 Tab 切换（抖音/小红书）+ 分组下拉筛选
- 主区域：账号表格（昵称、ID、分组、备注、上次监控时间、操作列）
- 操作：新增弹窗、编辑弹窗、批量导入弹窗、删除确认、**从飞书同步**
- 底部：分组管理（新增/重命名/删除分组）— ⏳ 未实现，当前通过改 `group_name` 或飞书同步间接维护

---

## 11. 关键词管理模块 — 详细规格

### 11.1 用例

用户管理监控关键词列表，按门店或车型分组，创建搜索任务时可直接选用。

### 11.2 数据模型

```sql
CREATE TABLE IF NOT EXISTS keywords (
  id SERIAL PRIMARY KEY,
  keyword TEXT NOT NULL,            -- 搜索关键词
  group_name TEXT,                  -- 分组
  platform TEXT,                    -- 适用平台（null=全部 / douyin / xiaohongshu）
  notes TEXT,
  last_searched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (keyword, COALESCE(group_name, ''))
);
```

### 11.3 API

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/config/keywords` | GET | 列表（支持 `group_name`、`platform` 筛选） |
| `/api/config/keywords` | POST | 新增 |
| `/api/config/keywords/:id` | PUT | 修改 |
| `/api/config/keywords/:id` | DELETE | 删除 |
| `/api/config/keywords/groups` | GET | 获取全部分组名列表 |

### 11.4 前端页面

- 顶部：分组下拉 + 平台下拉筛选 + 新增按钮
- 主区域：关键词表格（关键词、分组、平台、备注、上次搜索时间、操作列）
- 操作：新增弹窗、编辑弹窗、删除确认、一键创建搜索任务、**从飞书同步**

---

## 12. 定时任务模块 — 详细规格

### 12.1 用例

用户配置 cron 定时规则，自动执行关键词搜索或竞品监控任务，无需手动触发。

### 12.2 数据模型

已有 `scheduled_jobs` 表（见 §5.2），字段：`name`、`cron`、`enabled`、`task_template`、`last_run_at`、`next_run_at`。

### 12.3 API

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/config/schedules` | GET | 定时任务列表 |
| `/api/config/schedules` | POST | 新增（body: `{ name, cron, enabled?, task_template: {task_type, params} }`） |
| `/api/config/schedules/:id` | PUT | 修改 |
| `/api/config/schedules/:id` | DELETE | 删除 |
| `/api/config/schedules/:id/toggle` | PATCH | 启用/禁用 |

### 12.4 调度逻辑

- 后端启动时加载所有 `enabled=true` 的 scheduled_jobs，注册到 node-cron
- 每次 cron 触发：根据 `task_template` 创建 task 并自动 start
- 更新 `last_run_at` 和 `next_run_at`
- `enabled` 变为 false 时取消对应 cron job

### 12.5 前端页面

- 顶部：新增按钮
- 主区域：定时任务表格（名称、cron 表达式、任务类型、状态开关、上次/下次执行时间、操作列）
- 操作：新增弹窗（选任务类型 → 填参数 → 选 cron）、编辑、删除、启停开关

---

## 13. 飞书多维表格配置同步 — 详细规格

> **定位**：这是**对内运营配置与数据出口通道**——运营在飞书多维表格维护竞品与关键词（**飞书 → 本地**），系统将数据浏览评论页字段推送到「评论总表」（**本地 → 飞书**）。与「飞书客户交付面」（向客户推送线索）是不同模块。

### 13.1 用例

运营/业务同学在飞书多维表格中配置竞品组和关键词组，无需登录爬虫仪表板逐项录入；系统支持手动同步与 Cron 定时全量同步。

### 13.2 数据模型

飞书应用凭证、多维表格链接、定时同步规则存于 `system_settings`：

```sql
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`key = 'feishu'` 时 `value` 示例：

```json
{
  "app_id": "cli_xxx",
  "app_secret": "xxx",
  "bitable_url": "https://xxx.feishu.cn/base/{app_token}",
  "app_token": "{app_token}",
  "sync_schedule_enabled": true,
  "sync_cron": "0 9 * * *",
  "sync_next_run_at": "2026-06-12T01:00:00.000Z",
  "sync_last_run_at": "2026-06-11T06:50:52.353Z",
  "last_sync_at": "2026-06-11T06:50:52.353Z",
  "sync_last_error": null,
  "comments_last_sync_at": "2026-06-13T02:00:00.000Z",
  "comments_sync_last_error": null
}
```

**导入**（飞书 → 本地）：`competitors`、`keywords`（见 §10.2、§11.2），按平台+账号 ID / 关键词+分组 upsert。

**导出**（本地 → 飞书）：「评论总表」，按评论 UUID upsert；`comments.feishu_record_id` 缓存飞书记录 ID。

### 13.3 多维表格结构约定

按**表名**自动识别（`shared/feishu-bitable.mjs`）：

| 表名 | 用途 | 关键字段 |
|------|------|----------|
| 竞品组 | 分组名解析 | 竞品组名称、竞品组ID |
| 竞品账号 | → `competitors` | 竞品平台、竞品账号ID、昵称、竞品组（双向关联）、个人主页链接 |
| 关键词组 | 分组名解析 | 关键词组名称、关键词组ID |
| 关键词 | → `keywords` | 搜索关键词、搜索平台、关键词组（双向关联） |
| 评论总表 | ← `comments`（导出） | 评论ID、内容、帖子标题、竞品组ID、关键词组ID、线索意向、评论者、短链、平台、赞、时间 |

平台枚举：`抖音` → `douyin`，`小红书` → `xiaohongshu`。

**评论总表字段说明**：

- **评论ID**：系统 UUID（`comments.id`），作为幂等键
- **短链**：飞书 **Url** 类型，写入 `{ link, text }`（均为 `https://{短链域}/p/{code}`）；短链域来自 `system_settings.shortlink`（生产：`a-link.lancloudtech.com`）
- **竞品组ID / 关键词组ID**：来自 `comment_crawl_sources`，多组逗号分隔
- **线索意向**：`leads` 表最新 `intent_level`；Agent 评分完成后会再次同步更新
- 正文为空的评论不同步

### 13.4 API

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/config/feishu` | GET | 返回配置（App Secret 脱敏，不返回明文） |
| `/api/config/feishu` | PUT | 保存配置；`sync_schedule_enabled` / `sync_cron` 变更后热重载调度器 |
| `/api/config/feishu/test` | POST | 鉴权测试 + 列出数据表 + 检查缺失表 |
| `/api/config/feishu/sync` | POST | 手动同步（body: `{ type: "all" \| "competitors" \| "keywords" \| "comments" \| "cleanup-orphans" }`） |

`type` 说明：`all` = 竞品+关键词导入 + 评论全量刷新；`comments` = 仅刷新评论；`cleanup-orphans` = 删除飞书中不在本地库的评论记录。

### 13.5 调度与触发逻辑

**导入（竞品/关键词）**

- 独立调度器 `feishu-scheduler.mjs`（与 `scheduled_jobs` 爬虫任务调度解耦）
- 服务启动时 `startFeishuScheduler()` 从 `system_settings` 恢复 Cron
- 触发时执行 `syncAllFromFeishu()`（竞品 + 关键词 + 评论补同步），更新 `last_sync_at` / `sync_next_run_at`
- 并发保护：同一时刻仅允许一个同步任务运行
- 时区：与 server 容器一致（`Asia/Shanghai`）

**导出（评论总表）**

| 触发 | 时机 | 行为 |
|------|------|------|
| 实时 | 爬虫任务完成且有新评论 | `triggerCommentsFeishuSync({ crawlRunId, taskId })` |
| 实时 | Agent 评分完成回调 | 再次同步该任务评论（更新线索意向等） |
| 兜底 | 飞书 Cron 定时同步 | `syncPendingCommentsToFeishu()`（仅 `feishu_record_id` 为空） |
| 手动 | 系统设置「同步全部」 | `refreshAllCommentsToFeishu()` 全量刷新 |
| 运维 | `type: cleanup-orphans` | 删除飞书中不在本地库的记录 |

环境变量：

| 变量 | 默认 | 说明 |
|------|------|------|
| `FEISHU_COMMENTS_SYNC_ENABLED` | `true` | `false` 关闭全部评论导出 |
| `FEISHU_COMMENTS_SYNC_PRIMARY` | `false` | **仅生产设为 `true`**；未开启时跳过任务/Agent 触发的实时导出 |

### 13.6 前端

**系统设置** → 飞书多维表格卡片：

- App ID、App Secret（留空不修改）、多维表格链接
- 定时同步开关 + 频率预设（每小时/每 6 小时/每天 09:00/18:00/指定时间/自定义 Cron）
- 测试连接、同步全部、下次同步时间、上次错误展示

**竞品配置 / 关键词管理**：顶部「从飞书同步」按钮。

### 13.7 飞书应用前置条件

1. 在 [飞书开放平台](https://open.feishu.cn/) 创建自建应用，开通多维表格权限（如 `bitable:app`；评论写入需编辑权限）
2. 将应用添加为目标多维表格的协作者
3. 在仪表板系统设置中填入 App ID、App Secret 与表格链接
4. **生产环境** `.env` 设置 `FEISHU_COMMENTS_SYNC_PRIMARY=true`；本机/开发环境勿设置

---

## 14. 阅后即焚短链 — 详细规格

### 14.1 用例

评论入库时自动将可解析主页 URL 写入短链表；运营在数据浏览评论页复制短链分享给销售。销售（`role=user`）在短链域 `?context=shortlink` 登录后查看主页，每条短链仅可成功打开一次；管理员（`role=admin`）不限次数，且可复用控制台 Session 直接打开 `/p/:code`。

### 14.2 数据模型

`profile_short_links`：code、target_url、comment_id（唯一）、account_id、platform、created_by

`profile_short_link_views`：主键 `(link_id, viewer_key)`，viewer_key 为 `app_users.id`

`app_users`：username、password_hash、role、`notes`（运营备注）、is_active

`webauthn_credentials`：Passkey（与密码独立；改密码不失效）

`system_settings` key `shortlink`：`domain`、`protocol`（`domain` 仅存主机名，保存时 `normalizeShortlinkDomain` 去协议与尾部 `/`）

`comment_crawl_sources`：`(comment_id, source_type, group_id)`，`source_type` 为 `competitor` / `keyword`；爬虫入库时由 `recordCommentCrawlSources` 写入；飞书同步在 `competitors` / `keywords` 表维护 `group_id`、`created_by`

### 14.3 鉴权分层与角色

| 入口 | 鉴权 | 允许角色 |
|------|------|----------|
| 控制台 Vue + `/api/*` | 可选 CF Access + `lh_session`（`context=console`） | 仅 **admin** |
| 短链域 `/p/:code` | `lh_session`（`context=shortlink` 或已有 admin Session） | **user**（每链 1 次）或 **admin**（不限） |

登录场景由 `server/services/auth-context.mjs` 的 `assertRoleForContext` 强制：`console` 拒绝 `user`，`shortlink` 拒绝未知角色。

### 14.4 API

见 [README §阅后即焚短链](README.md#阅后即焚短链)。

### 14.5 自动生成

- `shared/short-link-auto.mjs`：`ensureShortLinkForComment` 在 `upsertComment` 后调用
- 账号 `profile_url` 经 TikHub 补全后：`ensureShortLinksForAccount`
- 服务启动：`backfillMissingShortLinks` 回填历史评论

### 14.6 前端

- `DataBrowser.vue` 评论 Tab：短链列（打开/复制）；竞品组ID / 关键词组ID 列（tooltip 组名、创建人）
- `Settings.vue`：短链域名（保存前剥离 `https://` 与尾部 `/`）；用户管理（创建/禁用、**改密码**、**备注**、Passkey 注册）
- `Login.vue`：控制台（`context=console`）与短链（`context=shortlink`）登录

### 14.7 部署与 Cloudflare

双域名：控制台可选 **Cloudflare Access**（密码/Passkey）；短链域**不套 Access**，走应用登录。详见 [docs/短链域部署与Cloudflare配置.md](../docs/短链域部署与Cloudflare配置.md)。

### 14.8 环境变量

`AUTH_SECRET`、`AUTH_BOOTSTRAP_*`、`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGINS` — 见 `crawler-launcher/.env.example`。
