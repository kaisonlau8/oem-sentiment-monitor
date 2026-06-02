# LH_evaluation_agent × leadsHunter 接入方案（并置部署 · 最终版）

> 更新日期：2026-05-30
> 当前状态：**Mac Studio 本机并置为生产；P0/P1/P2、并发/增量、Cloudflare Tunnel、agent-web 公网、Agent launchd 定时评分均已上线；安全收口待执行**。详见 §13。
> 适用范围：把 `LH_evaluation_agent`（评论线索评分 Agent）接入并部署到 `leadsHunter` 源系统
> 选定形态（已锁定）：**leadsHunter 与 Agent 并置在同一台 Mac Studio，走 docker 内网调 `/api`；评分 LLM 锁死 DeepSeek 官方 `deepseek-v4-flash`**
> 公网入口（已锁定）：**Cloudflare Tunnel → `https://controlpanel-leadshunter-mac-studio.41box.com`（§8）**
> 部署平台（已锁定）：**macOS（生产）/ macOS（开发与 E2E）；Windows 与远程 Ubuntu 目标已废弃为历史参考**
> 本文与项目主文档 `README.md` 配套：README 讲"Agent 是什么/为什么"，本文讲"如何接入 leadsHunter 并落到服务器"。

---

## 0. 结论先行

核对两边代码后确认：**这不是改造，而是接线**。`LH_evaluation_agent` 从一开始就是照着 leadsHunter 的 `/api` 与数据库 schema 建的——读取字段、写回 `annotations`/`leads` 字段、`{rows,total}` 分页、`Authorization: Bearer` 鉴权，**逐一对得上，两边契约都不用改**。

接入工作 = **部署形态（并置）+ 内网直连（无需 token，公网由 Cloudflare Access 守护）+ DeepSeek key + Agent 路由 + 分阶段放开写入 + cron 自动化**。

---

## 1. 与主文档（README）的合并校验

主文档 `README.md`（同事/Jeff 维护，权威产品技术口径）与本方案逐项对照：

### 1.1 一致项（直接沿用 README）

| 维度 | README 口径 | 本方案 |
|---|---|---|
| 系统目标 | 读公开评论判购车意向，写回 `annotations`，**五档意向**写 `leads` 供看板展示 | 一致（2026-05-30 起不再仅限高意向） |
| 数据流 | 源系统抓取 → 源 PG → HTTPS API → Agent 评分 → 写回 | 一致 |
| 源 API 契约 | `/api`（内网直连，无需 token；公网由 Cloudflare Access 守护） | 一致（已逐字段核对，见 §3） |
| 写入纪律 | annotations 全量写回；leads 写五档意向（高/中/弱/无意向/待复核） | 2026-05-30 修订（原「仅高意向写 leads」已废弃） |
| LLM | DeepSeek Chat Completions；测试用 fake | 一致（选 DeepSeek 直连） |
| 本地状态库 | PostgreSQL 16+，不用 SQLite 主路径 | 一致（agent-db） |
| 评分算法 | deployment gate 已过，**不要再大改评分算法** | 一致（接入不动评分逻辑） |
| 密钥 | token/key 只进 `.env.local` 或环境变量，禁入代码/日志/文档/快照 | 一致（本文只用占位符） |

### 1.2 偏差项与处置（本方案对 README 的修订）

| # | 偏差 | README | 本方案处置 |
|---|---|---|---|
| **D1** | **部署目标形态（已定）** | Windows / 远程 Ubuntu + 主机 Nginx | **Mac Studio 本机并置 + Cloudflare Tunnel 公网入口** + cron/launchd。Agent 与 leadsHunter 同机 docker 内网直连。 |
| **D2** | **prompt/model 版本号（已解决）** | env 示例曾用 `LH_PROMPT_VERSION=v2-llm-20260524`（§7，已过时） | 权威配置是 `agent/.env.example`（与代码同日 05-27）：`LH_LLM_MODEL=deepseek-v4-flash` + `LH_PROMPT_VERSION=v3-llm-20260527` + skill `comment_intent_v1` + policy-v1 + schema lead_score_v1。**README §7 已于 2026-05-30 同步。** |
| **D3** | **compose 服务数** | §6.6 称 3 个服务（agent-db / agent-worker / agent-api） | 实际 `docker-compose.yml` 是 **4 个**（多 `agent-web:8787`）。以代码为准，并置时保留 agent-web 作运维面板。 |
| **D4** | **目录/路径** | 根 `/Users/jefffang/Codex/leadhunter`，含 `LH_tiral`/`LH_Handover`/`Old_leadshunter` | 当前生产副本在 `/Users/i/myCode/`；本文用**仓库相对路径**。 |
| **D5** | **leadsHunter Web 宿主端口（已定）** | 文档/旧 compose 写 **5173** | **`crawler-launcher/docker-compose.yml` 已改为 `5180:80`**，避免与本机其它 Node/Vite 进程占用的 5173 冲突。文档与 Tunnel/Nginx 一律写 **5180**。 |

**D1 的等价替换映射（Windows → Linux 并置）：**

