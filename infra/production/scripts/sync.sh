#!/usr/bin/env bash
# Sync of the connected accounts that are due, inside the running API container (ADR-0029).
# Run every hour by buddy-sync.timer; how often an account syncs is BUDDY_AUTO_SYNC_HOURS in .env.
# Safe to run by hand at any time: a second run ends at once while one is at work.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docker compose -f "$here/compose.prod.yml" exec -T api python -m buddy_coach.maintenance sync-accounts
