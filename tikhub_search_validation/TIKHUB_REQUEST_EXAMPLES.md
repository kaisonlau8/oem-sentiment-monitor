# TikHub 打样 JSON — 请求示例与复现手册

本文档对应目录 `samples/tikhub_search_validation/` 下的打样文件（`00_manifest.json` + `01`~`09` + `11`~`16`），说明**每个 JSON 是怎么请求出来的**，并提供可直接复制的 `curl` / `fetch` 示例。

---

## 1. 前置条件

| 项 | 说明 |
|----|------|
| Base URL | `https://api.tikhub.io` |
| 认证头 | `Authorization: Bearer <TIKHUB_TOKEN>` |
| 默认关键词 | `武汉 二手车 现车`（与 `00_manifest.json` 中 `keyword` 一致） |
| Token 来源（优先级） | ① 环境变量 `TIKHUB_API_TOKEN` ② `config/tikhub_token.local`（一行裸 token）③ `~/.cursor/mcp.json` 中 `tikhub-douyin` 或 `tikhub-xiaohongshu` |

PowerShell 临时注入 Token（不改文件）：

```powershell
$cfg = Get-Content "$env:USERPROFILE\.cursor\mcp.json" -Raw | ConvertFrom-Json
$env:TIKHUB_API_TOKEN = [string]$cfg.mcpServers.'tikhub-xiaohongshu'.headers.Authorization
```

Bash：

```bash
export TIKHUB_API_TOKEN="<你的 token>"
export BASE="https://api.tikhub.io"
export KEYWORD="武汉 二手车 现车"
```

---

## 2. 一键复现（推荐）

在仓库根目录 `Lead-hunter-ini/` 下执行：

```powershell
Set-Location "e:\Re-Lead-hunter-ini\Lead-hunter-ini"

# 抖音 01~08 + 更新 00_manifest
node scripts/tikhub_search_validation_once.mjs --keyword "武汉 二手车 现车"

# 抖音竞品账号监控模拟 -> 09
node scripts/tikhub_monitor_competitor_simulation.mjs

# 小红书 11~16
node scripts/tikhub_xhs_validation_once.mjs --keyword "武汉 二手车 现车"
```

产出目录：`samples/tikhub_search_validation/`

---

## 3. 请求依赖关系（谁先谁后）

```text
抖音主链路：
  01 视频搜索(POST) ──┬──> 04 评论(需 aweme_id)
                      ├──> 05 作者作品(需 sec_uid)
                      └──> 06 作者主页(需 sec_uid)
  02 视频搜索兜底(GET)
  03 直播搜索(POST，8 字段必填)
  07 话题搜索(POST)
  08 账号搜索(POST)

抖音竞品模拟 09：
  固定 sec_uid -> fetch_user_post_videos -> 取前 2 条 -> fetch_video_comments -> 规则筛线索

小红书主链路：
  11 笔记搜索(GET) ──┬──> 12 详情(需 note_id + xsec_token)
                     ├──> 13 评论(需 note_id)
                     ├──> 14 用户主页(需 user_id)
                     └──> 15 用户笔记列表(需 user_id)

小红书竞品模拟 16：
  15 用户作品 + 13 评论 + 规则筛线索（部分笔记可能用模拟评论补全）
```

种子 ID 见 `00_manifest.json`：

- `seed_aweme_id` / `seed_sec_uid`：来自 **01** 第一条 `business_data[].data.aweme_info`
- `xhs_seed_note_id` / `xhs_seed_user_id`：来自 **11** 第一条 `items[].note`

---

## 4. 抖音接口请求示例（01~08）

### 01 — `01_douyin_fetch_video_search_v2.json`

**POST** `/api/v1/douyin/search/fetch_video_search_v2`

```bash
curl -X POST "$BASE/api/v1/douyin/search/fetch_video_search_v2" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "keyword": "武汉 二手车 现车",
    "cursor": 0,
    "sort_type": "0",
    "publish_time": "1",
    "filter_duration": "0",
    "content_type": "1",
    "search_id": "",
    "backtrace": ""
  }'
```

| 参数 | 值 | 说明 |
|------|-----|------|
| `sort_type` | `"0"` | 综合排序 |
| `publish_time` | `"1"` | 最近一天 |
| `content_type` | `"1"` | 仅视频 |

---

### 02 — `02_douyin_web_fetch_video_search_result_v2.json`

**GET** `/api/v1/douyin/web/fetch_video_search_result_v2`

```bash
curl -G "$BASE/api/v1/douyin/web/fetch_video_search_result_v2" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "keyword=武汉 二手车 现车" \
  --data-urlencode "sort_type=_0" \
  --data-urlencode "publish_time=_1" \
  --data-urlencode "filter_duration=_0" \
  --data-urlencode "page=1"
```

---

### 03 — `03_douyin_search_fetch_live_search_v1.json`

