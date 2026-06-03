# 移交文档：评论 → 线索分析 Agent

> 接收人：Jeff　|　移交人：线索猎手后端　|　更新日期：2026-06-03
> 目标：在现有「线索猎手」数据底座上，构建**评论 → 线索**的 LLM Agent 应用。

---

## 0. TL;DR（先读这段）

- **线上地址**：https://controlpanel-leadshunter-mac-studio.41box.com/ （Cloudflare Tunnel → edge nginx → 本机 Web **5180**）
- **API 基址**：`https://controlpanel-leadshunter-mac-studio.41box.com/api`
- **你的输入**：`GET /api/comments` —— 已有 **61 条真实评论**（小红书购车场景）。
- **你的输出**：`leads` 表（评论分析后的线索）。**写接口已就绪** `POST /api/leads`，见 [§3.1b]。
- **现状（2026-05-30 更新）**：占位级关键词意向规则**已移除**；P1/P2 写入（61 annotations + 7 leads）、Cloudflare Tunnel 公网入口、agent-web `/agent/` 公网构建均已在本机验证。
- **晚间增量（2026-05-30）**：① 意向取值已统一为**五档**「高意向/中意向/弱意向/无意向/待复核」，且 `--write-leads` 时**五档全部写入 `leads`**（不再仅高意向）；② 爬虫任务完成后 **webhook 触发 Agent**（`POST agent-api:8000/runs/trigger`，`crawl_run_id` 为 UUID，增量按 `first_seen_since` 入库时间）+ 评分完成回调 `POST /api/tasks/agent-callback`；③ 任务页**实时进度条**（爬取中 → Agent 分析中 → 完成）；④ 看板展示**五档意向分布**；⑤ 抖音竞品支持填**抖音号自动解析 sec_uid**；⑥ launchd 兜底改为**每 2h**。
- **接口与模型增强（2026-06-03）**：新增管理/工具接口（`POST /api/leads/backfill-from-scores`、`/api/leads/backfill-commenter-nicknames`、`/api/accounts/backfill-douyin-handles`、`/api/data/repair-all`）；`GET /api/comments` 已**左 join accounts** 返回 `author_nickname`；`GET /api/leads` 已** enriched 返回** `commenter_nickname`（多源归一）与 `city`（多源优先级解析）；`POST /api/annotations` 支持 `input_snapshot` 字段存输入上下文；统计接口增加 `intentBreakdown` 双源意向分布（`leads` 表 vs `llm_annotations` 最新评分）。
- **可纯 API 闭环**：读评论 → 补帖子上下文 → LLM 分析 → 写 `annotations`/`leads`，全程 HTTP，无需碰 DB。闭环见 [§6.4]。
- **鉴权（已收口，2026-06-02）**：公网入口由 **Cloudflare Access**（邮箱 OTP）守护；**Agent 与 leadsHunter 并置在 Mac Studio，走 docker 内网 `http://leadshunter-server:3000/api`，不经 Access、无需 token**。临时全局 token 已移除。见 [§3.0]。
- **端口已收敛**：postgres `55432`、server `3000`、web `5180` 均只绑 `127.0.0.1`，公网仅经 Cloudflare Tunnel。安全收口已完成。详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md)。

---

## 1. 系统是什么 / 数据怎么流

线索猎手 = 调 TikHub 抓抖音/小红书公域数据 → 落 PostgreSQL → 提供 REST API + Vue 仪表板。面向运营自用，**不是给客户的系统**。

```
TikHub 抓取 (keyword_search / competitor_monitor / deep_crawl)
        │
        ▼
  accounts(账号) ── contents(笔记/视频) ── comments(评论)   ← 原始公域数据
        │
        ▼  ★ LH_evaluation_agent 接管这一段（关键词占位方案已移除）★
   [评论意向分析]  由 LH_evaluation_agent（DeepSeek）评分
        │
        ▼
      leads(线索)   intent_level / judgement / next_action ...
```

