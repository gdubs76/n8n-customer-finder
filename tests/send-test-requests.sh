#!/usr/bin/env bash
# Usage: N8N_URL=https://your-n8n.example.com TOKEN=your-webhook-token ./send-test-requests.sh [inbound|search|invalid]
# Tip: while testing in the editor, set N8N_PATH=webhook-test (click "Listen for test event" first).
set -euo pipefail
: "${N8N_URL:?Set N8N_URL}" "${TOKEN:?Set TOKEN}"
CASE="${1:-inbound}"
PATH_PREFIX="${N8N_PATH:-webhook}"
BODY=$(python3 -c "import json,sys;print(json.dumps(json.load(open('$(dirname "$0")/payloads.json'))['$CASE']))")
curl -sS -X POST "$N8N_URL/$PATH_PREFIX/customer-finder" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Token: $TOKEN" \
  -d "$BODY" -w '\nHTTP %{http_code}\n'
