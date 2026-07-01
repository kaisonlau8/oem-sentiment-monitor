# LeadsHunter → 东风 OEM 舆情监控 — 产品变更文档

> 版本：v1.0 | 日期：2026-06-14 | 状态：待评审
> 适用范围：`oem-sentiment-monitor`（运行中枢）+ `oem-sentiment-monitor-agent`（AI 分析层）
> 关联文档：[REQUIREMENTS.md](../crawler-launcher/REQUIREMENTS.md)（线索猎手 as-built）、[LH_evaluation_agent 接入方案](./LH_evaluation_agent_接入方案-并置部署.md)

---

## 0. 变更摘要

| 维度 | 变更前（LeadsHunter 线索猎手） | 变更后（东风 OEM 舆情雷达） |
|------|-------------------------------|----------------------------|
| 产品定位 | 全网公域**销售线索**采集与意向评分 | 主机厂**品牌舆情**监控与风险预警 |
| 首发客户 | 二手车/新车经销商销售场景 | 东风汽车集团（岚图、猛士、风神等） |
| 最小分析单元 | **评论**（comment） | **帖子**（content / 视频·笔记） |
| 采集重心 | 关键词/竞品 → 拉评论 → 评论者 profile | 关键词索引 + 竞品账号 → **帖子入库** |
| AI 输出 | 购车意向五档 + 线索池 | 情感极性 + 风险等级 + 话题标签 |
| 写回目标 | `leads` + `llm_annotations`（comment_intent） | `llm_annotations`（post_sentiment），可选 `sentiment_events` |
| 交付形态 | 线索短链 + 飞书评论总表 | 舆情看板 + 系统内导出 + 高风险预警 |
| 明确不做 | — | 飞书文档、飞书同步模块、评论者 profile、销售线索、阅后即焚短链 |

**变更性质**：在现有 LeadsHunter 工程骨架上**裁剪 + 换皮 + 替换 AI 大脑**，非从零重建。

### 0.1 完善程度评判

当前文档完整度评估：**约 70%**。

| 维度 | 完善程度 | 评判 |
|------|----------|------|
| 产品方向 | 高 | 已明确从评论线索切换为帖子级舆情，业务边界基本清楚 |
| 业务场景 | 中高 | 关键词、竞品、预警、日报场景完整，但原稿仍绑定飞书交付 |
| 架构与数据流 | 中高 | 已给出目标数据流和部署形态，但缺少对现有 API、状态库、任务触发的落地拆解 |
| 技术层变更 | 中 | 已列模块，但缺少可执行字段、接口、兼容策略、退役清单和测试门槛 |
| 主页前端变更 | 中低 | 只写了指标替换，未说明当前 `Dashboard.vue`、路由、导航、最近评分表、数据浏览默认页要如何改 |
| 飞书退役 | 低 | 原稿多处仍保留飞书配置导入、报表导出和通知，与“完全舍弃飞书文档和飞书同步模块”冲突 |
| 验收标准 | 中 | 有 MVP checklist，但需补充“无飞书入口/无飞书环境变量/无飞书 API 调用”的硬性验收 |

本次补全文档的重点：将飞书从交付链路中**彻底移除**；补齐运行中枢、Agent、数据库、接口、任务、首页前端和测试验收的技术变更。

---

## 1. 项目背景

### 1.1 业务背景

东风汽车集团有限公司旗下品牌体系复杂，涵盖自主品牌（岚图、猛士、风神、奕派/eπ、纳米、启辰）与合资体系（东风日产、东风本田等）。在抖音、小红书等公域平台，品牌口碑、产品争议、竞品动态、维权/召回类信息往往**首先体现在帖子/视频层**，而非单条评论。

当前痛点：

| 痛点 | 说明 |
|------|------|
| 数据不可控 | 依赖第三方舆情 SaaS，无法按自有竞品清单与关键词口径采集 |
| 颗粒度错位 | 销售线索产品需追踪评论人画像；舆情只需帖子级结论与趋势 |
| 响应滞后 | 人工刷平台无法 7×24 覆盖关键词与竞品官方号更新 |
| 工具割裂 | 采集、分析、汇报分散在 Excel / 邮件 / 人工截图，口径不统一 |

### 1.2 技术背景

现有两套代码已完成约 **80% 可复用基础设施**：

```
oem-sentiment-monitor/          # 原 LeadsHunter crawler-launcher
├── TikHub 14 端点封装、任务引擎、调度器
├── competitors / keywords 配置、任务触发、状态追踪
├── contents 帖子数据模型 + 解析器 + upsert
└── Vue 控制台 + Docker 部署

oem-sentiment-monitor-agent/    # 原 LH_evaluation_agent
├── 增量拉取 → DeepSeek 评分 → 确定性 policy → API 写回
├── 本地状态库、缓存、运行监控面板
└── 与 crawler-launcher 并置部署（docker 内网）
```

**差距**：产品逻辑、AI skill、前端指标、写回模型仍面向「购车线索」，需按舆情场景重构。

