#!/usr/bin/env bash
# Nightly clean-up inside the running API container: meal photos past their retention period,
# photo folders and rows whose account no longer exists, accounts not confirmed within 7 days, and
# expired e-mail codes and attempt counts. Run by buddy-maintenance.timer.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose -f "$here/compose.prod.yml")

"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-photos
"${compose[@]}" exec -T api python -m buddy_coach.maintenance sweep-photo-folders
"${compose[@]}" exec -T api python -m buddy_coach.maintenance sweep-orphans
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-unverified
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-attempts
