# 线索猎手 Lead Hunter

> 项目总览 | 更新日期：2026-05-22

通过爬虫在全网公域抓取潜在客户的留言与信息，结合大模型筛选分析，为销售赋能——输出高意向客户线索、客户画像与跟进策略。初版聚焦"抓取 + 初步过滤 + 交付线索"，成熟版向 CRM（承接和管理线索）演进。

首发场景：**二手车 / 新车线索**。痛点是懂车帝等渠道线索质量低、成本高、成交率差；本产品通过精准筛选直播间与评论区的高意向用户，提供更高质量、可复用的线索。

---

## 架构决策（在 2026-05-20 规划会议基础上的修订）

| 决策 | 结论 | 说明 |
|------|------|------|
| **数据库引擎** | **PostgreSQL**（端口 55432） | 修订会议纪要里"MySQL/阿里云"的原定方案。当前 `crawler-launcher` 已基于 pg 实现，用到 jsonb / gin 索引。 |
| **交付通道（两层）** | 对内 = Vue 仪表板；对客户 = 飞书 | `crawler-launcher/web` 是**内部运营控制台**（自己控制爬虫、看数据）；面向客户的线索交付走**飞书（Lark）**，客户在飞书里查看/跟进线索。 |
| **意向分析** | 规则版已内置，LLM agent 由他人负责 | 规则版（正向词筛选 + 强/中分级）已在采集编排里跑通；大模型意向分级 agent 作为升级项独立开发，线索通过 `llm_jobs` 队列对接。 |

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
                   │  ── 对内：Vue 仪表板 (运营控制台 :5173) ──     │
                   └───────────────────────┬─────────────────────┘
                                           │ upsert
                   ┌───────────────────────▼─────────────────────┐
                   │              PostgreSQL 16                   │
                   │  原始层 / 业务层 / 智能层 / 运维层 (20 张表)   │
                   └───────────────────────┬─────────────────────┘
                                           │ llm_jobs (pending)
                   ┌───────────────────────▼─────────────────────┐
                   │        LLM 意向分析 agent（他人负责）         │
                   │   意向分级 / 摘要 / 回写 llm_annotations      │
                   └───────────────────────┬─────────────────────┘
                                           │ 高意向线索
                   ┌───────────────────────▼─────────────────────┐
                   │          飞书 (Lark) —— 客户交付面            │
                   │      线索推送 / 多维表格 / 跟进 (规划中)       │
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

## 当前进度（截至 2026-05-22）

会议定的 MVP 目标是 8 个自然日内（约 5/28 前）跑通第一版。按核心组件看：

| 核心组件 | 负责 | 状态 |
|----------|------|------|
| 数据库 / 数据结构 | 明轩 | ✅ 20 张表四层结构，幂等可重建，含 PG 迁移兼容 |
| 爬虫采集层（TikHub 13 端点） | 王远隆 + 明轩 | ✅ 封装 + 速率控制 + 重试 + 分页 + 24h 缓存利用 |
| 意向筛选（规则版） | 明轩 | ✅ 正向词筛选 + 强/中分级，内置于竞品监控编排 |
| 任务引擎 + 调度 + 内部仪表板 | 明轩 | ✅ 任务 CRUD/状态机/取消、cron 调度、Vue 8 页面 |
| 集成测试 | 明轩 | ✅ `npm test`：19 个（13 parser 样本 + 编排冒烟 + schema 幂等 + stats 接口回归） |
| LLM 意向分析 agent | Jeff（他人） | ⏳ `llm_jobs` 已留接口，agent 独立开发中 |
| 备用 API + JSON mapping + 报警 | 王远隆 | ⏳ 当前单一 TikHub 源，备用源/报警未落地（头号风险） |
| 飞书客户交付面 | — | ⏳ 规划中（工作区另有 feishu-whitelist / feishu-reader 插件） |
| 线索池（一线索多卖 / 故障缓冲） | — | ⏳ 第二阶段 |

---

## 分工（来自 2026-05-20 会议）

- **明轩**：数据库结构 + 数据写入 + 采集运行中枢（本仓库主要负责人）。
- **张杰**：人工筛选竞争对手 user id，每店约 100 个。
- **Jeff**：编写 LLM agent，对线索做意向分级与分析，回写数据库。
- **王远隆（Lance）**：寻找并对比多个备用爬虫 API，提供 API 报文，确定爬取启动方式。

---

## 如何开始（从 clone 到跑通）

> `node_modules` 与构建产物不入库，clone 后需自行 `npm install`。日常开发主要在 [crawler-launcher](crawler-launcher/)（运行中枢 + 仪表板）。

### 前置依赖

- Node.js ≥ 20
- Docker（用于 PostgreSQL；也可用本机已有的 PG）
- 一个 TikHub API Token（实际抓取时才需要；只看已有数据可先用占位）

### 1. 克隆

```bash
git clone https://github.com/kaisonlau8/leadsHunter.git
cd leadsHunter
```

### 2. 启动数据库（PostgreSQL :55432）

```bash
cd crawler-launcher
docker compose up -d postgres
```

库名/用户/密码均为 `leadshunter`，端口 `55432`。

> ⚠️ 容器名 `leadshunter-postgres` 是全局唯一的。若你**之前已用 `tikhub_importer` 起过同名容器**，这一步会报 “name already in use” 冲突——这是**正常的**，说明数据库已经在跑，直接跳过本步即可（两个子项目共用同一个 PG 实例）。

### 3. 起后端（:3000）

```bash
# 仍在 crawler-launcher/ 目录
npm install
cp .env.example .env          # 编辑 .env 填入 TIKHUB_API_TOKEN
npm run apply-schema          # 建表（幂等，可重复执行）
npm run dev                   # 开发模式，热重载
```

后端默认连 `postgres://leadshunter:leadshunter@localhost:55432/leadshunter`（见 `.env`）。

### 4. 起前端仪表板（:5173）

```bash
cd web
npm install
npm run dev
```

打开 http://localhost:5173 。

> 💡 仪表板本身不存数据，所有数据都经 `/api` 代理打到后端 `:3000`。**后端没起，面板就是空的**——这不是数据丢了，先确认第 3 步在跑。

### 5. 跑测试（可选）

```bash
# 在 crawler-launcher/ 目录
npm test                      # 19 个用例（单元 + 集成）
```

集成测试需要数据库可达；不可达时整组自动跳过。

### 其它子项目

- **离线导入历史 JSON** → 见 [tikhub_importer/README.md](tikhub_importer/README.md)
- **API 样本与字段设计** → 见 [tikhub_search_validation/README.md](tikhub_search_validation/README.md)

更细的 API 列表、数据库表、Docker 一键部署见 [crawler-launcher/README.md](crawler-launcher/README.md)。
