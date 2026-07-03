# OEM 舆情监控系统部署文档

> 最后更新: 2026-07-03  
> 适用环境: Mac Studio 本地部署

## 1. 系统概览

OEM 舆情监控系统（东风天眼·舆情雷达）部署在 Mac Studio 本机，通过 Cloudflare Tunnel 对外提供服务。
与同机部署的 LeadsHunter 系统**完全隔离**，互不影响。

### 公网入口

| 域名 | 指向 | 用途 |
|------|------|------|
| `https://dfm-skyeye.41box.com` | skyeye-web (localhost:5181) | OEM 控制台 + API |

### 代码仓库

| 仓库 | 路径 | 用途 |
|------|------|------|
| [oem-sentiment-monitor](https://github.com/kaisonlau8/oem-sentiment-monitor) | `/Users/i/myCode/oem-sentiment-monitor` | 主项目（crawler-launcher） |
| [oem-sentiment-monitor-agent](https://github.com/kaisonlau8/oem-sentiment-monitor-agent) | `/Users/i/myCode/oem-sentiment-monitor-agent` | 评分 Agent（LH_evaluation_agent） |

## 2. 端口规划表

LeadsHunter 与 OEM 两套系统共用 Mac Studio，端口分配如下，互不冲突：

| 服务 | LeadsHunter | OEM (skyeye) | 说明 |
|------|-------------|--------------|------|
| postgres | 55432 | **55433** | 宿主映射，容器内均 5432 |
| server | 3000 | **3002** | 3001 被 m-hero-store-timeout-audit 占用 |
| web | 5180 | **5181** | Cloudflare Tunnel 直连 5181 |
| agent-api | 8000 | **8001** | 评分 agent API |
| agent-web | 8787 | **8788** | agent 仪表板 |
| edge-nginx | 8080 | — | 仅 LeadsHunter 有 |

## 3. Docker 隔离方案

### 3.1 compose project 隔离

| 系统 | compose project | 启动命令 | volume 前缀 |
|------|----------------|----------|-------------|
| LeadsHunter | `crawler-launcher` | `docker compose up -d` | `crawler-launcher_` |
| OEM 主项目 | `skyeye` | `docker compose -p skyeye up -d` | `skyeye_` |
| OEM Agent | `skyeye-agent` | `docker compose -p skyeye-agent up -d` | `skyeye-agent_` |

> **关键**：OEM 目录下禁止直接 `docker compose up` 不带 `-p skyeye`，否则 project 名与 LeadsHunter 冲突，容器互相覆盖。

### 3.2 Docker 网络

| 网络 | 所属 | 容器 |
|------|------|------|
| `crawler-launcher_default` | LeadsHunter | leadshunter-postgres, leadshunter-server, leadshunter-web, leadshunter-agent-* |
| `skyeye_default` | OEM | skyeye-postgres, skyeye-server, skyeye-web, skyeye-agent-* |

### 3.3 Volume 隔离

| 用途 | LeadsHunter | OEM |
|------|-------------|-----|
| 主库 | `crawler-launcher_leadshunter_pg_data` | `skyeye_skyeye_pg_data` |
| Agent 库 | `crawler-launcher_lh_agent_pgdata` | `skyeye-agent_lh_agent_pgdata` |

### 3.4 镜像 tag 隔离

| 服务 | LeadsHunter | OEM |
|------|-------------|-----|
| server | `crawler-launcher-server:latest` | `skyeye-server:latest` |
| web | `leadshunter-web:latest` | `skyeye-web:latest` |
| agent-api | `crawler-launcher-agent-api:latest` | `lh-evaluation-agent:local` |
| agent-web | `crawler-launcher-agent-web:latest` | `lh-evaluation-agent-web:public` |

### 3.5 docker-compose.override.yml

OEM 的 `crawler-launcher/docker-compose.override.yml` 实现本地隔离配置：

- 所有 `ports` 使用 `!override` 标签强制覆盖基础 `docker-compose.yml`，避免 compose list 合并导致端口冲突
- 容器名统一 `skyeye-` 前缀
- 网络使用 `skyeye_default`（name 固定，不受 project 前缀影响）
- Agent 回调地址指向 `skyeye-server:3000`

## 4. 容器清单

### OEM 主项目 (project: skyeye)

| 容器 | 镜像 | 端口 | 说明 |
|------|------|------|------|
| skyeye-postgres | postgres:16-alpine | 55433→5432 | 主数据库 |
| skyeye-server | skyeye-server:latest | 3002→3000 | Fastify API |
| skyeye-web | skyeye-web:latest | 5181→80 | Vue 前端 + nginx 反代 |

### OEM Agent (project: skyeye-agent)

| 容器 | 镜像 | 端口 | 说明 |
|------|------|------|------|
| skyeye-agent-db | postgres:16-alpine | 5432 (内部) | Agent 数据库 |
| skyeye-agent-api | lh-evaluation-agent:local | 8001→8000 | 评分 agent API |
| skyeye-agent-web | lh-evaluation-agent-web:public | 8788→80 | Agent 仪表板 |

## 5. Cloudflare Tunnel 部署

### 5.1 Tunnel 信息

| 项 | 值 |
|----|-----|
| Tunnel ID | `dd68b748-b2c1-4bb1-a801-35b8a7ef8c8e` |
| 域名 | `dfm-skyeye.41box.com` |
| 后端 | `http://127.0.0.1:5181` (skyeye-web) |
| 协议 | QUIC |

### 5.2 配置文件

**配置文件**: `/Users/i/.cloudflared/config-dfm-skyeye.yml`

```yaml
tunnel: dd68b748-b2c1-4bb1-a801-35b8a7ef8c8e
credentials-file: /Users/i/.cloudflared/dd68b748-b2c1-4bb1-a801-35b8a7ef8c8e.json

ingress:
  - hostname: dfm-skyeye.41box.com
    service: http://127.0.0.1:5181
  - service: http_status:404
```

**凭证文件**: `/Users/i/.cloudflared/dd68b748-b2c1-4bb1-a801-35b8a7ef8c8e.json`（不提交 Git）

### 5.3 launchd 自启动

**plist 路径**: `~/Library/LaunchAgents/com.cloudflare.cloudflared.dfm-skyeye.plist`

| 项 | 值 |
|----|-----|
| Label | `com.cloudflare.cloudflared.dfm-skyeye` |
| RunAtLoad | `true`（开机自启） |
| KeepAlive | 异常退出时自动重启 |
| 日志 | `~/Library/Logs/com.cloudflare.cloudflared.dfm-skyeye.{out,err}.log` |

**管理命令**:

```bash
# 加载（开机自启）
launchctl load ~/Library/LaunchAgents/com.cloudflare.cloudflared.dfm-skyeye.plist

# 卸载
launchctl unload ~/Library/LaunchAgents/com.cloudflare.cloudflared.dfm-skyeye.plist

# 查看状态
launchctl list | grep dfm-skyeye

# 查看日志
tail -f ~/Library/Logs/com.cloudflare.cloudflared.dfm-skyeye.err.log
```

### 5.4 请求链路

```
用户浏览器
  → dfm-skyeye.41box.com (Cloudflare 边缘节点)
  → Cloudflare Tunnel (QUIC, tunnel dd68b748)
  → Mac Studio localhost:5181 (skyeye-web nginx)
      → /api/* → skyeye-server:3000 (Fastify API)
      → /      → Vue SPA 静态文件
```

## 6. 环境变量

OEM 的 `crawler-launcher/.env` 关键配置（不提交 Git）：

| 变量 | 值 | 说明 |
|------|-----|------|
| `PRODUCT_MODE` | `sentiment` | 舆情模式 |
| `AUTH_BOOTSTRAP_USERNAME` | `admin` | 初始管理员 |
| `AUTH_BOOTSTRAP_PASSWORD` | `admin123` | 初始密码（部署后应修改） |
| `WEBAUTHN_RP_ID` | `dfm-skyeye.41box.com` | WebAuthn 域名 |
| `WEBAUTHN_ORIGINS` | `https://dfm-skyeye.41box.com` | WebAuthn 来源 |
| `ALLOWED_ORIGINS` | `https://dfm-skyeye.41box.com` | CORS 白名单 |
| `AGENT_TRIGGER_URL` | `http://skyeye-agent-api:8000/runs/trigger` | Agent 触发地址 |
| `AGENT_API_URL` | `http://skyeye-agent-api:8000` | Agent API 地址 |
| `TIKHUB_RPM` | `90` | TikHub 速率限制 |

## 7. 部署/重建流程

### 7.1 完整重建（删库重来）

```bash
# 1. 清理旧容器和 volume
docker rm -f skyeye-web skyeye-server skyeye-postgres \
  skyeye-agent-api skyeye-agent-db skyeye-agent-web
docker volume rm skyeye_skyeye_pg_data skyeye-agent_lh_agent_pgdata
docker network rm skyeye_default

# 2. 重建主项目
cd /Users/i/myCode/oem-sentiment-monitor/crawler-launcher
docker compose -p skyeye up -d --build postgres server web

# 3. 构建 Agent 前端（首次或前端有变更时）
cd /Users/i/myCode/oem-sentiment-monitor-agent/LH_dev/LH_evaluation_agent/dashboard/web
npm install && npm run build

# 4. 重建 Agent
cd /Users/i/myCode/oem-sentiment-monitor-agent/LH_dev/LH_evaluation_agent
docker compose -p skyeye-agent up -d --build
```

### 7.2 仅更新代码（保留数据）

```bash
# 主项目
cd /Users/i/myCode/oem-sentiment-monitor/crawler-launcher
git pull
docker compose -p skyeye up -d --build server web

# Agent（如有变更）
cd /Users/i/myCode/oem-sentiment-monitor-agent
git pull
cd LH_dev/LH_evaluation_agent
# 如前端有变更，先构建
cd dashboard/web && npm run build && cd ..
docker compose -p skyeye-agent up -d --build agent-api agent-web
```

## 8. 验证命令

```bash
# API 健康
curl -s https://dfm-skyeye.41box.com/api/health

# Agent 健康
curl -s http://127.0.0.1:8001/health

# 登录测试
curl -s -X POST https://dfm-skyeye.41box.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}'

# 页面标题（应为"东风天眼 · 舆情雷达"）
curl -s https://dfm-skyeye.41box.com/ | grep -i title

# 容器状态
docker ps --filter "name=skyeye" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

## 9. 注意事项

- **禁止不带 `-p skyeye` 在 OEM 目录执行 docker compose**：会与 LeadsHunter 共享 project 名，导致容器互相覆盖
- **.env 敏感配置不提交 Git**（已在 .gitignore 中）
- **Tunnel 凭证文件不提交 Git**，仅存于本机 `~/.cloudflared/`
- **数据库无自动备份**：需手动执行 `docker exec skyeye-postgres pg_dump -U leadshunter leadshunter > backup.sql`
- **端口变更需同步更新**：`docker-compose.override.yml`、Cloudflare Tunnel 配置、本文档端口规划表