| README（Windows） | 本方案（Linux 并置） |
|---|---|
| `LH_API_BASE=https://controlpanel-leadshunter-mac-studio.41box.com/api`（公网，Tunnel） | `LH_API_BASE=http://leadshunter-server:3000/api`（docker 内网） |
| PowerShell `scripts/run-agent.ps1` | `docker compose ... run --rm agent-worker run-once ...` |
| Windows Task Scheduler | Linux cron / systemd timer |
| `scripts/test-windows-prereqs.ps1` | 手工确认服务器 docker / compose / 出网（见 §7 验收） |

---

## 2. 目标架构（并置形态）

同一台服务器、同一个 docker compose 项目/网络，Agent worker 走 docker 内网调 leadsHunter API：

```text
┌──────────────────── Mac Studio / crawler-launcher_default docker 网络 ────────┐
│  leadsHunter 栈                         LH_evaluation_agent 栈                 │
│  ┌──────────────┐                        ┌──────────────┐                       │
│  │ postgres     │  系统事实库              │ agent-db     │  运行态库              │
│  │ (leadshunter)│                         │ (lh_agent)   │  runs/scores/cache    │
│  └──────────────┘                         └──────▲───────┘                       │
│  ┌──────────────┐  leads / annotations           │                              │
│  │ server :3000 │◄──────── HTTP /api ─────────────┤                              │
│  │ (Fastify)    │   内网直连(无 token)     ┌───────┴──────┐                       │
│  └──────▲───────┘                         │ agent-worker │ run-once（cron 定时）  │
│  ┌──────┴───────┐                         └──────────────┘                       │
│  │ web :5180    │  对内 Vue 面板           ┌──────────────┐ ┌──────────────┐      │
│  └──────────────┘  （宿主映射 5180→80）   │ agent-api    │ │ agent-web     │      │
│                                           │ :8000        │ │ :8787 评分面板 │      │
│                                           └──────────────┘ └──────────────┘      │
└────────────────────────────────────────────────────────────────────────────────┘
   cloudflared 出站 ──► Cloudflare ──► https://controlpanel-leadshunter-mac-studio.41box.com
   agent-worker 出网 ──► https://api.deepseek.com
```

- **两个 PostgreSQL 各司其职**：leadsHunter 库是事实库（leads/annotations 归宿）；agent 库只存运行态（run 历史、评分缓存、token 用量），结果经 API 写回 leadsHunter。互不直连。
- **agent-worker 一次性运行**（`run-once` 跑完即退），由 cron 触发，不做常驻 service。
- **生产路径（Mac Studio 当前实况）**：
  - leadsHunter：`/Users/i/myCode/leadsHunter/crawler-launcher`
  - Agent：`/Users/i/myCode/LH_evaluation_agent/LH_dev/LH_evaluation_agent`
  - docker 网络：`crawler-launcher_default`（external）
  - agent volume：`lh_evaluation_agent_lh_agent_pgdata`（compose 项目名以实际为准）
- **本机端口（宿主映射，见 D5）**：
  - leadsHunter：`3000`（API）、`5180`（Web）、`55432`（postgres，待安全收口）
  - Agent：`8000`（API）、`8787`（Web）；`agent-db:5432` 不映射宿主机
- **公网入口（计划，§8）**：
  - `https://controlpanel-leadshunter-mac-studio.41box.com/` → leadsHunter Web（本机 `127.0.0.1:5180`）
  - `https://controlpanel-leadshunter-mac-studio.41box.com/api/*` → leadsHunter API（`127.0.0.1:3000`）
  - `https://controlpanel-leadshunter-mac-studio.41box.com/agent/` → Agent Dashboard（`127.0.0.1:8787`）
  - `https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/*` → Agent API（`127.0.0.1:8000`）
- **历史参考**：远程 Ubuntu 曾用 `controlpanel-leadshunter.41box.com` + 主机 Nginx 反代；Mac Studio 生产改 Tunnel，不再依赖开放 80 端口。
- 安全收口：业务端口应逐步改为 **`127.0.0.1` 监听**，仅 Cloudflare Tunnel（+ 可选本机 Nginx）对外。

---

## 3. 接口契约核对（为什么能直接接）

| 维度 | Agent 期望（代码位置） | leadsHunter 实际（代码位置） | 结论 |
|---|---|---|---|
| 鉴权 | 内网直连，无需 token（`agent/src/lh_agent/source_api_client.py`） | 公网 Cloudflare Access 边缘鉴权 + 源站 JWT 审计（`server/access.mjs`）；内网/`/api/health`/`agent-callback` 放行 | ✅ |
| 分页 | 解析 `{rows\|items\|data, total}`（`source_api_client.py:139`） | 返回 `{rows, total}`（`server/routes/data.mjs:25`） | ✅ |
| 读评论字段 | `id/content_id/author_account_id/platform/body/published_at/comment_type/like_count/reply_count/raw_latest`（`context_builder.py:42`） | `comments` 表同名列齐全（`shared/schema.sql:116`） | ✅ |
| 读内容字段 | `title/body/canonical_url/city/content_type/author_account_id`（`context_builder.py:60`） | `contents` 表同名列齐全（`shared/schema.sql:95`） | ✅ |
| 写 annotation | `subject_table/subject_id/task_type/model/prompt_version/result/...`（`writer.py:99`） | 必填校验一致，唯一键幂等 upsert（`server/routes/intelligence.mjs:62`） | ✅ |
| 写 lead | `platform/lead_key/source_comment_id/.../raw`（`writer.py:125`） | 按 `(platform, lead_key)` 幂等 upsert（`data.mjs:106`） | ✅ |

