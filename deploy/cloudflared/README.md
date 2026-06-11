# Cloudflare Tunnel — Mac Studio 生产入口

域名：**`controlpanel-leadshunter-mac-studio.41box.com`**（**已上线**）

---

## 鉴权：Cloudflare Access（已上线，取代临时 token）

公网入口由 **Cloudflare Access** 守护（邮箱 OTP，可扩展 passkey / 飞书 / Google，50 人内免费）。鉴权在 CF 边缘完成；源站再用 `server/access.mjs` 校验 CF 注入的 JWT 并审计写操作。

> ✅ **当前已配置（2026-06-02）**：应用 `LeadsHunter Control Panel`，团队域 `long-sky-131d.cloudflareaccess.com`，登录方式 **邮箱 OTP**，放行邮箱域 `@mail.41box.com` / `@41box.com`，Session 24h，邮箱登录已验证。完整落地记录与回滚/排查见 [鉴权方案与部署移交](../../docs/鉴权方案与部署移交.md)。下面是复现步骤。

### A. CF Zero Trust 控制台（一次性，无法用代码代替）

1. **Zero Trust → Access → Applications → Add → Self-hosted**
   - Application domain：`controlpanel-leadshunter-mac-studio.41box.com`（path 留空＝整站）。
2. **Identity / 登录方式**：邮箱 OTP（One-time PIN）已启用；可再加 Google / 飞书(OIDC) / Passkey。务必保留邮箱 OTP 作为换设备/丢密钥的兜底。
3. **Policy**：Allow，规则用团队成员邮箱域/邮箱白名单。Session 设 24h。
   - ⚠️ **切勿**建 `decision: bypass` + `everyone` 的策略——会放行整站，任何人免登录即可访问。
4. **健康检查放行**：如需外部监控 `/api/health`、`/agent-api/health`，用 **Service Auth**（Service Token）或改走内网探活；Access 不支持路径级 Bypass（应用级 bypass 会放行整站）。
5. 记下应用的 **Application Audience (AUD) Tag** 与团队域。

### B. 源站环境变量（`crawler-launcher/.env`）

```bash
CF_ACCESS_TEAM_DOMAIN=your-team.cloudflareaccess.com
CF_ACCESS_AUD=<上一步的 AUD Tag>
CF_ACCESS_ENFORCE=false   # 先仅审计；确认无误后可设 true 做源站二次强校验
```

改后 `docker compose up -d --build server` 生效。

### C. ⚠️ Agent 必须走内网（否则被 Access 挡死）

Agent 读写**源 API** 默认走公网 `LH_API_BASE`，会被 Access 拦。务必把 Agent 的 `LH_API_BASE` 指向内网：

- 容器内 agent-api：`LH_API_BASE=http://leadshunter-server:3000/api`
- 宿主 launchd 兜底（host 进程）：`LH_API_BASE=http://localhost:3000/api`

（机器对机器调用一律不经公网 Access；`/api/tasks/agent-callback` 已在源站放行。）

### 端口收敛（与 Access 配套，必做）

`web/server/postgres` 已只绑 `127.0.0.1`，edge nginx 经 **`crawler-launcher_default`** 网络按容器名（`leadshunter-web`/`agent-api`/`agent-web`）反代——公网唯一入口就是 Tunnel。
> Agent 栈 compose 的 `8000:8000` / `8787:80` 仍发布在 `0.0.0.0`，建议同样收敛到 `127.0.0.1`（在 LH_evaluation_agent 仓库改）。

| 组件 | 状态 |
|---|---|
| Tunnel `leadshunter-mac-studio` | ✅ 运行中（`~/.cloudflared/config-leadshunter-mac-studio.yml`） |
| Edge nginx `127.0.0.1:8080` | ✅ `leadshunter-edge-nginx` |
| DNS | ✅ 须绑定到 `leadshunter-mac-studio` tunnel（勿误绑 `store-audit`） |

## 架构

