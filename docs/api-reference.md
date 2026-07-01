# API 参考文档

> 东风天眼 —— OEM 舆情监控系统 | 更新日期：2026-07-01 | 共 78 个端点

## 目录

- [鉴权](#鉴权)
- [舆情统计 (stats)](#舆情统计-stats)
- [品牌分析 (brand-analysis)](#品牌分析-brand-analysis)
- [品牌洞察 (brand-insights)](#品牌洞察-brand-insights)
- [任务引擎 (tasks)](#任务引擎-tasks)
- [数据查询 (data)](#数据查询-data)
- [LLM 标注 (intelligence)](#llm-标注-intelligence)
- [配置管理 (config)](#配置管理-config)
- [品牌注册表 (brands)](#品牌注册表-brands)
- [短链 (short-links)](#短链-short-links)
- [鉴权 API (auth)](#鉴权-api-auth)

---

## 鉴权

### 控制台鉴权

控制台 API 使用 cookie 会话鉴权（`lh_session`）。登录后浏览器自动携带 cookie。

```bash
# 登录获取 cookie
curl -c cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}'

# 后续请求携带 cookie
curl -b cookies.txt http://localhost:3000/api/sentiment/stats
```

### 内部服务鉴权

Agent ↔ 主系统使用 Bearer Token：

```bash
curl -H "Authorization: Bearer $INTERNAL_API_TOKEN" \
  http://localhost:3000/api/annotations
```

---

## 舆情统计 (stats)

### GET /api/health

健康检查。

### GET /api/sentiment/stats

舆情综合统计，看板首页主数据源。

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `days` | int | 7 | 统计天数（最大30） |

**返回字段：**

```json
{
  "contents": { "total": 478, "today": 12 },
  "annotated": { "total": 478 },
  "sentimentBreakdown": [{ "sentiment": "正面", "count": 103 }, ...],
  "riskBreakdown": [{ "risk_level": "高", "count": 68 }, ...],
  "brandVolume": [{ "brand": "比亚迪", "post_count": 170, "positive_count": 14, ... }],
  "brandVolumeMeta": { "brandCount": 41 },
  "trend": [{ "date": "2026-06-25", "posts": 10, "negative_posts": 3, "high_risk_posts": 1 }],
  "highRiskTop": [{ "id": "...", "title": "...", "result": {...} }],
  "mediumRiskTop": [...],
  "platformBreakdown": [{ "platform": "douyin", "post_count": 200, "positive_count": 50, ... }],
  "topicBreakdown": [{ "topic": "失速", "mention_count": 30, "positive_count": 2, "negative_count": 25 }],
  "hotContents": [{ "title": "...", "metrics": { "like_count": 27628 }, ... }],
  "regionBreakdown": [{ "region": "广东", "post_count": 25, "negative_count": 4 }],
  "contentTypeBreakdown": [{ "content_type": "video", "post_count": 200 }],
  "escalationSummary": { "escalation_count": 146, "dongfeng_escalation_count": 88 },
  "engagementSummary": { "total_likes": "98660", "total_comments": "54046", "avg_likes": "205" }
}
```

### GET /api/sentiment/export.csv

舆情数据 CSV 导出。

| 参数 | 说明 |
| --- | --- |
| `platform` | 平台过滤 |
| `sentiment` | 情感过滤 |
| `risk_level` | 风险过滤 |
| `keyword` | 关键词过滤 |
| `limit` | 导出条数 |

### GET /api/stats/overview

总览统计（accounts/contents/comments/leads/tasks 计数）。

### GET /api/stats/trend

趋势数据（最近 N 天 contents/comments 增量）。

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `days` | int | 7 | 天数（最大30） |

### GET /api/api-usage

TikHub API 调用统计。

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `days` | int | 7 | 统计天数 |

---

## 品牌分析 (brand-analysis)

### GET /api/sentiment/brand-analysis

品牌维度深度聚合分析。

**返回字段：**

```json
{
  "brandDetail": [{
    "brand": "比亚迪",
    "mention_count": 170,
    "post_count": 170,
    "positive_count": 14,
    "neutral_count": 39,
    "negative_count": 117,
    "high_risk_count": 43,
    "medium_risk_count": 57,
    "low_risk_count": 70,
    "escalation_count": 57,
    "avg_post_positive_weight": "0.0",
    "avg_post_negative_weight": "61.1",
    "avg_comment_positive_weight": "0.0",
    "avg_comment_negative_weight": "42.4",
    "total_likes": "33695",
    "total_comments": "34569",
    "total_shares": "24758",
    "brand_group": "competitor",
    "brand_group_label": "竞品",
    "is_dongfeng_brand": false,
    "is_competitor_brand": true
  }],
  "groupComparison": [{
    "brand_group": "dongfeng",
    "mention_count": 299,
    "brand_count": 7,
    "positive_count": 89,
    "negative_count": 109,
    "high_risk_count": 24
  }],
  "brandRiskMatrix": [{
    "brand": "比亚迪",
    "high_count": 43,
    "medium_count": 57,
    "low_count": 70,
    "positive_count": 14,
    "negative_count": 117,
    "total": 170
  }],
  "escalationPosts": [{ "id": "...", "title": "...", "result": {...} }],
  "sentimentWeightStats": [{
    "sentiment": "负面",
    "count": 229,
    "avg_post_positive": "0.0",
    "avg_post_negative": "61.1",
    "avg_comment_positive": "0.0",
    "avg_comment_negative": "42.4"
  }]
}
```

---

## 品牌洞察 (brand-insights)

### GET /api/sentiment/brand-insights

返回 Agent 生成的品牌 AI 洞察（`task_type='brand_insight'`）。

**返回：**

```json
{
  "insights": [{
    "brand": "岚图",
    "result": {
      "health_score": 45,
      "health_label": "关注",
      "strengths": ["正面声量占比25%"],
      "risks": ["高风险帖子5篇", "需升级预警3篇"],
      "recommendation": "建议重点关注岚图的高风险帖子，及时响应负面舆情",
      "summary": "岚图舆情健康度45分(关注)，15篇正面/30篇负面..."
    },
    "summary": "...",
    "created_at": "2026-07-01T..."
  }]
}
```

---

## 任务引擎 (tasks)

### GET /api/tasks

任务列表。

| 参数 | 说明 |
| --- | --- |
| `status` | 状态过滤 |
| `task_type` | 类型过滤 |
| `limit` / `offset` | 分页 |

### POST /api/tasks

创建任务。

```json
{
  "task_type": "keyword_search",
  "params": { "keyword": "东风 岚图", "platform": "all", "max_pages": 1, "posts_only": true }
}
```

### GET /api/tasks/:id

任务详情（含 pipeline 富化）。

### PATCH /api/tasks/:id

更新任务状态。`action` 支持：启动/暂停/恢复/取消等。

### DELETE /api/tasks/:id

删除任务。

### GET /api/tasks/:id/logs

任务执行日志（API 调用 + 解析错误，限 500 条）。

### GET /api/tasks/:id/stats

任务统计快照。

### POST /api/tasks/agent-callback

Agent 评分完成回调（内部 webhook，`x-agent-trigger-secret` 鉴权）。

### GET /api/crawl/status

运行中任务 ID 列表 + 最大并发数。

### POST /api/crawl/run

创建并立即执行任务（一步到位）。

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

竞品任务示例：

```json
{
  "task_type": "competitor_monitor",
  "params": {
    "platform": "douyin",
    "competitor_ids": ["MS4wLjABAAAA..."],
    "posts_only": true
  }
}
```

### POST /api/crawl/cancel

取消运行中的任务。

```json
{ "task_id": "..." }
```

---

## 数据查询 (data)

### GET /api/contents

帖子列表，支持多维度过滤。

| 参数 | 说明 |
| --- | --- |
| `platform` | 抖音/小红书 |
| `content_type` | video/note/video_note/live_room |
| `sentiment` | 正面/中性/负面 |
| `risk_level` | 低/中/高 |
| `brand` | 品牌名 |
| `is_dongfeng_related` | true/false |
| `needs_escalation` | true |
| `keyword` | 关键词搜索 |
| `first_seen_since` | 时间过滤 |
| `annotated_since` | 标注时间过滤 |
| `limit` / `offset` | 分页 |

### GET /api/accounts

账号列表。

### GET /api/comments

评论列表。

### GET /api/leads

线索列表（历史功能）。

### GET /api/leads/:id

线索详情。

### POST /api/leads

创建线索。

### PUT /api/leads/:id

更新线索。

### DELETE /api/leads/:id

删除线索。

### POST /api/leads/backfill-from-scores

从已有评分补写 leads。

### POST /api/accounts/backfill-douyin-handles

补全抖音 handle。

### POST /api/data/repair-all

全量历史数据修复。

### POST /api/accounts/backfill-xhs-profile-links

补全小红书评论者主页链接。

---

## LLM 标注 (intelligence)

### GET /api/llm-jobs

拉取 LLM 分析任务（供 Agent 轮询）。

### PATCH /api/llm-jobs/:id

认领/完结任务。

### POST /api/annotations

写回 LLM 分析结果（幂等：`subject_table` + `subject_id` + `task_type` + `model` + `prompt_version`）。

**请求体：**

```json
{
  "subject_table": "contents",
  "subject_id": "uuid-of-content",
  "task_type": "post_sentiment",
  "model": "deepseek-chat",
  "prompt_version": "post-sentiment-v1",
  "summary": "帖子摘要...",
  "result": {
    "sentiment": "负面",
    "risk_level": "高",
    "post_positive_weight": 0,
    "post_negative_weight": 80,
    "topics": ["失速", "安全"],
    "brands_mentioned": ["岚图"],
    "is_dongfeng_related": true,
    "needs_escalation": true
  }
}
```

### GET /api/annotations

按 subject 读回 LLM 分析结果。

---

## 配置管理 (config)

### 竞品账号

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/competitors` | 竞品列表 |
| GET | `/api/config/competitors/by-group/:group_id` | 按分组查竞品 |
| POST | `/api/config/competitors` | 新增竞品 |
| POST | `/api/config/competitors/resolve-douyin` | 解析抖音账号资料 |
| PUT | `/api/config/competitors/:id` | 更新竞品 |
| DELETE | `/api/config/competitors/:id` | 删除竞品 |
| POST | `/api/config/competitors/import` | 批量导入竞品 |
| GET | `/api/config/competitors/groups` | 分组列表 |

### 关键词

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/keywords` | 关键词列表 |
| GET | `/api/config/keywords/by-group/:group_id` | 按分组查关键词 |
| POST | `/api/config/keywords` | 新增关键词 |
| PUT | `/api/config/keywords/:id` | 更新关键词 |
| DELETE | `/api/config/keywords/:id` | 删除关键词 |
| GET | `/api/config/keywords/groups` | 分组列表 |

### 定时任务

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/schedules` | 定时任务列表 |
| POST | `/api/config/schedules` | 创建定时任务 |
| PUT | `/api/config/schedules/:id` | 更新定时任务 |
| DELETE | `/api/config/schedules/:id` | 删除定时任务 |
| PATCH | `/api/config/schedules/:id/toggle` | 切换启用状态 |

### TikHub 配置

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/tikhub-token` | 查询 Token 状态 |
| PUT | `/api/config/tikhub-token` | 更新 Token |
| GET | `/api/config/rpm` | 查询 RPM |
| PUT | `/api/config/rpm` | 设置 RPM |

---

## 品牌注册表 (brands)

### GET /api/brands/registry

返回品牌注册表（东风系 + 竞品 + 别名）。

```json
{
  "dongfeng": [{ "brand": "岚图", "aliases": ["VOYAH"] }, ...],
  "competitor": [{ "brand": "比亚迪", "aliases": ["BYD"] }, ...]
}
```

---

## 短链 (short-links)

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/shortlink` | 短链配置 |
| PUT | `/api/config/shortlink` | 更新短链配置 |
| POST | `/api/short-links` | 创建短链 |
| POST | `/api/short-links/batch-lookup` | 批量查询短链 |
| GET | `/p/:code` | 短链跳转（阅后即焚） |

---

## 鉴权 API (auth)

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/login` | 登录页 |
| POST | `/api/auth/login` | 账号密码登录（5次/分钟限流） |
| POST | `/api/auth/logout` | 登出 |
| GET | `/api/auth/me` | 当前用户信息 |
| POST | `/api/auth/passkey/login/options` | Passkey 登录选项 |
| POST | `/api/auth/passkey/login/verify` | Passkey 登录验证 |
| POST | `/api/auth/passkey/register/options` | Passkey 注册选项 |
| POST | `/api/auth/passkey/register/verify` | Passkey 注册验证 |
| GET | `/api/auth/passkeys` | Passkey 列表 |
| GET | `/api/auth/users` | 用户列表（管理员） |
| POST | `/api/auth/users` | 创建用户（管理员） |
| PATCH | `/api/auth/users/:id` | 更新用户（管理员） |
| DELETE | `/api/auth/users/:id` | 删除用户（管理员） |

---

## 速率限制

| 范围 | 限制 |
| --- | --- |
| 全局 | 120 请求/分钟/IP |
| 登录端点 | 5 请求/分钟/IP |
