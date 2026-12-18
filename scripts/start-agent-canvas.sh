#!/usr/bin/env bash
#
# Start a locally built Agent Canvas stack in the background (detached from the
# shell), for a source checkout built with `npm run build`.
#
# Usage:
#   ./scripts/start-agent-canvas.sh                 # --host 0.0.0.0 --port 5174
#   OH_START_HOST=0.0.0.0 OH_START_PORT=8000 ./scripts/start-agent-canvas.sh
#   LOCAL_BACKEND_API_KEY=... ./scripts/start-agent-canvas.sh
#   OH_START_ALLOW_LAN_SESSION_KEY=1 ./scripts/start-agent-canvas.sh
#     Opt in to injecting the session key even on a non-loopback bind, so the
#     browser never shows the API key entry screen. Only do this when the port
#     is already protected (VPN / firewall / loopback-published reverse proxy):
#     the key ends up in the HTML served to anyone who can reach it.
#
# Logs:     $STATE_DIR/agent-canvas.log   (follow with: tail -f)
# PID file: $STATE_DIR/agent-canvas.pid
# Stop it:  ./scripts/stop-agent-canvas.sh
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

HOST="${OH_START_HOST:-0.0.0.0}"
PORT="${OH_START_PORT:-5174}"
LAN_SESSION_KEY_ARGS=()
if [ -n "${OH_START_ALLOW_LAN_SESSION_KEY:-}" ]; then
  LAN_SESSION_KEY_ARGS=(--allow-lan-session-key)
fi
STATE_DIR="${OH_CANVAS_SAFE_STATE_DIR:-$HOME/.openhands/agent-canvas}"
PID_FILE="${OH_START_PID_FILE:-$STATE_DIR/agent-canvas.pid}"
LOG_FILE="${OH_START_LOG_FILE:-$STATE_DIR/agent-canvas.log}"

log() { printf '%s\n' "$*"; }
port_listening() { ss -ltn 2>/dev/null | grep -qE ":${PORT}([[:space:]]|$)"; }

mkdir -p "$STATE_DIR"

# Refuse to start a second instance.
if [ -f "$PID_FILE" ]; then
  old_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
    log "Already running (pid $old_pid). Stop it first: ./scripts/stop-agent-canvas.sh"
    exit 1
  fi
  rm -f "$PID_FILE"
fi

# Fail fast if the ingress port is already taken.
if port_listening; then
  log "Port ${PORT} is already in use. Stop the other instance first."
  exit 1
fi

# Launch detached; $! is the node launcher pid.
cd "$ROOT_DIR"
nohup node bin/agent-canvas.mjs --host "$HOST" --port "$PORT" \
  ${LAN_SESSION_KEY_ARGS[@]+"${LAN_SESSION_KEY_ARGS[@]}"} \
  >"$LOG_FILE" 2>&1 </dev/null &
pid=$!
echo "$pid" >"$PID_FILE"
log "Starting Agent Canvas (pid $pid) on ${HOST}:${PORT} ..."
log "Logs: $LOG_FILE"

# Wait until the ingress port is listening (up to ~60s; first run may download
# agent-server via uvx and take longer).
ready=0
for _ in $(seq 1 60); do
  if ! kill -0 "$pid" 2>/dev/null; then
    log "Process exited early. Last log lines:"
    tail -n 20 "$LOG_FILE" || true
    rm -f "$PID_FILE"
    exit 1
  fi
  if port_listening; then
    ready=1
    break
  fi
  sleep 1
done

if [ "$ready" -eq 1 ]; then
  log "Ready: http://${HOST}:${PORT}/"
else
  log "Not listening on ${PORT} yet — it may still be starting. Follow: tail -f $LOG_FILE"
fi

# Show which API key is in effect. LOCAL_BACKEND_API_KEY wins over the
# persisted file, so report it first -- printing api-key.txt here would name a
# key the running stack is not using.
if [ -n "${LOCAL_BACKEND_API_KEY:-}" ]; then
  log "API key: from LOCAL_BACKEND_API_KEY"
elif [ -f "$STATE_DIR/api-key.txt" ]; then
  log "API key: $(cat "$STATE_DIR/api-key.txt")"
fi

if [ -n "${OH_START_ALLOW_LAN_SESSION_KEY:-}" ]; then
  log "Session key injected into HTML (LAN opt-in) -- keep this port private."
fi