### 1.3 变更动因

1. 仓库已更名为 `oem-sentiment-monitor`，具备产品转型命名基础
2. 东风集团有公域舆情监控需求，且**不需要**销售线索级颗粒度
3. 现有爬虫与任务引擎已能采集帖子，改造成本低于新建系统
4. Agent 工程骨架成熟（增量、缓存、policy、写回），仅需替换 skill 与输出 schema

---

## 2. 产品定位（变更后）

### 2.1 产品名称（建议）

**东风舆情雷达**（内部代号：OEM Sentiment Monitor）

### 2.2 一句话定义

> 以**帖子**为最小分析单元，通过**关键词索引**与**竞品账号监控**，自动采集抖音/小红书公域内容，AI 判定情感与风险，在系统内输出品牌/车型维度的舆情看板、导出文件与预警。

### 2.3 目标用户

| 角色 | 职责 | 系统权限 |
|------|------|----------|
| 舆情管理员 | 配置竞品/关键词、任务调度、预警阈值 | admin |
| 品牌分析师 | 浏览帖子、筛选情感/风险、导出报表 | analyst |
| 管理层 | 查看汇总看板 | viewer（只读） |

### 2.4 范围边界

**In Scope（本期）**

- 抖音、小红书公域**帖子**采集（视频/笔记）
- 关键词分组搜索与索引
- 竞品官方账号作品监控
- 帖子级 AI 情感/风险/话题标注
- 舆情 Dashboard、帖子库浏览
- 系统内关键词/竞品配置维护
- CSV/XLSX 舆情报表导出（二期可接邮件/企微，MVP 不接飞书）
- 高风险帖子预警（系统内预警列表 + 后续可扩展外部通知）

**Out of Scope（明确不做）**

- 评论者 profile 爬取与画像
- 销售线索池、意向五档、跟进动作
- 阅后即焚短链（`profile_short_links`）
- 飞书文档、飞书多维表格、飞书同步、飞书通知
- 经销商匹配、门店能力、成交概率
- 精确到个人的 CRM 级追踪
- 微博/B站等其他平台（二期评估）

---

## 3. 落地场景

### 场景 A：品牌关键词舆情索引

| 项 | 内容 |
|----|------|
| 用户 | 品牌公关、市场、用户运营 |
| 操作 | 在控制台配置关键词组，手动或定时触发搜索任务 |
| 系统行为 | 调用 TikHub 视频/笔记搜索 → 帖子入库 `contents`，记录 `source_keyword` |
| 产出 | 命中帖子列表 + AI 情感/风险标签 + 按日汇总 |

**东风关键词分组建议**

```
东风自有品牌组
├── 岚图：岚图、FREE、梦想家、追光…
├── 猛士：猛士、917、M800…
├── 风神：风神、奕炫、皓极…
├── 奕派/eπ：奕派、eπ007、eπ008…
└── 纳米：东风纳米、纳米01…

竞品对比组
├── 理想、问界、蔚来、小鹏、比亚迪、特斯拉…
└── 可按车型细分（SUV / MPV / 越野）

风险敏感词组
├── 维权、自燃、断轴、减配、投诉、召回、造假…
└── 用于 policy 升级预警，非独立采集任务
```

### 场景 B：竞品账号监控

| 项 | 内容 |
|----|------|
| 用户 | 产品、战略、市场 |
| 操作 | 配置竞品官方/头部账号，定时 `competitor_monitor` |
| 系统行为 | 拉取竞品最近 N 条作品/笔记 → 入库，记录来源竞品组 |
| 产出 | 竞品新发内容流、互动指标、与己方声量对比 |

### 场景 C：负面舆情预警

| 项 | 内容 |
|----|------|
| 用户 | 公关、法务、客服负责人 |
| 触发 | AI 判定 `risk_level = 高`，或命中风险敏感词 + 东风品牌相关 |
| 产出 | 系统内高风险列表 + 舆情事件记录；外部通知二期再定 |
| 规则示例 | 负面 + 涉及东风品牌 + 互动量超阈值；24h 同话题帖子突增（二期） |

### 场景 D：舆情日报 / 周报

| 项 | 内容 |
|----|------|
| 用户 | 管理层、品牌负责人 |
| 触发 | 每日 08:00 定时汇总 |
| 产出 | Dashboard 日报视图 + CSV/XLSX 导出：声量、情感分布、TOP 负面帖、竞品对比 |
| 价值 | 替代人工截图汇总，口径统一、可回溯 |

### 场景 E：专题战役监控（二期）

- 新车上市、车展、发布会等临时战役
- 临时扩充关键词组 + 提高采集频率

---

## 4. 系统架构变更

### 4.1 数据流对比

**变更前（线索猎手）**

```
TikHub → 关键词/竞品任务 → 帖子 + 评论 + 评论者 profile
       → Agent 读 comments → 购车意向五档
       → leads 线索池 + 飞书评论总表 + 销售短链
```

