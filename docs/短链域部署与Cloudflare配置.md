# 阅后即焚短链 — 部署与 Cloudflare 配置

> 更新：2026-06-12  
> 关联代码：`server/routes/short-links.mjs`、`server/routes/auth.mjs`、`server/services/auth-context.mjs`、`server/services/short-link.mjs`  
> 总览鉴权：[鉴权方案与部署移交.md](鉴权方案与部署移交.md) §零-A  
> **生产短链域**：`a-link.lancloudtech.com`（阿里云，见 [Ubuntu 迁移方案 §7.1](Ubuntu阿里云迁移方案.md#71-短链域常见问题)）

---

## 一、双域名鉴权架构

| 域名 | 用途 | 边缘鉴权 | 应用层鉴权 | 允许角色 |
|------|------|----------|------------|----------|
| `aliyun-control-pannel-leadshunter.lancloudtech.com`（生产） | 运营控制台 | 可选 **Cloudflare Access** | `lh_session`（`context=console`） | 仅 **admin** |
| `a-link.lancloudtech.com`（生产） | 短链 `/p/{code}` | **不启用 Access** | `lh_session`（`context=shortlink`） | **user**（阅后即焚）或 **admin**（不限次） |
| `controlpanel-...41box.com`（Mac 备） | 运营控制台 | 可选 Access | 同上 | 仅 **admin** |
| `link.example.com`（占位） | 短链 | **不启用 Access** | 同上 | **user** / **admin** |

控制台与短链域共用 `app_users` 与 `lh_session` Cookie；**已移除飞书 OAuth**。

```text
销售打开短链
  → link.example.com/p/{code}
  → 无 lh_session → /login?context=shortlink（销售账号 + 密码或 Passkey）
  → 阅后即焚：该用户对该短链仅 1 次 → 302 真实主页

管理员查看线索（方式一：控制台已登录，同域 Cookie）
  → 直接打开 /p/{code}，不限次数

管理员查看线索（方式二：短链域单独登录）
  → /login?context=shortlink（管理员账号）→ 不限次数

运营打开控制台
  → 可选 CF Access（边缘）
  → /login?context=console（仅 admin）
  → /api/* 须 admin Session 或 CF JWT
```

**切勿**对短链域套用控制台 Access 策略。

---

## 二、环境变量（Server）

| 变量 | 说明 |
|------|------|
| `AUTH_SECRET` | Session JWT 签名密钥（必填） |
| `AUTH_ENFORCE` | `true` 时 `/api/*` 须登录（默认有 `AUTH_SECRET` 即启用） |
| `AUTH_COOKIE_SECURE` | 生产 HTTPS 建议 `true` |
| `AUTH_BOOTSTRAP_USERNAME` / `AUTH_BOOTSTRAP_PASSWORD` | 首次启动无用户时创建管理员 |
| `WEBAUTHN_RP_ID` | Passkey 依赖域，如 `link.example.com` |
| `WEBAUTHN_ORIGINS` | 逗号分隔，如 `https://link.example.com,https://controlpanel-...` |

短链域名在仪表板 **系统设置 → 阅后即焚短链** 配置。

**域名格式（重要）**：只填主机名，**不要**带 `https://` 或尾部 `/`。错误示例 `a-link.lancloudtech.com/` 会生成 `//p/{code}` 导致 **404**。保存时服务端与前端均会调用 `normalizeShortlinkDomain()` 自动清理；修改配置后请在数据浏览重新复制短链。

阿里云生产 Passkey：`WEBAUTHN_RP_ID=lancloudtech.com`，`WEBAUTHN_ORIGINS` 需同时包含控制台与短链 HTTPS 源。

---

## 三、Cloudflare Tunnel（Mac Studio / 开发环境）

与先前相同：两条 `ingress` hostname 指向 `127.0.0.1:8080`，nginx 按 `server_name` 分流。短链反代 **`leadshunter-server:3000`**。

模板：[deploy/cloudflared/config-leadshunter-mac-studio.yml.template](../deploy/cloudflared/config-leadshunter-mac-studio.yml.template)

---

## 四、Cloudflare Access（仅控制台域）

在 Zero Trust → Access → 应用中：

1. Identity providers：启用 **One-time PIN 关闭**，启用 **Passkey** 与/或 **密码**（按团队策略）
2. 移除飞书 / Google 等 IdP（若不再使用）
3. **短链域不要**创建 Access 应用

源站 `access.mjs` 放行：`/api/auth/login`、`/api/auth/passkey/*`、`/api/health` 等。

---

## 五、用户与角色

| 角色 | 控制台登录 | 短链登录 | 短链打开规则 |
|------|------------|----------|--------------|
| `admin` | ✅ `?context=console` | ✅ `?context=shortlink`（可选） | **不限次数** |
| `user`（销售） | ❌ | ✅ `?context=shortlink` | 每用户每短链 **1** 次 |

- 在控制台 **系统设置 → 账号与 Passkey** 创建用户、分配角色、编辑备注、更改密码、注册 Passkey（改密码不影响已有 Passkey）
- 销售账号**不能**调用 `/api/*` 或进入 Vue 仪表板路由

---

## 六、验收

将 `SHORTLINK_HOST` 换成实际短链域（生产：`a-link.lancloudtech.com`）。

```bash
SHORTLINK_HOST=a-link.lancloudtech.com

# 1. 未登录访问 /p/xxx → 302 到 /login（若为 404 检查 URL 是否含双斜杠 //p/）
curl -sI "https://${SHORTLINK_HOST}/p/TESTCODE" | head -5

# 2. 销售账号密码登录（须 context=shortlink）
curl -c /tmp/cj -X POST "https://${SHORTLINK_HOST}/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"username":"sales1","password":"********","context":"shortlink"}'

# 3. 带 Cookie 再访问短链 → 302 到目标主页；第二次应 403 阅后即焚
curl -b /tmp/cj -sI "https://${SHORTLINK_HOST}/p/TESTCODE" | head -5

# 4. 管理员：同 Cookie 可重复打开；或在控制台域已登录 admin 后直接访问 /p/{code}
```
