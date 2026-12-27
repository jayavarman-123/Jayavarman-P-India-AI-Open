#!/usr/bin/env bash
set -euo pipefail

node src/server.js &
writer=$!
caddy run --config /app/ops/Caddyfile --adapter caddyfile &
ingress=$!

shutdown() {
  trap - TERM INT
  kill -TERM "$writer" "$ingress" 2>/dev/null || true
  wait "$writer" "$ingress" 2>/dev/null || true
}

trap 'shutdown; exit 0' TERM INT
status=0
wait -n "$writer" "$ingress" || status=$?
shutdown
exit "$((status == 0 ? 1 : status))"