**鉴权现状（2026-06-02）**：leadsHunter 已切 **Cloudflare Access**（公网边缘鉴权，邮箱 OTP）。Agent 与 leadsHunter 并置、走 docker 内网 `http://leadshunter-server:3000/api`，**不经 Access、无需 token**——`LH_API_AUTH_TOKEN` 已废弃并从 `.env.local` 删除。详见 [鉴权方案与部署移交](鉴权方案与部署移交.md)。

---

## 4. 配置与密钥（服务器 `agent/.env.local`）

> 只用占位符；真实 token/key 仅在服务器上填入，禁止提交。`agent/db/schema.sql` 在首次连接时由 `StateStore` 自动建表（`state_store.py:709`），无需手工灌库。

```dotenv
# ── 连 leadsHunter（内网直连 server 容器，对应偏差 D1）──
LH_API_BASE=http://leadshunter-server:3000/api
# LH_API_AUTH_TOKEN 已废弃：内网直连不经 Cloudflare Access，无需 token

# ── 评分 LLM：DeepSeek 官方，已锁定 ──
LH_LLM_PROVIDER=deepseek
LH_LLM_MODEL=deepseek-v4-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com   # Agent 用 OpenAI 风格 Chat Completions，用此地址
DEEPSEEK_API_KEY=<DeepSeek Key，只填在 .env.local，禁止入库/入文档>

# ── 版本号：与 agent/.env.example 一致（D2 已解决）──
LH_PROMPT_VERSION=v3-llm-20260527
LH_SCORING_SKILL_VERSION=comment_intent_v1
LH_SCORING_POLICY_VERSION=policy-v1
LH_SCORING_SCHEMA_VERSION=lead_score_v1

# ── LLM batch 与 cron 增量（2026-05-30，见 agent/.env.example）──
LH_LLM_BATCH_SIZE=10
LH_LLM_CONCURRENCY=5
LH_INCREMENTAL_FETCH=true
LH_INCREMENTAL_OVERLAP_MINUTES=30

# ── Agent 自身运行态库 ──
POSTGRES_DB=lh_agent
POSTGRES_USER=lh_agent
POSTGRES_PASSWORD=<改成强口令>
LH_LOCAL_DATABASE_URL=postgresql://lh_agent:lh_agent_local_dev@agent-db:5432/lh_agent
```

> DeepSeek 官方两个 base_url：OpenAI 风格 `https://api.deepseek.com`、Anthropic 风格 `https://api.deepseek.com/anthropic`。**本 Agent 的 `DeepSeekClient` 走 OpenAI Chat Completions，用前者**；Anthropic 端点仅供 Anthropic 协议客户端（如服务器上的 Claude Code）使用，与本 Agent 无关。
> 开发机 `agent/.env.local` 已落 key（被 `agent/.gitignore` 忽略），model/base_url/版本号均已正确。当前服务器版 `.env.local` 已创建并适配：`LH_API_BASE=http://leadshunter-server:3000/api`（内网直连，无需 token）、`LH_LOCAL_DATABASE_URL` 指向 `agent-db`。服务器另有 `agent/.env.db.local`，只给 `agent-db` 暴露 PostgreSQL 变量，避免把 DeepSeek key 注入数据库容器。

---

## 5. 落地步骤

### Step 1 — 代码就位（Mac Studio 生产）

- leadsHunter：`leadsHunter/crawler-launcher/`（含 `docker-compose.yml`，Web **5180:80**）
- Agent：`LH_evaluation_agent/LH_dev/LH_evaluation_agent/`

```bash
cd /Users/i/myCode/leadsHunter/crawler-launcher
docker compose up -d

cd /Users/i/myCode/LH_evaluation_agent/LH_dev/LH_evaluation_agent
docker compose up -d agent-db agent-api agent-web
```

> **历史参考（Ubuntu）**：曾用 `/home/ubuntu/lh-agent` 短路径 + `docker-compose.server.yml` + `run-compose.sh`；Mac Studio 直接用各仓库根 `docker-compose.yml`。

### Step 2 — 鉴权（已切 Cloudflare Access，内网无需 token）
- Agent 走 docker 内网 `http://leadshunter-server:3000/api`，**不经 Cloudflare Access、无需任何 token**。无需做 token 握手。
- 公网入口（浏览器访问 `/agent/`、控制台）由 Cloudflare Access（邮箱 OTP）守护。
- leadsHunter `server` 已不再使用 `API_AUTH_TOKEN`，改由 `server/access.mjs` 校验 CF JWT；详见 [鉴权方案与部署移交](鉴权方案与部署移交.md)。

