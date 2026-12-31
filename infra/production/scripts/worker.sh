#!/usr/bin/env bash
# Runs the background jobs that are due (syncs asked for by webhooks, ADR-0034), inside the running
# API container. Run every 5 minutes by buddy-worker.timer. Safe to run by hand at any time.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docker compose -f "$here/compose.prod.yml" exec -T api python -m buddy_coach.worker --once