- 抓取/写库是**内部流水线**（`server/services/task-engine.mjs` + `shared/upserts.mjs`），你**不需要**碰抓取。
- 你只需：**读 comments（+关联的 content/account 上下文）→ LLM 分析 → 写 leads**。

---

## 2. 部署与运维（你大概率不用动，但要知道）

- 运行方式：服务器 `~/leadsHunter/crawler-launcher` 下 **Docker Compose**（`postgres` + `server` + `web` 三容器，已配 `restart: unless-stopped`）。
- **禁止**在服务器上手跑 `npm run dev` / `vite`（手跑进程没守护，重启即挂 → nginx 502）。
- 请求链路（计划）：Cloudflare Tunnel(HTTPS) → 本机 Nginx 或 path ingress → web **5180** → `/api/` → server 3000 → postgres。
- 常用命令：`docker compose ps` / `docker compose logs -f server` / `docker compose up -d --build`。
- 数据库：容器内 `postgres:5432`，宿主机映射 `localhost:55432`，库/用户/密码均为 `leadshunter`。

---

## 3. 可用接口清单（✅=Agent 可直接用）

基址统一：`https://controlpanel-leadshunter-mac-studio.41box.com/api`

### 3.0 🔑 鉴权（已切 Cloudflare Access，2026-06-02）

鉴权方案已从临时全局 token 升级为 **Cloudflare Access**（边缘鉴权）。分两条路径：

**① Agent → leadsHunter 源 API（你走这条，无需 token）**

Agent 与 leadsHunter 并置在同一台 Mac Studio、同一 docker 网络，**走内网容器名直连，不经公网、不经 Access**：

```bash
# Agent 容器内（.env.local）
LH_API_BASE=http://leadshunter-server:3000/api
# 直接调用，无需任何 Authorization 头：
curl "http://leadshunter-server:3000/api/comments?platform=xhs&has_lead=false"
```

- ⚠️ **不要**再配 `LH_API_AUTH_TOKEN`（已废弃，从 `.env.local` 删除）。
- `POST /api/tasks/agent-callback`（评分完成回调）在源站 `OPEN_PATHS` 放行，内网直达。

**② 人类访问公网控制台（浏览器，经 Cloudflare Access）**

- 公网 `https://controlpanel-leadshunter-mac-studio.41box.com`（含 `/agent/`、`/agent-api/*`）由 **Cloudflare Access** 守护。
- 登录方式：**邮箱 OTP**（团队域 `long-sky-131d.cloudflareaccess.com`，放行 `@mail.41box.com` / `@41box.com`；未来可加 passkey/飞书/Google）。
- 浏览器自动携带 `CF_Authorization` cookie，无需手输 token；源站 `server/access.mjs` 校验 CF JWT 并审计写操作。
- 详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md)。

### 3.1 数据读取（你的主要入口）

| 方法 | 路径 | 用途 | Agent |
|------|------|------|:----:|
| GET | `/api/comments?platform=&content_id=&since=&has_lead=&limit=&offset=` | 评论列表（**输入源**）| ✅ |
| GET | `/api/contents?id=&platform=&content_type=&keyword=&limit=&offset=` | 内容/笔记列表（评论所在帖子的上下文）| ✅ |
| GET | `/api/accounts?platform=&keyword=&limit=&offset=` | 账号列表（评论者身份）| ✅ |
| GET | `/api/leads?platform=&intent_level=&limit=&offset=` | 线索列表（**看已有产出/参考样例**）| ✅ |
| GET | `/api/leads/:id` | 线索详情 | ✅ |

