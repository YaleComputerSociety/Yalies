#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ -n "${API_IMAGE:-}" ]]; then
  # CI builds and pushes the image with a layer cache, so Cloud Run only has to start it.
  INPUT=(--image "$API_IMAGE")
else
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/yalies-api.XXXXXX")"
  trap 'rm -rf "$STAGE"' EXIT
  node "$ROOT/scripts/deploy/stage.mjs" "$STAGE"
  cp "$ROOT/apps/api/Dockerfile" "$STAGE/Dockerfile"
  INPUT=(--source "$STAGE")
fi
gcloud run deploy yalies-backend "${INPUT[@]}" --project yalies --region us-central1 --allow-unauthenticated --clear-base-image --no-cpu-throttling --min-instances 1 "$@"
gcloud run services update-traffic yalies-backend --project yalies --region us-central1 --to-latest
