#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

port_file=$(mktemp)
log_file=$(mktemp)
trap 'rm -f "$port_file" "$log_file"; [[ -n "${fake_pid:-}" ]] && kill "$fake_pid" 2>/dev/null || true' EXIT

node scripts/fake-jev.ts --port 0 --port-file "$port_file" >"$log_file" 2>&1 &
fake_pid=$!

for _ in $(seq 1 100); do
  [[ -s "$port_file" ]] && break
  sleep 0.05
done
if [[ ! -s "$port_file" ]]; then
  echo "verify: fake Jev failed to start" >&2
  cat "$log_file" >&2
  exit 1
fi

port=$(cat "$port_file")
JEV_BASE_URL="http://127.0.0.1:$port" \
JEV_PROVIDER=opencode \
JEV_MODEL=fake-jev \
OPENCODE_API_KEY=fake-key \
JEV_TIMEOUT_MS=300 \
node scripts/verify.ts
