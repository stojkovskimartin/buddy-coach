#!/usr/bin/env bash
# Nightly clean-up inside the running API container: meal photos, messages to the coach
# and device sleep values past their retention period,
# photo folders and rows whose account no longer exists, accounts not confirmed within 7 days, and
# expired e-mail codes and attempt counts, and background jobs finished more than 14 days ago.
# Then the database dumps deploy.sh made more than 14 days ago. Run by buddy-maintenance.timer.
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

# Dumps from before a deploy are unencrypted and only there to go back to the previous version.
# The newest one may still be needed for that while the running version does not work, whatever its
# age; that every job above ran shows that its API and database do, not the whole site
# (docs/hosting.md, step 12).
delete_old_dumps() {
  local newest old
  newest="$(find "$here/backups" -name 'pre-deploy-*.dump' -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)"
  while IFS= read -r old; do
    if [[ "$failed" == 1 && "$old" == "$newest" ]]; then
      echo "Kept $old although it is old: a clean-up job failed, so it may be needed to go back."
    else
      rm -f -- "$old" && echo "Deleted $old (more than 14 days old)."
    fi || return 1
  done < <(find "$here/backups" -name 'pre-deploy-*.dump' -mmin +$((14 * 24 * 60)))
}
if [[ -d "$here/backups" ]]; then
  delete_old_dumps || failed=1
fi
exit "$failed"
