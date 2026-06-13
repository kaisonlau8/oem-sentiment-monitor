# Crawler Launcher — 线索猎手爬虫启动器

爬虫启动器是线索猎手系统的运行中枢，负责调用 TikHub API 抓取抖音/小红书公域数据、实时写入 PostgreSQL、提供 REST API 和 Web 仪表板。

> **定位**：这里的 Vue 仪表板是**对内的运营控制台**（自己控制爬虫、看数据）。**竞品/关键词**可从**飞书多维表格**同步配置（见下文 [§飞书多维表格配置同步](#飞书多维表格配置同步)）。面向客户的线索交付走**飞书（Lark）**，不在本仓库。整体架构见 [项目总览 README](../README.md)。

## 快速开始

### 前置条件

- Docker（含 Compose）— 部署唯一依赖
- TikHub API Token（仅实际抓取时需要；只看已有数据可先留空）
- Node.js >= 20（**可选**，仅在宿主机跑测试 / 离线导入 / 本地开发时需要）

> ⚠️ **国内网络拉镜像**：首次 `docker compose up --build` 要从 docker.io 拉 `node:20-alpine` / `nginx:alpine` / `postgres:16-alpine`。国内直连常报 `failed to fetch anonymous token ... connection reset` / `EOF`。**先配代理再构建**：
> ```bash
> export https_proxy=http://127.0.0.1:7897 http_proxy=http://127.0.0.1:7897 all_proxy=socks5://127.0.0.1:7897
> ```
> （端口换成你本机代理的端口；或给 Docker 配置镜像加速器。）

### 1. 配置环境变量

```bash
cp .env.example .env        # 编辑 .env 填入 TIKHUB_API_TOKEN（可留空）
```

### 2. 启动整套服务（部署唯一方式：Docker Compose）

```bash
docker compose up -d --build
```

| 服务 | 容器名 | 端口 | 说明 |
|------|--------|------|------|
| PostgreSQL | leadshunter-postgres | `127.0.0.1:55432` | 数据库（库名/用户/密码均为 `leadshunter`）|
| server | leadshunter-server | `127.0.0.1:3000` | 后端 API |
| web | leadshunter-web | `127.0.0.1:5180` | 前端仪表板（宿主 **5180→容器 80**；避免与常见 Vite dev **5173** 冲突） |

> 🔒 **端口已收敛到 loopback**：三个端口只绑 `127.0.0.1`，公网经 **阿里云 Nginx + edge nginx** 或 **Mac Tunnel + edge nginx** 接入。人类访问控制台须 **admin** 应用登录（`AUTH_SECRET` + `lh_session`）；可选叠加 CF Access。详见 [鉴权方案 §零-A](../docs/鉴权方案与部署移交.md#零-a当前鉴权架构2026-06-11)。

> ✅ **表结构自动创建**：server 启动时会自动应用 `shared/schema.sql`（幂等 `create/alter ... if not exists`，含 21 张表），**无需手动建表，首次启动也不会因缺表崩溃重启**。
>
> ⚠️ **部署上必须用 `docker compose` 启动整套服务**，不要手跑 `npm run dev` / `vite`——进程无守护，会导致 **5180/3000** 无上游、Tunnel/Nginx 报 **502**。compose 已配 `restart: unless-stopped`。

**需要单独建表 / 重置 schema**（一般用不到）：

```bash
docker compose run --rm server node server/db/apply-schema.mjs
```

> 注：用 `run --rm`（一次性容器）而非 `exec`——若 server 正在崩溃重启，`exec` 会报 "container is restarting"。宿主机另有 `npm run apply-schema`，需自带 `DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55432/leadshunter`。

常用运维命令：

```bash
docker compose ps                 # 查看状态
docker compose logs -f server     # 看后端日志
docker compose up -d --build      # 改代码后重建并滚动更新
docker compose restart            # 重启全部
docker compose down               # 停止（数据卷保留）
```

公网（生产）：**阿里云** `https://aliyun-control-pannel-leadshunter.lancloudtech.com/`（短链 `https://a-link.lancloudtech.com`）；**Mac 备** Tunnel → `https://controlpanel-leadshunter-mac-studio.41box.com/`。应用鉴权（admin 账号/Passkey）；edge nginx 按 Host 分流 Web/server。迁移见 [Ubuntu 阿里云迁移方案](../docs/Ubuntu阿里云迁移方案.md)。

### 3. （可选）导入示例测试数据集

新库默认是空的——`docker compose up` 只**自动建表、不灌数据**。需要一批真实样本来联调/演示时，用离线导入器把 `tikhub_search_validation` 导进去（需先完成 §2 把数据库跑起来）：

```bash
cd ../tikhub_importer
npm install                                   # 首次需要（仅依赖 pg）
DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55432/leadshunter \
  npm run import:samples
```

导入后约 **135 账号 / 73 内容 / 61 评论**；`leads` / `llm_annotations` 仍为 **0**——线索与标注由 `LH_evaluation_agent` 评分后经 `POST /api/leads`、`POST /api/annotations` 写入，不在导入范围。脚本幂等，可重复执行。

> 也可导入任意目录：`DATABASE_URL=... npm run import -- --input /path/to/json-dir --create-llm-jobs true`。详见 `tikhub_importer/README.md`。

### 4. 本地开发（可选，仅本机调试用，勿用于服务器）

需要热更调试时，可在本机直接跑：

```bash
# 后端（自动重启）
npm run dev          # node --watch server/index.mjs，监听 :3000

# 前端（另开终端）
cd web && npm install && npm run dev   # vite，默认 :5173（仅本地热更；compose 部署用 :5180）
```

### 5. 运行测试

```bash
npm test
```

`node:test` 驱动，约 25 个用例：

- **单元（无需数据库）**：速率器 `setRpm` 边界、共享单例热更、端点定义完整性、`deep_crawl` 平台校验、抖音 `sec_uid` 识别、抖音号输入归一化、任务 pipeline 进度推导。
- **集成（需数据库）**：各 parser 对 `../tikhub_search_validation` 真实样本的解析入库（事务回滚隔离）、`keyword_search` 编排冒烟、schema 幂等、`/api/stats/*` 接口列名回归。数据库不可达时整组自动跳过。

---

## 使用流程

### 关键词搜索

在仪表板"爬虫任务"页面：

1. 点击"新建任务" → 选择"关键词搜索"
2. 输入关键词（如 `武汉 二手车 现车`）
3. 选择平台（抖音/小红书/全部）
4. 点击「创建并启动」（等价于 `POST /api/crawl/run`）

后端会依次调用对应平台的搜索 API，结果实时入库。任务完成且抓到评论后，会 webhook 触发 `LH_evaluation_agent` 评分（launchd 每 2h 仍作兜底）。

### 竞品账号监控

1. 点击"新建任务" → 选择"竞品监控"
2. 选择平台，输入竞品账号 ID（抖音填 `sec_uid`，小红书填 `user_id`，每行一个）
3. 点击「创建并启动」

或在「竞品配置」页对单条竞品点「发起监控」，同样会创建并立即启动。

系统自动编排：拉作品 → 拉评论 → 入库 →（有评论时）触发 Agent 评分写线索。

### 飞书多维表格同步

双向同步：运营在飞书维护**竞品/关键词**（导入本地），系统将**评论**推送到飞书「评论总表」（导出）。

**配置入口**：仪表板 → **系统设置** → **飞书多维表格**

| 配置项 | 说明 |
|--------|------|
| App ID / App Secret | 飞书开放平台自建应用凭证（Secret 仅存数据库，界面脱敏展示） |
| 多维表格链接 | 形如 `https://xxx.feishu.cn/base/{app_token}`，系统自动解析 `app_token` |
| 启用定时同步 | 开关 + Cron（支持预设频率、每天指定时间、自定义表达式） |
| 测试连接 | 校验鉴权并列出多维表格中的数据表 |
| 同步全部 | 拉取竞品/关键词 + **全量刷新评论总表**（含短链、线索意向） |

**页面快捷同步**：

- **竞品配置** →「从飞书同步」：仅同步竞品账号
- **关键词管理** →「从飞书同步」：仅同步关键词

**多维表格结构**（按表名自动识别）：

| 表名 | 方向 | 说明 |
|------|------|------|
| 竞品组 | 导入 | 解析分组名（竞品组名称、竞品组ID） |
| 竞品账号 | 导入 → `competitors` | 竞品平台、竞品账号ID、昵称、竞品组、个人主页链接 |
| 关键词组 | 导入 | 解析分组名（关键词组名称、关键词组ID） |
| 关键词 | 导入 → `keywords` | 搜索关键词、搜索平台、关键词组 |
| **评论总表** | **导出 ← 评论** | 评论ID、内容、帖子标题、竞品组ID、关键词组ID、线索意向、评论者、**短链**、平台、赞、时间 |

平台字段映射：`抖音` → `douyin`，`小红书` → `xiaohongshu`。

**评论导出触发**：

- 爬虫任务完成（有新评论）→ 实时推送
- Agent 评分完成 → 再次同步（更新线索意向）
- Cron 定时 → 补同步未推送记录
- 手动「同步全部」→ 全量刷新

**生产环境**：仅阿里云设置 `FEISHU_COMMENTS_SYNC_PRIMARY=true`（`docker-compose.yml` / `.env`），本机勿开启，避免 `example.com` 短链覆盖飞书。短链 URL 使用系统设置中的阅后即焚短链域名（生产：`a-link.lancloudtech.com`），飞书「短链」列为 **Url** 类型，写入 `{ link, text }` 对象。

**飞书应用权限**（开放平台 → 权限管理）：需开通多维表格读写权限（如 `bitable:app`），并将应用添加为多维表格协作者。

配置持久化在 PostgreSQL `system_settings` 表（`key = 'feishu'`），服务重启后定时任务自动恢复。`comments.feishu_record_id` 缓存飞书记录 ID。

### 阅后即焚短链

将评论者个人主页转为短链分享给销售；控制台与短链域统一 **账号密码 / Passkey** 登录（`lh_session` Cookie）。

**配置入口**：系统设置 → **阅后即焚短链**（域名，仅主机名、勿带尾部 `/`）；**账号与 Passkey**（创建用户、改密码、备注、禁用、注册 Passkey）

**自动生成**：评论入库时（`upsertComment`）若有主页 URL 即写入 `profile_short_links`；账号 `profile_url` 补全后也会补链；启动时批量回填历史评论。

**使用入口**：数据浏览 → 评论 Tab → 短链列「打开 / 复制」（无需手动生成）；同页展示 **竞品组ID** / **关键词组ID**（来自 `comment_crawl_sources`，飞书同步写入 `group_id`）

| 规则 | 说明 |
|------|------|
| 控制台域 | 仅 **admin** 可 `?context=console` 登录；可选 CF Access 边缘 |
| 短链域 | **user** 或 **admin** 可 `?context=shortlink` 登录；不套 CF Access |
| 阅后即焚 | `role=user`：每用户对每短链仅 **1** 次 |
| 管理员 | `role=admin` 打开短链**不限次数**（控制台 Session 或短链登录均可） |
| 角色隔离 | 销售不能进控制台 `/api/*` 与 Vue 路由 |

部署与 CF 双域名配置：[docs/短链域部署与Cloudflare配置.md](../docs/短链域部署与Cloudflare配置.md)

短链解析：`GET /p/:code` → `lh_session` → 管理员跳过阅后即焚 / 销售一次性校验 → 302 真实主页。

### 深度抓取

对已有搜索结果做二次展开：

1. 选择"深度抓取"
2. 选目标类型（内容/账号）
3. 粘贴 ID 列表
4. 系统自动拉取评论、作者主页、作者作品等关联数据

---

## 项目结构

```
crawler-launcher/
├── REQUIREMENTS.md              # 需求文档（as-built 实况）
├── REQUIREMENTS_P1.md           # P1 需求文档
├── shared/                      # 共享核心层（与 tikhub_importer 共用）
│   ├── schema.sql               # 数据库 DDL（21 张表 + 兼容迁移）
│   ├── feishu-bitable.mjs       # 飞书多维表格 API 客户端
│   ├── tikhub-api.mjs           # TikHub API 调用封装 + 速率器 + 编排
│   ├── parsers.mjs              # JSON 解析器
│   ├── normalizers.mjs          # 账号规范化函数
│   ├── upserts.mjs              # DB 写入层（upsert/merge）
│   └── utils.mjs                # 工具函数
├── server/                      # Fastify 后端
│   ├── index.mjs                # 入口（注册 cors / sensible / 路由 / 静态 / 调度器）
│   ├── routes/                  # API 路由
│   │   ├── tasks.mjs            # 任务 CRUD + logs/stats + crawl run/cancel
│   │   ├── data.mjs             # 数据查询
│   │   ├── stats.mjs            # 统计接口
│   │   ├── config.mjs           # 配置（token/rpm/竞品/关键词/定时）
│   │   ├── feishu.mjs           # 飞书多维表格配置与同步
│   │   ├── auth.mjs             # 账号密码 / Passkey 鉴权
│   │   └── short-links.mjs      # 阅后即焚短链
│   ├── services/
│   │   ├── task-engine.mjs      # 任务引擎（状态机 + 编排 + 入库）
│   │   ├── scheduler.mjs        # node-cron 调度器（next_run_at + 失败兜底）
│   │   ├── feishu-sync.mjs      # 飞书 ↔ 本地竞品/关键词/评论同步编排
│   │   ├── feishu-comments-sync.mjs  # 评论 → 飞书「评论总表」
│   │   ├── feishu-comment-trigger.mjs # 任务/Agent 完成后触发评论导出
│   │   ├── feishu-scheduler.mjs # 飞书定时同步调度
│   │   ├── comments-query.mjs   # 评论列表查询（数据浏览 / 飞书导出共用）
│   │   └── settings-store.mjs   # system_settings 持久化
│   └── db/
│       ├── pool.mjs             # pg 连接池
│       └── apply-schema.mjs     # 建表脚本（npm run apply-schema）
├── web/                         # Vue 3 前端（内部运营仪表板）
│   ├── src/views/               # 8 个页面组件
│   ├── src/api/                 # axios 封装
│   └── src/router/              # 路由
├── test/                        # node:test 测试（unit + integration）
├── docker-compose.yml
├── Dockerfile.server
└── Dockerfile.web
```

---

## API 参考

### 任务管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/tasks` | 任务列表（支持 `status`、`task_type`、`limit`、`offset` 筛选） |
| POST | `/api/tasks` | 创建任务（body: `{ task_type, params }`） |
| GET | `/api/tasks/:id` | 任务详情 |
| PATCH | `/api/tasks/:id` | 操作任务（body: `{ action: "start"|"pause"|"cancel" }`） |
| DELETE | `/api/tasks/:id` | 删除任务（仅已完成/已取消的可删） |
| GET | `/api/tasks/:id/logs` | 任务执行日志（API 调用 + 解析错误，按时间合并） |
| GET | `/api/tasks/:id/stats` | 任务统计（counters 快照 + pipeline 进度 + 起止时间 + 错误） |
| POST | `/api/tasks/agent-callback` | Agent 评分完成回调（内部 webhook，不走 API token） |
| GET | `/api/crawl/status` | 当前运行状态（运行中任务 id、并发上限） |
| POST | `/api/crawl/run` | 立即执行：创建 + 启动一步到位（并发触顶 409） |
| POST | `/api/crawl/cancel` | 取消运行中的任务（body: `{ task_id }`） |

**创建任务示例：**

```bash
# 关键词搜索
curl -X POST http://localhost:3000/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"task_type":"keyword_search","params":{"keyword":"武汉 二手车 现车","platforms":["douyin","xiaohongshu"],"max_pages":3}}'

# 竞品监控
curl -X POST http://localhost:3000/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"task_type":"competitor_monitor","params":{"platform":"douyin","competitor_ids":["MS4wLjABAAAA_xxx"]}}'

# 深度抓取（platform 必填：douyin / xiaohongshu）
curl -X POST http://localhost:3000/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"task_type":"deep_crawl","params":{"platform":"douyin","target_type":"content","target_ids":["7642303235184709497"]}}'

# 启动任务
curl -X PATCH http://localhost:3000/api/tasks/1 \
  -H "Content-Type: application/json" \
  -d '{"action":"start"}'
```

### 数据查询

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/accounts` | 账号列表（支持 `platform`、`keyword` 筛选） |
| GET | `/api/contents` | 内容列表（支持 `platform`、`content_type`、`keyword` 筛选） |
| GET | `/api/comments` | 评论列表（支持 `platform` 筛选） |
| GET | `/api/leads` | 线索/评分列表（支持 `platform`、`intent_level` 筛选；五档意向） |
| GET | `/api/leads/:id` | 线索详情 |
| POST | `/api/leads/backfill-from-scores` | 将历史 `llm_annotations` 补写入 `leads` 表 |

### 统计

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/stats/overview` | 总览统计（今日/总数 + API 用量 + **意向分布**） |
| GET | `/api/stats/trend?days=7` | 趋势数据 |
| GET | `/api/api-usage?days=7` | API 调用统计（按端点/按日） |
| GET | `/api/health` | 健康检查 |

### 配置管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/PUT | `/api/config/tikhub-token` | TikHub Token（GET 返回掩码，PUT 写入） |
| GET/PUT | `/api/config/rpm` | API 速率上限（PUT 后热更，立即对后续任务生效，1–100） |
| GET/POST/PUT/DELETE | `/api/config/competitors` | 竞品账号管理（抖音号自动解析 sec_uid；含 `/resolve-douyin`、`/import`、`/groups`） |
| GET/POST/PUT/DELETE | `/api/config/keywords` | 关键词管理（含 `/groups` 分组列表） |
| GET/POST/PUT/DELETE | `/api/config/schedules` | 定时任务（含 `/:id/toggle` 启停） |
| GET/PUT | `/api/config/feishu` | 飞书应用与多维表格配置（含定时同步 Cron；Secret 脱敏） |
| POST | `/api/config/feishu/test` | 测试飞书连接，返回已识别的数据表列表 |
| POST | `/api/config/feishu/sync` | 手动同步（body: `{ type: "all" \| "competitors" \| "keywords" \| "comments" \| "cleanup-orphans" }`） |
| GET/PUT | `/api/config/shortlink` | 短链域名与协议 |
| POST | `/api/auth/login` | 账号密码登录 |
| POST | `/api/auth/passkey/*` | Passkey 注册与登录 |
| GET | `/api/auth/users` | 用户列表（管理员） |
| PATCH | `/api/auth/users/:id` | 更改密码 / 备注（body: `{ password?, notes? }`） |
| POST | `/api/short-links` | 为评论生成短链（body: `{ comment_id }`） |
| POST | `/api/short-links/batch-lookup` | 批量查询评论已有短链 |
| GET | `/p/:code` | 短链解析（`lh_session` + 阅后即焚；admin 不限次） |
| GET | `/login` | 登录页（`context=console` 或 `shortlink`） |

**飞书配置示例：**

```bash
# 保存应用凭证与多维表格链接，并启用每天 9:00 定时同步
curl -X PUT http://localhost:3000/api/config/feishu \
  -H "Content-Type: application/json" \
  -d '{
    "app_id": "cli_xxx",
    "app_secret": "xxx",
    "bitable_url": "https://xxx.feishu.cn/base/Rf7RbYmtVa1sAqs2gk3c643Sn8f",
    "sync_schedule_enabled": true,
    "sync_cron": "0 9 * * *"
  }'

# 测试连接
curl -X POST http://localhost:3000/api/config/feishu/test

# 同步全部（竞品+关键词导入，评论全量刷新）
curl -X POST http://localhost:3000/api/config/feishu/sync \
  -H "Content-Type: application/json" \
  -d '{"type":"all"}'

# 仅刷新评论总表
curl -X POST http://localhost:3000/api/config/feishu/sync \
  -H "Content-Type: application/json" \
  -d '{"type":"comments"}'

# 清理飞书中不在本地库的评论遗留记录
curl -X POST http://localhost:3000/api/config/feishu/sync \
  -H "Content-Type: application/json" \
  -d '{"type":"cleanup-orphans"}'
```

### 通用参数

所有列表接口支持 `limit`（默认 20，最大 100）和 `offset` 分页参数。

---

## 数据库表

### 新增表

| 表名 | 用途 |
|------|------|
| `tasks` | 爬虫任务（类型/状态/参数/结果） |
| `scheduled_jobs` | 定时任务配置（cron 表达式/任务模板/上次·下次执行时间） |
| `api_usage` | API 调用记录（端点/状态/耗时/是否缓存） |
| `competitors` | 竞品账号（平台/账号 id/分组/备注） |
| `keywords` | 监控关键词（关键词/分组/平台） |
| `system_settings` | 系统键值配置（飞书、短链等，存 JSONB） |
| `profile_short_links` | 主页短链（code → target_url，关联 comment_id） |
| `profile_short_link_views` | 短链查看记录（阅后即焚，主键 link_id + viewer_key） |

### 已有表（与 tikhub_importer 共享）

| 层 | 表 |
|----|---|
| Raw | `crawl_runs`、`crawl_files`、`raw_items` |
| Business | `accounts`、`contents`、`comments`、`topics`、`content_topics`、`media_assets`、`search_queries`、`pipeline_batches`、`leads` |
| Intelligence | `llm_jobs`、`llm_annotations` |
| Operations | `import_errors` |

### LLM / Agent 评分与 `llm_jobs`（legacy queue）

当前**生产评分链路**以 `GET /api/comments` 增量流为输入；`LH_evaluation_agent` 写回 `POST /api/annotations` 与 `POST /api/leads`。爬虫任务完成后通过 webhook / systemd timer 触发 Agent，**不消费** `llm_jobs` 队列。

`llm_jobs` 为 **legacy queue**（状态枚举：`pending` / `running` / `done` / `failed` / `skipped`），**已停止作为生产评分队列**。自 2026-06-13 起，新爬虫任务默认 **`createLlmJobs: false`**，不再持续制造 `pending` 积压。

`prompt_version=v1` 的旧 `pending` job **不是未执行任务**，而是早期队列表与后续 Agent v3/v4 评分链路迁移造成的**历史影子状态**（爬虫入队写 `v1`，Agent 实际写 `v3-llm-*` / `v4-semantic-role-*` 等版本）。

**历史 pending 关闭规则**（一次性 SQL，生产执行前建议备份）：

| 情形 | 终态 | 说明 |
|------|------|------|
| 与 `llm_annotations` **prompt_version 精确匹配** | `done` | 极少数真正闭环的记录 |
| 同 subject 已有任意版本 annotation，但 prompt_version 不一致 | `skipped` | `error` 注明 superseded by newer annotation |
| 剩余 legacy v1 `comment_intent` pending | `skipped` | `error` 注明 queue disabled，当前源为 `/api/comments` |

```bash
# 精确匹配回填（通常 UPDATE 0，因 v1 job 与 v3/v4 annotation 版本不一致）
docker exec -i leadshunter-postgres psql -U leadshunter -d leadshunter \
  < crawler-launcher/server/db/migrations/20260613_mark_matched_llm_jobs_done.sql

# 关闭 legacy v1 comment_intent pending（superseded / queue disabled）
docker exec -i leadshunter-postgres psql -U leadshunter -d leadshunter \
  < crawler-launcher/server/db/migrations/20260613_close_legacy_llm_jobs_queue.sql
```

**为何用 `skipped` 而非 `done`**：v1 job 从未被 Agent 执行，实际评分由 v3/v4 新链路完成；标 `done` 会误导为「该 job 已被消费」，`skipped` + `error` 审计信息更准确。

**真实健康指标**（勿用 `llm_jobs.pending`）：

- `tasks.agent_status`（爬虫任务上的 Agent 评分状态）
- `llm_annotations` / `leads` 增量增长
- Agent systemd timer / webhook 日志
- `comments_without_any_annotation` 审计查询（见关闭 SQL 末尾输出）

---

## TikHub API 端点映射

| 编号 | 端点 key | 平台 | 用途 | 依赖 |
|------|---------|------|------|------|
| 01 | `douyin_video_search` | 抖音 | 视频搜索 | keyword |
| 02 | `douyin_video_search_web` | 抖音 | 视频搜索兜底 | keyword |
| 03 | `douyin_live_search` | 抖音 | 直播搜索 | keyword |
| 04 | `douyin_video_comments` | 抖音 | 视频评论 | aweme_id |
| 05 | `douyin_user_posts` | 抖音 | 作者作品 | sec_user_id |
| 06 | `douyin_user_profile` | 抖音 | 作者主页 | sec_user_id |
| 07 | `douyin_challenge_search` | 抖音 | 话题搜索 | keyword |
| 08 | `douyin_user_search` | 抖音 | 账号搜索 | keyword |
| 11 | `xhs_search_notes` | 小红书 | 笔记搜索 | keyword |
| 12 | `xhs_note_detail` | 小红书 | 笔记详情 | note_id + xsec_token |
| 13 | `xhs_note_comments` | 小红书 | 笔记评论 | note_id |
| 14 | `xhs_user_info` | 小红书 | 用户信息 | user_id |
| 15 | `xhs_user_notes` | 小红书 | 用户笔记 | user_id |

端点 key 用于 `TikHubClient.request()` 的第一个参数。

---

## 任务状态流转

```
pending → running → completed
                  → failed
                  → paused → running（恢复）
                          → cancelled
pending → cancelled
```

---

## 与 tikhub_importer 的关系

| | tikhub_importer | crawler-launcher |
|---|---|---|
| 用途 | 离线 JSON 文件导入 | 在线 API 调用 + 导入 + 调度 |
| 数据来源 | 磁盘 JSON 文件 | TikHub API 实时调用 |
| 运行方式 | CLI 脚本 | Web 服务 + 仪表板 |
| 数据库 | 共享同一 PostgreSQL | 同左 |
| Schema | 共享 `shared/schema.sql` | 同左 |
| 解析器 | 独立 1478 行脚本 | 提取到 `shared/parsers.mjs` |

`shared/` 目录下的模块同时服务于两个项目。tikhub_importer 仍可用于离线场景（如批量导入历史数据），crawler-launcher 用于日常在线运营。

---

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `DATABASE_URL` | `postgres://leadshunter:leadshunter@localhost:55432/leadshunter` | PostgreSQL 连接串 |
| `TIKHUB_API_TOKEN` | 空 | TikHub API Token（必填） |
| `TIKHUB_BASE_URL` | `https://api.tikhub.io` | TikHub API 地址 |
| `TIKHUB_RPM` | `30` | 每分钟请求上限 |
| `PORT` | `3000` | 后端监听端口 |
| `AUTH_SECRET` | 空 | Session JWT 密钥；配置后启用账号/Passkey 鉴权 |
| `AUTH_BOOTSTRAP_USERNAME` | 空 | 无用户时自动创建的管理员用户名 |
| `AUTH_BOOTSTRAP_PASSWORD` | 空 | 上述管理员初始密码（≥8 位） |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS` | 空 | Passkey 依赖域与来源（多域逗号分隔） |
| `CF_ACCESS_TEAM_DOMAIN` | 空 | 可选：Cloudflare Access 团队域 |
| `CF_ACCESS_AUD` | 空 | 可选：Access AUD Tag |
| `CF_ACCESS_ENFORCE` | `false` | `true`＝仅 CF JWT 也可过源站（与 Session 二选一） |
| `AGENT_TRIGGER_ENABLED` | `true` | 爬虫完成后是否 webhook 触发 Agent |
| `AGENT_TRIGGER_URL` | `http://agent-api:8000/runs/trigger` | Agent 触发地址（docker 内网） |
| `AGENT_API_URL` | `http://agent-api:8000` | Agent API 基址（状态同步用） |

> 鉴权环境变量的完整说明见 [鉴权方案与部署移交](../docs/鉴权方案与部署移交.md)。
