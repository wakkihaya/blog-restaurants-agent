#!/usr/bin/env bash
# Trigger the production pipeline N times (one topic per run, each opens a draft PR).
# Usage: scripts/trigger-runs.sh [count] [base-url]
# The secret is read from $CRON_SECRET, then .env, then prompted for (input hidden); it is never printed.
set -euo pipefail
COUNT="${1:-3}"
BASE="${2:-https://blog-restaurants-agent-six.vercel.app}"
if [[ -z "${CRON_SECRET:-}" && -f .env ]]; then
  CRON_SECRET="$(sed -n 's/^CRON_SECRET=//p' .env | tail -1 | tr -d "\"'")"
fi
if [[ -z "${CRON_SECRET:-}" ]]; then
  read -rsp "CRON_SECRET: " CRON_SECRET; echo
fi
for i in $(seq 1 "$COUNT"); do
  echo "== run $i/$COUNT (can take 1–3 min) =="
  curl -sS --max-time 320 -H "Authorization: Bearer ${CRON_SECRET}" "$BASE/api/cron/pipeline"
  echo
done
