#!/bin/sh
set -e

# Executed automatically by the official nginx image entrypoint through /docker-entrypoint.d/*.sh before nginx starts.
# Generate runtime config.js from environment variables. Each analytics provider has an independent variable;
# unset providers remain disabled, load no scripts, and send no external requests. Multiple providers may be enabled together.

# GA4 and Baidu IDs contain only letters, numbers, and hyphens. Remove other characters
# so quotes and similar values cannot break the JavaScript strings in config.js as a defense-in-depth measure.
sanitize_id() {
    printf '%s' "$1" | tr -cd 'A-Za-z0-9-'
}

sanitize_url() {
    printf '%s' "$1" | tr -cd 'A-Za-z0-9:./_-'
}

GA4_ID=$(sanitize_id "${ANALYTICS_GA4_ID:-}")
BAIDU_ID=$(sanitize_id "${ANALYTICS_BAIDU_ID:-}")
GATEWAY_URL=$(sanitize_url "${CANVAS_GATEWAY_URL:-}")
GATEWAY_PORT=$(printf '%s' "${PORT:-17371}" | tr -cd '0-9')
if [ -z "$GATEWAY_PORT" ]; then
    GATEWAY_PORT="17371"
fi

if [ -z "$GATEWAY_URL" ] && [ "${DISABLE_CANVAS_MCP:-}" != "true" ] && [ -f /app/canvas-mcp/dist/index.js ]; then
    if [ -f /etc/nginx/conf.d/default.conf ]; then
        sed -i "s/127\\.0\\.0\\.1:[0-9]\\+/127.0.0.1:${GATEWAY_PORT}/g" /etc/nginx/conf.d/default.conf
    fi
    PORT="${GATEWAY_PORT}" CANVAS_ASSETS_DIR="${CANVAS_ASSETS_DIR:-/app/Assets}" node /app/canvas-mcp/dist/index.js &
    i=0
    while [ "$i" -lt 25 ]; do
        if wget -qO- "http://127.0.0.1:${GATEWAY_PORT}/health" >/dev/null 2>&1; then
            break
        fi
        i=$((i + 1))
        sleep 0.2
    done
    GATEWAY_URL="/_gateway"
fi

cat > /usr/share/nginx/html/config.js <<EOF
window.__RUNTIME_CONFIG__ = {
  ANALYTICS_GA4_ID: "${GA4_ID}",
  ANALYTICS_BAIDU_ID: "${BAIDU_ID}",
  CANVAS_GATEWAY_URL: "${GATEWAY_URL}"
};
EOF