### Step 3 — 写 `agent/.env.local`
按 §4 模板填写。Mac Studio 并置时 `LH_API_BASE=http://leadshunter-server:3000/api`（容器名见 `crawler-launcher/docker-compose.yml`）。

### Step 4 — 合并进同一个 docker 网络

Mac Studio：`LH_evaluation_agent/docker-compose.yml` 的 `networks.default.external.name` 设为 `crawler-launcher_default`，与 leadsHunter 并置。

```bash
# leadsHunter 先起，创建 crawler-launcher_default
cd /Users/i/myCode/leadsHunter/crawler-launcher && docker compose up -d

# Agent 加入同一网络
cd /Users/i/myCode/LH_evaluation_agent/LH_dev/LH_evaluation_agent
docker compose build agent-worker agent-api agent-web
docker compose up -d agent-db agent-api agent-web
```

当前已启动：`agent-db`、`agent-api`、`agent-web`。宿主端口：leadsHunter **3000/5180/55432**，Agent **8000/8787**。后续安全收口改为 **`127.0.0.1` 绑定**，公网只走 §8 Tunnel。

> **历史参考（Ubuntu）**：勿把 Agent compose 与 leadsHunter compose 文件合并（相对路径会错）；曾用 `docker-compose.server.yml` + `run-compose.sh`。

### Step 5 — 公网入口（Cloudflare Tunnel，见 §8）

Mac Studio **不依赖主机 Nginx 开放 80 端口**；公网统一走 **`controlpanel-leadshunter-mac-studio.41box.com`**。

推荐 **§8.2 方案 A**：Tunnel → 本机 Nginx（`127.0.0.1:8080`）→ 分流 `/api`、`/agent`、`/agent-api`、leadsHunter Web（**5180**）。

Agent Web **公网构建**（`VITE_BASE=/agent/` + `VITE_AGENT_API_BASE=/agent-api`）：

```bash
LH_evaluation_agent/LH_dev/LH_evaluation_agent/scripts/rebuild-agent-web-public.sh
```

镜像：`lh-evaluation-agent-web:public`（`dashboard/web/Dockerfile.public`）。

本机直连验证（Tunnel 上线前）：

```bash
curl http://127.0.0.1:5180/
curl http://127.0.0.1:3000/api/health
curl http://127.0.0.1:8787/
curl http://127.0.0.1:8000/health
```

Tunnel 上线后公网验证：

```bash
curl https://controlpanel-leadshunter-mac-studio.41box.com/api/health
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent/
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/health
curl "https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/scores?limit=3"
```

> **历史参考（Ubuntu + Nginx）**：曾用主机 Nginx 反代 `/agent/`、`/agent-api/` 到 8787/8000；Mac Studio 改 §8 Tunnel。

### Step 6 — 定时调度（macOS launchd，已启用）

用户级 LaunchAgent，每 **2 小时**执行一次（登录后立即跑一轮）：

```bash
/Users/i/myCode/LH_evaluation_agent/LH_dev/LH_evaluation_agent/scripts/install-launchagent-macos.sh
```

| 项 | 值 |
|---|---|
| Label | `com.lh-evaluation-agent.run-once` |
| 命令 | `run-once --write-annotations --write-leads` |
| 日志 | `~/Library/Logs/com.lh-evaluation-agent.run-once.log` |
| 重叠保护 | `flock` 锁，上一轮未结束则 SKIP |

手动检查：

```bash
launchctl print gui/$(id -u)/com.lh-evaluation-agent.run-once
tail -f ~/Library/Logs/com.lh-evaluation-agent.run-once.log
```

> 默认 `LH_INCREMENTAL_FETCH=true`；无新评论时约数秒、`scanned=0` 属正常。停定时： `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.lh-evaluation-agent.run-once.plist`

### Step 6b — 爬虫完成后 webhook 触发（2026-05-30 新增，与 launchd 并存）

仪表板「新建任务 / 发起搜索 / 发起监控」会调用 `POST /api/crawl/run`（创建 + 启动）。爬虫任务 **completed 且 `comments > 0`** 时，leadsHunter server 会 fire-and-forget：

```http
POST http://agent-api:8000/runs/trigger
Content-Type: application/json
X-Agent-Trigger-Secret: <可选，与 LH_TRIGGER_SECRET / AGENT_TRIGGER_SECRET 对齐>

{"source":"crawler-launcher","task_id":123,"crawl_run_id":"d46dcdda-2f28-4ada-853b-eafa3143fc27","comments":12,"task_type":"keyword_search","task_started_at":"2026-05-30T15:15:33+00:00"}
```

| 侧 | 环境变量 | 默认 |
|---|---|---|
| leadsHunter | `AGENT_TRIGGER_ENABLED` | `true`（设 `false` 关闭） |
| leadsHunter | `AGENT_TRIGGER_URL` | `http://agent-api:8000/runs/trigger` |
| leadsHunter | `AGENT_TRIGGER_SECRET` | 空（建议生产与 Agent 对齐） |
| Agent | `LH_TRIGGER_SECRET` | 空（非空则校验 `X-Agent-Trigger-Secret`） |

