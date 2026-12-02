#!/usr/bin/env bash
# Nightly clean-up inside the running API container: meal photos past their retention period,
# and photo folders whose account no longer exists. Run by buddy-maintenance.timer.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose -f "$here/compose.prod.yml")

"${compose[@]}" exec -T api python -m buddy_coach.maintenance purge-photos
"${compose[@]}" exec -T api python -m buddy_coach.maintenance sweep-photo-folders
