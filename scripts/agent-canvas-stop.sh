#!/usr/bin/env bash
#
# Stop a locally running Agent Canvas stack started with one of:
#   node bin/agent-canvas.mjs [--host HOST] [--port PORT]
#   agent-canvas [--host HOST] [--port PORT]
#   npm run dev [-- --port PORT]
#
# The launcher registers SIGINT/SIGTERM/SIGHUP handlers and cascades SIGTERM
# (then SIGKILL) to agent-server, automation and ingress, so signalling the
# launcher is enough. Killing leftover listeners on the well-known ports is a
# fallback for orphaned children.
#
# Usage:
#   ./scripts/agent-canvas-stop.sh
#   OH_STOP_PORTS="8000 18000 18001" ./scripts/agent-canvas-stop.sh
#
set -euo pipefail

# Well-known ports: ingress, agent-server, automation. Override with OH_STOP_PORTS.
PORTS="${OH_STOP_PORTS:-5174 18000 18001}"
# Process patterns that identify a Canvas launcher.
PATTERN='agent-canvas\.mjs|dev-with-automation\.mjs|dev-safe\.mjs|dev-static\.mjs'

self=$$

log() { printf '%s\n' "$*"; }

launcher_pids() {
  pgrep -f "$PATTERN" 2>/dev/null | grep -v "^${self}$" || true
}

# 1) Graceful shutdown: SIGTERM the launcher(s).
pids=$(launcher_pids)
if [ -n "$pids" ]; then
  log "Stopping launcher: $(echo "$pids" | tr '\n' ' ')"
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  for _ in $(seq 1 15); do
    sleep 1
    if [ -z "$(launcher_pids)" ]; then break; fi
  done
else
  log "No launcher process found."
fi

# 2) Force-kill anything still alive.
leftover=$(launcher_pids)
if [ -n "$leftover" ]; then
  log "Force killing: $(echo "$leftover" | tr '\n' ' ')"
  # shellcheck disable=SC2086
  kill -9 $leftover 2>/dev/null || true
fi

# 3) Reclaim the ports from any orphaned children.
if command -v fuser >/dev/null 2>&1; then
  for port in $PORTS; do
    fuser -k "${port}/tcp" >/dev/null 2>&1 || true
  done
fi

# 4) Verify.
sleep 1
still=""
for port in $PORTS; do
  if ss -ltn 2>/dev/null | grep -qE ":${port}([[:space:]]|$)"; then
    still="$still $port"
  fi
done

if [ -n "$still" ]; then
  log "Still listening on:$still"
  exit 1
fi
log "Agent Canvas stopped."
