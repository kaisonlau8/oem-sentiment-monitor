# 阿里云 Ubuntu 入口 Nginx 配置

服务器：**47.238.158.51** · Ubuntu 24.04  
完整迁移步骤见 [docs/Ubuntu阿里云迁移方案.md](../../docs/Ubuntu阿里云迁移方案.md)

## 文件说明

| 文件 | 作用 |
|------|------|
| `leadshunter-aliyun-control.conf` | edge：控制台 + `/agent` + `/agent-api` |
| `leadshunter-aliyun-shortlink.conf` | edge：短链域 `a-link.lancloudtech.com` |
| `docker-compose.aliyun.yml` | 启动 edge nginx，`127.0.0.1:8080` |
| `nginx.aliyun.main.conf` | edge 主配置（长 `server_name` 需调大 hash bucket） |
| `leadshunter-aliyun-host.conf.example` | 宿主机 Nginx：443 TLS + 反代到 8080 |

## 快速启动 edge nginx

```bash
cd /opt/leadsHunter/crawler-launcher && docker compose up -d
cd /opt/leadsHunter/deploy/nginx
docker compose -f docker-compose.aliyun.yml up -d
```

## 宿主机 Nginx

```bash
sudo cp leadshunter-aliyun-host.conf.example /etc/nginx/sites-available/leadshunter-aliyun.conf
sudo ln -sf /etc/nginx/sites-available/leadshunter-aliyun.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

## 排障速查

| 症状 | 检查 |
|------|------|
| 控制台 502 | `docker compose ps`（`/opt/leadsHunter/crawler-launcher`）；`curl -s http://127.0.0.1:8080/api/health -H "Host: aliyun-control-pannel-leadshunter.lancloudtech.com"` |
| 短链 404 | 多为域名配置带尾部 `/` 导致 `//p/{code}`；见 [迁移方案 §7.1](../../docs/Ubuntu阿里云迁移方案.md#71-短链域常见问题) |
| 长 `server_name` 启动失败 | `nginx.aliyun.main.conf` 中 `server_names_hash_bucket_size 128` |
| Passkey 失败 | 检查 `.env` 的 `WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGINS` |
