# 阅后即焚短链 — 部署与 Cloudflare 配置

> 更新：2026-06-11  
> 关联代码：`crawler-launcher/server/routes/short-links.mjs`、`shared/short-link-auto.mjs`

---

## 一、双域名鉴权架构

系统使用**两个公网域名**，鉴权方式 deliberately 分离：

| 域名 | 用途 | 边缘鉴权 | 应用层鉴权 |
|------|------|----------|------------|
| `controlpanel-leadshunter-mac-studio.41box.com` | 内部运营控制台（Vue 仪表板） | **Cloudflare Access**（邮箱 OTP 等） | `server/access.mjs` 校验 CF JWT + 写操作审计 |
| `link.example.com`（可配置） | 销售打开的评论者主页短链 | **不启用 Access**（或单独 Public 应用） | **飞书用户 OAuth** + Session Cookie |

```text
销售打开短链
  → link.example.com/p/{code}
  → edge nginx (server_name 匹配 shortlink)
  → leadshunter-server:3000
  → 无 lh_sl_session → 跳转飞书 OAuth
  → 登录成功 → 阅后即焚校验 → 302 真实主页

运营打开控制台
  → controlpanel-...41box.com
  → Cloudflare Access 登录
  → leadshunter-web → /api/ → server（CF JWT 审计）
```

**切勿**对短链域套用与控制台相同的 Access 策略，否则销售须先过 CF 登录，与「仅飞书登录」的产品要求冲突。

---

## 二、仪表板配置（上线前）

路径：**系统设置 → 阅后即焚短链**

| 项 | 说明 |
|----|------|
| 短链域名 | 与公网 DNS / Tunnel hostname 一致，如 `link.example.com` |
| 协议 | 生产用 `https` |
| 飞书 App ID / Secret | 网页应用 OAuth；回调域须为本短链域 |
| OAuth 回调地址 | 默认 `https://{域名}/api/shortlink/oauth/feishu/callback` |
| 管理员邮箱 | 飞书账号邮箱；管理员打开短链**不限次数** |

评论短链在**评论入库时自动生成**（`shared/upserts.mjs` → `ensureShortLinkForComment`），无需在控制台手动点击生成。服务启动时还会对历史评论批量回填（`backfillMissingShortLinks`）。

---

## 三、Cloudflare Tunnel

### 3.1 增加 Public Hostname

在现有隧道 `leadshunter-mac-studio` 上增加第二条 ingress（与控制台共用 `127.0.0.1:8080`，由 edge nginx 按 `Host` 分流）：

编辑 `~/.cloudflared/config-leadshunter-mac-studio.yml`：

```yaml
ingress:
  - hostname: controlpanel-leadshunter-mac-studio.41box.com
    service: http://127.0.0.1:8080
  - hostname: link.example.com          # ← 换成实际短链域
    service: http://127.0.0.1:8080
  - service: http_status:404
```

或在 Zero Trust → Networks → Tunnels → `leadshunter-mac-studio` → Public Hostname 中添加。

仓库模板：[deploy/cloudflared/config-leadshunter-mac-studio.yml.template](../deploy/cloudflared/config-leadshunter-mac-studio.yml.template)

### 3.2 DNS

短链域 **CNAME** 到 `{tunnel-id}.cfargotunnel.com`（与控制台相同隧道 ID），勿误绑到其他 tunnel。

### 3.3 Cloudflare Access（关键）

| 域名 | Access 应用 |
|------|-------------|
| `controlpanel-leadshunter-mac-studio.41box.com` | ✅ 已有 `LeadsHunter Control Panel`，邮箱 OTP + 白名单 |
| `link.example.com` | ❌ **不要**创建会拦截的 Access 应用 |

若误建了 Access 应用，删除或改为仅 Service Auth 监控用路径；**不要**对短链域使用 `bypass everyone` 放行整站——应直接不挂 Access。

控制台 Access 配置详见 [鉴权方案与部署移交](鉴权方案与部署移交.md)、[deploy/cloudflared/README.md](../deploy/cloudflared/README.md)。

---

## 四、Edge Nginx

仓库已提供短链专用 server 块：[deploy/nginx/leadshunter-shortlink.conf](../deploy/nginx/leadshunter-shortlink.conf)

要点：

- `server_name` 改为实际短链域（与仪表板「短链域名」、Tunnel hostname 一致）
- **反代目标为 `leadshunter-server:3000`**，不是 `leadshunter-web`（`/p/:code` 在 Fastify 注册，不经 Vue SPA）

`deploy/nginx/docker-compose.yml` 已挂载 `shortlink.conf`。修改后：

```bash
cd /Users/i/myCode/leadsHunter/deploy/nginx
docker compose up -d
```

---

## 五、飞书开放平台

1. 创建或使用现有自建应用，开通 **网页应用** / 用户身份（OAuth）相关权限。
2. **重定向 URL** 添加（与仪表板一致）：
   ```
   https://link.example.com/api/shortlink/oauth/feishu/callback
   ```
3. 将应用加入企业可用范围；销售须用该飞书企业账号登录。

源站 `access.mjs` 已将以下路径列入 `OPEN_PATHS`（不经 CF JWT 校验）：

- `/api/shortlink/oauth/feishu/authorize`
- `/api/shortlink/oauth/feishu/callback`
- `/api/shortlink/oauth/feishu/logout`
- `/api/shortlink/me`

`/p/:code` 本身不以 `/api/` 开头，本来就不走 Access hook。

---

## 六、Server 环境变量（可选）

| 变量 | 说明 |
|------|------|
| `CF_ACCESS_*` | 仅影响控制台 `/api/`；短链 OAuth 路径已放行 |
| `SHORTLINK_COOKIE_SECURE=true` | 生产 HTTPS 下建议开启，Session Cookie 带 `Secure` |

短链域名、飞书凭证、管理员列表存 PostgreSQL `system_settings`（`key = 'shortlink'`），在仪表板维护。

---

## 七、验收清单

```bash
# 1. 短链域健康（应 200，且不应 302 到 CF Access 登录页）
curl -I https://link.example.com/api/health

# 2. 未登录访问短链应 302 到飞书授权（非 CF Access）
curl -I "https://link.example.com/p/xxxxxxxxxx"

# 3. 控制台仍受 Access 保护
curl -I https://controlpanel-leadshunter-mac-studio.41box.com/
# 期望 302 → long-sky-131d.cloudflareaccess.com

# 4. 控制台 API 仍审计
# 登录后创建任务，server 日志应有 [audit] user=...
```

---

## 八、阅后即焚规则（复习）

- 非管理员：每个飞书用户（`open_id`）对每条短链仅可**成功跳转 1 次**
- 管理员：`admin_emails` 命中则不限次数
- 查看记录表：`profile_short_link_views`（主键 `link_id + viewer_key`）

功能规格见 [crawler-launcher/REQUIREMENTS.md §14](../crawler-launcher/REQUIREMENTS.md#14-阅后即焚短链--详细规格)。