Agent 返回 **202 accepted** 后在后台跑 `run-once --write-annotations --write-leads`；webhook 携带 `task_started_at`，Agent 用 `first_seen_since`（入库时间）拉评论，**不再误用 `published_at` 过滤历史评论**。`crawl_run_id` 为 **UUID 字符串**（非 integer）。评分完成后 Agent 回调 `POST /api/tasks/agent-callback` 更新任务 pipeline 状态；leadsHunter 另有 **agent-status-sync** 兜底轮询。若已有评分在进行中则 **409**（launchd 下一轮兜底）。**launchd 每 2h 仍保留**，作为 webhook 失败时的兜底。

任务页（Vue）展示 **流水线进度**：排队 → 爬取中 → Agent 分析中 → 完成，每 2.5s 自动刷新。

部署后需 **重建 agent-api 镜像**（新增了 `/runs/trigger` 路由）并 `docker compose up -d agent-api`。

---

## 6. 分阶段放开写入（强制顺序）

写入由 CLI flag 控制，不带 flag 即 dry-run（`cli.py:71`）。

| 阶段 | 命令（替换 cron 里的 `run-once ...`） | 预期 | 卡点 |
|---|---|---|---|
| **P0 干跑** | `run-once --dry-run --limit 5` | `posted_annotations=0 posted_leads=0`，链路通 | 连不上→base url 错或不在同一 docker 网络；空数据→base url 错 |
| **P1 只写标注** | `run-once --write-annotations` | leadsHunter `llm_annotations` 出现记录，`leads` 不变 | 与 README/DEVELOPMENT_LOG 一致：先只放 annotations |
| **P2 放开线索** | `run-once --write-annotations --write-leads` | 五档意向评论在 leadsHunter `leads` 落库；看板展示意向分布 | 观察 FK 400、各档占比是否合理 |
| **全量重评** | 上述命令 + `--force-rescore` | 忽略 cache，全量 LLM 重评 | 首次导入或 prompt/version 变更后使用 |
| **全量拉取** | 上述命令 + `--full-fetch` | 忽略 since watermark，拉全表 comments | 排查增量漏拉时使用 |

当前验证结果：

**服务器 P0**（已完成）：

```text
scanned=5 scored=5 failed=0
planned_annotations=5 planned_leads=3
posted_annotations=0 posted_leads=0
dry_run=True
```

**本地并置 P1**（2026-05-30，`--write-annotations --force-rescore`）：

```text
posted_annotations=61 posted_leads=0
```

**本地并置 P2**（2026-05-30，`--write-annotations --write-leads --force-rescore`）：

```text
posted_annotations=61 posted_leads=7
```

---

## 7. 验收清单
- [ ] `curl http://localhost:3000/api/health` → `{"status":"ok"}`（服务器本机）
- [ ] 出网到 DeepSeek 可达（服务器在国内，DeepSeek 为国内服务，应可达）
- [x] P0 干跑：`scanned>0 / failed=0 / posted_*=0`
- [x] P1（本地并置）：61 annotations 写入 leadsHunter
- [x] P2（本地并置）：7 高意向 leads 写入；leadsHunter 前端可见
- [ ] P1 后（生产）：`curl -H "Authorization: Bearer $TOKEN" "http://localhost:3000/api/annotations?subject_table=comments&limit=5"` 有数据
- [ ] P1/P2（生产服务器）：同上验收
- [ ] `llm_failed_after_retry=0`（Agent 输出指标，持续观察）
- [x] agent-web / agent-api 本机：`http://127.0.0.1:8787`、`http://127.0.0.1:8000/health` 正常
- [x] Tunnel 上线：`https://controlpanel-leadshunter-mac-studio.41box.com/api/health` 正常
- [x] Tunnel 上线：`https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/health` 正常
- [x] Tunnel 上线：`https://controlpanel-leadshunter-mac-studio.41box.com/agent/` 静态资源 `/agent/assets/*` 200
- [ ] P2 后（生产）：`/api/leads?intent_level=高意向` 出现新线索，且与 Vue 面板一致（注意取值是中文 `高意向`，非 `high`）

---

## 8. Cloudflare Tunnel 公网入口（Mac Studio 生产 · 已锁定）

**适用**：Mac Studio 本机并置，无公网 IP / 不想开放入站端口，由 `cloudflared` 出站连接 Cloudflare，对外提供 HTTPS。

**域名（已锁定）**：`controlpanel-leadshunter-mac-studio.41box.com`

`cloudflared` 从本机主动向 Cloudflare 建立连接，再把公网流量路由到本地服务。macOS 可安装为 LaunchDaemon，配置文件默认 `$HOME/.cloudflared/config.yml` 或 `/etc/cloudflared/config.yml`。

