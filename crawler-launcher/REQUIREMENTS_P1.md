# 线索猎手 · 爬虫启动器 — P1 需求文档

> 版本：v1.0 | 日期：2026-05-22 | 状态：待开发
> 范围：P0 阻塞项已修复后的功能补全。**不含** LLM 分析 Worker（已由他人负责）。

---

## 背景

爬虫启动器骨架已端到端跑通（M1–M4 完成，M5 仪表板大部分落地）。本文档收敛剩余的 P1 事项——需求文档已明列但当前是「假实现」或「未实现」的功能，以及若干健壮性缺口。完成后即可进入 M6 验收。

P1 共 7 项，按建议实施顺序排列。

---

## P1-1 系统设置页接通后端

### 现状
[web/src/views/Settings.vue:40](web/src/views/Settings.vue:40) 的 `saveSettings()` 仅弹一条 toast，不写任何后端；RPM 没有对应接口。前端 API 封装 [api/index.ts:57](web/src/api/index.ts:57) 已有 `updateTikhubToken()`，但页面未调用。

### 需求
1. **Token 保存**：`saveSettings()` 调用 `PUT /api/config/tikhub-token`，成功后回读 `GET /api/config/tikhub-token` 刷新掩码显示（`prefix` 字段）。
2. **RPM 配置**：
   - 后端新增 `GET /api/config/rpm`（返回当前 `TIKHUB_RPM`）与 `PUT /api/config/rpm`（body `{ rpm: number }`，1–100）。
   - 写入后调用速率器热更，使新限额对后续任务立即生效——`shared/tikhub-api.mjs` 的 `getSharedRateLimiter()` 需暴露 `setRpm(n)`，PUT 时调用。
3. **页面加载**：`onMounted` 回读 token 掩码与 rpm，填入表单。

### 验收
- 在设置页改 Token 并保存 → 重新发起任务能用新 Token。
- 改 RPM 为 10 并保存 → 新任务的请求间隔变为 6s（无需重启进程）。

### 涉及文件
- 新增/改：`server/routes/config.mjs`、`shared/tikhub-api.mjs`、`web/src/views/Settings.vue`、`web/src/api/index.ts`

---

## P1-2 任务日志与子步骤统计接口

### 现状
[REQUIREMENTS.md:88-89](REQUIREMENTS.md:88) 要求 `/api/tasks/:id/logs` 和 `/api/tasks/:id/stats`，[server/routes/tasks.mjs](server/routes/tasks.mjs) 均未实现；任务详情抽屉无日志可显示。

### 需求
1. **`GET /api/tasks/:id/logs`** — 聚合该任务的执行轨迹：
   - 从 `api_usage` 按 `task_id` 拉 API 调用记录（endpoint / method / http_status / cached / response_ms / created_at）；
   - 从 `import_errors` 关联该任务 `crawl_run_id` 下的错误（stage / error_type / message / created_at）；
   - 按时间合并返回，支持 `limit`（默认 100）。
2. **`GET /api/tasks/:id/stats`** — 返回任务结果统计：直接透出 `tasks.result`（已是 counters：rawItems/accounts/contents/comments/leads/errors/warnings 等）。任务未完成时返回当前已落库的实时计数（可选，最低限度先返回 result 快照）。
3. **前端**：任务详情抽屉新增「执行日志」Tab，调用上述接口分页展示。

### 验收
- 跑一个 keyword_search 任务 → 抽屉里能看到逐条 API 调用与耗时、解析错误条目、最终入库计数。

### 涉及文件
- `server/routes/tasks.mjs`、`web/src/views/Tasks.vue`、`web/src/api/index.ts`

---

## P1-3 补齐 `/api/crawl/run` 与 `/api/crawl/cancel`

### 现状
[REQUIREMENTS.md:100-106](REQUIREMENTS.md:100) §3.1.2 列出 `/api/crawl/run`、`/api/crawl/status`、`/api/crawl/cancel` 三个接口，当前仅 `GET /api/crawl/status` 已实现（[tasks.mjs:54](server/routes/tasks.mjs:54)）。创建+启动只能走 `POST /api/tasks` + `PATCH start` 两步，对外语义不统一。

### 需求（补接口，补齐 `/api/crawl/*` 三件套）

补两个接口，与已有的 `GET /api/crawl/status` 凑成完整一组：

| 方法 | 路径 | body | 内部实现 | 返回 | 错误 |
|---|---|---|---|---|---|
| POST | `/api/crawl/run` | `{ task_type, params }` | `createTask()` + `startTask()` 一步到位 | 创建并已启动的 task 对象 | 并发触顶 → 409；缺字段 → 400 |
| POST | `/api/crawl/cancel` | `{ task_id }` | `cancelTask(task_id)` | 取消后的 task 对象 | task 不存在 → 404 |

要点：
- `/api/crawl/run` = 现有「`POST /api/tasks` → `PATCH /api/tasks/:id {action:'start'}`」两步的合并入口。`createTask`/`startTask` 现成（[task-engine.mjs:34](server/services/task-engine.mjs:34)、[:69](server/services/task-engine.mjs:69)），路由层组合即可。并发触顶沿用 [tasks.mjs:40](server/routes/tasks.mjs:40) 的 `concurrency limit` → 409 写法。
- `/api/crawl/cancel` = `PATCH /api/tasks/:id {action:'cancel'}` 的同义入口，直接调 `cancelTask`。
- `/api/crawl/status` 不动。
- 实现位置：直接加在 [tasks.mjs](server/routes/tasks.mjs) 末尾（已 import 所需函数），不新建文件。
- 前端 [api/index.ts](web/src/api/index.ts) 新增 `crawlRun(data)` / `crawlCancel(taskId)` 封装。

