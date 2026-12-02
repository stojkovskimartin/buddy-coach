#!/usr/bin/env bash
# Nightly backup: database dump and photos, encrypted to the age public key, uploaded to
# Backblaze B2 under daily/ (and weekly/ on Sundays), each under a new name. The bucket's
# lifecycle rules delete old ones; its Object Lock keeps every file at least 15 days, whatever
# happens on this server. Run by buddy-backup.timer; by hand:
#   ~/buddy-coach/infra/production/scripts/backup.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose -f "$here/compose.prod.yml")

if [[ ! -f "$here/.env.backup" ]]; then
  echo "Missing $here/.env.backup: copy .env.backup.example and fill it in." >&2
  exit 1
fi
set -a
# shellcheck source=/dev/null
source "$here/.env.backup"
set +a
: "${B2_BUCKET:?set B2_BUCKET in .env.backup}"
: "${AGE_RECIPIENT:?set AGE_RECIPIENT in .env.backup}"

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

name="buddy-$(date -u +%Y-%m-%dT%H%MZ).tar.age"

"${compose[@]}" exec -T db pg_dump -U buddy -d buddy --format=custom >"$work/db.dump"
"${compose[@]}" exec -T api tar -C /app/media -cf - . >"$work/photos.tar"
tar -C "$work" -cf - db.dump photos.tar | age -r "$AGE_RECIPIENT" >"$work/$name"

rclone copyto "$work/$name" "b2:$B2_BUCKET/daily/$name"
if [[ "$(date -u +%u)" == 7 ]]; then
  rclone copyto "b2:$B2_BUCKET/daily/$name" "b2:$B2_BUCKET/weekly/$name"  # copied inside B2
fi
echo "Backup uploaded: $name ($(du -h "$work/$name" | cut -f1))"
