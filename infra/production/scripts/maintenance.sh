#!/usr/bin/env bash
# Nightly clean-up inside the running API container: meal photos, messages to the coach
# and device sleep values past their retention period,
# photo folders and rows whose account no longer exists, accounts not confirmed within 7 days, and
# expired e-mail codes and attempt counts, and background jobs finished more than 14 days ago. Run by buddy-maintenance.timer.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose -f "$here/compose.prod.yml")
failed=0  # every job runs even if one fails; the unit fails at the end

"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-photos || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-coach || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-recovery || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance sweep-photo-folders || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance sweep-orphans || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-unverified || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-attempts || failed=1
"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-jobs || failed=1
exit "$failed"