### 验收
- `curl -X POST /api/crawl/run -d '{"task_type":"keyword_search","params":{...}}'` 直接拉起并执行一个任务，返回 status=running 的 task。
- `curl -X POST /api/crawl/cancel -d '{"task_id":N}'` 能中止运行中的任务。
- 并发已满时 `/api/crawl/run` 返回 409。

### 涉及文件
- `server/routes/tasks.mjs`、`web/src/api/index.ts`

---

## P1-4 Dashboard 补「API 用量」卡片

### 现状
[REQUIREMENTS.md:67-71](REQUIREMENTS.md:67) 总览要求含「API 余额」，当前 [Dashboard.vue](web/src/views/Dashboard.vue) 只有 4 张卡（内容/评论/线索/运行中任务）。TikHub 无官方余额查询接口。

### 需求
- 第 5 张卡退化为「今日 API 调用 / 近 7 日总计」，数据取 `GET /api/stats/overview` 的 `apiUsage.today` 与 `apiUsage.total`（后端已返回，见 [stats.mjs:26](server/routes/stats.mjs:26)）。
- 文案不写「余额」，写「API 调用」，避免误导。

### 验收
- 总览页 5 张卡，第 5 张实时显示今日 API 调用数。

### 涉及文件
- `web/src/views/Dashboard.vue`

---

## P1-5 深度抓取平台判定改为显式传参

### 现状
[server/services/task-engine.mjs:324](server/services/task-engine.mjs:324) 用 `id.length` / 正则猜测平台（`const isXhs = ...`），遇到抖音短 ID 或异常格式会判错平台、调错 API。

### 需求
1. `deep_crawl` 的 params 新增必填 `platform`（`douyin` | `xiaohongshu`），由前端 [Tasks.vue](web/src/views/Tasks.vue) 的平台选择透传。
2. `executeDeepCrawl` 改为读 `params.platform`，删除字符串长度启发式判定。
3. 缺 `platform` 时 `createTask` 校验报 400（在 [routes/tasks.mjs](server/routes/tasks.mjs) 或 task-engine 入口）。

### 验收
- 深度抓取一个抖音内容 ID 与一个小红书 note_id，分别命中正确平台的评论 API。

### 涉及文件
- `server/services/task-engine.mjs`、`web/src/views/Tasks.vue`

---

## P1-6 调度器健壮性：next_run_at 与失败兜底

### 现状
[server/services/scheduler.mjs:35](server/services/scheduler.mjs:35) cron 触发时只写 `last_run_at`；并发触顶时 `startTask` 抛错被 catch 仅打日志，已创建的 task 停在 `pending` 堆积，`next_run_at` 始终为空。

### 需求
1. **写 `next_run_at`**：引入 `cron-parser` 计算下一次触发时间，每次 fire 后更新；`addScheduleJob` 注册时也回填一次。
2. **启动失败兜底**：cron 回调里 `startTask` 失败（如并发触顶）时，把刚创建的 task 标记为 `failed` 并写 `error_message`，避免 pending 残留。
3. **PUT 更新后状态**：`updateSchedule` 已 `removeScheduleJob` + `addScheduleJob`（[config.mjs:132](server/routes/config.mjs:132)），确认热更后旧闭包不再触发（现状逻辑正确，加测试覆盖即可）。

### 验收
- 列表中每个启用的定时任务显示正确的「下次执行时间」。
- 人为占满 3 个并发槽后让 cron 触发 → 多出的 task 落为 failed 而非 pending。

### 涉及文件
- `server/services/scheduler.mjs`、`package.json`（加 `cron-parser` 依赖）、`web/src/views/Schedules.vue`（展示 next_run_at）

---

## P1-7 集成测试（17 端点解析 + 任务编排）

### 现状
无任何自动化测试。M6 验收无依据。已有现成素材：[../tikhub_search_validation](../tikhub_search_validation) 下 17 个真实 API 响应 JSON 样本。

### 需求
1. **解析器 fixture 测试**：对每个样本 JSON 跑对应 `shared/parsers.mjs` 的 parser → upsert（指向测试库或事务回滚），断言落库行数 > 0 且关键字段非空。
2. **任务编排冒烟**：mock `TikHubClient.request` 返回样本 JSON，跑一遍 `executeKeywordSearch` / `executeCompetitorMonitor` / `executeDeepCrawl`，断言 counters 正确、无未捕获异常。
3. **Schema 应用**：`apply-schema` 对空库执行成功且可重复执行（幂等）。
4. 选型：`node:test`（内置，零依赖）+ 一个临时/事务隔离的测试库。

### 验收
- `npm test` 全绿，覆盖 13 个 parser + 3 种任务编排 + schema 幂等。

### 涉及文件
- 新增 `test/` 目录、`package.json` 加 `test` 脚本

---

## 实施顺序与工期估算

| 顺序 | 项 | 依赖 | 估时 |
|---|---|---|---|
| 1 | P1-1 设置页接通 | 无 | 0.5 天 |
| 2 | P1-4 Dashboard 卡片 | 无 | 0.25 天 |
| 3 | P1-5 深度抓取传参 | 无 | 0.25 天 |
| 4 | P1-2 任务日志/统计 | 无 | 1 天 |
| 5 | P1-3 crawl/run·cancel | 无 | 0.5 天 |
| 6 | P1-6 调度器健壮性 | 无 | 0.5 天 |
| 7 | P1-7 集成测试 | 前 6 项完成后回归 | 1 天 |

合计约 **4 天**，完成后进入 M6 收尾交付。