```text
Internet → cloudflared → 127.0.0.1:8080 (edge nginx，按 Host 分流)
                │
                ├─ controlpanel-leadshunter-mac-studio.41box.com
                │     → leadshunter-web:80 → /api/ → server:3000
                │     → Cloudflare Access（邮箱 OTP）✅
                │
                └─ link.example.com（短链域，示例）
                      → leadshunter-server:3000（/p/:code、飞书 OAuth）
                      → 不套 Access；飞书用户 OAuth 鉴权 ✅
```

与已有 `store-audit` 隧道**独立**：使用单独配置文件 `~/.cloudflared/config-leadshunter-mac-studio.yml`。

### 阅后即焚短链域（第二 hostname）

| 项 | 说明 |
|----|------|
| 用途 | 销售打开评论者主页短链；飞书登录 + 阅后即焚 |
| 示例域名 | `link.example.com`（仪表板可配置） |
| Tunnel | 与控制台**同一隧道**增加一条 `ingress` hostname（见 `config-leadshunter-mac-studio.yml.template`） |
| Access | **勿**对短链域创建拦截型 Access 应用 |
| Nginx | `deploy/nginx/leadshunter-shortlink.conf` → 反代 `leadshunter-server:3000` |
| 完整步骤 | [docs/短链域部署与Cloudflare配置.md](../../docs/短链域部署与Cloudflare配置.md) |

## 首次 setup

```bash
cloudflared tunnel login   # 若尚无 ~/.cloudflared/cert.pem
/Users/i/myCode/leadsHunter/deploy/cloudflared/setup-tunnel.sh
cloudflared tunnel --config ~/.cloudflared/config-leadshunter-mac-studio.yml run leadshunter-mac-studio
```

## 验收（当前应全部 200）

```bash
curl https://controlpanel-leadshunter-mac-studio.41box.com/api/health
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/health
curl -I https://controlpanel-leadshunter-mac-studio.41box.com/agent/
curl -I https://controlpanel-leadshunter-mac-studio.41box.com/agent/assets/index-BezA3eDd.js
```

## Agent Web 公网构建

已使用 `VITE_BASE=/agent/` 部署。重建：

```bash
/Users/i/myCode/LH_evaluation_agent/LH_dev/LH_evaluation_agent/scripts/rebuild-agent-web-public.sh
```

## 开机自启与守护（推荐）

`store-audit` 使用系统级 `/Library/LaunchDaemons/com.cloudflare.cloudflared.plist`（默认 `~/.cloudflared/config.yml`）。**leadshunter 隧道须单独守护**，勿改 store-audit 配置。

凭证 `0b4cdcbb-....json` 权限为 `400`，仅当前用户可读，故用 **用户级 LaunchAgent**（非 root LaunchDaemon）：

```bash
/Users/i/myCode/leadsHunter/deploy/cloudflared/install-launchagents.sh
```

安装项：

| LaunchAgent | 作用 |
|---|---|
| `com.cloudflare.cloudflared.leadshunter` | `cloudflared tunnel --config .../config-leadshunter-mac-studio.yml run`；`KeepAlive` 崩溃自动重启 |
| `com.leadshunter.edge-nginx` | 登录后 `docker compose up -d` edge nginx；每 5 分钟再检一次 |

日志：`~/Library/Logs/com.cloudflare.cloudflared.leadshunter.{out,err}.log`

手动检查：

```bash
launchctl print gui/$(id -u)/com.cloudflare.cloudflared.leadshunter
cloudflared tunnel list   # leadshunter-mac-studio 应有 CONNECTIONS
curl https://controlpanel-leadshunter-mac-studio.41box.com/api/health
```

### 1033 / 530 常见原因

公网 **1033** 而本机 `127.0.0.1:8080` 正常 → **`leadshunter-mac-studio` 隧道进程未跑**（仅 `store-audit` 在跑）。执行 `install-launchagents.sh` 或前台：

```bash
cloudflared tunnel --config ~/.cloudflared/config-leadshunter-mac-studio.yml run leadshunter-mac-studio
```
