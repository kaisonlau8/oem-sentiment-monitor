# 系统架构详解

> 东风天眼 —— OEM 舆情监控系统 | 更新日期：2026-07-01

## 1. 总体架构

```mermaid
flowchart TB
    subgraph 用户层
        U1["运营人员"]
        U2["管理层"]
    end

    subgraph 前端["前端层 (Vue 3)"]
        F1["舆情看板 SentimentBoard"]
        F2["数据总览 Dashboard"]
        F3["爬虫任务 Tasks"]
        F4["帖子库 DataBrowser"]
        F5["关键词 Keywords"]
        F6["竞品配置 Competitors"]
        F7["定时任务 Schedules"]
        F8["系统设置 Settings"]
    end

    subgraph 后端["后端层 (Fastify 5)"]
        R1["路由层 (8模块)"]
        S1["服务层 (14模块)"]
        SH1["共享层 (10模块)"]
    end

    subgraph 存储["存储层"]
        DB1[("PostgreSQL 16\n27张表")]
    end

    subgraph 外部["外部服务"]
        T1["TikHub API\n(抖音/小红书)"]
        T2["DeepSeek LLM"]
    end

    subgraph Agent["Agent 层 (Python)"]
        A1["LH Evaluation Agent"]
        A2["Agent Dashboard"]
    end

    U1 --> F3 & F5 & F6
    U2 --> F1
    F1 & F2 & F3 & F4 & F5 & F6 & F7 & F8 --> R1
    R1 --> S1
    S1 --> SH1
    SH1 --> DB1
    S1 --> T1
    S1 -->|webhook| A1
    A1 -->|拉取帖子| R1
    A1 -->|写回标注| R1
    A1 --> T2
    A2 --> A1
    DB1 --> R1
```

## 2. 技术栈

### 前端

| 技术 | 版本 | 用途 |
| --- | --- | --- |
| Vue | 3.5 | 前端框架 |
| TypeScript | 5.x | 类型安全 |
| Element Plus | 2.9 | UI 组件库 |
| ECharts | 5.6 | 图表库（vue-echarts） |
| Vite | 6 | 构建工具 |
| Axios | 1.x | HTTP 客户端 |

### 后端

| 技术 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 20 | 运行时 |
| Fastify | 5 | Web 框架 |
| PostgreSQL | 16 | 数据库 |
| pg | 8.x | PostgreSQL 客户端 |
| Docker Compose | v2 | 容器编排 |

### Agent

| 技术 | 版本 | 用途 |
| --- | --- | --- |
| Python | 3.11+ | 运行时 |
| httpx | 0.27+ | HTTP 客户端 |
| psycopg | 3.2+ | PostgreSQL 客户端 |
| pydantic | 2 | 数据验证 |
| FastAPI | latest | Agent Dashboard API |
| uvicorn | latest | ASGI 服务器 |

## 3. 容器编排

### 主系统 (crawler-launcher/docker-compose.yml)

```yaml
services:
  postgres:    # PostgreSQL 16, 端口 55432
  server:      # Fastify 后端, 端口 3000
  web:         # Vue 前端 (Nginx), 端口 5180
```

网络：`crawler-launcher_default`

### Agent (LH_evaluation_agent/docker-compose.yml)

```yaml
services:
  agent-db:      # PostgreSQL 16 (本地状态库)
  agent-worker:  # 一次性 Worker 容器
  agent-api:     # FastAPI 服务, 端口 8000
  agent-web:     # Dashboard 前端, 端口 8787
```

网络：使用外部网络 `crawler-launcher_default`

**关键约束**：Agent 必须在主系统之后启动，因为依赖外部网络。

## 4. 数据流详解

### 4.1 爬取流程

```
运营人员创建任务
    ↓
Task Engine 调用 TikHub API
    ├── 关键词搜索 (keyword_search)
    └── 竞品监控 (competitor_monitor)
    ↓
parsers.mjs 解析原始响应
    ↓
upserts.mjs 写入 PostgreSQL
    ├── accounts (作者)
    ├── contents (帖子)
    ├── crawl_runs (运行记录)
    └── api_usage (API用量)
    ↓
agent-trigger.mjs webhook 触发 Agent
```

### 4.2 分析流程

```
Agent 收到触发
    ↓
SourceApiClient 拉取新增帖子
    ├── 增量模式: since = 上次完成 run − overlap
    └── 全量模式: --full-fetch
    ↓
ContextBuilder 构建上下文
    ↓
LlmClient 批量调用 DeepSeek
    ├── batch_size = 20
    ├── concurrency = 8
    └── 失败时 rule_features 规则兜底
    ↓
ResultWriter 写回主系统
    └── POST /api/annotations
        └── llm_annotations 表
                ├── task_type = 'post_sentiment'
                ├── subject_table = 'contents'
                └── result = {sentiment, risk_level, ...}
```

### 4.3 品牌洞察流程