- 所有列表返回 `{ rows: [...], total: <int> }`，分页用 `limit`（默认 20，**上限 100**）+ `offset`。
- `platform` 取值实际为 **`xhs`**（小红书）/ `douyin`，**不是** `xiaohongshu`。务必用 `xhs` 过滤。
- **`GET /api/comments` 已左 join `accounts` 表**，返回字段中额外携带 `author_nickname`（评论者昵称），无需再只从 `raw_latest` 中提取。
- **增量处理过滤（新增）**：
  - `/api/comments?has_lead=false` → **只取尚未生成线索的评论**（你的待处理队列）；`has_lead=true` 反之。
  - `/api/comments?content_id=<UUID>` → 某帖子下的全部评论；`since=<ISO时间>` → 增量取新评论。
  - `/api/contents?id=<UUID>` → 按评论的 `content_id` 直查所在帖子（取标题/正文/URL 作上下文）。

### 3.1b 写入与智能层（✅ 已补齐，Agent 纯 API 闭环）

| 方法 | 路径 | 用途 | Agent |
|------|------|------|:----:|
| POST | `/api/leads` | **写入/更新线索**，按 `(platform, lead_key)` 幂等 upsert | ✅ |
| PUT | `/api/leads/:id` | 按 id 局部更新线索 | ✅ |
| DELETE | `/api/leads/:id` | 按 id 删除线索（清理测试数据用；受 token 保护）| ✅ |
| POST | `/api/annotations` | **写回分析结果**，按 `(subject_table,subject_id,task_type,model,prompt_version)` 幂等 upsert | ✅ |
| GET | `/api/annotations?subject_table=&subject_id=&task_type=&model=&prompt_version=` | 读回分析结果 | ✅ |
| GET | `/api/llm-jobs?status=pending&job_type=&subject_table=` | 拉取待办分析任务（按优先级/时间排序）| ✅ |
| PATCH | `/api/llm-jobs/:id` | 认领/完结任务（`status`: running/done/failed/skipped）| ✅ |
| POST | `/api/leads/backfill-from-scores` | 将已有 `llm_annotations` 评分批量补写入 `leads` | ✅ |
| POST | `/api/leads/backfill-commenter-nicknames` | 从 comments/accounts 回填 leads 中缺失的评论者昵称 | ✅ |
| POST | `/api/accounts/backfill-douyin-handles` | 补全抖音账号 handle（调 TikHub 用户主页，limit 默认 50）| ✅ |
| POST | `/api/data/repair-all` | 一键历史数据修复（platform 统一、pipeline 重解析、profile/raw_items/leads 补全）| ✅ |

**`POST /api/leads` body 示例：**

```bash
# Agent 走内网，无需 Authorization 头
curl -X POST http://leadshunter-server:3000/api/leads \
  -H "Content-Type: application/json" \
  -d '{
    "platform": "xhs",
    "source_comment_id": "c1a909f9-abe1-4ae8-b68c-4937b9f6dce5",
    "source_content_id": "6ba063e6-b853-4a74-9c45-4a4269f0923a",
    "intent_level": "高意向",
    "judgement": "询问首付/月供，购车意向明确，建议私信报价。",
    "next_action": "私信报价 + 邀约到店",
    "city": "武汉", "own_brand": "智己", "own_series": "LS6",
    "raw": { "comment_text": "老哥，这款车首付大概多少钱？月供怎么算？" }
  }'
# lead_key 缺省时自动取 source_comment_id（一条评论一条线索，幂等可重跑）
```

**`POST /api/annotations` body 示例：**

```bash
# Agent 走内网，无需 Authorization 头
curl -X POST http://leadshunter-server:3000/api/annotations \
  -H "Content-Type: application/json" \
  -d '{
    "subject_table": "comments",
    "subject_id": "c1a909f9-abe1-4ae8-b68c-4937b9f6dce5",
    "task_type": "comment_intent",
    "model": "deepseek-v4-flash",
    "prompt_version": "v3-llm-20260527",
    "summary": "高意向购车评论",
    "tags": ["询价", "首付", "月供"],
    "confidence": 0.92,
    "result": { "intent_level": "高意向", "city": "武汉" }
  }'
```

