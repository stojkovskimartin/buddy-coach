#!/usr/bin/env bash
# Restore drill, on your laptop: downloads a backup from B2, decrypts it with the PRIVATE age
# key, restores it into a fresh, throwaway PostgreSQL container and checks it (rows per table,
# a file for every photo, one random photo decrypted with the media key). Needs docker, age,
# rclone and uv, infra/production/.env.backup with AGE_IDENTITY set, and the media key in
# BUDDY_MEDIA_KEY (from the password manager; never in .env.backup):
#   read -rs BUDDY_MEDIA_KEY && export BUDDY_MEDIA_KEY   # paste the key; it is not shown
# Usage:
#   infra/production/scripts/restore.sh                 # the newest daily backup
#   infra/production/scripts/restore.sh weekly/buddy-2026-12-06T0315Z.tar.age
#   KEEP=1 infra/production/scripts/restore.sh          # leave the database running to look at
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
container=buddy-restore-drill-db

if [[ -z "${BUDDY_MEDIA_KEY:-}" ]]; then
  echo "Set BUDDY_MEDIA_KEY first (the photo key from your password manager):" >&2
  echo "  read -rs BUDDY_MEDIA_KEY && export BUDDY_MEDIA_KEY" >&2
  exit 1
fi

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
echo "== Decrypting one random photo"
pick="$(psql -c "SELECT user_id || ' ' || id FROM media_photos ORDER BY random() LIMIT 1")"
if [[ -z "$pick" ]]; then
  echo "The backup has no photos: nothing to decrypt."
else
  read -r photo_user photo_id <<<"$pick"
  tar -x -C "$work" -f "$work/photos.tar" "./$photo_user/$photo_id.jpg"
  # The app's own code reads the file, so the drill checks exactly what the server does.
  if ! uv run --quiet --project "$repo/services/api" python - \
      "$work/$photo_user/$photo_id.jpg" "$photo_user" "$photo_id" <<'PY'
import base64, io, os, sys, uuid

from PIL import Image

from buddy_coach.media.storage import JPEG_MAGIC, PhotoUnreadableError, decrypt_photo

path, user_id, photo_id = sys.argv[1], uuid.UUID(sys.argv[2]), uuid.UUID(sys.argv[3])
text = os.environ["BUDDY_MEDIA_KEY"].strip()
key = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
with open(path, "rb") as file:
    data = file.read()
if data.startswith(JPEG_MAGIC):
    print("The photo is a plain JPEG from before encryption: deploy.sh encrypts it.")
else:
    try:
        data = decrypt_photo(key, user_id, photo_id, "full", data)
    except (PhotoUnreadableError, ValueError):
        sys.exit("The photo does not decrypt: BUDDY_MEDIA_KEY is not the server's key.")
Image.open(io.BytesIO(data), formats=("JPEG",)).verify()
print("One photo decrypted and read as a JPEG.")
PY
  then
    echo "RESTORE CHECK FAILED: the photo could not be decrypted. Without the right media key every photo is lost." >&2
    exit 1
  fi
fi

echo "== Restore drill passed for $backup. Write today's date in docs/hosting.md, step 11."
if [[ "${KEEP:-0}" == 1 ]]; then
  echo "The database keeps running: docker exec -it $container psql -U buddy -d buddy"
  echo "Remove it afterwards: docker rm -f $container"
fi