```
Agent 执行 brand-insight 命令
    ↓
SourceApiClient.fetch_brand_analysis()
    └── GET /api/sentiment/brand-analysis
    ↓
brand_insight_runner 分批调用 LLM
    ├── 每批 5 个品牌
    └── LLM 失败时规则兜底
    ↓
ResultWriter 写回
    └── POST /api/annotations
        └── llm_annotations 表
                ├── task_type = 'brand_insight'
                ├── subject_table = 'brands'
                └── result = {health_score, health_label, ...}
```

### 4.4 看板渲染流程

```
前端 SentimentBoard.vue
    ↓
Promise.all([
    fetchSentimentStats(days),       // /api/sentiment/stats
    fetchBrandAnalysis(),            // /api/sentiment/brand-analysis
    fetchBrandInsights()             // /api/sentiment/brand-insights
])
    ↓
computed properties 生成 ECharts options
    ↓
< v-chart :option="..." autoresize />
```

## 5. 鉴权体系

### 控制台鉴权 (admin)

```
用户登录 → POST /api/auth/login
    ├── 账号密码 → lh_session cookie
    └── Passkey (WebAuthn) → lh_session cookie
    ↓
后续请求携带 cookie → auth-context.mjs 验证
```

### 内部服务鉴权 (Agent ↔ 主系统)

```
Agent → Authorization: Bearer <INTERNAL_API_TOKEN>
    ↓
主系统验证 Bearer Token
    ↓
无速率限制，无 session
```

### 短链鉴权 (user)

```
用户访问短链 → 阅后即焚模式
    ↓
auth-session.mjs 验证短链 token
```

## 6. 品牌识别机制

### 品牌注册表 (brand-registry.mjs)

```javascript
// 东风系品牌 (14个)
const DONGFENG_BRANDS = [
  '岚图', '猛士', '风神', '奕派', 'eπ', '纳米', '奕境', '启辰',
  '东风风行', '东风小康', '东风', '东风日产', '东风本田', '东风英菲尼迪'
];

// 竞品品牌 (19个)
const COMPETITOR_BRANDS = [
  '极氪', '智己', '极狐', '理想', '蔚来', '小鹏', '比亚迪', '特斯拉',
  '吉利', '长安', '长城', '哈弗', '领克', '问界', '小米汽车', '华为',
  '阿维塔', '零跑', '深蓝'
];
```

### 识别流程

```
帖子文本 → 品牌别名匹配
    ├── 东风系: brands_mentioned 中含东风系品牌 → is_dongfeng_related = true
    ├── 竞品: brands_mentioned 中含竞品品牌
    └── 其他: 未匹配任何注册品牌
```

## 7. 情感权重体系

### 四维权重

| 维度 | 字段 | 说明 |
| --- | --- | --- |
| 帖子正面 | `post_positive_weight` | 帖子正文正面情感强度 (0-100) |
| 帖子负面 | `post_negative_weight` | 帖子正文负面情感强度 (0-100) |
| 评论正面 | `comment_positive_weight` | 评论样本正面情感强度 (0-100) |
| 评论负面 | `comment_negative_weight` | 评论样本负面情感强度 (0-100) |

### 权重派生规则

当 LLM 输出权重为 0 时，后端根据 `sentiment` + `risk_level` 派生默认权重：

| 情感 | 风险 | 帖子正面 | 帖子负面 | 评论正面 | 评论负面 |
| --- | --- | --- | --- | --- | --- |
| 正面 | 低/中/高 | 50/65/75 | 0 | 30/40/50 | 0 |
| 负面 | 低/中/高 | 0 | 40/60/80 | 0 | 25/40/55 |
| 中性 | * | 0 | 0 | 0 | 0 |

## 8. 地域分布机制

`contents.city` 存储的是 6 位行政区划代码（如 `420100` = 武汉市）。

后端 SQL 截取前 2 位省级代码，通过 `CASE` 表达式映射为省名，按省聚合统计。

## 9. 安全配置

### HTTP 安全头部 (Helmet)

- HSTS、X-Frame-Options、X-Content-Type-Options、Referrer-Policy
- 通过 `@fastify/helmet` 自动添加

### 速率限制

| 端点 | 限制 |
| --- | --- |
| 全局 | 120 请求/分钟/IP |
| 登录端点 | 5 请求/分钟/IP |

### 环境变量安全

- `ALLOWED_ORIGINS`: 生产环境白名单域名
- `POSTGRES_PASSWORD`: 从 .env 读取
- `AUTH_SECRET`: 随机字符串
- 敏感配置不提交 Git

## 10. 部署拓扑

### 测试环境 (Mac Studio)

```
Cloudflare Tunnel → Mac Studio
    ├── :3000  (Fastify API)
    ├── :5180  (Vue Web)
    ├── :55432 (PostgreSQL)
    ├── :8000  (Agent API)
    └── :8787  (Agent Dashboard)
```

### 生产环境 (阿里云)

```
Cloudflare A记录(橙云) → 宿主 Nginx (:443)
    → edge nginx (:8080)
        ├── server container (:3000)
        ├── web container (:5180)
        └── postgres container (:55432)
```