### 3.2 统计 / 健康

| 方法 | 路径 | 说明 | Agent |
|------|------|------|:----:|
| GET | `/api/health` | 健康检查 `{status:"ok"}` | ✅ |
| GET | `/api/stats/overview` | 各表计数 + **双源意向分布**（`intentBreakdown.leads` vs `intentBreakdown.scores`）| ✅ |
| GET | `/api/stats/trend?days=7` | 趋势（contents/comments/leads 按日聚合）| ◯ |
| GET | `/api/api-usage?days=7` | TikHub 调用统计（byEndpoint + daily）| ◯ |

### 3.3 任务 / 配置（抓取与运营用，**Agent 基本用不到**）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST | `/api/tasks`、`PATCH/DELETE /api/tasks/:id` | 抓取任务管理 |
| GET/POST | `/api/crawl/status`、`/api/crawl/run`、`/api/crawl/cancel` | 即时抓取 |
| GET/PUT | `/api/config/tikhub-token`、`/api/config/rpm` | TikHub Token / 速率（⚠️ 公网可写，见 §5）|
| CRUD | `/api/config/competitors`、`/api/config/keywords`、`/api/config/schedules` | 竞品/关键词/定时 |

> ✅ 此前缺失的写接口（`POST /api/leads`、`POST /api/annotations`、`GET/PATCH /api/llm-jobs`）**已全部补齐并上线**，Agent 可纯 API 闭环，无需直连 DB。见 [§3.1b] 与 [§5]。

### 3.4 实测连通结果（2026-06-03，经内网 docker 直连）

```
GET /api/health             -> 200   {"status":"ok"}
GET /api/stats/overview     -> 200   {accounts, contents, comments, leads, tasks, apiUsage, intentBreakdown}
GET /api/comments?limit=1   -> 200   {rows:[{..., author_nickname}], total}
GET /api/contents?limit=1   -> 200   {rows, total}
GET /api/accounts?limit=1   -> 200   {rows, total}
GET /api/leads?limit=1      -> 200   {rows:[{..., commenter_nickname, city}], total}
GET /api/tasks?limit=1      -> 200   {rows:[{..., pipeline}], total}
GET /api/annotations?limit=1-> 200   {rows, total}
GET /api/api-usage?days=1   -> 200   {byEndpoint, daily}
POST /api/leads             -> 200/201   幂等 upsert
POST /api/annotations       -> 200/201   幂等 upsert
```
全部连通。（注：Agent 走 docker 内网 `http://leadshunter-server:3000/api`，无需鉴权；公网入口由 Cloudflare Access 守护，仅人类浏览器访问，见 §3.0。）

---

## 4. 数据模型（你会用到的字段）

### 4.1 `comments`（输入）—— `GET /api/comments` 真实样本

```jsonc
{
  "id": "c1a909f9-...",                 // 内部 UUID（写 lead 时作 source_comment_id）
  "platform": "xhs",
  "platform_comment_id": "664c76b2...", // 平台原始评论 ID
  "content_id": "6ba063e6-...",         // 所属内容(帖子) UUID → 关联 contents
  "parent_comment_id": null,            // 楼中楼父评论
  "author_account_id": "d2101e8a-...",  // 评论者 → 关联 accounts
  "comment_type": "comment",
  "body": "老哥，这款车首付大概多少钱？月供怎么算？",  // ★ 评论正文(分析主体)
  "like_count": null, "reply_count": null,
  "published_at": "2026-05-20T16:06:42.000Z",
  "raw_latest": {                       // ★ 原始字段，含昵称等列上没有的信息
    "commenter": "小红书看车党",         // 评论者昵称（列上没有，只能从这取）
    "commenter_id": "5a123f11...",
    "parent_note_id": "6a033e32..."
  },
  "first_seen_at": "...", "last_seen_at": "..."
}
```