**POST** `/api/v1/douyin/search/fetch_live_search_v1`

> 必须带齐下面 **8 个字段**，只传 `keyword` + `cursor` 会 400。该接口偶发上游 400，可重试。

```bash
curl -X POST "$BASE/api/v1/douyin/search/fetch_live_search_v1" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "keyword": "武汉 二手车 现车",
    "cursor": 0,
    "sort_type": "0",
    "publish_time": "0",
    "filter_duration": "0",
    "content_type": "0",
    "search_id": "",
    "backtrace": ""
  }'
```

已废弃勿用：

- `GET /api/v1/douyin/live/search_live_room` → 404
- `GET /api/v1/douyin/web/fetch_live_search_result` → 需登录 / deprecated

---

### 04 — `04_douyin_web_fetch_video_comments.json`

**GET** `/api/v1/douyin/web/fetch_video_comments`

`aweme_id` 使用 `00_manifest.json` 的 `seed_aweme_id`（示例：`7642303235184709497`）。

```bash
curl -G "$BASE/api/v1/douyin/web/fetch_video_comments" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "aweme_id=7642303235184709497" \
  --data-urlencode "cursor=0" \
  --data-urlencode "count=20"
```

---

### 05 — `05_douyin_web_fetch_user_post_videos.json`

**GET** `/api/v1/douyin/web/fetch_user_post_videos`

`sec_user_id` 使用 `seed_sec_uid`（示例：`MS4wLjABAAAA_sMJX1u13OpUT-zsfh_rOVNRxjsW4YVS90ZMIEelw1A`）。

```bash
curl -G "$BASE/api/v1/douyin/web/fetch_user_post_videos" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "sec_user_id=MS4wLjABAAAA_sMJX1u13OpUT-zsfh_rOVNRxjsW4YVS90ZMIEelw1A" \
  --data-urlencode "max_cursor=0" \
  --data-urlencode "count=20"
```

---

### 06 — `06_douyin_web_handler_user_profile.json`

**GET** `/api/v1/douyin/web/handler_user_profile`

```bash
curl -G "$BASE/api/v1/douyin/web/handler_user_profile" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "sec_user_id=MS4wLjABAAAA_sMJX1u13OpUT-zsfh_rOVNRxjsW4YVS90ZMIEelw1A"
```

---

### 07 — `07_douyin_search_fetch_challenge_search_v2.json`

**POST** `/api/v1/douyin/search/fetch_challenge_search_v2`

```bash
curl -X POST "$BASE/api/v1/douyin/search/fetch_challenge_search_v2" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "keyword": "武汉 二手车 现车",
    "cursor": 0,
    "sort_type": "0",
    "publish_time": "0",
    "filter_duration": "0",
    "content_type": "0",
    "search_id": "",
    "backtrace": ""
  }'
```

---

### 08 — `08_douyin_search_fetch_user_search_v2.json`

**POST** `/api/v1/douyin/search/fetch_user_search_v2`

```bash
curl -X POST "$BASE/api/v1/douyin/search/fetch_user_search_v2" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "keyword": "武汉 二手车 现车",
    "cursor": 0
  }'
```

---

## 5. 抖音竞品监控模拟（09）

**文件**：`09_competitor_monitoring_simulation.json`  
**脚本**：`node scripts/tikhub_monitor_competitor_simulation.mjs`  
**非单次 API**，而是编排：

1. `GET /api/v1/douyin/web/fetch_user_post_videos`（固定竞品 `sec_user_id`）
2. 取前 2 条 `aweme_id`
3. 每条 `GET /api/v1/douyin/web/fetch_video_comments`
4. 关键词规则筛潜客 → 写入 `leads_identified[]`

### 09 步骤 1：拉竞品作品

```bash
curl -G "$BASE/api/v1/douyin/web/fetch_user_post_videos" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  --data-urlencode "sec_user_id=MS4wLjABAAAA_nricY7oKaPnUOQ9c3fOh6J2pDuPwgnG3e9AdMaH9yE" \
  --data-urlencode "max_cursor=0" \
  --data-urlencode "count=5"
```

### 09 步骤 2：拉某条视频评论（对每条 aweme_id 重复）

```bash
curl -G "$BASE/api/v1/douyin/web/fetch_video_comments" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  --data-urlencode "aweme_id=<从步骤1取的aweme_id>" \
  --data-urlencode "cursor=0" \
  --data-urlencode "count=20"
```

---

## 6. 小红书接口请求示例（11~15）

### 11 — `11_xhs_app_v2_search_notes.json`

**GET** `/api/v1/xiaohongshu/app_v2/search_notes`

```bash
curl -G "$BASE/api/v1/xiaohongshu/app_v2/search_notes" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "keyword=武汉 二手车 现车" \
  --data-urlencode "page=1"
```

从返回 `body.data.data.items[0].note` 提取：

