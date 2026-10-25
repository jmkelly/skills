#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

destination="paseo-plugin/server/core"
mkdir -p "$destination"

for file in index.ts types.ts jev.ts policies.ts decide.ts tool-schema.ts mcp.ts; do
  cp -f "src/$file" "$destination/$file"
done

printf 'synced %s\n' "$destination"