**注意**：`GET /api/comments` 已左 join `accounts` 表，返回字段中额外携带 `author_nickname`（评论者昵称）。若为空，可降级到 `raw_latest.commenter` 或 `raw_latest.user.nickname`。帖子标题/链接需另查 `contents`（`GET /api/contents?id=<content_id>` 已支持直查）。

### 4.2 `leads`（输出目标）—— 已有线索样本（内部流水线产出）

```jsonc
{
  "id": "...",
  "platform": "xhs",
  "lead_key": "6a05e1d4..._664c76b2...",  // ★ 去重键 = {帖子ID}_{评论ID}，(platform,lead_key) 唯一
  "source_content_id": "...", "source_comment_id": "...", "commenter_account_id": "...",
  "city": "武汉",                          // ★ 多源归一：优先取 Agent 评分 city → content.city → commenter IP 属地
  "own_brand": "智己", "own_series": "LS6",
  "competitor_brand": "...", "competitor_series": "多车系",
  "intent_level": "高意向",                // ★ 意向等级（五档：高意向/中意向/弱意向/无意向/待复核，由 Agent LLM 判定）
  "judgement": "客户直接询问交易要素[多少钱,月供,首付]，意向等级判定为高意向，建议私信。", // ★ 判定理由
  "next_action": null,                     // 下一步动作（现状为空，可由 Agent 填）
  "captured_at": "...", "monitoring_batch": "2026-05-20",
  "commenter_nickname": "小红书看车党",     // ★ enriched：从 raw.commenter_nickname → accounts.nickname 多源归一
  "raw": { /* 含 comment_text, source_post_title, source_post_url, commenter_nickname, score_result ... */ }
}
```

> 这条样本就是「评论→线索」的**黄金范例**：把上面那条"首付/月供"评论判成"高意向"。你的 Agent 应产出同构结果。`raw` 里冗余保存了 comment_text / 帖子标题 / 帖子 URL / 昵称，便于下游飞书交付，建议沿用。`commenter_nickname` 和 `city` 已在服务端做 enriched 归一，写入时只需在 `raw` 中提供原始值即可。

### 4.3 智能层（已建表、**无 API**、为 LLM 预留）

- `llm_jobs`：分析任务队列。字段 `job_type, subject_table, subject_id, status(pending/...), model, prompt_version, input_hash`。task-engine 抓取时会为评论创建 `pending` job（`createLlmJobs:true, promptVersion:'v1'`），**但没有 worker 消费**（Agent 走本地库增量，不消费此队列）。
- `llm_annotations`：分析结果。字段 `subject_table, subject_id, task_type, model, prompt_version, summary, tags text[], confidence numeric, result jsonb, input_snapshot jsonb`，唯一键 `(subject_table, subject_id, task_type, model, prompt_version)` —— **天然支持幂等 upsert + 多模型/多版本对比**。`input_snapshot` 建议写入输入上下文（评论+帖子摘要），便于日后回溯与 backfill。

> 架构意图很清楚：**评论→`llm_jobs`(待办)→Agent 分析→`llm_annotations`(结果)→提炼成 `leads`**。你的 Agent 正好填这条空链路。

---

## 5. ⚠️ 重大缺陷与接口缺失（务必先看）

