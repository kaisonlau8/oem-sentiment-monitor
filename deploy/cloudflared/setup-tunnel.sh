#!/usr/bin/env bash
set -euo pipefail

TUNNEL_NAME="leadshunter-mac-studio"
HOSTNAME="controlpanel-leadshunter-mac-studio.41box.com"
CF_DIR="${HOME}/.cloudflared"
CONFIG="${CF_DIR}/config-leadshunter-mac-studio.yml"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "==> 1. Check Cloudflare login (cert.pem)"
if [[ ! -f "${CF_DIR}/cert.pem" ]]; then
  echo "Missing ${CF_DIR}/cert.pem — run: cloudflared tunnel login"
  echo "Complete browser auth for zone 41box.com, then re-run this script."
  exit 1
fi

echo "==> 2. Create tunnel (idempotent if already exists)"
if ! cloudflared tunnel list 2>/dev/null | grep -q "${TUNNEL_NAME}"; then
  cloudflared tunnel create "${TUNNEL_NAME}"
fi

TUNNEL_ID="$(cloudflared tunnel list --name "${TUNNEL_NAME}" --output json | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")"
CRED="${CF_DIR}/${TUNNEL_ID}.json"

if [[ ! -f "${CRED}" ]]; then
  echo "Credentials not found: ${CRED}"
  exit 1
fi

echo "==> 3. Write ${CONFIG}"
cat > "${CONFIG}" <<EOF
tunnel: ${TUNNEL_ID}
credentials-file: ${CRED}

ingress:
  - hostname: ${HOSTNAME}
    service: http://127.0.0.1:8080
  - service: http_status:404
EOF

echo "==> 4. DNS route (CNAME ${HOSTNAME} -> tunnel)"
cloudflared tunnel --config "${CONFIG}" route dns -f "${TUNNEL_NAME}" "${HOSTNAME}"

echo "==> 5. Start edge nginx (127.0.0.1:8080)"
cd "${REPO_ROOT}/deploy/nginx"
docker compose up -d

echo "==> 6. Verify local upstreams"
curl -sf "http://127.0.0.1:5180/" >/dev/null && echo "  leadsHunter web :5180 OK" || echo "  WARN: :5180"
curl -sf "http://127.0.0.1:3000/api/health" | grep -q ok && echo "  leadsHunter API :3000 OK" || echo "  WARN: :3000"
curl -sf "http://127.0.0.1:8000/health" >/dev/null && echo "  agent-api :8000 OK" || echo "  WARN: :8000"
curl -sf "http://127.0.0.1:8787/" >/dev/null && echo "  agent-web :8787 OK" || echo "  WARN: :8787"

echo ""
echo "==> Done. Start tunnel (foreground):"
echo "  cloudflared tunnel --config ${CONFIG} run ${TUNNEL_NAME}"
echo ""
echo "Then verify:"
echo "  curl https://${HOSTNAME}/api/health"
echo "  curl https://${HOSTNAME}/agent-api/health"
