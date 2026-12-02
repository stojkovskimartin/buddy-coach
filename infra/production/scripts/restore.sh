#!/usr/bin/env bash
# Restore drill, on your laptop: downloads a backup from B2, decrypts it with the PRIVATE age
# key, restores it into a fresh, throwaway PostgreSQL container and checks it (rows per table,
# a file for every photo). Needs docker, age and rclone, and infra/production/.env.backup with
# AGE_IDENTITY set. Usage:
#   infra/production/scripts/restore.sh                 # the newest daily backup
#   infra/production/scripts/restore.sh weekly/buddy-2026-12-06T0315Z.tar.age
#   KEEP=1 infra/production/scripts/restore.sh          # leave the database running to look at
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
container=buddy-restore-drill-db

if [[ ! -f "$here/.env.backup" ]]; then
  echo "Missing $here/.env.backup: copy .env.backup.example and fill it in." >&2
  exit 1
fi
set -a
# shellcheck source=/dev/null
source "$here/.env.backup"
set +a
: "${B2_BUCKET:?set B2_BUCKET in .env.backup}"
: "${AGE_IDENTITY:?set AGE_IDENTITY (the private key file) in .env.backup}"

umask 077
work="$(mktemp -d)"
cleanup() {
  rm -rf "$work"
  if [[ "${KEEP:-0}" != 1 ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

backup="${1:-}"
if [[ -z "$backup" ]]; then
  newest="$(rclone lsf "b2:$B2_BUCKET/daily/" | sort | tail -n 1)"
  if [[ -z "$newest" ]]; then
    echo "RESTORE CHECK FAILED: no backup in b2:$B2_BUCKET/daily/. Check the server's backup timer." >&2
    exit 1
  fi
  backup="daily/$newest"
fi
echo "== Downloading $backup"
rclone copyto "b2:$B2_BUCKET/$backup" "$work/backup.tar.age"

echo "== Decrypting"
age -d -i "$AGE_IDENTITY" "$work/backup.tar.age" | tar -x -C "$work"

echo "== Restoring into a fresh database ($container)"
docker rm -f "$container" >/dev/null 2>&1 || true
docker run -d --name "$container" -e POSTGRES_USER=buddy -e POSTGRES_PASSWORD=restore-drill \
  -e POSTGRES_DB=buddy postgres:16 >/dev/null
# Over TCP: the image's first-start set-up runs a socket-only server, then restarts it.
for _ in $(seq 1 60); do
  docker exec "$container" pg_isready -h 127.0.0.1 -U buddy -d buddy >/dev/null 2>&1 && break
  sleep 1
done
docker exec -i "$container" pg_restore -U buddy -d buddy --no-owner --exit-on-error <"$work/db.dump"

psql() { docker exec -i "$container" psql -U buddy -d buddy -tA "$@"; }

echo "== Rows per table"
psql -F ' ' <<'SQL'
SELECT table_name,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name),
                                             false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL

users="$(psql -c "SELECT count(*) FROM identity_users")"
if [[ "$users" -eq 0 ]]; then
  echo "RESTORE CHECK FAILED: the backup has no accounts (identity_users is empty)." >&2
  exit 1
fi

echo "== Photos"
# Every photo record needs its two files: <user>/<photo>.jpg and <user>/<photo>_thumb.jpg.
psql -c "SELECT user_id || '/' || id FROM media_photos
         UNION ALL SELECT user_id || '/' || id || '_thumb' FROM media_photos" | sort >"$work/expected.txt"
tar -tf "$work/photos.tar" | sed -n 's#^\./\(.*\)\.jpg$#\1#p' | sort >"$work/found.txt"
missing="$(comm -23 "$work/expected.txt" "$work/found.txt" | wc -l)"
echo "photo records: $(($(wc -l <"$work/expected.txt") / 2)), files expected: $(wc -l <"$work/expected.txt"), missing: $missing"
if [[ "$missing" -ne 0 ]]; then
  echo "RESTORE CHECK FAILED: $missing photo file(s) missing." >&2
  exit 1
fi
echo "== Restore drill passed for $backup. Write today's date in docs/hosting.md, step 11."
if [[ "${KEEP:-0}" == 1 ]]; then
  echo "The database keeps running: docker exec -it $container psql -U buddy -d buddy"
  echo "Remove it afterwards: docker rm -f $container"
fi
