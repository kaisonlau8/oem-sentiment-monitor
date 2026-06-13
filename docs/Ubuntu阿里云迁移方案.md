# leadsHunter + Agent — Ubuntu 阿里云迁移方案

> 更新：2026-06-12  
> **迁移状态：✅ 已完成（2026-06-12 切流）**  
> 目标环境：**Ubuntu 24.04** · 公网 IP **`47.238.158.51`**  
> 控制台域名：**`aliyun-control-pannel-leadshunter.lancloudtech.com`**  
> 短链域名：**`a-link.lancloudtech.com`**  
> 入口形态：**Cloudflare DNS A 记录（橙云代理）** → 源站 Nginx → Docker  
> 关联代码：`crawler-launcher/docker-compose.yml`、`deploy/nginx/`、Agent 仓库 `docker-compose.yml`

### 迁移完成摘要

| 项 | 状态 |
|----|------|
| leadsHunter Docker 栈（postgres / server / web） | ✅ |
| edge nginx `:8080` + 宿主 Nginx `:443`（CF Origin 证书） | ✅ |
| LH_evaluation_agent 栈 + `systemd` 2h timer | ✅ |
| 健康检查 `/api/health`、`/agent-api/health` | ✅ |
| 本机 → 阿里云 `pg_dump` / `pg_restore` 数据同步 | ✅（评论 ~9k、线索 ~8.6k） |
| Passkey 登录 counter 更新修复（`fddeeb4`） | ✅ |
| 评论来源组 `comment_crawl_sources` + 飞书 `group_id` | ✅ |
| 飞书评论总表导出（`FEISHU_COMMENTS_SYNC_PRIMARY`） | ✅ |
| 短链域验收（域名勿带尾部 `/`，见 §7.1） | ✅ |

SSH 别名示例：`ubuntu-leadshunter-aliyun` → `root@47.238.158.51`；代码路径 `/opt/leadsHunter`、`/opt/LH_evaluation_agent`。

---

## 一、目标架构

```text
用户浏览器 / 销售短链
        │
        ▼
Cloudflare（DNS 代理已开启，橙云）
  ├─ aliyun-control-pannel-leadshunter.lancloudtech.com  → A → 47.238.158.51
  └─ a-link.lancloudtech.com                            → A → 47.238.158.51
        │
        ▼
Ubuntu 24.04  host nginx :443（CF Origin 证书 + 真实 IP）
        │
        ▼
127.0.0.1:8080  edge-nginx（Docker，按 Host 分流）
        │
        ├─ 控制台域 → leadshunter-web + /agent + /agent-api
        └─ 短链域   → leadshunter-server:3000（/p/:code、/login）
        │
crawler-launcher_default（Docker 网络）
  leadshunter-postgres / leadshunter-server / leadshunter-web
  agent-db / agent-api / agent-web / agent-worker（按需 run）
```

与 Mac Studio 差异：

| 项 | Mac Studio（旧） | 阿里云 Ubuntu（新） |
|----|------------------|-------------------|
| 公网入口 | Cloudflare Tunnel + cloudflared | **A 记录 + CF Proxy + 源站 Nginx** |
| edge nginx | `127.0.0.1:8080` | 同左；由 host nginx 反代 |
| Agent 定时 | macOS launchd 每 2h | **systemd timer** 每 2h |
| Agent 调 API | `http://leadshunter-server:3000/api` | **不变（Docker 内网）** |

---

## 二、Cloudflare DNS 与 SSL

### 2.1 DNS 记录

在 Cloudflare 为域名 `lancloudtech.com`（或对应 Zone）添加：

| 类型 | 名称 | 内容 | 代理状态 |
|------|------|------|----------|
| A | `aliyun-control-pannel-leadshunter` | `47.238.158.51` | **已代理（橙云）** |
| A | `a-link` | `47.238.158.51` | **已代理（橙云）** |

迁移前将 TTL 调至 **300 秒**。切流后删除 Mac Studio **Tunnel** 对应 DNS/CNAME，避免与 A 记录冲突。