官方参考：
- [Create a locally-managed tunnel](https://developers.cloudflare.com/tunnel/advanced/local-management/create-local-tunnel/)
- [Run as a service on Linux](https://developers.cloudflare.com/tunnel/advanced/local-management/as-a-service/linux/)
- [Tunnel routing](https://developers.cloudflare.com/tunnel/routing/)

### 8.1 推荐路由形态

本机服务端口（**leadsHunter Web 固定 5180**，见 D5）：

```text
127.0.0.1:5180  -> leadsHunter Web
127.0.0.1:3000  -> leadsHunter API
127.0.0.1:8787  -> Agent Web
127.0.0.1:8000  -> Agent API
```

Cloudflare Tunnel 对外（`controlpanel-leadshunter-mac-studio.41box.com`）：

```text
https://controlpanel-leadshunter-mac-studio.41box.com/          -> http://127.0.0.1:5180
https://controlpanel-leadshunter-mac-studio.41box.com/api/*     -> http://127.0.0.1:3000
https://controlpanel-leadshunter-mac-studio.41box.com/agent/*   -> http://127.0.0.1:8787
https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/* -> http://127.0.0.1:8000
```

如果 Cloudflare Tunnel 的 path ingress 对 SPA 子路径处理不稳定，推荐在远程机本地仍保留一个 Nginx（监听 `127.0.0.1:8080`），由 Nginx 处理 `/api`、`/agent`、`/agent-api` 分流，Cloudflare Tunnel 只转发整个域名到 `http://127.0.0.1:8080`。这也是当前公网服务器的结构，只是入口从开放 80 端口变成 `cloudflared` 出站连接。

### 8.2 方案 A：Tunnel 指向本机 Nginx（推荐）

本机 Nginx：

```nginx
server {
    listen 127.0.0.1:8080;
    server_name controlpanel-leadshunter-mac-studio.41box.com;

    location = /agent { return 301 /agent/; }

    location /agent-api/ {
        proxy_pass http://127.0.0.1:8000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /agent/ {
        proxy_pass http://127.0.0.1:8787/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:5180;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Cloudflare Tunnel config：

```yaml
tunnel: leadshunter-mac-studio
credentials-file: /etc/cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    service: http://127.0.0.1:8080
  - service: http_status:404
```

创建与安装（macOS 示例）：

```bash
cloudflared tunnel login
cloudflared tunnel create leadshunter-mac-studio
mkdir -p ~/.cloudflared
cp ~/.cloudflared/<TUNNEL_UUID>.json ~/.cloudflared/
# 编辑 ~/.cloudflared/config.yml（ingress 见上）
cloudflared tunnel route dns leadshunter-mac-studio controlpanel-leadshunter-mac-studio.41box.com
# 可选：sudo cloudflared service install && sudo launchctl load ...
cloudflared tunnel run leadshunter-mac-studio
```

验收：

```bash
curl https://controlpanel-leadshunter-mac-studio.41box.com/api/health
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent/
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/health
```

### 8.3 方案 B：Tunnel 直接按 path 分流

若不想维护本机 Nginx，可尝试把 path 直接写进 ingress。注意：Cloudflare Tunnel ingress 规则会按顺序匹配，`/api/*`、`/agent-api/*`、`/agent/*` 必须放在 `/` 前面。

```yaml
tunnel: leadshunter-mac-studio
credentials-file: /etc/cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    path: /api/*
    service: http://127.0.0.1:3000
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    path: /agent-api/*
    service: http://127.0.0.1:8000
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    path: /agent/*
    service: http://127.0.0.1:8787
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    service: http://127.0.0.1:5180
  - service: http_status:404
```

若选择方案 B，Agent Web 仍必须以 `/agent/` 构建，API base 仍使用 `/agent-api`。

### 8.4 远程机安全建议

- ✅ Docker 端口已收敛：`web/server/postgres` 全部只绑 `127.0.0.1`，不再 `0.0.0.0` 暴露。
- PostgreSQL `55432` 不走公网；需要运维时使用 SSH tunnel 或 Cloudflare Access TCP 应用。
- ✅ 已在 Cloudflare Zero Trust 为 `controlpanel-leadshunter-mac-studio.41box.com` 建 Access 应用 + 邮箱白名单策略（邮箱 OTP，放行 `@mail.41box.com`/`@41box.com`）。
- ✅ 临时 token 已移除，公网鉴权由 Cloudflare Access 接管（边缘）+ `server/access.mjs` 源站 JWT 审计。
- `cloudflared` 凭证文件和 `.env.local` 一样按密钥处理，不进 git、不进文档、不贴日志。

## 9. 已知缺口与注意事项
1. **leadsHunter 的 `llm_jobs` 任务队列目前用不上**：Agent 走 `fetch_all_comments`（默认 `since=` 增量）+ 本地库按 `input_hash` 增量去重，不消费 `/api/llm-jobs`、也不依赖 `has_lead` 过滤。`llm_jobs` 表会一直空着——可忽略，或日后改成队列拉取再启用。
2. **评论拉取已支持增量**：`source_api_client.fetch_all_comments(since=...)` + `LH_INCREMENTAL_FETCH=true`（默认开启）；cron 仅拉 since=上次完成 run − overlap 的新评论。全量拉取用 CLI `--full-fetch`。本地评分 cache 仍按 `input_hash` + 版本键去重。
3. **DeepSeek 与服务器上 Claude Code 用的火山方舟 Coding Plan 是两套独立计费**，互不影响。
4. **密钥纪律**（README §7）：`DEEPSEEK_API_KEY` 不入日志/不进 git；`.env.local` 加入 `.gitignore`。`LH_API_AUTH_TOKEN` 已废弃。
5. **FK 完整性**：Agent 写回的 `source_comment_id/content_id/account_id` 都来自 leadsHunter，本就存在；若被清理会触发 400（`data.mjs:143`），属预期保护。
6. **鉴权（已收口，2026-06-02）**：公网入口已切 **Cloudflare Access**（邮箱 OTP，边缘鉴权 + 源站 JWT 审计），临时 token 移除；Agent 走内网无需凭证。后续可在 Access 上加 passkey/飞书/Google、或按角色拆策略。详见 [鉴权方案与部署移交](鉴权方案与部署移交.md)。

---

## 10. 回滚
- 停 cron 即停止一切写入。
- 写入幂等：annotations 按唯一键、leads 按 `(platform,lead_key)`，重复跑不产生脏数据。
- 误写清理：`DELETE /api/leads/:id`（受 token 保护）；annotations 可用 `agent/scripts/soft_clear_source_comment_intent_annotations.py` 软清。
- 彻底下线：`docker compose ... down` 掉 agent-* 四个服务（可保留/删除 `lh_agent_pgdata` 卷），**leadsHunter 完全不受影响**。

---

## 11. 与 README 开发纪律的衔接
- README §10 要求"新任务前 `git add . && git commit -m auto-checkpoint`、每个功能完成后主动提交"——接入改动同样遵循。
- 不改高意向阈值、价格语义分类、lead 写入策略；不扩关键词表；本地主库必须 PostgreSQL（接入不触碰这些）。
- 真实 E2E / DeepSeek smoke / 源 API smoke 仍需显式开启。

---

## 12. 旧关键词线索方案的移除与存量清理（2026-05-28 已执行）

接入前，leadsHunter 自带一套**开发期关键词占位线索规则**，会与 Agent 抢写 `leads` 表（lead_key 方案不同导致一条评论生成两条线索；意向取值用旧词表 `强/中`，与 Agent 的 `高意向/中意向/弱意向` 混在同表）。已决定**彻底移除，线索识别完全交给 Agent**。

**代码侧（leadsHunter 仓库，已改并通过 `node --check`）：**
- `shared/tikhub-api.mjs`：删除 `runDouyinCompetitorMonitor` / `runXhsCompetitorMonitor` 里的关键词筛线索块；`results` 不再含 `leads`。
- `server/services/task-engine.mjs`：pipelineJson 去掉 `leads_identified` 字段（douyin + xhs）。
- `shared/parsers.mjs`：`parseCompetitorPipeline` 删除 `leads_identified → upsertLead` 落库循环；去掉 `upsertLead` import 与不再使用的 `batchId` 绑定。
- `shared/upserts.mjs`：删除已成死代码的 `upsertLead` 函数。
- **结果不变量**：`leads` 表此后**仅由 Agent 经 `POST /api/leads` 写入**（`data.mjs` 自带内联 upsert，不依赖 `upsertLead`）。

> 注：import 阶段仍会给评论塞 `comment_intent` 的 `llm_jobs`（`parsers.mjs`），Agent 不消费该队列（用自己本地库增量）——无害冗余，可日后清理。

**存量数据（生产库 `leadshunter`，已执行）：**
- 清理前：`leads` 共 12 条 = 关键词旧线索 5（`intent_level in ('强','中')`，均带 `pipeline_batch_id`）+ Agent 线索 7（`高意向`，`pipeline_batch_id` 为空）。
- 已 `delete from leads where intent_level in ('强','中')` 删除 5 条；事务已 commit。
- 清理后：`leads` 剩 7 条，全为 `高意向`，关键词残留 0。
- 删除前已备份 5 条全字段到本地 `leadsHunter/outputs/keyword_leads_backup_20260528.jsonl`（可还原）。
- 备注：生产已存在 7 条 `高意向` 线索，说明 Agent 此前已对生产跑过一次带 `--write-leads`（或为测试数据），格式正确，予以保留——接入后按 §6 分阶段时注意它们已在表内。
- 未触碰 `pipeline_batches` / `crawl_files` 等原始抓取审计记录（非线索数据，保留）。
- 离线导入器 `tikhub_importer` 也同步移除了 `leads_identified→upsertLead` 落库（避免重新导入样本时再造旧线索）。

---

## 13. 当前进度与上线前移交（截至 2026-05-30）

### 13.1 进度总览

| 范围 | 状态 | 说明 |
|---|---|---|
| 契约核对（§0–§3） | ✅ | 字段/分页/鉴权逐项核对，且被本地真实跑通反证 |
| 旧关键词方案移除 + 存量清理（§12） | ✅ 已提交 | leadsHunter 代码改动已 commit/push（`fd61cc6`）；生产 + 本地存量已清；importer 也已改 |
| 前端线索页适配 | ✅ 已提交并部署 | 看板 **五档意向分布** + 最近评分；线索页支持全档筛选 +「从评分同步」 |
| 抖音 sec_uid 解析 | ✅ | 竞品配置/监控支持抖音号、主页链接，TikHub 搜索自动解析 |
| 任务流水线进度 | ✅ | 任务列表进度条 + Agent 状态字段 + webhook/callback/sync |
| **本地 macOS 全链路** | ✅ 已验证 | 应用 schema → 导入/抓取评论 → webhook 触发 Agent → annotations + leads 写回 → 前端可见 |
| **LLM 并发 + 增量拉取（2026-05-30）** | ✅ 已落地 | `LH_LLM_CONCURRENCY=5` 并行 batch；`LH_INCREMENTAL_FETCH=true` + since watermark；61 条 force-rescore ~72s（原 ~268s）；cron 无新评论 ~4s |
| 本地 P0 / P1 / P2 / 单测 | ✅ | P0 dry-run；P1 61 annotations；P2 7 leads；相关 pytest 全绿 |
| **Mac Studio 并置部署（§5）** | ✅ 已完成 | 本机 Docker：`crawler-launcher_default`、agent-db/api/web 运行中；端口 3000/5180/55432/8000/8787 |
| **Cloudflare Tunnel（§8）** | ✅ 已上线 | `leadshunter-mac-studio`（`0b4cdcbb-…`）→ `127.0.0.1:8080` edge nginx；DNS 已指向正确 tunnel |
| Agent 公网 Web 构建 | ✅ | `VITE_BASE=/agent/` + `VITE_AGENT_API_BASE=/agent-api`；镜像 `lh-evaluation-agent-web:public` |
| 生产分阶段 P0→P1→P2（§6） | ✅ 本机已验证 | P1 61 annotations；P2 7 leads |
| Agent launchd 定时评分（§5 Step6） | ✅ 已启用 | `com.lh-evaluation-agent.run-once` 每 2h（兜底）；`install-launchagent-macos.sh` |
| 🟢 上线安全硬项 | ✅ 已完成（2026-06-02） | 公网切 **Cloudflare Access**（邮箱 OTP）+ 端口全部改 `127.0.0.1` + postgres `55432` 收敛；Agent 内网无 token |

> ⚠️ 口径提醒：Agent 使用独立 `agent-db` 容器。Agent 通过 docker 内网 `http://leadshunter-server:3000/api` 写回 leadsHunter。

### 13.2 文档对齐状态

| 文档 | 状态 |
|---|---|
| leadsHunter 根 `README.md`、`crawler-launcher/README.md`、`移交文档-评论线索Agent.md` | ✅ 已对齐 5180 + Mac Studio Tunnel 域名 |
| `agent/.env.example` | ✅ 权威配置（`deepseek-v4-flash` + `v3-llm-20260527` + 并发/增量 env） |
| Agent 根 `README.md` / `DEVELOPMENT_LOG.md` | ✅ 已同步 Mac Studio + Tunnel 已上线 + 5180 |
| `leadsHunter/deploy/cloudflared/` | ✅ Tunnel setup 脚本与运维 README |
| **本接入方案（本文件）** | ✅ **权威版**（git 跟踪于 `leadsHunter/docs/`）；`LH_evaluation_agent/接入方案-leadsHunter并置部署.md` 已改为存根，**勿在 Agent 仓编辑** |
| `LH_TDD/LH_windows_deployment_plan.md`、`WINDOWS_DEPLOYMENT.md` | ℹ️ 历史交付材料，仍以 Windows 为目标；保留不作为生产部署依据 |
| `crawler-launcher/REQUIREMENTS.md` | ℹ️ 历史规格快照（"规则筛线索"），保留不改 |

### 13.3 上线前移交清单

- [x] §5 Mac Studio：leadsHunter + Agent docker 并置、`agent-db/api/web` 运行
- [x] §6 本机：P1 只写 annotations → P2 放开 leads（61 + 7 已验证）
- [x] §8：Cloudflare Tunnel + `controlpanel-leadshunter-mac-studio.41box.com` DNS（绑定 `leadshunter-mac-studio` tunnel）
- [x] §8：agent-web 公网构建（`VITE_BASE=/agent/`）— `scripts/rebuild-agent-web-public.sh`
- [x] §5 Step6：Agent launchd（`run-once --write-annotations --write-leads`，每 2h 兜底）
- [x] §8：Tunnel LaunchAgent 守护（`deploy/cloudflared/install-launchagents.sh`）
- [x] 🟢 安全硬项已收口：Cloudflare Access（邮箱 OTP）+ 端口 `127.0.0.1` + 收敛 `55432`；详见 [鉴权方案与部署移交](鉴权方案与部署移交.md)
- [x] 凭证交接：`DEEPSEEK_API_KEY`（仅 `.env.local`，禁入库）；`LH_API_AUTH_TOKEN` 已废弃
- 验收口径见 §7；Tunnel 配置见 §8；回滚见 §10。
