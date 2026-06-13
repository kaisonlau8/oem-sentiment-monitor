# 线索猎手 Lead Hunter

> 项目总览 | 更新日期：2026-06-12（阿里云生产上线 + 评论来源组 + 短链域修复）

通过爬虫在全网公域抓取潜在客户的留言与信息，结合大模型筛选分析，为销售赋能——输出高意向客户线索、客户画像与跟进策略。初版聚焦"抓取 + 初步过滤 + 交付线索"，成熟版向 CRM（承接和管理线索）演进。

首发场景：**二手车 / 新车线索**。痛点是懂车帝等渠道线索质量低、成本高、成交率差；本产品通过精准筛选直播间与评论区的高意向用户，提供更高质量、可复用的线索。

---

## 架构决策（在 2026-05-20 规划会议基础上的修订）

| 决策 | 结论 | 说明 |
|------|------|------|
| **数据库引擎** | **PostgreSQL**（端口 55432） | 修订会议纪要里"MySQL/阿里云"的原定方案。当前 `crawler-launcher` 已基于 pg 实现，用到 jsonb / gin 索引。 |
| **交付通道（两层）** | 对内 = Vue 仪表板；对客户 = 飞书 | `crawler-launcher/web` 是**内部运营控制台**（自己控制爬虫、看数据）。**竞品/关键词配置**可从**飞书多维表格**同步（系统设置中配置 App 与定时 Cron）。面向客户的**线索交付**仍走飞书（规划中）。 |
| **意向分析** | 由 `LH_evaluation_agent`（DeepSeek）承担 | 早期规则版（正向词筛选 + 强/中分级）**已移除**（commit `fd61cc6`）；线索识别完全交给 `LH_evaluation_agent`。评分五档：`高意向/中意向/弱意向/无意向/待复核`，经 `POST /api/annotations` 写标注、经 `POST /api/leads` 写看板线索池。当前并置部署与远程机 Cloudflare Tunnel 方案见 [Agent 接入方案](docs/LH_evaluation_agent_接入方案-并置部署.md)。 |

---

## 系统数据流

```
                   ┌─────────────────────────────────────────────┐
                   │            TikHub 三方爬虫 API               │
                   │        (抖音 / 小红书 公域数据)               │
                   └───────────────────────┬─────────────────────┘
                                           │ 实时调用
                   ┌───────────────────────▼─────────────────────┐
                   │            crawler-launcher                  │
                   │  任务引擎 + 调度 + 解析 + 入库 (运行中枢)      │
                   │  ── 对内：Vue 仪表板 (运营控制台 :5180) ──     │
                   └───────────────────────┬─────────────────────┘
                                           │ upsert
                   ┌───────────────────────▼─────────────────────┐
                   │              PostgreSQL 16                   │
                   │  原始层 / 业务层 / 智能层 / 运维层 (21 张表)   │
                   │  ← 飞书多维表格同步竞品/关键词 (system_settings) │
                   └───────────────────────┬─────────────────────┘
                                           │ 读 /api/comments（本地库增量）
                   ┌───────────────────────▼─────────────────────┐
                   │        LH_evaluation_agent（DeepSeek）         │
                   │   意向五档 / 摘要 / 回写 annotations + leads   │
                   └───────────────────────┬─────────────────────┘
                                           │ 全部意向等级 + 高意向优先跟进
                   ┌───────────────────────▼─────────────────────┐
                   │          飞书 (Lark)                          │
                   │  多维表格：竞品/关键词配置 ←→ crawler-launcher  │
                   │  客户交付面：线索推送 / 跟进 (规划中)           │
                   └─────────────────────────────────────────────┘
```

---

## 子项目一览

| 目录 | 角色 | 状态 | 文档 |
|------|------|------|------|
| [crawler-launcher](crawler-launcher/) | **运行中枢**：在线调用 TikHub API + 入库 + 任务调度 + 内部 Vue 仪表板 | 主体完成，进 M6 收尾 | [README](crawler-launcher/README.md) · [需求(as-built)](crawler-launcher/REQUIREMENTS.md) · [P1 需求](crawler-launcher/REQUIREMENTS_P1.md) |
| [tikhub_importer](tikhub_importer/) | **离线导入器**：把磁盘上的 TikHub JSON 文件批量导入 PG（历史数据兜底） | 可用 | [README](tikhub_importer/README.md) |
| [tikhub_search_validation](tikhub_search_validation/) | **API 验证与样本**：17 个端点的真实响应样本 + 字段/库设计文档（也是集成测试的 fixture 来源） | 冻结，作参考 | [README](tikhub_search_validation/README.md) |
| [meetings](meetings/) | 产品规划会议纪要 | 归档 | — |