### 2.2 SSL

1. SSL/TLS 加密模式：**完全（严格）**
2. Origin Server → 创建 **Origin Certificate**（可含两个主机名或通配）
3. 证书保存到服务器：
   - `/etc/ssl/cloudflare/origin.pem`
   - `/etc/ssl/cloudflare/origin-key.pem`（权限 `600`）

### 2.3 Access 策略

- **控制台域**：可选 CF Access；当前以应用层 `admin` 登录为主，`CF_ACCESS_*` 可留空
- **短链域 `a-link`**：**切勿**挂拦截型 Access（见 [鉴权方案 §零-A](鉴权方案与部署移交.md#零-a当前鉴权架构2026-06-11)）

---

## 三、服务器初始化（47.238.158.51）

```bash
ssh ubuntu@47.238.158.51   # 按实际用户名

sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io docker-compose-v2 git ufw curl

sudo usermod -aG docker $USER
# 退出 SSH 重新登录

sudo timedatectl set-timezone Asia/Shanghai

sudo ufw default deny incoming
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

建议规格：2 核 CPU、4 GB+ 内存、50 GB+ SSD。

### 目录

```bash
sudo mkdir -p /opt/leadsHunter /opt/LH_evaluation_agent
sudo chown $USER:$USER /opt/leadsHunter /opt/LH_evaluation_agent
```

---

## 四、部署 leadsHunter

### 4.1 拉代码

```bash
cd /opt/leadsHunter
git clone https://github.com/kaisonlau8/leadsHunter.git .
cd crawler-launcher
```

### 4.2 环境变量 `crawler-launcher/.env`

从 Mac Studio **安全拷贝**现有 `.env`，并至少确认/修改：

```bash
# 生产 HTTPS
AUTH_COOKIE_SECURE=true

# Passkey（域名变更后用户需重新注册 Passkey）
# ⚠️ RP_ID 必须是控制台域与短链域的公共父域，否则短链域无法用 Passkey 登录。
#    控制台 aliyun-control-pannel-leadshunter.lancloudtech.com 与短链 a-link.lancloudtech.com
#    的公共父域是 lancloudtech.com，故 RP_ID 取 lancloudtech.com。
WEBAUTHN_RP_ID=lancloudtech.com
WEBAUTHN_ORIGINS=https://aliyun-control-pannel-leadshunter.lancloudtech.com,https://a-link.lancloudtech.com
WEBAUTHN_RP_NAME=LeadsHunter

# 不再使用 Tunnel；应用鉴权为主
CF_ACCESS_TEAM_DOMAIN=
CF_ACCESS_AUD=
CF_ACCESS_ENFORCE=false

# Agent webhook（Docker 内网，不变）
AGENT_TRIGGER_ENABLED=true
AGENT_TRIGGER_URL=http://agent-api:8000/runs/trigger
AGENT_TRIGGER_SECRET=<与 Agent 对齐>
AGENT_API_URL=http://agent-api:8000
```

`AUTH_SECRET` 若从旧机拷贝，用户切域后仍需重新登录；Passkey 需按新 `WEBAUTHN_RP_ID` 重新注册。

### 4.3 启动栈与数据库

> **建表是自动的**：`server` 容器启动时会执行幂等 `applySchema()`（`server/index.mjs`），
> **无需**在宿主机跑 `npm run apply-schema`（全新服务器也没有 Node/npm 环境）。

#### 情况 A：全新部署（不迁移历史数据）

```bash
cd /opt/leadsHunter/crawler-launcher
docker compose up -d --build        # postgres 自动建库；server 启动自动建表
docker compose logs -f server       # 看到监听日志即成功
```

首个管理员由 `.env` 的 `AUTH_BOOTSTRAP_USERNAME` / `AUTH_BOOTSTRAP_PASSWORD` 在空库时自动创建，登录后请立即在「系统设置 → 账号与 Passkey」改密码。

#### 情况 B：迁移历史数据

**维护窗口**内在 Mac Studio 导出（含 `app_users` / `webauthn_credentials` 等全部表）：

```bash
docker exec leadshunter-postgres pg_dump -U leadshunter -Fc leadshunter > leadshunter.dump
```

在阿里云先只起空库恢复，再起 server（自动补齐新列，如 `app_users.notes`）：

```bash
cd /opt/leadsHunter/crawler-launcher
docker compose up -d postgres        # 仅起库，等待 healthy
docker compose exec -T postgres pg_restore -U leadshunter -d leadshunter --clean --if-exists < leadshunter.dump
docker compose up -d --build server web   # server 启动时幂等 applySchema，补齐缺列
```

> Passkey 迁移说明：`webauthn_credentials` 随 dump 一起迁移，但**只有 `WEBAUTHN_RP_ID` 与注册时一致**才可继续使用。若旧机 RP_ID 是 Mac 旧域名，迁移到新域后这些 Passkey 失效，需让用户在新域重新注册（密码登录不受影响）。

### 4.4 edge nginx（Docker 内分流）

仓库已提供阿里云专用配置（`server_name` 已写好）：

- `deploy/nginx/leadshunter-aliyun-control.conf` — 控制台 + Agent
- `deploy/nginx/leadshunter-aliyun-shortlink.conf` — 短链

部署：

```bash
cd /opt/leadsHunter/deploy/nginx

# docker-compose 挂载阿里云配置（见该目录 docker-compose.aliyun.yml）
docker compose -f docker-compose.aliyun.yml up -d
```

edge nginx 仍监听 **`127.0.0.1:8080`**，不直接对公网暴露业务端口。

### 4.5 host nginx（TLS 终结）

安装并启用（示例见 `deploy/nginx/leadshunter-aliyun-host.conf.example`）：

```bash
sudo apt install -y nginx
sudo mkdir -p /etc/ssl/cloudflare
# 上传 origin.pem / origin-key.pem

sudo cp /opt/leadsHunter/deploy/nginx/leadshunter-aliyun-host.conf.example \
        /etc/nginx/sites-available/leadshunter-aliyun.conf
sudo ln -sf /etc/nginx/sites-available/leadshunter-aliyun.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 4.6 仪表板短链域名

登录控制台 → **系统设置 → 阅后即焚短链**：

| 项 | 值 |
|----|-----|
| 域名 | `a-link.lancloudtech.com` |
| 协议 | `https` |

---

## 五、部署 LH_evaluation_agent

### 5.1 代码与配置

```bash
cd /opt/LH_evaluation_agent
# git clone Agent 仓库到此处

cp agent/.env.example agent/.env.local
```

> ⚠️ 下文命令假设 Agent 仓库根目录直接含 `docker-compose.yml`、`agent/`、`scripts/`。
> 若实际 clone 后是嵌套结构（如 Mac 上的 `LH_evaluation_agent/LH_dev/LH_evaluation_agent`），
> 请 `cd` 到真正含 `docker-compose.yml` 的目录，并据此调整 systemd 的 `WorkingDirectory`。
> 若服务器使用 `agent/.env.db.local` 单独给 `agent-db` 注入 PG 变量，按 Agent 仓库说明一并准备。

`agent/.env.local` 关键项（与 Mac 并置相同）：

```dotenv
LH_API_BASE=http://leadshunter-server:3000/api

DEEPSEEK_API_KEY=<从旧机安全拷贝>
LH_LLM_PROVIDER=deepseek
LH_LLM_MODEL=deepseek-v4-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com

LH_PROMPT_VERSION=v3-llm-20260527
LH_INCREMENTAL_FETCH=true

POSTGRES_PASSWORD=<强口令>
LH_LOCAL_DATABASE_URL=postgresql://lh_agent:<密码>@agent-db:5432/lh_agent
```

`docker-compose.yml` 网络段：

```yaml
networks:
  default:
    name: crawler-launcher_default
    external: true
```

### 5.2 启动顺序

```bash
cd /opt/leadsHunter/crawler-launcher && docker compose up -d

cd /opt/LH_evaluation_agent
./scripts/rebuild-agent-web-public.sh   # VITE_BASE=/agent/
docker compose build agent-worker agent-api agent-web
docker compose up -d agent-db agent-api agent-web
```

Agent 库可选迁移：`pg_dump` / `pg_restore`；也可空库重建（仅丢失 Agent 侧 run 历史，leadsHunter 事实库不受影响）。

### 5.3 systemd 定时评分（替代 launchd）

`/etc/systemd/system/lh-agent-run-once.service`：

```ini
[Unit]
Description=LH Agent run-once scoring
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=ubuntu
WorkingDirectory=/opt/LH_evaluation_agent
ExecStart=/usr/bin/docker compose run --rm agent-worker run-once --write-annotations --write-leads
```

`/etc/systemd/system/lh-agent-run-once.timer`：

```ini
[Unit]
Description=Run LH Agent every 2 hours

[Timer]
OnBootSec=5min
OnUnitActiveSec=2h
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now lh-agent-run-once.timer
systemctl list-timers | grep lh-agent
```

---

## 六、切流步骤

| 阶段 | 动作 |
|------|------|
| T-3d | 阿里云全栈部署；`/etc/hosts` 指向 47.238.158.51 做预验收 |
| T-1d | DB 恢复演练；确认 Passkey / 登录 / 短链 / Agent webhook |
| T0 | Mac 停 launchd + 最终 `pg_dump` → 阿里云恢复 → `docker compose up` |
| T0+5min | CF：A 记录生效；停用 Mac Tunnel DNS |
| T0+30min | 执行下方验收清单 |
| T+24h | Mac 栈下线 |

---

## 七、验收清单

```bash
# 健康检查
curl -s https://aliyun-control-pannel-leadshunter.lancloudtech.com/api/health
curl -s https://aliyun-control-pannel-leadshunter.lancloudtech.com/agent-api/health
curl -sI https://aliyun-control-pannel-leadshunter.lancloudtech.com/agent/

# 控制台登录（admin 账号/Passkey）
# 浏览器打开 https://aliyun-control-pannel-leadshunter.lancloudtech.com/

# 短链（未登录应跳转登录）
curl -sI "https://a-link.lancloudtech.com/p/<测试code>" | head -5

# 本机 edge（排障）
curl -s http://127.0.0.1:8080/api/health -H "Host: aliyun-control-pannel-leadshunter.lancloudtech.com"

# Agent 定时
systemctl status lh-agent-run-once.timer

# 爬虫完成后 webhook：控制台新建任务 → 完成后查 agent-api 日志 / server 日志
```

### 7.1 短链域常见问题

| 现象 | 原因 | 处理 |
|------|------|------|
| 打开短链 **404 Not Found** | 系统设置中域名带尾部 `/`，生成 `https://a-link...com//p/xxx`（双斜杠） | 控制台 **系统设置 → 阅后即焚短链** 保存为 `a-link.lancloudtech.com`（无 `/`）；重新复制短链。服务端已自动规范化（commit 含 `normalizeShortlinkDomain`） |
| 未登录打开 `/p/{code}` 应 **302** 到 `/login?context=shortlink` | 正常行为 | 销售账号登录后跳转真实主页；每用户每链仅 1 次 |
| Passkey 在新域不可用 | `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS` 未含新域 | `.env` 设 `WEBAUTHN_RP_ID=lancloudtech.com`，`WEBAUTHN_ORIGINS` 含两个 HTTPS 控制台与短链 URL |

```bash
# 正确短链应 302（未登录）而非 404
curl -sI "https://a-link.lancloudtech.com/p/<code>" | grep -E 'HTTP|location'

# 检查库中短链配置（domain 不应含尾部斜杠）
docker exec leadshunter-postgres psql -U leadshunter -d leadshunter \
  -c "select value from system_settings where key='shortlink';"
```

### 7.2 本机与阿里云数据同步（运维）

```bash
# 本机导出（示例）
pg_dump -h 127.0.0.1 -p 55432 -U leadshunter -Fc leadshunter > /tmp/leadshunter.dump

# 上传并恢复（阿里云，先停写入或维护窗口）
scp /tmp/leadshunter.dump ubuntu-leadshunter-aliyun:/tmp/
ssh ubuntu-leadshunter-aliyun 'docker compose -f /opt/leadsHunter/crawler-launcher/docker-compose.yml stop server web'
ssh ubuntu-leadshunter-aliyun 'docker exec -i leadshunter-postgres pg_restore -U leadshunter -d leadshunter --clean --if-exists < /tmp/leadshunter.dump'
ssh ubuntu-leadshunter-aliyun 'docker compose -f /opt/leadsHunter/crawler-launcher/docker-compose.yml up -d'
```

Agent 库同理（独立 `agent-db`）；恢复前建议 `pg_dump` 备份目标机。

---

## 八、安全要点

- `crawler-launcher/docker-compose.yml` 中 **postgres / server / web** 保持 `127.0.0.1` 映射，勿对 `0.0.0.0` 开放
- Agent 的 `8000` / `8787` 建议同样只绑 loopback，公网只经 Nginx
- **UFW 与 Docker**：Docker 发布到 `0.0.0.0` 的端口会用 iptables 绕过 UFW；本方案所有业务端口均绑 `127.0.0.1`，对外仅宿主 nginx 的 80/443，故 UFW 规则有效。**切勿**把容器端口改回 `0.0.0.0` 暴露
- 建议仅放行 [Cloudflare IP 段](https://www.cloudflare.com/ips/) 访问 443，阻断绕过 CF 直连源站（配合 `set_real_ip_from`）
- `.env`、`agent/.env.local`、CF Origin 私钥 **不入 git**；私钥权限 `600`
- 短链域 **不要**套 CF Access
- 销售账号仍仅短链登录；管理员控制台 + 短链不限次（见 [短链域部署](短链域部署与Cloudflare配置.md)）

### 反代链与 X-Forwarded-Proto

链路为 `CF(https) → 宿主 nginx(443) → edge-nginx(8080,http) → 容器(http)`。其中：

- **Cookie Secure** 由 `AUTH_COOKIE_SECURE=true` 控制，**WebAuthn 期望 origin** 由 `WEBAUTHN_ORIGINS` 显式给定，二者都不依赖 `X-Forwarded-Proto`，因此内部跳转为 http 不影响登录与 Passkey
- 宿主 nginx 已设 `X-Forwarded-Proto https`；若后续有生成绝对 URL 的需求，确保该头在 edge → 容器链路透传即可

---

## 九、回滚

1. Cloudflare 将 A 记录改回 Mac Studio 公网或恢复 Tunnel CNAME  
2. Mac 恢复 `pg_dump` 备份并启动栈  
3. 或阿里云快照/备份回滚  

---

## 十、相关文档

| 文档 | 用途 |
|------|------|
| [鉴权方案与部署移交.md](鉴权方案与部署移交.md) §零-A | 应用鉴权与角色 |
| [短链域部署与Cloudflare配置.md](短链域部署与Cloudflare配置.md) | 短链双域（Tunnel 章节在新环境可忽略） |
| [LH_evaluation_agent_接入方案-并置部署.md](LH_evaluation_agent_接入方案-并置部署.md) | Agent 契约与 webhook |
| [deploy/nginx/README-aliyun.md](../deploy/nginx/README-aliyun.md) | Nginx 配置文件说明 |

---

## 附录：域名与 IP 速查

| 项 | 值 |
|----|-----|
| 服务器 IP | `47.238.158.51` |
| OS | Ubuntu 24.04 |
| 控制台 URL | `https://aliyun-control-pannel-leadshunter.lancloudtech.com` |
| 短链 URL 模板 | `https://a-link.lancloudtech.com/p/{code}` |
| edge nginx（本机） | `127.0.0.1:8080` |
| leadsHunter API（本机） | `127.0.0.1:3000` |
| leadsHunter Web（本机） | `127.0.0.1:5180` |
