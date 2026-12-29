#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export NEXT_PUBLIC_YALIES_API_URL="https://api.yalies.io"
if [[ -n "${WEB_BUILD_DIR:-}" ]]; then
  # CI: the checkout is clean with dependencies installed. A fixed directory lets
  # the restored Next.js build cache apply.
  SOURCE="$WEB_BUILD_DIR"
  cd "$ROOT"
else
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/yalies-web-workspace.XXXXXX")"
  SOURCE="$(mktemp -d "${TMPDIR:-/tmp}/yalies-web-firebase.XXXXXX")"
  trap 'rm -rf "$STAGE" "$SOURCE"' EXIT
  node "$ROOT/scripts/deploy/stage.mjs" "$STAGE"
  cd "$STAGE"
  npm ci
fi
node scripts/deploy/prepare-web.mjs "$SOURCE"
cd "$SOURCE"
npm ci
firebase experiments:enable webframeworks
firebase deploy --only hosting --project yalies --non-interactive
