# Cloudflare Tunnel — Mac Studio 生产入口

域名：**`controlpanel-leadshunter-mac-studio.41box.com`**

## 架构

```text
Internet → cloudflared → 127.0.0.1:8080 (edge nginx) → 5180 / 8787 / 8000
                                              └─ leadsHunter web 内 /api/ → 3000
```

与已有 `store-audit` 隧道**独立**：使用单独配置文件 `~/.cloudflared/config-leadshunter-mac-studio.yml`。

## 一次性 setup

```bash
# 1. 登录 Cloudflare（浏览器选 41box.com  zone）
cloudflared tunnel login

# 2. 创建 tunnel + DNS + 起 edge nginx
/Users/i/myCode/leadsHunter/deploy/cloudflared/setup-tunnel.sh

# 3. 前台跑 tunnel（看日志）
cloudflared tunnel --config ~/.cloudflared/config-leadshunter-mac-studio.yml run leadshunter-mac-studio
```

## 验收

```bash
curl https://controlpanel-leadshunter-mac-studio.41box.com/api/health
curl https://controlpanel-leadshunter-mac-studio.41box.com/agent-api/health
curl -I https://controlpanel-leadshunter-mac-studio.41box.com/agent/
```

## Agent Web 子路径

公网 `/agent/` 需 agent-web 以 `VITE_BASE=/agent/` 构建（见接入方案 §5 Step5）。本机 dev 仍可用 `VITE_BASE=/` + `:8787`。

## 开机自启（可选）

勿覆盖 `store-audit` 的 `~/.cloudflared/config.yml`。可为 leadshunter 单独建 LaunchDaemon，ProgramArguments 含：

```text
/opt/homebrew/bin/cloudflared tunnel --config /Users/i/.cloudflared/config-leadshunter-mac-studio.yml run leadshunter-mac-studio
```