**变更后（舆情监控）**

```
TikHub → 关键词/竞品任务（posts_only）→ 帖子入库 contents
       → Agent 读 contents → 情感/风险/话题
       → llm_annotations（post_sentiment）→ 舆情看板 + 导出文件
       → 高风险 → 系统内预警列表 / sentiment_events（二期聚合）
```

### 4.2 架构图（目标态）

```
┌─────────────────────────────────────────────────────────────────┐
│                     oem-sentiment-monitor                        │
│  ┌──────────┐  ┌────────────┐  ┌──────────┐  ┌─────────────────┐ │
│  │ TikHub   │→ │ 任务引擎    │→ │ PostgreSQL│←│ Fastify API     │ │
│  │ 客户端   │  │ scheduler  │  │ contents  │  │ /api/contents   │ │
│  └──────────┘  └────────────┘  │ competitors│  │ /api/sentiment  │ │
│                                │ keywords  │  └────────┬────────┘ │
│  ┌──────────┐                  └──────────┘           │          │
│  │ Vue 控制台│←─────────────────────────────────────────┘          │
│  │ 舆情看板  │                                                      │
│  └──────────┘                                                      │
└───────────────────────────────┬─────────────────────────────────┘
                                │ webhook / 定时
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                  oem-sentiment-monitor-agent                     │
│  run-once → GET /api/contents → DeepSeek → policy → annotations │
└───────────────────────────────┬─────────────────────────────────┘
                                │
                                ▼
                    舆情看板 / 报表导出 / 高风险列表
```

### 4.3 部署形态

沿用现有并置部署，无架构级变更：

- `crawler-launcher`：postgres + server:3000 + web:5180
- Agent：agent-db + agent-api:8000 + agent-worker + agent-web:8787
- Agent 接入 `crawler-launcher_default` docker 网络，内网 `LH_API_BASE=http://leadshunter-server:3000/api`

---

## 5. 功能变更清单

### 5.1 运行中枢（oem-sentiment-monitor）

| 模块 | 变更类型 | 变更内容 |
|------|----------|----------|
| 任务引擎 `task-engine.mjs` | **改造** | 新增 `posts_only` 模式；跳过评论爬取与 profile 回填 |
| Agent 触发 `agent-trigger.mjs` | **改造** | 触发条件从 `comments > 0` 改为 `contents > 0` |
| 数据 API `data.mjs` | **扩展** | `GET /api/contents` 增加 sentiment/risk/brand 筛选 |
| 统计 API | **新增** | `GET /api/sentiment/stats` 情感分布、品牌声量、趋势 |
| Schema | **扩展** | 新增 `content_crawl_sources`；二期 `content_metrics_snapshots` |
| 飞书同步 | **删除/退役** | 移除飞书配置、同步按钮、同步任务、服务端路由与环境变量；不新增任何飞书舆情报表 |
| 前端 Dashboard | **重写** | 线索/意向指标 → 情感/风险/声量 |
| 前端 Leads | **隐藏** | 移除菜单或改为舆情事件（二期） |
| 前端 DataBrowser | **改造** | 默认帖子 Tab；展示 AI 标注字段 |
| 短链模块 | **关闭** | 隐藏 `profile_short_links` 相关入口 |
| 评论来源组 | **关闭** | `comment_crawl_sources` 不再写入 |

### 5.2 AI 分析层（oem-sentiment-monitor-agent）

| 模块 | 变更类型 | 变更内容 |
|------|----------|----------|
| Skill | **新建** | `post_sentiment_v1.md` + schema |
| Runner | **改造** | 主数据源从 `/api/comments` 改为 `/api/contents` |
| rule_features | **扩展** | 东风品牌词典、竞品品牌、风险敏感词 |
| Policy | **新建** | `sentiment_policy` 替代购车意向 policy |
| Writer | **改造** | 仅写 annotations；停止写 `leads` |
| Dashboard | **换皮** | 意向分布 → 情感分布 |
| 环境变量 | **新增** | `LH_PRODUCT_MODE=sentiment`、`LH_WRITE_LEADS=false` |

### 5.3 技术层详细变更

#### 5.3.1 运行中枢后端

