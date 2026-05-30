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

## 开机自启（可选）

勿覆盖 `store-audit` 的 `~/.cloudflared/config.yml`。可为 leadshunter 单独建 LaunchDaemon：

```text
/opt/homebrew/bin/cloudflared tunnel --config /Users/i/.cloudflared/config-leadshunter-mac-studio.yml run leadshunter-mac-studio
```