`crawler-launcher/shared/` 是两个采集项目共享的核心层（schema / 解析器 / 规范化 / upsert / 工具），`tikhub_importer` 与 `crawler-launcher` 都引用它。

---

## 文档地图

| 主题 | 文档 | 用途 |
|------|------|------|
| **项目总览** | 本文（`README.md`） | 架构决策、数据流、进度、待办（权威入口） |
| **运行中枢** | [crawler-launcher/README.md](crawler-launcher/README.md) | 部署、API 参考、表结构、端点映射 |
| ↳ 飞书多维表格同步 | [README §飞书多维表格](crawler-launcher/README.md#飞书多维表格同步) · [REQUIREMENTS §13](crawler-launcher/REQUIREMENTS.md#13-飞书多维表格配置同步--详细规格) | 竞品/关键词导入 + 评论总表导出、API、Cron、生产 `FEISHU_COMMENTS_SYNC_PRIMARY` |
| ↳ 阅后即焚短链 | [短链域部署与 CF 配置](docs/短链域部署与Cloudflare配置.md) · [REQUIREMENTS §14](crawler-launcher/REQUIREMENTS.md#14-阅后即焚短链--详细规格) | 双域、角色分离、admin 不限次、销售阅后即焚 |
| ↳ 需求(as-built) | [REQUIREMENTS.md](crawler-launcher/REQUIREMENTS.md) · [P1](crawler-launcher/REQUIREMENTS_P1.md) | 已实现需求实况 |
| **☁️ 阿里云迁移** | [docs/Ubuntu阿里云迁移方案.md](docs/Ubuntu阿里云迁移方案.md) | Ubuntu 24.04 · `47.238.158.51` · CF A 记录橙云 |
| **🔑 鉴权与部署收口** | [docs/鉴权方案与部署移交.md](docs/鉴权方案与部署移交.md) | **应用账号/Passkey + 角色分离**（权威）；含可选 CF Access 历史与回滚 |
| ↳ Tunnel / 可选 Access | [deploy/cloudflared/README.md](deploy/cloudflared/README.md) | Cloudflare Tunnel；控制台域可选 Access |
| **Agent 接入** | [docs/LH_evaluation_agent_接入方案-并置部署.md](docs/LH_evaluation_agent_接入方案-并置部署.md) | Agent 与 leadsHunter 并置、内网契约 |
| ↳ 给 Agent 开发者的移交 | [移交文档-评论线索Agent.md](移交文档-评论线索Agent.md) | API 清单、数据模型、闭环 |
| **离线导入** | [tikhub_importer/README.md](tikhub_importer/README.md) | 历史 JSON 批量入库 |
| **API 样本/字段设计** | [tikhub_search_validation/README.md](tikhub_search_validation/README.md) | 端点样本、库设计（冻结参考） |

> 鉴权相关以 [docs/鉴权方案与部署移交.md](docs/鉴权方案与部署移交.md) 为准；其它文档若与之冲突，以该文档与本 README 为权威。

---

## 生产环境

| 环境 | 控制台 | 短链 | 入口形态 | 说明 |
|------|--------|------|----------|------|
| **阿里云 Ubuntu（主）** | [aliyun-control-pannel-leadshunter.lancloudtech.com](https://aliyun-control-pannel-leadshunter.lancloudtech.com) | `a-link.lancloudtech.com` | CF A 记录橙云 → 源站 Nginx → edge nginx | `47.238.158.51`，2026-06-12 切流完成，见 [迁移方案](docs/Ubuntu阿里云迁移方案.md) |
| Mac Studio（备/开发） | `controlpanel-leadshunter-mac-studio.41box.com` | 同 Tunnel 双域 | Cloudflare Tunnel | 本机数据联调、Tunnel 方案参考 |

阿里云生产 `.env` 要点：`AUTH_COOKIE_SECURE=true`、`WEBAUTHN_RP_ID=lancloudtech.com`、`WEBAUTHN_ORIGINS` 含控制台与短链两个 HTTPS 源、`FEISHU_COMMENTS_SYNC_PRIMARY=true`（评论导出仅生产实例）。

---

## 当前进度（截至 2026-06-12）

会议定的 MVP 目标是 8 个自然日内（约 5/28 前）跑通第一版。按核心组件看：

| 核心组件 | 负责 | 状态 |
|----------|------|------|
| 数据库 / 数据结构 | 明轩 | ✅ 21 张表四层结构，幂等可重建，含 PG 迁移兼容 |
| 爬虫采集层（TikHub 13 端点） | 王远隆 + 明轩 | ✅ 封装 + 速率控制 + 重试 + 分页 + 24h 缓存利用 |
| 意向筛选 | LH_evaluation_agent（Jeff）+ 明轩接入 | ✅ 五档意向写 annotations + leads；看板展示意向分布 |
| 任务引擎 + 调度 + 内部仪表板 | 明轩 | ✅ 任务 CRUD/状态机/取消、cron 调度、Vue 8 页面、**流水线进度条 + 自动刷新** |
| 集成测试 | 明轩 | ✅ `npm test`：单元 + 集成（parser / 编排 / schema / stats） |
| LLM 意向分析 Agent | Jeff + 明轩接入 | ✅ Mac Studio 并置、P1/P2、Tunnel、**爬虫完成 webhook 触发**、launchd 2h 兜底；端口收敛 loopback、Agent 走内网 API |
| 抖音竞品 sec_uid 解析 | 明轩 | ✅ 竞品配置/监控支持填抖音号，自动解析为 sec_uid |
| 备用 API + JSON mapping + 报警 | 王远隆 | ⏳ 当前单一 TikHub 源，备用源/报警未落地（头号风险） |
| 飞书多维表格同步 | 明轩 | ✅ 竞品/关键词导入 + **评论总表导出**（实时/Cron/手动）；生产仅阿里云 `FEISHU_COMMENTS_SYNC_PRIMARY=true` |
| 阅后即焚短链 | 明轩 | ✅ 评论自动生链、账号/Passkey、角色分离；阿里云短链域 `a-link.lancloudtech.com` 已验收 |
| 阿里云生产迁移 | 明轩 | ✅ Ubuntu 24.04 全栈 + Agent timer + 数据同步；Passkey 登录修复已上线 |
| 评论来源组（数据浏览） | 明轩 | ✅ `comment_crawl_sources` 记录竞品组/关键词组来源；飞书同步写入 `group_id`、创建人 |
| 飞书客户交付面（线索推送） | — | ⏳ 规划中（工作区另有 feishu-whitelist / feishu-reader 插件） |
| 线索池（一线索多卖 / 故障缓冲） | — | ⏳ 第二阶段 |

---

## 待办事项（Roadmap / TODO）

| 优先级 | 事项 | 说明 | 状态 |
|--------|------|------|------|
| 🟢 **高（P0 安全）** | **API 鉴权 + 端口收敛** | ✅ **已完成**。应用层 **账号/Passkey**（`AUTH_SECRET` + `lh_session`）；控制台 `/api/*` 仅 **admin**；销售仅短链且阅后即焚；可选叠加 **CF Access**（控制台域）。端口收敛：`web/server/postgres` 仅 `127.0.0.1`；Agent 内网 `http://leadshunter-server:3000/api`。详见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md) §零-A。 | ✅ 已上线（2026-06-11 应用鉴权） |
| 🟡 中 | 备用爬虫 API + 报警 | 当前单一 TikHub 源，无备用/报警（头号可用性风险）。 | ⏳ |
| 🟡 中 | 飞书客户交付面 | 线索向客户交付走飞书，规划中（配置同步已实现，见 [crawler-launcher README §飞书多维表格](crawler-launcher/README.md)）。 | ⏳ |
| ⚪ 低 | 线索池（一线索多卖 / 故障缓冲） | 第二阶段。 | ⏳ |

> **当前接入状态（生产）**：**阿里云** `47.238.158.51` 运行 leadsHunter + Agent 全栈；公网控制台 **https://aliyun-control-pannel-leadshunter.lancloudtech.com**，短链 **https://a-link.lancloudtech.com/p/{code}**（CF 橙云 → 宿主 Nginx :443 → edge :8080）。人类访问控制台须 **admin** 应用登录；销售仅短链域 `?context=shortlink` 登录且阅后即焚。Agent 经 Docker 内网调 API；`systemd` timer 每 2h 评分兜底；爬虫完成后 webhook 触发 Agent。Mac Studio 仍可作为 Tunnel 开发/备份环境，见 [deploy/cloudflared](deploy/cloudflared/README.md)。鉴权见 [鉴权方案与部署移交](docs/鉴权方案与部署移交.md) §零-A。

---

## 分工（来自 2026-05-20 会议）

- **明轩**：数据库结构 + 数据写入 + 采集运行中枢（本仓库主要负责人）。
- **张杰**：人工筛选竞争对手 user id，每店约 100 个。
- **Jeff**：编写 LLM agent，对线索做意向分级与分析，回写数据库。
- **王远隆（Lance）**：寻找并对比多个备用爬虫 API，提供 API 报文，确定爬取启动方式。

---

## 如何开始（从 clone 到跑通）

> **部署/运行统一用 Docker Compose**（postgres + 后端 + 前端三件套一把起，已配 `restart: unless-stopped`）。**不要在服务器上手跑 `npm run dev` / `vite`**——手跑进程没守护，终端关闭或机器重启后会挂，导致 nginx 502。详细运维见 [crawler-launcher/README.md](crawler-launcher/README.md#4-启动服务部署唯一方式docker-compose)。

### 前置依赖

- Docker（含 Compose v2）
- 一个 TikHub API Token（实际抓取时才需要；只看已有数据可先留空）
- Node.js ≥ 20（**仅本地开发/跑测试需要**，compose 部署不需要装）

### 1. 克隆

```bash
git clone https://github.com/kaisonlau8/leadsHunter.git
cd leadsHunter/crawler-launcher
```

### 2. 配置环境变量

```bash
cp .env.example .env          # 编辑 .env 填入 TIKHUB_API_TOKEN
```

### 3. 一键启动（compose）

```bash
docker compose up -d --build
```

| 服务 | 容器名 | 端口 | 说明 |
|------|--------|------|------|
| PostgreSQL | leadshunter-postgres | 55432 | 数据库（库名/用户/密码均为 `leadshunter`）|
| server | leadshunter-server | 3000 | 后端 API |
| web | leadshunter-web | **5180** | 前端仪表板（宿主 5180→容器 80；避免与 Vite dev 5173 冲突）|

> ⚠️ 容器名 `leadshunter-postgres` 全局唯一。若**之前已用 `tikhub_importer` 起过同名容器**，compose 会自动复用，无需处理。

### 4. 表结构（自动创建，通常无需手动）

server 启动时会**自动应用 schema**（幂等建表），首次 `docker compose up` 无需手动建表。打开 http://localhost:5180 （或 Tunnel 域名）即可使用。

> 如需单独重置/手动建表：`docker compose run --rm server node server/db/apply-schema.mjs`。用 `run --rm`（一次性容器）而非 `exec`——server 若正在崩溃重启，`exec` 会报 "container is restarting"。

### 5. （可选）导入测试数据集

新库默认是空的（只自动建表、不灌数据）。需要样本数据联调/演示时，用离线导入器把 `tikhub_search_validation` 导入：

```bash
cd ../tikhub_importer && npm install
DATABASE_URL=postgres://leadshunter:leadshunter@localhost:55432/leadshunter npm run import:samples
```

导入后约 **135 账号 / 73 内容 / 61 评论**；`leads`/`llm_annotations` 仍为 0——线索由 `LH_evaluation_agent` 评分后才写入。详见 [crawler-launcher/README.md](crawler-launcher/README.md) 的「导入示例测试数据集」。

> 💡 仪表板本身不存数据，所有数据经 `/api` 打到后端。面板为空通常是「后端/库未就绪」或「还没导入/抓取数据」，先 `docker compose ps` 看三个容器是否都 Up，再确认库里有没有数据。

### 本地开发（可选，仅本机调试，勿用于服务器）

需要热更调试时，可只用 compose 起 PG，前后端在本机手跑：

```bash
docker compose up -d postgres                 # 只起数据库
npm install && npm run apply-schema           # 建表
npm run dev                                    # 后端 :3000，热重载
cd web && npm install && npm run dev           # 前端 :5173（另开终端）
```

### 跑测试（可选）

```bash
# 在 crawler-launcher/ 目录
npm test                      # 22 个用例（单元 7 + 集成 15）
```

集成测试需要数据库可达；不可达时整组自动跳过。

### 其它子项目

- **离线导入历史 JSON** → 见 [tikhub_importer/README.md](tikhub_importer/README.md)
- **API 样本与字段设计** → 见 [tikhub_search_validation/README.md](tikhub_search_validation/README.md)

更细的 API 列表、数据库表、Docker 一键部署见 [crawler-launcher/README.md](crawler-launcher/README.md)。
