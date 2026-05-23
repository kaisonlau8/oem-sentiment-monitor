# TikHub 抖音单次格式验证样本（6+2 拼图）

> 子项目之一，整体架构见 [线索猎手项目总览](../README.md)。

生成脚本：`node scripts/tikhub_search_validation_once.mjs --keyword "你的词"`

Token 解析顺序：环境变量 `TIKHUB_API_TOKEN` → `config/tikhub_token.local`（一行裸 token，勿提交 Git） → `~/.cursor/mcp.json` 与 Cursor 备份的 `mcpServers["tikhub-douyin"].headers.Authorization`。

## 文件清单

| 文件 | 方法 + 接口 | 关键字段（解析入口） | 说明 |
|------|--------------|------------------------|------|
| `00_manifest.json` | — | — | 索引：关键词、`seed_aweme_id`、`seed_sec_uid`、各文件 HTTP 状态 |
| `01_douyin_fetch_video_search_v2.json` | POST `/api/v1/douyin/search/fetch_video_search_v2` | `body.data.business_data[].data.aweme_info` | **视频主搜索**（标题、`text_extra` 话题、`statistics`、作者 `sec_uid`/`unique_id`） |
| `02_douyin_web_fetch_video_search_result_v2.json` | GET `/api/v1/douyin/web/fetch_video_search_result_v2` | `body.data.business_data[].aweme_info` | **视频搜索兜底**（Web 流，POST 失败时回退） |
| `03_douyin_search_fetch_live_search_v1.json` | POST `/api/v1/douyin/search/fetch_live_search_v1` | `body.data.data[].lives.{aweme_id, room_id_str, author}` | **直播搜索（最新可用路径）**：返回当前在播直播间 + 主播 `sec_uid` |
| `04_douyin_web_fetch_video_comments.json` | GET `/api/v1/douyin/web/fetch_video_comments` | `body.data.comments[]` | 用 `01` 的 `seed_aweme_id` 拉评论：`text`、`create_time`、`user.sec_uid`、`digg_count` |
| `05_douyin_web_fetch_user_post_videos.json` | GET `/api/v1/douyin/web/fetch_user_post_videos` | `body.data.aweme_list[]` | 用 `01` 的 `seed_sec_uid` 顺藤摸瓜，竞品/客户账号下的全部作品 |
| `06_douyin_web_handler_user_profile.json` | GET `/api/v1/douyin/web/handler_user_profile` | `body.data.user` | 同一 `sec_user_id` 的主页信息：粉丝数、`enterprise_verify_reason`、所属城市 |
| `07_douyin_search_fetch_challenge_search_v2.json` | POST `/api/v1/douyin/search/fetch_challenge_search_v2` | `body.data.business_data[]` | **话题（hashtag）搜索**：拿到话题 ID 后可继续抓话题作品 |
| `08_douyin_search_fetch_user_search_v2.json` | POST `/api/v1/douyin/search/fetch_user_search_v2` | `body.data.data.user_list[]` | **关键词→账号**：拉同城/同名“批发/二手车”账号，扩充竞品池 |
| `09_competitor_monitoring_simulation.json` | — | `leads_identified[]` | **竞品监控 Pipeline 模拟器产物**：融合了获取新作品、插眼反查评论、线索提炼的端到端完整业务 JSON |


| `11_xhs_app_v2_search_notes.json` | GET `/api/v1/xiaohongshu/app_v2/search_notes` | `body.data[]` | **小红书笔记主搜索**（获取封面、标题、热度、作者 `user_id`） |
| `12_xhs_web_v3_fetch_note_detail.json` | GET `/api/v1/xiaohongshu/web_v3/fetch_note_detail` | `body.data` | **笔记深度详情**（获取正文摘要、高清多图链接） |
| `13_xhs_app_v2_get_note_comments.json` | GET `/api/v1/xiaohongshu/app_v2/get_note_comments` | `body.data.comments[]` | **笔记评论抓取**（拉取评论脱敏正文、评论人、时间戳） |
| `14_xhs_app_v2_get_user_info.json` | GET `/api/v1/xiaohongshu/app_v2/get_user_info` | `body.data` | **博主/车商主页详情**（获取认证名称、性别、粉丝数、城市、简介） |
| `15_xhs_app_v2_get_user_posted_notes.json` | GET `/api/v1/xiaohongshu/app_v2/get_user_posted_notes` | `body.data` | **作者历史作品流**（用于顺藤摸瓜轮询竞品主页） |
| `16_xhs_competitor_monitoring_simulation.json` | — | `leads_identified[]` | **小红书竞品轮询 Pipeline 模拟产物**（获取笔记列表、分析意向评论、输出线索） |

## 直播搜索（03）路径变更说明

旧 PRD 引用的 `GET /api/v1/douyin/live/search_live_room` 已 404，`GET /api/v1/douyin/web/fetch_live_search_result` 也被 TikHub 标记 `deprecated`，返回 `请先登录，再继续搜索吧`。

当前**唯一可用**的直播搜索是：

- `POST /api/v1/douyin/search/fetch_live_search_v1`
- 请求体必须**显式带齐 8 个字段**（缺一个就 400）：
  ```json
  {
    "keyword": "<词>",
    "cursor": 0,
    "sort_type": "0",
    "publish_time": "0",
    "filter_duration": "0",
    "content_type": "0",
    "search_id": "",
    "backtrace": ""
  }
  ```
- 返回结构：`body.data.data[].lives.{aweme_id, room_id_str, author.{nickname, sec_uid, uid, room_id, enterprise_verify_reason}}`，可直接对接 `accounts/posts` 数据库。

## 后续抓直播间弹幕的链路（已就绪、未跑）

1. 03 拿到 `room_id_str` →
2. GET `/api/v1/douyin/web/fetch_live_im_fetch?room_id={room_id}&user_unique_id={随机生成 7xxx 串}` → 拿到 IM 凭据
3. （受限）真正的弹幕流需要走 WSS 长连接，TikHub 目前不提供静态 REST 列表；如需历史弹幕，建议改用浏览器 Skill 端的直播观测。