| # | 问题 | 状态 | 说明 |
|---|------|------|------|
| 1 | `leads` 无写接口 | ✅ **已修复** | 已新增 `POST /api/leads`（按 `(platform,lead_key)` upsert）+ `PUT /api/leads/:id`。见 §3.1b |
| 2 | 智能层 `llm_jobs`/`llm_annotations` 零 API | ✅ **已修复** | 已新增 `GET/PATCH /api/llm-jobs`、`POST/GET /api/annotations`。见 §3.1b |
| 4 | `/api/comments` 过滤太弱 | ✅ **已修复** | 已加 `content_id`/`since`/`has_lead` 过滤，`/api/contents` 加 `id` 过滤。增量闭环可行 |
| 3 | 现有意向判定是占位关键词规则 | ✅ **已替换并移除** | 关键词占位规则已从 `tikhub-api.mjs`/`parsers.mjs`/`upserts.mjs` 删除（commit `fd61cc6`），线索识别完全由 `LH_evaluation_agent`（DeepSeek）承担；旧的占位 5 条 leads 已清理。`leads` 表现由 Agent 经 `POST /api/leads` 唯一写入 |
| 5 | 全站无鉴权 + 公网可写配置 | ✅ **已收口（2026-06-02）** | 公网入口已切 **Cloudflare Access**（邮箱 OTP，边缘鉴权），临时 token 已移除；`web/server/postgres` 端口全部收敛到 `127.0.0.1`，公网仅经 Tunnel。Agent 走内网无需 token。详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md) |
| 6 | platform 值不一致 | ℹ️ 注意 | 存的是 `xhs`，抓取参数却用 `xiaohongshu`。过滤一律用 `xhs`/`douyin` |
| 7 | server 日志告警 `"root path /app/web/dist must exist"` | ℹ️ 无害 | 前端由 web 容器托管，可忽略 |
| 8 | `llm_jobs` 队列暂无 worker 消费 | ℹ️ 设计预留 | Agent 当前走本地库增量 + `has_lead=false` 过滤，不消费 `llm_jobs`。该表无害冗余，可日后启用。 |

> 缺陷 1/2/4/5 已全部收口。**缺陷 5（鉴权）已于 2026-06-02 完成**：公网切 Cloudflare Access、端口收敛内网、Agent 走内网无需凭证。详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md)。

---

## 6. Agent 开发建议

### 6.1 推荐架构（与现有智能层对齐）

```
拉取  GET /api/comments (+contents/accounts 补上下文)
  └─ 增量游标：用 published_at / first_seen_at + offset 翻页；建议自存「已处理 comment_id」
分析  LLM 单条/批量判定 → {intent_level, judgement, next_action, city, brand...}
落库  ① 结果写 llm_annotations(subject_table='comments', subject_id=comment.id)  ← 幂等、可多版本
      ② 达标线索提炼成 leads（lead_key = {帖子ID}_{评论ID}，upsert 去重）
```

- **幂等键**：annotations 用 `(subject_table,subject_id,task_type,model,prompt_version)`；leads 用 `(platform,lead_key)`。重跑不会重复，换 prompt_version 可 A/B。
- **批处理**：评论短，建议一次喂 10–30 条做批量分类，降本提速。

### 6.2 Prompt 设计（直接复用现有产出口径）

让输出对齐现有 `leads` 字段，下游飞书交付零改造：

- `intent_level`：枚举 **高意向 / 中意向 / 弱意向 / 无意向 / 待复核**（五档，中文，与现行 schema/Agent 一致；旧的「强/中/弱」单字标签已废弃）。
- `judgement`：一句话中文理由（参考样例："客户直接询问交易要素[…]，意向等级判定为高意向，建议私信。"）。
- `next_action`：现状为空，建议 Agent 补（如"私信报价/邀约到店/留资跟进"）。
- 结构化抽取：`city / own_brand / own_series / competitor_brand / competitor_series`（购车场景关键维度）。
- 输入给模型：评论正文 `body` + 帖子标题/正文（`contents.title/body`）+ 评论者昵称（`raw_latest.commenter`）。**帖子上下文对判定意向很关键**（同一句话在不同帖子下意向不同）。

### 6.3 意向判定要点（业务）

- 现有规则只看"想买/订车"，漏召严重。高意向信号还包括：**询价（首付/月供/落地价）、问库存/现车、约试驾、问门店地址、对比竞品**——样例那条"首付/月供"就属此类。
- 建议让模型给 `confidence`（写入 `llm_annotations.confidence`），低置信走人工复核。

