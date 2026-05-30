# Cloudflare Tunnel — Mac Studio 生产入口

域名：**`controlpanel-leadshunter-mac-studio.41box.com`**（**已上线**）

| 组件 | 状态 |
|---|---|
| Tunnel `leadshunter-mac-studio` | ✅ 运行中（`~/.cloudflared/config-leadshunter-mac-studio.yml`） |
| Edge nginx `127.0.0.1:8080` | ✅ `leadshunter-edge-nginx` |
| DNS | ✅ 须绑定到 `leadshunter-mac-studio` tunnel（勿误绑 `store-audit`） |

## 架构

```text
Internet → cloudflared → 127.0.0.1:8080 (edge nginx) → 5180 / 8787 / 8000
                                              └─ leadsHunter web 内 /api/ → 3000
```

与已有 `store-audit` 隧道**独立**：使用单独配置文件 `~/.cloudflared/config-leadshunter-mac-studio.yml`。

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
