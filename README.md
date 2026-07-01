# OEM Sentiment Monitor

> **东风天眼 —— 主机厂公域舆情监控系统** | 更新日期：2026-07-01 | 仓库：[oem-sentiment-monitor](https://github.com/kaisonlau8/oem-sentiment-monitor)

监控抖音、小红书等公域内容中的主机厂舆情。系统通过 TikHub API 抓取帖子，写入 PostgreSQL，由 DeepSeek 驱动的轻量 Agent 做帖子级情感与风险分析，最终在深色大屏看板中展示舆情总览、品牌对比、风险预警和 AI 品牌洞察。

---

## 目录

- [系统架构](#系统架构)
- [核心特性](#核心特性)
- [子项目](#子项目)
- [快速启动](#快速启动)
- [舆情看板](#舆情看板)
- [品牌分析](#品牌分析)
- [数据库表结构](#数据库表结构)
- [API 参考](#api-参考)
- [本地开发](#本地开发)
- [测试与验证](#测试与验证)
- [部署](#部署)
- [文档索引](#文档索引)

---

## 系统架构

```mermaid
flowchart TB
    subgraph 数据采集
        A["运营人员"] --> B["Vue 控制台: 东风天眼"]
        B --> C["Fastify API / Task Engine"]
        C --> D["TikHub API (抖音/小红书)"]
        D --> C
    end

    subgraph 数据存储
        C --> E["PostgreSQL 16 (27张表)"]
    end

    subgraph AI分析
        C -->|webhook触发| F["LH Evaluation Agent (DeepSeek)"]
        F -->|拉取帖子| C
        F -->|写回标注| C
        F -->|写回洞察| C
    end

    subgraph 展示层
        E --> B
        B --> G["舆情看板: KPI/雷达/矩阵/趋势/预警"]
    end
```

**核心数据流：**

1. 运营人员在控制台维护关键词和竞品账号
2. 任务引擎调用 TikHub 抓取抖音/小红书帖子
3. 后端解析并 upsert 到 PostgreSQL（`contents` 等表）
4. 抓取完成后 webhook 触发 Agent
5. Agent 使用 DeepSeek LLM 输出帖子情感/风险/品牌/话题分析
6. 分析结果写入 `llm_annotations`，看板实时展示统计

---

## 核心特性

### 舆情看板（深色大屏）

- **KPI 卡片**：帖子总量、今日新增、已标注、高风险、负面、需升级
- **传播力总览**：总点赞/评论/转发/收藏/播放、篇均互动、最高点赞
- **情感分布**：正面/中性/负面环形图
- **风险等级**：高/中/低环形图
- **平台分布**：抖音/小红书堆叠柱状图
- **声量趋势**：7/14/30 天帖子量、负面、高风险趋势线
- **情感权重雷达**：按情感分组的帖子/评论正负权重雷达图
- **东风系 vs 竞品**：品牌阵营对比堆叠柱状图
- **地域分布**：按省级聚合的帖子/负面/高风险分布
- **内容类型分布**：视频/笔记/视频笔记/直播间环形图
- **话题分布**：Top8 话题正负面堆叠横向柱状图
- **品牌风险矩阵**：Top20 品牌 × 风险等级堆叠柱状图
- **品牌声量分析**：品牌提及量进度条 + 正负/风险/升级标签
- **风险预警专项**：高/中风险帖子表，支持东风系筛选
- **热门帖子 Top10**：按点赞量排序
- **品牌 AI 洞察**：每个品牌的健康度评分、优势/风险/建议/摘要卡片

### 后端 API

- 舆情统计：`GET /api/sentiment/stats`
- 品牌深度分析：`GET /api/sentiment/brand-analysis`
- 品牌 AI 洞察：`GET /api/sentiment/brand-insights`
- 舆情导出：`GET /api/sentiment/export.csv`
- 帖子库：`GET /api/contents`
- 任务引擎：`POST /api/crawl/run`
- 品牌注册表：`GET /api/brands/registry`
- 鉴权：账号密码 / Passkey / 内部 Token

### 爬虫引擎

- 抖音/小红书帖子搜索（关键词）
- 竞品账号帖子监控
- 默认 posts-only 快速模式（RPM=90）
- 可选评论抓取和评论者主页补全

---

## 子项目

| 路径 | 说明 |
| --- | --- |
| [`crawler-launcher/`](crawler-launcher/) | **主系统**：Fastify 后端 (8 路由 + 14 服务)、PostgreSQL schema、Vue 3 前端 (9 页面)、Docker Compose |
| [`tikhub_importer/`](tikhub_importer/) | 离线导入器：把历史 TikHub JSON 样本导入 PostgreSQL |
| [`tikhub_search_validation/`](tikhub_search_validation/) | TikHub API 样本和 parser 集成测试 fixture |
| [`docs/`](docs/) | 产品文档、架构文档、API 文档、部署方案 |
| [`deploy/`](deploy/) | Nginx 反代配置、Cloudflare Tunnel 配置 |
| **外部仓库** | [oem-sentiment-monitor-agent](https://github.com/kaisonlau8/oem-sentiment-monitor-agent) — DeepSeek 驱动的舆情分析 Agent |

---

## 快速启动

### 前置条件

- Docker Desktop / Docker daemon
- Docker Compose v2
- TikHub API Token
- DeepSeek API Key（用于 Agent LLM 分析）

### 1. 配置环境变量

```bash
cd crawler-launcher
cp .env.example .env
```

至少配置以下项：

```bash
# TikHub
TIKHUB_API_TOKEN=你的_tikhub_key
TIKHUB_RPM=90

# 产品模式
PRODUCT_MODE=sentiment
CRAWL_COMMENTS=false

# 鉴权
AUTH_SECRET=换成足够长的随机字符串
AUTH_ENFORCE=true
AUTH_BOOTSTRAP_USERNAME=admin
AUTH_BOOTSTRAP_PASSWORD=首次部署管理员密码

# Agent 联动
INTERNAL_API_TOKEN=主系统和Agent共用的内部BearerToken
AGENT_TRIGGER_ENABLED=true
AGENT_TRIGGER_URL=http://agent-api:8000/runs/trigger
```

### 2. 启动主系统

```bash
docker compose up -d --build
```

| 服务 | 容器名 | 地址 |
| --- | --- | --- |
| PostgreSQL 16 | `leadshunter-postgres` | `127.0.0.1:55432` |
| Fastify 后端 | `leadshunter-server` | `127.0.0.1:3000` |
| Vue 前端 | `leadshunter-web` | `127.0.0.1:5180` |

打开控制台：`http://127.0.0.1:5180`

### 3. 启动 Agent

Agent 仓库：[oem-sentiment-monitor-agent](https://github.com/kaisonlau8/oem-sentiment-monitor-agent)

```bash
cd /path/to/oem-sentiment-monitor-agent/LH_dev/LH_evaluation_agent
# 配置 agent/.env.local（DEEPSEEK_API_KEY, LH_API_AUTH_TOKEN 等）
docker compose up -d --build agent-api
```

Agent API：`http://127.0.0.1:8000`

**注意**：先启动主系统，再启动 Agent（Agent 使用主系统的 `crawler-launcher_default` Docker 网络）。

### 4. 手动跑一次 Agent 分析

```bash
# 帖子情感分析
docker compose exec agent-api lh-agent run-once --write-annotations

# 品牌洞察生成
docker compose exec agent-api lh-agent brand-insight --write-annotations
```

---

## 舆情看板

看板路由为 `/`，组件 `SentimentBoard.vue`，采用深色科技风大屏设计。

### 数据接口

| 看板模块 | 数据来源接口 |
| --- | --- |
| KPI 卡片、传播力、情感/风险/平台/趋势/话题/地域/内容类型/预警/热门 | `GET /api/sentiment/stats?days=7` |
| 品牌对比、品牌风险矩阵、情感权重雷达、品牌声量 | `GET /api/sentiment/brand-analysis` |
| 品牌 AI 洞察卡片 | `GET /api/sentiment/brand-insights` |

### 看板特性

- 全屏模式（隐藏侧边栏），`meta.fullscreen: true`
- 自动刷新（60 秒轮询）
- 时间范围切换（7天/14天/30天）
- 风险预警表支持东风系过滤切换
- ECharts 5.6 渲染所有图表
- 响应式布局（1400px / 900px 断点）

---

## 品牌分析

### 品牌注册表

品牌定义在 [`shared/brand-registry.mjs`](crawler-launcher/shared/brand-registry.mjs)：

- **东风系品牌（14个）**：岚图、猛士、风神、奕派、eπ、纳米、奕境、启辰、东风风行、东风小康、东风、东风日产、东风本田、东风英菲尼迪
- **竞品品牌（19个）**：极氪、智己、极狐、理想、蔚来、小鹏、比亚迪、特斯拉、吉利、长安、长城、哈弗、领克、问界、小米汽车、华为、阿维塔、零跑、深蓝

### 品牌深度分析接口

`GET /api/sentiment/brand-analysis` 返回：

- **brandDetail**：每个品牌的提及量、正负面数、风险分布、权重均值、传播力
- **groupComparison**：东风系 vs 竞品 vs 其他阵营对比
- **brandRiskMatrix**：Top20 品牌 × 风险等级矩阵
- **sentimentWeightStats**：按情感分组的四维权重均值
- **escalationPosts**：需升级预警帖子 Top30

### 品牌 AI 洞察

由 Agent 的 `brand_insight` skill 生成，每个品牌输出：

- `health_score`：健康度评分（0-100）
- `health_label`：健康标签（优秀/良好/关注/预警/危险）
- `strengths`：优势（≤3条）
- `risks`：风险（≤3条）
- `recommendation`：建议
- `summary`：摘要

---

## 数据库表结构

27 张表，schema 定义在 [`shared/schema.sql`](crawler-launcher/shared/schema.sql)：

| 表 | 说明 |
| --- | --- |
| `crawl_runs` | 爬取运行记录 |
| `crawl_files` | TikHub 响应原始文件记录 |
| `raw_items` | 原始 item 层 |
| `accounts` | 作者账号 |
| `contents` | 帖子/视频/笔记主体 |
| `comments` | 评论（舆情模式默认不写） |
| `media_assets` | 媒体资源 |
| `content_topics` | 内容-话题关联 |
| `topics` | 话题字典 |
| `tasks` | 爬虫任务 |
| `api_usage` | TikHub/API 调用统计 |
| `keywords` | 关键词配置 |
| `competitors` | 竞品账号配置 |
| `search_queries` | 搜索查询记录 |
| `llm_annotations` | Agent 分析结果（`task_type='post_sentiment'` 或 `brand_insight'`） |
| `llm_jobs` | LLM 任务记录 |
| `leads` | 线索（历史保留） |
| `pipeline_batches` | 管道批次 |
| `content_crawl_sources` | 内容来源关联 |
| `comment_crawl_sources` | 评论来源关联 |
| `import_errors` | 导入错误 |
| `profile_short_links` | 短链 |
| `profile_short_link_views` | 短链浏览 |
| `scheduled_jobs` | 定时任务 |
| `system_settings` | 系统配置 |
| `app_users` | 控制台账号 |
| `webauthn_credentials` | Passkey 凭证 |

---

## API 参考

### 健康检查

```http
GET /api/health
```

### 舆情统计

```http
GET /api/sentiment/stats?days=7
```

返回 `contents`, `annotated`, `sentimentBreakdown`, `riskBreakdown`, `brandVolume`, `brandVolumeMeta`, `trend`, `highRiskTop`, `mediumRiskTop`, `platformBreakdown`, `topicBreakdown`, `hotContents`, `regionBreakdown`, `contentTypeBreakdown`, `escalationSummary`, `engagementSummary`。

### 品牌深度分析

```http
GET /api/sentiment/brand-analysis
```

返回 `brandDetail`, `groupComparison`, `brandRiskMatrix`, `escalationPosts`, `sentimentWeightStats`。

### 品牌 AI 洞察

```http
GET /api/sentiment/brand-insights
```

返回 `{ insights: [{ brand, result, summary, created_at }] }`。

### 舆情 CSV 导出

```http
GET /api/sentiment/export.csv?platform=douyin&sentiment=负面&limit=1000
```

### 帖子列表

```http
GET /api/contents?platform=douyin&sentiment=负面&risk_level=高&limit=50&offset=0
```

### 品牌注册表

```http
GET /api/brands/registry
```

### 创建并运行爬取任务

```http
POST /api/crawl/run
```

关键词任务示例：

```json
{
  "task_type": "keyword_search",
  "params": {
    "keyword": "东风 岚图 投诉",
    "platform": "all",
    "max_pages": 1,
    "posts_only": true,
    "max_comments_per_post": 0
  }
}
```

完整 API 文档见 [docs/api-reference.md](docs/api-reference.md)。

---

## 代码结构

### 后端（`crawler-launcher/server/`）

**路由模块（8个）：**

| 文件 | 功能 |
| --- | --- |
| `routes/auth.mjs` | 鉴权：账号密码、Passkey、会话管理 |
| `routes/brands.mjs` | 品牌注册表 API |
| `routes/config.mjs` | 系统配置 |
| `routes/data.mjs` | 数据查询：账号、帖子、评论、标注 |
| `routes/intelligence.mjs` | 情报接口 |
| `routes/short-links.mjs` | 短链管理 |
| `routes/stats.mjs` | 舆情统计、品牌分析、品牌洞察 |
| `routes/tasks.mjs` | 爬虫任务：创建、启动、取消、查询 |

**服务模块（14个）：**

| 文件 | 功能 |
| --- | --- |
| `services/task-engine.mjs` | 爬虫任务引擎核心 |
| `services/task-progress.mjs` | 任务进度跟踪 |
| `services/agent-trigger.mjs` | Agent webhook 触发 |
| `services/agent-status.mjs` | Agent 状态管理 |
| `services/agent-status-sync.mjs` | Agent 状态同步 |
| `services/scheduler.mjs` | 定时任务调度 |
| `services/settings-store.mjs` | 系统设置存储 |
| `services/auth-session.mjs` | 会话管理 |
| `services/auth-users.mjs` | 用户管理 |
| `services/auth-context.mjs` | 鉴权上下文 |
| `services/webauthn-service.mjs` | Passkey 服务 |
| `services/comments-query.mjs` | 评论查询 |
| `services/account-handle-backfill.mjs` | 账号 handle 回填 |
| `services/data-repair.mjs` | 数据修复 |
| `services/short-link.mjs` | 短链服务 |

### 共享模块（`crawler-launcher/shared/`）

| 文件 | 功能 |
| --- | --- |
| `schema.sql` | 数据库 schema（27张表） |
| `tikhub-api.mjs` | TikHub API 客户端（14端点） |
| `parsers.mjs` | 抖音/小红书数据解析器 |
| `upserts.mjs` | 数据 upsert 逻辑 |
| `brand-registry.mjs` | 品牌注册表（东风系14 + 竞品19） |
| `normalizers.mjs` | 数据标准化 |
| `douyin-account-resolver.mjs` | 抖音账号解析器 |
| `profile-url.mjs` | 主页 URL 生成 |
| `short-link-auto.mjs` | 短链自动生成 |
| `utils.mjs` | 工具函数 |

### 前端（`crawler-launcher/web/`）

**页面（9个）：**

| 文件 | 路由 | 功能 |
| --- | --- | --- |
| `SentimentBoard.vue` | `/` | 舆情看板（深色大屏首页） |
| `Dashboard.vue` | `/dashboard` | 数据总览 |
| `Tasks.vue` | `/tasks` | 爬虫任务管理 |
| `DataBrowser.vue` | `/data` | 帖子库 |
| `Keywords.vue` | `/keywords` | 关键词管理 |
| `Competitors.vue` | `/competitors` | 竞品配置 |
| `Schedules.vue` | `/schedules` | 定时任务 |
| `Settings.vue` | `/settings` | 系统设置 |
| `Login.vue` | `/login` | 管理员登录 |

**技术栈：** Vue 3.5 + TypeScript + Element Plus 2.9 + ECharts 5.6 + Vite 6

---

## 本地开发

### 后端

```bash
cd crawler-launcher
npm install
npm run dev    # http://127.0.0.1:3000
```

### 前端

```bash
cd crawler-launcher/web
npm install
npm run dev    # http://127.0.0.1:5173
```

生产部署统一使用 Docker Compose，不要用 `npm run dev`。

---

## 测试与验证

```bash
# 主系统单测（不需要数据库）
cd crawler-launcher && npm test

# 前端类型检查
cd crawler-launcher/web && npx vue-tsc --noEmit

# 前端生产构建
cd crawler-launcher/web && npm run build

# Compose 配置校验
cd crawler-launcher && docker compose config -q
```

---

## 部署

### 测试环境（Mac Studio）

- `http://localhost:3000`（API）/ `http://localhost:5180`（Web）
- 本地 Docker PostgreSQL
- `FEISHU_COMMENTS_SYNC_PRIMARY=false`
- 启动：`cd crawler-launcher && docker compose up -d --build`

### 生产环境（阿里云 Ubuntu）

- 服务器：`47.238.158.51`（Ubuntu 24.04）
- SSH 别名：`ubuntu-leadshunter-aliyun`
- 代码路径：`/opt/leadsHunter`
- 控制台：`https://aliyun-control-pannel-leadshunter.lancloudtech.com`
- 短链域：`https://a-link.lancloudtech.com/p/{code}`
- Cloudflare A 记录橙云 → Nginx → Docker

### 同步流程

```bash
# 本地提交
git push origin main

# 阿里云同步
ssh ubuntu-leadshunter-aliyun
cd /opt/leadsHunter && git pull origin main
cd crawler-launcher && docker compose up -d --build server web

# 验证
curl -s https://aliyun-control-pannel-leadshunter.lancloudtech.com/api/health
docker compose ps
```

详细部署文档：[docs/](docs/)

---

## 速度策略

- TikHub 默认 RPM=90
- 舆情模式默认只抓帖子（`CRAWL_COMMENTS=false`）
- 关键词搜索默认只抓第 1 页
- Agent 批量请求 `LH_LLM_BATCH_SIZE=20`，并发 `LH_LLM_CONCURRENCY=8`
- LLM 失败时规则兜底，保证任务完成
- 权重为 0 时后端根据 sentiment+risk_level 派生默认权重

---

## 文档索引

| 文档 | 说明 |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | 系统架构详解 |
| [docs/api-reference.md](docs/api-reference.md) | 完整 API 参考 |
| [docs/OEM舆情监控-产品变更文档.md](docs/OEM舆情监控-产品变更文档.md) | 产品变更文档 |
| [docs/OEM舆情监控-领导立项汇报方案-12页精简版.md](docs/OEM舆情监控-领导立项汇报方案-12页精简版.md) | 立项汇报方案 |
| [docs/Ubuntu阿里云迁移方案.md](docs/Ubuntu阿里云迁移方案.md) | 阿里云部署方案 |
| [docs/鉴权方案与部署移交.md](docs/鉴权方案与部署移交.md) | 鉴权方案 |
| [docs/短链域部署与Cloudflare配置.md](docs/短链域部署与Cloudflare配置.md) | 短链与 Cloudflare |
| [crawler-launcher/README.md](crawler-launcher/README.md) | 运行中枢详细文档 |
| [tikhub_importer/README.md](tikhub_importer/README.md) | 离线导入器说明 |