| 层级 | 文件/模块 | 必做变更 |
|------|-----------|----------|
| 任务执行 | `crawler-launcher/server/services/task-engine.mjs` | 为 `keyword_search`、`competitor_monitor` 支持 `posts_only=true`；舆情模式下只执行帖子搜索/作品拉取和 `contents` upsert，跳过评论列表、评论详情、评论者账号增强、短链生成 |
| 任务配置 | `crawler-launcher/server/routes/tasks*.mjs` 或任务创建入口 | 默认写入 `posts_only=true`、`max_comments_per_post=0`；接口校验禁止舆情模式下提交评论抓取参数 |
| Agent 触发 | `crawler-launcher/server/services/agent-trigger.mjs` | completed 任务回调判断从“新增评论数”改为“新增/更新帖子数”；payload 增加 `subject_table=contents`、`task_type=post_sentiment`、`crawl_run_id` |
| 数据查询 | `crawler-launcher/server/routes/data.mjs` | `GET /api/contents` 左连接最新 `llm_annotations`，返回 `sentiment`、`risk_level`、`topics`、`brands_mentioned`、`summary`、`needs_escalation`、`annotated_at`；支持按这些字段服务端筛选分页 |
| 统计查询 | `crawler-launcher/server/routes/stats.mjs` 或 `sentiment-stats.mjs` | 新增 `sentimentBreakdown`、`riskBreakdown`、`brandVolume`、`highRiskTop`、`postTrend`；旧 `intentBreakdown` 只在 leads 模式返回 |
| 标注写回 | `crawler-launcher/server/routes/annotations*.mjs` | 允许 `subject_table=contents` + `task_type=post_sentiment`；对同一 `subject_id + task_type + prompt_version` 幂等写入；保留历史版本审计 |
| 线索接口 | `crawler-launcher/server/routes/data.mjs` | 舆情模式下前端不调用 `/api/leads`；后端可保留只读/兼容，但新增写入路径必须被测试禁止 |
| 飞书退役 | `crawler-launcher/server/routes/config*.mjs`、Feishu service、scheduler | 删除或隐藏 `/api/config/feishu`、`/api/config/feishu/sync`、飞书定时同步、飞书 token 校验和所有前端调用；数据库配置项保留历史字段也不再读取 |
| 导出 | 新增 `crawler-launcher/server/routes/exports.mjs` 或复用现有路由 | 提供系统内 CSV/XLSX 导出，字段来自 `contents + latest post_sentiment annotation`，不依赖飞书 |

#### 5.3.2 数据库与迁移

| 对象 | 变更 |
|------|------|
| `content_crawl_sources` | 新增帖子来源归因表，记录关键词组/竞品组与任务来源 |
| `llm_annotations` 索引 | 增加或确认 `(task_type, subject_table, subject_id, created_at desc)` 索引，支撑帖子库最新标注查询 |
| `contents` 派生字段 | 不强制把 AI 字段落到 `contents`；MVP 优先从 `llm_annotations.result` 查询，性能不足再加物化字段或视图 |
| `leads` | 冻结写入，不迁移舆情数据进去 |
| `comments` | 舆情模式不新增；历史数据保留用于旧模式和审计 |
| 飞书配置表/字段 | 不作为运行依赖；如暂不删除，必须标记 deprecated，并从设置页、调度器和启动校验中移除 |

#### 5.3.3 Agent 分析层

| 层级 | 文件/模块 | 必做变更 |
|------|-----------|----------|
| Source client | `agent/src/lh_agent/source_api_client.py` | 新增 `fetch_all_contents(first_seen_since=...)`，支持分页、平台、任务来源过滤；保留 comments 方法仅用于 leads 模式 |
| Context builder | `context_builder.py` | 输入从 comment profile 改为 post context：标题、正文、平台、作者/账号、发布时间、互动指标、source_keyword、来源组 |
| Prompt/Skill | `skills/post_sentiment_v1.md`、schema | 输出固定 JSON：情感、风险、话题、品牌、东风相关、摘要、升级建议、依据 |
| Rule features | `rule_features.py` | 内置东风品牌、竞品品牌、风险敏感词、互动热度阈值；输出可解释特征给 prompt 和 policy |
| Policy | `scorer.py` 或新增 `sentiment_policy.py` | 规则兜底：强风险词 + 东风相关时风险不得低于中；明显投诉/维权/安全事故风险可升高；无东风相关默认不升级 |
| Writer | `writer.py` | `post_sentiment` 只写 `POST /api/annotations`；删除舆情模式下 `--write-leads` 路径，或强制 `posted_leads=0` |
| State store | `state_store.py` | items/scores 里的 subject 命名从 comment 兼容扩展为 content；记录 `subject_table`、`task_type`、`content_id` |
| Dashboard API | `dashboard/api/src/lh_dashboard_api/routes.py` | Agent 本地面板的 `/scores` 支持 `task_type=post_sentiment`、sentiment/risk 筛选；运行统计展示 posted_annotations、processed_contents |

#### 5.3.4 部署与配置

| 项 | 变更 |
|----|------|
| Docker Compose | 默认 `PRODUCT_MODE=sentiment`、`CRAWL_COMMENTS=false`、`CRAWL_COMMENT_PROFILES=false`、`LH_PRODUCT_MODE=sentiment`、`LH_SOURCE_ENDPOINT=/api/contents`、`LH_WRITE_LEADS=false` |
| 启动校验 | 舆情模式不检查飞书配置；缺失飞书 token 不得阻断启动 |
| 回退策略 | 若仍保留 `PRODUCT_MODE=leads`，必须通过路由/菜单/任务参数隔离，防止首页混用线索和舆情指标 |
| 日志 | run 日志统一使用 content/post/sentiment/risk 术语；不得再输出“飞书同步成功/失败”作为主链路状态 |

