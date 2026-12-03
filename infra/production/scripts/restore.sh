#!/usr/bin/env bash
# Restore drill, on your laptop: downloads a backup from B2, decrypts it with the PRIVATE age
# key, restores it into a fresh, throwaway PostgreSQL container and checks it (rows per table,
# a file for every photo, a few random photos decrypted with the media key). Needs docker, age,
# rclone and uv, and infra/production/.env.backup with AGE_IDENTITY set. It asks for the media
# key (paste it from the password manager; it is not shown and never stored, and only the
# decryption step gets it). Usage:
#   infra/production/scripts/restore.sh                 # the newest daily backup
#   infra/production/scripts/restore.sh weekly/buddy-2026-12-06T0315Z.tar.age
#   KEEP=1 infra/production/scripts/restore.sh          # leave the database running to look at
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
container=buddy-restore-drill-db

# The media key stays in a variable of this script that is not exported: docker, rclone and
# age never see it; only the decryption step below gets it.
media_key="${BUDDY_MEDIA_KEY:-}"
unset BUDDY_MEDIA_KEY
if [[ -z "$media_key" ]]; then
  read -rsp "Media key (BUDDY_MEDIA_KEY, from the password manager): " media_key
  echo
fi
if [[ -z "$media_key" ]]; then
  echo "RESTORE CHECK FAILED: no media key given; without it the photos cannot be checked." >&2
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
unset BUDDY_MEDIA_KEY  # in case .env.backup sets it: the key is never exported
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
echo "== Decrypting random photos"
# Up to five random photo records; at least one must be encrypted and decrypt with the key.
picks=()
while read -r pick; do
  [[ -n "$pick" ]] && picks+=("$pick")
done < <(psql -c "SELECT user_id || ' ' || id FROM media_photos ORDER BY random() LIMIT 5")
if [[ "${#picks[@]}" -eq 0 ]]; then
  echo "The backup has no photos: the media key was NOT verified (run the drill again once it has)."
else
  args=()
  for pick in "${picks[@]}"; do
    read -r photo_user photo_id <<<"$pick"
    tar -x -C "$work" -f "$work/photos.tar" "./$photo_user/$photo_id.jpg"
    args+=("$work/$photo_user/$photo_id.jpg" "$photo_user" "$photo_id")
  done
  # The app's own code reads the files, so the drill checks exactly what the server does.
  if ! BUDDY_MEDIA_KEY="$media_key" uv run --quiet --project "$repo/services/api" python - \
      "${args[@]}" <<'PY'
import base64, io, os, sys, uuid

from PIL import Image

from buddy_coach.core.errors import PhotoUnreadableError
from buddy_coach.media.storage import JPEG_MAGIC, decrypt_photo

text = os.environ.pop("BUDDY_MEDIA_KEY").strip()
key = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
decrypted = plain = 0
files = sys.argv[1:]
for i in range(0, len(files), 3):
    path, user_id, photo_id = files[i], uuid.UUID(files[i + 1]), uuid.UUID(files[i + 2])
    with open(path, "rb") as file:
        data = file.read()
    if data.startswith(JPEG_MAGIC):
        plain += 1  # from before encryption; deploy.sh encrypts it
    else:
        try:
            data = decrypt_photo(key, user_id, photo_id, "full", data)
        except (PhotoUnreadableError, ValueError):
            sys.exit("A photo does not decrypt: the media key is not the server's key.")
        decrypted += 1
    Image.open(io.BytesIO(data), formats=("JPEG",)).verify()
print(f"Photos checked: {decrypted} decrypted with the media key, {plain} still plain.")
if decrypted == 0:
    sys.exit("Only plain photos (from before encryption): the media key was NOT verified. "
             "Deploy (it encrypts them), wait for the next backup and run the drill again.")
PY
  then
    echo "RESTORE CHECK FAILED: the media key could not be verified on the photos. Without the right key every photo is lost." >&2
    exit 1
  fi
fi

echo "== Restore drill passed for $backup. Write today's date in docs/hosting.md, step 11."
if [[ "${KEEP:-0}" == 1 ]]; then
  echo "The database keeps running: docker exec -it $container psql -U buddy -d buddy"
  echo "Remove it afterwards: docker rm -f $container"
fi
