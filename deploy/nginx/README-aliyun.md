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