### 5.4 保留不变

| 模块 | 说明 |
|------|------|
| TikHub 客户端 | 速率限制、重试、分页、缓存 |
| 竞品/关键词配置 CRUD | 表结构 + Vue 页面，配置来源改为系统内维护 |
| 任务状态机 | pending → running → completed/failed… |
| 定时调度 | `scheduled_jobs` + node-cron |
| 鉴权 | Session + WebAuthn + 速率限制 |
| Docker Compose 三容器 | postgres / server / web |
| Agent 并置集成 | webhook、cron、本地状态库 |

---

## 6. 数据模型变更

### 6.1 核心表复用

**`contents`（帖子，已有，继续使用）**

| 字段 | 舆情用途 |
|------|----------|
| title, body | AI 分析主文本 |
| metrics | 点赞/评论/分享/播放，用于热度加权 |
| source_keyword | 关键词搜索来源 |
| published_at | 时效性排序 |
| platform, content_type | 平台/类型筛选 |

**`competitors` / `keywords`（已有，继续使用）**

- 按 `group_name` 分组（如「岚图」「竞品-新能源」）
- 从系统内页面维护；不再从飞书文档同步

### 6.2 新增表

```sql
-- 帖子采集来源归因（类比 comment_crawl_sources）
CREATE TABLE IF NOT EXISTS content_crawl_sources (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id    UUID NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  source_type   TEXT NOT NULL,  -- 'keyword' | 'competitor'
  source_group_id   UUID,
  source_group_name TEXT,
  task_id       UUID REFERENCES tasks(id),
  crawled_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_content_crawl_sources_content
  ON content_crawl_sources(content_id);
CREATE INDEX IF NOT EXISTS idx_content_crawl_sources_group
  ON content_crawl_sources(source_group_name, crawled_at DESC);
```

```sql
-- 舆情事件（二期，聚合需响应的负面舆情）
CREATE TABLE IF NOT EXISTS sentiment_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT NOT NULL,
  risk_level      TEXT NOT NULL,  -- 低 | 中 | 高
  status          TEXT NOT NULL DEFAULT 'open',  -- open | acknowledged | resolved
  brand           TEXT,
  topic           TEXT,
  content_ids     UUID[] NOT NULL DEFAULT '{}',
  summary         TEXT,
  detected_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);
```

### 6.3 AI 标注写回

沿用 `llm_annotations`，变更 subject 与 task_type：

| 字段 | 变更前 | 变更后 |
|------|--------|--------|
| subject_table | `comments` | `contents` |
| task_type | `comment_intent` | `post_sentiment` |
| result | 意向五档 JSON | 舆情 JSON（见下） |

**帖子舆情 AI 输出 schema（`post_sentiment_v1`）**

```json
{
  "sentiment": "正面 | 中性 | 负面",
  "risk_level": "低 | 中 | 高",
  "topics": ["质量", "价格", "售后", "交付", "智驾", "外观"],
  "brands_mentioned": ["岚图", "理想"],
  "is_dongfeng_related": true,
  "summary": "≤120 字帖子舆情摘要",
  "needs_escalation": false,
  "reason": "≤50 字判定依据"
}
```

### 6.4 废弃/冻结表（保留 schema，停止写入）

| 表 | 处理 |
|----|------|
| `leads` | 停止写入；前端隐藏 |
| `comment_crawl_sources` | 停止写入 |
| `profile_short_links` | 停止写入；功能关闭 |
| 飞书配置/同步相关表或配置项 | 停止读取；前端隐藏；调度器不再注册飞书任务 |

---

## 7. 接口变更