- `id` → `note_id`
- `xsec_token` → 详情接口必填
- `user.userid` → `user_id`

---

### 12 — `12_xhs_web_v3_fetch_note_detail.json`（推荐）

**GET** `/api/v1/xiaohongshu/web_v3/fetch_note_detail`

> 旧版 `web/get_note_info_v2` 仅 `note_id` 易 400；**必须同时传 `xsec_token`**（来自 11 的搜索结果）。

```bash
curl -G "$BASE/api/v1/xiaohongshu/web_v3/fetch_note_detail" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "note_id=6a081e12000000003502890f" \
  --data-urlencode "xsec_token=YBlZgINW1WP8Shy0qDWtJPVWHAM0BrLvgTUCDGEiDqwyY="
```

示例值来自最近一次 `00_manifest.json` 的 `xhs_seed_note_id`；每次搜索后请替换。

---

### 13 — `13_xhs_app_v2_get_note_comments.json`

**GET** `/api/v1/xiaohongshu/app_v2/get_note_comments`

```bash
curl -G "$BASE/api/v1/xiaohongshu/app_v2/get_note_comments" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "note_id=6a081e12000000003502890f" \
  --data-urlencode "cursor=" \
  --data-urlencode "index=0" \
  --data-urlencode "pageArea=UNFOLDED" \
  --data-urlencode "sort_strategy=latest_v2"
```

---

### 14 — `14_xhs_app_v2_get_user_info.json`

**GET** `/api/v1/xiaohongshu/app_v2/get_user_info`

```bash
curl -G "$BASE/api/v1/xiaohongshu/app_v2/get_user_info" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "user_id=600811cc0000000001003bce"
```

---

### 15 — `15_xhs_app_v2_get_user_posted_notes.json`

**GET** `/api/v1/xiaohongshu/app_v2/get_user_posted_notes`

```bash
curl -G "$BASE/api/v1/xiaohongshu/app_v2/get_user_posted_notes" \
  -H "Authorization: Bearer $TIKHUB_API_TOKEN" \
  -H "Accept: application/json" \
  --data-urlencode "user_id=600811cc0000000001003bce" \
  --data-urlencode "cursor="
```

---

## 7. 小红书竞品监控模拟（16）

**文件**：`16_xhs_competitor_monitoring_simulation.json`  
**脚本**：`node scripts/tikhub_xhs_validation_once.mjs`（脚本内聚合段）

编排：11 → 12/13/14/15 → 规则筛评论 → `leads_identified[]`。  
若 13 某笔记评论为空，脚本会用模拟评论演示字段结构（生产环境应只信真实 API 评论）。

**直播**：小红书在 TikHub OpenAPI 中无稳定直播搜索 REST 接口，按规则 **pass**。

---

## 8. Node.js `fetch` 示例（与脚本一致）

```javascript
const BASE = "https://api.tikhub.io";
const token = process.env.TIKHUB_API_TOKEN;

// POST 示例：01
await fetch(`${BASE}/api/v1/douyin/search/fetch_video_search_v2`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  body: JSON.stringify({
    keyword: "武汉 二手车 现车",
    cursor: 0,
    sort_type: "0",
    publish_time: "1",
    filter_duration: "0",
    content_type: "1",
    search_id: "",
    backtrace: "",
  }),
});

// GET 示例：04
const url = new URL(`${BASE}/api/v1/douyin/web/fetch_video_comments`);
url.searchParams.set("aweme_id", "7642303235184709497");
url.searchParams.set("cursor", "0");
url.searchParams.set("count", "20");
await fetch(url, {
  headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
});
```

---

## 9. 打样文件与脚本对照表

| 产出 JSON | 生成方式 | 脚本 / 说明 |
|-----------|----------|-------------|
| `00_manifest.json` | 索引 | `tikhub_search_validation_once.mjs` |
| `01`~`08` | 单次 TikHub 调用 | `tikhub_search_validation_once.mjs` |
| `09` | 多步编排 + 规则筛线索 | `tikhub_monitor_competitor_simulation.mjs` |
| `11`~`15` | 单次 TikHub 调用 | `tikhub_xhs_validation_once.mjs` |
| `16` | 多步编排 + 规则筛线索 | `tikhub_xhs_validation_once.mjs` |
| `12_xhs_web_get_note_info_v2.json` | 历史失败对照 | 勿用，请用 `12_xhs_web_v3_fetch_note_detail.json` |

---

## 10. 复现结果说明（2026-05-21 实测）

在同一 Token 下重跑三脚本：

- 大部分接口 **HTTP 200**，可稳定复现。
- `03` 直播搜索偶发 **HTTP 400**（上游波动），重试或换时段可能恢复。
- 每次搜索的首条 `seed_*` 会随平台实时结果变化，属正常现象；请求格式不变即可复现同类数据。

相关说明见同目录 [`README.md`](README.md)。