### 6.4 落库方式（✅ 纯 API 已就绪）

写接口已上线，**全程走 API 即可，无需直连 DB**：

```
1) 拉待办  GET  /api/comments?platform=xhs&has_lead=false&first_seen_since=<上次完成时间>
   或       GET  /api/llm-jobs?status=pending&subject_table=comments
2) 补上下文 GET  /api/contents?id=<comment.content_id>           ← 帖子标题/正文/URL
3) LLM 分析（batch 建议 10–30 条）
4) 写结果  POST /api/annotations  (subject_table='comments', subject_id=<comment.id>,
                                   input_snapshot={compact_profile})
5) 提炼线索 POST /api/leads       (source_comment_id=<comment.id>, 不传 lead_key 则自动用它)
6) 标记完成 PATCH /api/llm-jobs/:id  {status:'done'}            ← 若走 llm-jobs 队列
```

- 全部写接口幂等，重跑安全；换 `prompt_version` 可与旧结果并存做 A/B。
- 直连 DB（`localhost:55432`，库 `leadshunter`）仅作应急联调备选，参考 `shared/upserts.mjs`。

### 6.5 模型与成本

- 本仓库 server 侧暂无 LLM SDK 依赖；Agent 可独立部署（Python/Node 皆可），只通过上面 API 与数据层交互。
- `llm_jobs.model` / `llm_annotations.model` / `prompt_version` 字段已就绪，务必每次写清，便于成本归因与回归对比。
- **建议写入 `input_snapshot`**：在 `POST /api/annotations` 时附带 `input_snapshot`（含评论正文、帖子标题/URL、评分 schema 版本等），便于日后从 annotations **backfill 到 leads**（`POST /api/leads/backfill-from-scores`），以及输入变更后的重跑对比。

---

## 7. 联系与交接清单

- [x] 缺陷 1/2/4 写接口/过滤已补齐并上线（见 §3.1b、§3.4）
- [x] 缺陷 5 鉴权已收口（🔴 P0 完成）：公网切 **Cloudflare Access**（邮箱 OTP），临时 token 移除，端口收敛到 `127.0.0.1`。Agent 走内网无需凭证。详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md)。
- [x] Agent 部署位置已定：**Mac Studio 本机并置**，走 docker 内网 `http://leadshunter-server:3000/api`。公网入口：`https://controlpanel-leadshunter-mac-studio.41box.com`（`/agent/`、`/agent-api/*`，Cloudflare Access 守护）。详见 [Agent 接入方案](docs/LH_evaluation_agent_接入方案-并置部署.md)。
- [x] prompt_version 已定：`v3-llm-20260527`（model `deepseek-v4-flash`），见接入方案 §4。
- [x] 数据模型 enriched 增强（2026-06-03）：`comments` join `accounts` 返回 `author_nickname`；`leads` 返回 enriched `commenter_nickname` + `city`；`annotations` 支持 `input_snapshot`。详见 §4。

> 接入进展（2026-06-03）：Mac Studio 本机并置；P1/P2 写入、LLM 并发/增量、Cloudflare Tunnel、agent-web 公网 `/agent/`、**Agent launchd 定时评分**均已上线；**鉴权升级（Cloudflare Access）与端口收敛已完成**；管理/工具接口（backfill/repair）已就绪。

代码参考：
- `server/routes/data.mjs`（读写接口实现 + leads backfill 工具）
- `server/routes/intelligence.mjs`（annotations/llm-jobs 智能层）
- `server/routes/tasks.mjs`（任务管理 + Agent callback）
- `server/routes/stats.mjs`（统计 + 意向分布）
- `server/routes/config.mjs`（竞品/关键词/配置管理）
- `server/access.mjs`（Cloudflare Access JWT 校验 + 审计）
- `shared/schema.sql`（全表结构）
- 关键词占位规则已移除（见缺陷 3）。