### 7.1 新增 / 扩展 API

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/contents` | 扩展 query：`sentiment`、`risk_level`、`brand`、`is_dongfeng_related`、`annotated_since` |
| GET | `/api/sentiment/stats` | 情感分布、品牌声量、近 N 日趋势、高风险计数 |
| GET | `/api/sentiment/events` | 舆情事件列表（二期） |
| GET | `/api/sentiment/export.csv` | 导出当前筛选下的帖子舆情 CSV |
| GET | `/api/sentiment/export.xlsx` | 二期：导出当前筛选下的帖子舆情 Excel |

### 7.2 Agent 读写字契

| 操作 | 变更前 | 变更后 |
|------|--------|--------|
| 增量读取 | `GET /api/comments?first_seen_since=` | `GET /api/contents?first_seen_since=` |
| 写标注 | `POST /api/annotations`（comment_intent） | 同端点，`task_type=post_sentiment` |
| 写线索 | `POST /api/leads` | **停止调用** |
| 任务回调 | `POST /api/tasks/agent-callback` | 保留，payload 增加 `task_type` |
| 飞书同步 | `/api/config/feishu/*` | **删除或隐藏，不参与舆情模式** |

### 7.3 任务参数变更

`keyword_search` / `competitor_monitor` 任务 config 新增字段：

```json
{
  "posts_only": true,
  "max_posts": 50,
  "max_comments_per_post": 0
}
```

环境变量兜底：`CRAWL_COMMENTS=false`（默认舆情模式开启）

---

## 8. 前端变更

### 8.1 导航结构

| 变更前 | 变更后 |
|--------|--------|
| 总览 | 总览（舆情指标） |
| 线索池 | **移除** |
| 数据浏览 | 帖子库 |
| 竞品配置 | 竞品监控（保留） |
| 关键词 | 关键词（保留） |
| 任务 | 任务（保留） |
| 定时 | 定时（保留） |
| 设置 | 设置（保留） |

### 8.2 总览页指标

| 变更前 | 变更后 |
|--------|--------|
| 今日新增线索 | 今日新增帖子 |
| 意向五档分布 | 情感三档分布 |
| 高意向 TOP | 高风险帖子 TOP |
| 评论数趋势 | 帖子声量趋势 |
| — | 品牌维度声量对比 |

### 8.3 主页前端需要做的变更

当前主页实现对应 `crawler-launcher/web/src/views/Dashboard.vue`，仍是线索猎手口径，必须做以下改造：

| 区域 | 当前状态 | 目标变更 |
|------|----------|----------|
| 页面标题 | `总览` | 可保留，但副标题/统计口径统一为“舆情监控” |
| 统计卡片 1 | 今日内容 | 改为“今日新增帖子”，总数来自 `contents.today/total` |
| 统计卡片 2 | 今日评论 | 删除；舆情模式不展示评论增长 |
| 统计卡片 3 | 线索/评分 | 改为“已标注帖子”或“待分析帖子”，来自 `post_sentiment` 最新标注统计 |
| 统计卡片 4 | 运行中任务 | 保留，文案改为“采集中任务/排队任务” |
| 统计卡片 5 | 今日 API 调用 | 可保留给管理员；管理层视图可隐藏 |
| 意向分布卡片 | `线索意向分布` + 五档意向 | 改为“情感分布”，展示正面/中性/负面 |
| 新增风险卡片 | 无 | 增加“风险等级分布”，展示高/中/低风险，高风险使用醒目色 |
| 趋势图 | 内容/评论/线索 7 天趋势 | 改为帖子声量、负面帖子、高风险帖子趋势 |
| 最近评分表 | 最近 Agent 评分，列为意向、评论内容、摘要、城市 | 改为“高风险帖子 TOP”或“最近舆情标注”，列为风险、情感、品牌、标题、摘要、平台、互动量、发布时间 |
| 查看全部跳转 | `/leads` | 改为 `/data?tab=contents` 或 `/sentiment` |
| 数据来源 | `fetchOverview`、`fetchTrend`、`fetchAnnotations({ task_type: 'comment_intent' })` | 改为 `fetchSentimentStats`、`fetchSentimentTrend`、`fetchAnnotations({ task_type: 'post_sentiment', subject_table: 'contents' })` 或统一 `/api/sentiment/stats` |

主页前端实现要求：

- 删除 `INTENT_LEVELS`、`intentTagType`、`intentCountMap`、`mapAnnotationToLeadRow` 在主页的依赖，新增 sentiment/risk 显示工具函数。
- 主页不得出现“线索”“意向”“评论者”“短链”“飞书”字样。
- 首页的“最近/高风险”列表必须能打开原帖 URL；无 URL 时显示平台内容 ID。
- 情感和风险统计必须以后端聚合为准，不允许前端全量拉取 `contents` 后自行统计。
- 管理员首页可以保留 API 调用统计；普通分析视图优先展示业务指标。

### 8.4 数据浏览与导航变更

| 文件 | 必做变更 |
|------|----------|
| `web/src/App.vue` | 产品名从“线索猎手”改为“东风舆情雷达”；移除“线索”菜单；“数据浏览”改为“帖子库”；设置页不展示飞书配置入口 |
| `web/src/router/index.ts` | 删除或隐藏 `/leads` 路由；`document.title` 默认从“线索猎手”改为“东风舆情雷达”；支持 `/data?tab=contents` 默认打开帖子库 |
| `web/src/views/Dashboard.vue` | 按 8.3 重写首页指标、趋势和最近列表 |
| `web/src/views/DataBrowser.vue` | 默认 Tab 从 accounts 改为 contents；隐藏 comments Tab；内容表增加情感、风险、品牌、摘要、来源组、互动量、原帖链接 |
| `web/src/views/Leads.vue` | 舆情模式不挂菜单；如保留文件，只作为 leads 模式兼容，不在 sentiment 模式加载 |
| `web/src/views/Keywords.vue` | 删除“从飞书同步”按钮和 `syncFromFeishu` 调用 |
| `web/src/views/Competitors.vue` | 删除任何飞书同步入口；保留系统内增删改查和批量导入（CSV/手工粘贴） |
| `web/src/views/Settings.vue` | 删除飞书配置卡片；保留 TikHub、账号、速率限制、导出设置 |
| `web/src/api/index.ts` | 删除或 deprecate `fetchFeishuConfig`、`updateFeishuConfig`、`testFeishuConnection`、`syncFromFeishu`；新增 sentiment stats/export API client |

### 8.5 品牌换皮

| 项 | 内容 |
|----|------|
| 产品名 | 东风舆情雷达 |
| 浏览器标题 / Logo | 替换 LeadsHunter 标识 |
| 全局文案 | 「线索」「意向」→「帖子」「舆情」「风险」 |

---

## 9. 配置与环境变量

### 9.1 运行中枢新增

```bash
# 产品模式开关
PRODUCT_MODE=sentiment          # sentiment | leads（默认 sentiment）

# 采集行为
CRAWL_COMMENTS=false            # 舆情模式不爬评论
CRAWL_COMMENT_PROFILES=false    # 不爬评论者 profile

# 飞书
# 不再配置 FEISHU_*；舆情模式不依赖飞书文档、飞书同步或飞书通知
```

### 9.2 Agent 新增

```bash
LH_PRODUCT_MODE=sentiment
LH_SCORING_SKILL_VERSION=post_sentiment_v1
LH_SOURCE_ENDPOINT=/api/contents
LH_WRITE_LEADS=false
```

### 9.3 飞书完全退役清单

本产品变更后，飞书不再是配置源、数据源、报表出口或通知通道。

| 层级 | 必须移除/停用 | 验收方式 |
|------|---------------|----------|
| 前端 | “从飞书同步”按钮、飞书配置表单、飞书连接测试、飞书导出入口 | 全局搜索页面文案和路由，不应有用户可见飞书入口 |
| API | `/api/config/feishu`、`/api/config/feishu/test`、`/api/config/feishu/sync`、任何 `/feishu` 导出接口 | 舆情模式下请求这些接口应 404、410 或不挂载 |
| 调度器 | 飞书定时同步任务、启动时飞书配置校验 | 启动日志不出现飞书同步任务注册；缺少飞书密钥不影响启动 |
| 环境变量 | `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_BITABLE_URL` 等运行依赖 | `.env.example`、部署文档和 Compose 不要求配置飞书 |
| 数据库 | 飞书配置历史字段 | 可保留历史数据但不读取、不更新、不作为健康检查条件 |
| 文档 | 飞书交付、飞书同步、飞书日报 | 新文档只允许在“旧链路/退役清单/Out of Scope”中提及飞书 |

---

## 10. 实施路线图

| 阶段 | 周期 | 交付物 | 验收标准 |
|------|------|--------|----------|
| **P0 需求冻结** | 3–5 天 | 东风关键词/竞品清单、预警规则、导出字段 | 业务方签字确认 |
| **P1 采集改造** | 1 周 | `posts_only` 模式、`content_crawl_sources`、触发改 contents | 任务只入库帖子，无评论写入 |
| **P2 Agent 改造** | 1–2 周 | `post_sentiment_v1` skill + policy + 写回 | 增量帖子 2h 内完成标注 |
| **P3 前端舆情化** | 1 周 | Dashboard + 帖子库 + 菜单裁剪 | 无线索/短链入口 |
| **P4 导出与预警** | 3–5 天 | 系统内导出 + 高风险列表 | 日报数据可从系统导出，高风险可筛选追踪 |
| **P5 试点上线** | 1 周 | 岚图 + 猛士抖音试点 | E2E 通过，人工抽检一致率 ≥ 85% |
| **P6 全推广** | 持续 | 扩平台/品牌/竞品 | KPI 达标 |

**人力估算**：后端 1 + Agent 1 + 前端 0.5 + 业务配置 0.5，MVP 约 **4–6 周**。

---

## 11. 验收标准（MVP）

- [ ] 关键词任务仅采集帖子，`comments` 表无新增（舆情模式）
- [ ] 竞品任务拉取配置账号最近 N 条作品/笔记
- [ ] 帖子带来源归因（关键词组 / 竞品组）
- [ ] Agent 定时 + webhook 触发，读取 `contents` 增量
- [ ] `llm_annotations` 写入 `task_type=post_sentiment`
- [ ] 不再调用 `POST /api/leads`
- [ ] Dashboard 展示情感分布、风险计数、品牌声量
- [ ] 帖子库可按情感/风险/品牌筛选
- [ ] 不存在飞书同步按钮、飞书配置页、飞书导出 API、飞书定时任务
- [ ] 关键词/竞品只能从系统页面、CSV/粘贴导入或后端 API 维护
- [ ] 可从系统内导出帖子舆情 CSV/XLSX（MVP 至少 CSV）
- [ ] 前端无「线索池」「短链」「评论者画像」入口
- [ ] `PRODUCT_MODE=sentiment` 与 `PRODUCT_MODE=leads` 可切换（兼容回退）

---

## 12. 成功指标（KPI）

| 指标 | MVP 目标 | 全量目标 |
|------|----------|----------|
| 采集覆盖率 | 配置项 24h 新帖捕获 > 85% | > 90% |
| 分析时效 | 入库 → 标注 < 4h | < 2h |
| 预警时效 | 高风险帖 → 通知 < 1h | < 30min |
| 日报制作 | 从 2h/天降至 30min/天 | 15min/天 |
| AI 准确率 | 人工抽检一致率 ≥ 80% | ≥ 85% |

---

## 13. 风险与应对

| 风险 | 等级 | 应对 |
|------|------|------|
| TikHub API 不稳定或涨价 | 高 | 速率控制 + 重试已有；评估备用数据源 |
| LLM 情感误判 | 中 | 确定性 policy 兜底 + `待复核` 队列 |
| 业务关键词口径频繁变更 | 中 | 系统内配置、CSV 导入和审计日志，减少改代码 |
| 范围蔓延（又要线索又要舆情） | 中 | `PRODUCT_MODE` 开关隔离；文档明确 Out of Scope |
| 合规与隐私 | 中 | 仅公域帖子；内部 RBAC；日志脱敏 |
| 旧线索链路回归 | 低 | 保留 `PRODUCT_MODE=leads` 分支 + 集成测试 |
| 飞书遗留入口误用 | 中 | 删除前端入口和调度器注册；测试断言页面/API/env 不再引用飞书 |

---

## 14. 套壳改造速查（开发对照）

### 14.1 主项目关键文件

| 文件 | 动作 |
|------|------|
| `server/services/task-engine.mjs` | 加 `posts_only`，跳过评论阶段 |
| `server/services/agent-trigger.mjs` | 触发条件改 `contents > 0` |
| `server/routes/data.mjs` | 扩展 contents 筛选 |
| `server/routes/stats.mjs` 或新路由 | 舆情统计 API |
| `shared/schema.sql` | `content_crawl_sources` |
| `web/src/views/Dashboard.vue` | 舆情指标 |
| `web/src/views/Leads.vue` | 隐藏或移除路由 |
| `web/src/views/DataBrowser.vue` | 默认帖子库，隐藏 comments Tab，展示 sentiment/risk |
| `web/src/views/Keywords.vue` | 删除飞书同步按钮 |
| `web/src/views/Competitors.vue` | 删除飞书同步入口 |
| `web/src/views/Settings.vue` | 删除飞书配置 |
| `web/src/api/index.ts` | 删除飞书 API client，新增 sentiment stats/export |
| `web/src/router/index.ts` | 菜单与产品名 |

### 14.2 Agent 关键文件

| 文件 | 动作 |
|------|------|
| `skills/post_sentiment_v1.md` | 新建 |
| `skills/post_sentiment_v1.schema.json` | 新建 |
| `runner.py` | 读 contents |
| `rule_features.py` | 东风品牌 + 风险词 |
| `scorer.py` 或 `sentiment_policy.py` | 舆情 policy |
| `writer.py` | 停写 leads |

### 14.3 一期不做

- `content_metrics_snapshots` 指标时序
- `sentiment_events` 事件聚合
- 多租户 / 多主机厂隔离
- 微博、B站等平台扩展
- 飞书文档、飞书同步、飞书通知

---

## 15. 文档与代码同步项

变更落地后需同步更新：

| 文档 | 动作 |
|------|------|
| `README.md` | 产品定位改为舆情监控 |
| `crawler-launcher/REQUIREMENTS.md` | 标注舆情模式 as-built |
| `oem-sentiment-monitor-agent/README.md` | Agent 定位改为帖子舆情 |
| `.cursor/rules/project-overview.mdc` | 项目概览口径 |
| `docs/LH_evaluation_agent_接入方案-并置部署.md` | 补充 post_sentiment 契约 |

---

## 16. 评审记录

| 日期 | 参与人 | 结论 | 备注 |
|------|--------|------|------|
| 2026-06-14 | — | 初稿待评审 | — |

---

## 附录 A：东风品牌与竞品参考词典（配置种子）

**东风系品牌**：岚图、猛士、风神、奕派、eπ、纳米、启辰、东风风行、东风小康

**主要竞品品牌**：理想、问界、AITO、蔚来、小鹏、比亚迪、特斯拉、吉利、长安、长城、哈弗、领克、极氪

**风险敏感词**：维权、自燃、起火、召回、减配、投诉、造假、断轴、漏油、刹车失灵、交付延期、退订

> 以上词典写入 Agent `rule_features.py`，并可在系统内关键词/竞品配置中维护；不再通过飞书关键词组配置同步。

## 附录 B：与线索猎手模式共存策略

通过 `PRODUCT_MODE` 环境变量切换：

| 模式 | 用途 |
|------|------|
| `sentiment` | 东风舆情监控（默认） |
| `leads` | 原 LeadsHunter 线索猎手（回退/其他客户） |

同一套代码库服务两种产品形态，避免 fork 仓库。
