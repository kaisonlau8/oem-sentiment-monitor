#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
AGENTS_DIR="${HOME}/Library/LaunchAgents"
LOG_DIR="${HOME}/Library/Logs"

mkdir -p "${AGENTS_DIR}" "${LOG_DIR}"

install_plist() {
  local name="$1"
  cp "${SCRIPT_DIR}/${name}" "${AGENTS_DIR}/${name}"
  launchctl bootout "gui/$(id -u)" "${AGENTS_DIR}/${name}" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "${AGENTS_DIR}/${name}"
  launchctl enable "gui/$(id -u)/${name%.plist}" 2>/dev/null || true
  launchctl kickstart -k "gui/$(id -u)/${name%.plist}"
  echo "  loaded ${name}"
}

echo "==> Ensure edge nginx is up"
cd "${SCRIPT_DIR}/../nginx"
docker compose up -d

echo "==> Install LaunchAgents (user ${USER})"
install_plist "com.cloudflare.cloudflared.leadshunter.plist"
install_plist "com.leadshunter.edge-nginx.plist"

echo ""
echo "==> Status"
launchctl print "gui/$(id -u)/com.cloudflare.cloudflared.leadshunter" 2>/dev/null | grep -E 'state =|last exit code' || true
sleep 3
cloudflared tunnel info leadshunter-mac-studio 2>/dev/null | grep -E 'CONNECTIONS|CONNECTOR|EDGE' || cloudflared tunnel list

echo ""
echo "==> Verify public"
curl -sf "https://controlpanel-leadshunter-mac-studio.41box.com/api/health" && echo " OK" || echo " WARN: public health failed"
