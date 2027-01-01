#!/usr/bin/env bash
# Updates the server to the latest main: git pull, a database dump (migrations run when the API
# starts), build, restart, health check, then encrypts photo files stored before encryption at
# rest (safe to repeat). Run on the server from anywhere:
#   ~/buddy-coach/infra/production/scripts/deploy.sh               # builds the web app here
#   ~/buddy-coach/infra/production/scripts/deploy.sh --no-web-build # web image loaded from a laptop
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
compose=(docker compose -f "$here/compose.prod.yml")

# Everything runs from this function, read whole before `git pull` can change this file.
main() {
  local build_web=yes
  if [[ "${1:-}" == "--no-web-build" ]]; then
    build_web=no
  elif [[ -n "${1:-}" ]]; then
    echo "Usage: deploy.sh [--no-web-build]" >&2
    exit 2
  fi
  if [[ ! -f "$here/.env" ]]; then
    echo "Missing $here/.env: copy .env.production.example and fill it in (docs/hosting.md)." >&2
    exit 1
  fi
  # Without its own photo key the new API refuses to start: stop before anything changes.
  if ! grep -Eq '^BUDDY_MEDIA_KEY=["'"'"']?[A-Za-z0-9_-]{40,}' "$here/.env"; then
    echo "Set BUDDY_MEDIA_KEY in $here/.env first (docs/hosting.md, step 8): nothing was changed." >&2
    exit 1
  fi

  echo "== Pulling the latest code"
  git -C "$repo" pull --ff-only

  dump_database

  echo "== Building"
  if [[ "$build_web" == yes ]]; then
    "${compose[@]}" build api caddy
  else
    "${compose[@]}" build api
  fi

  echo "== Starting"
  "${compose[@]}" up -d

  check_health

  echo "== Encrypting photos stored before encryption at rest"
  "${compose[@]}" exec -T api python -m buddy_coach.maintenance encrypt-photos
  echo "== Deployed: https://$(domain)"
}

dump_database() {
  if [[ -z "$("${compose[@]}" ps -q db 2>/dev/null)" ]]; then
    echo "== No database running yet (first deploy): no dump"
    return
  fi
  local dir="$here/backups"
  local file
  file="$dir/pre-deploy-$(date -u +%Y-%m-%dT%H%M%SZ).dump"
  mkdir -p "$dir"
  chmod 700 "$dir"
  echo "== Dumping the database to $file"
  if ! (umask 077 && "${compose[@]}" exec -T db pg_dump -U buddy -d buddy --format=custom >"$file"); then
    rm -f "$file"
    echo "The database dump failed; nothing was changed." >&2
    exit 1
  fi
  # Keep the five newest dumps; maintenance.sh deletes them after 14 days.
  find "$dir" -name 'pre-deploy-*.dump' -printf '%T@ %p\n' | sort -rn | tail -n +6 \
    | cut -d' ' -f2- | xargs -r rm --
}

check_health() {
  echo "== Waiting for the API"
  local container status=starting
  container="$("${compose[@]}" ps -q api)"
  for _ in $(seq 1 60); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null || echo missing)"
    [[ "$status" == healthy ]] && break
    sleep 2
  done
  if [[ "$status" != healthy ]]; then
    echo "The API is not healthy ($status). Its log:  ${compose[*]} logs --tail 50 api" >&2
    echo "To go back: docs/hosting.md, 'When a deploy fails'." >&2
    exit 1
  fi
  echo "== Checking https://$(domain)"
  # The first certificate can take a minute.
  for _ in $(seq 1 12); do
    if curl -fsS --max-time 10 -o /dev/null "https://$(domain)/"; then
      return
    fi
    sleep 5
  done
  echo "https://$(domain)/ does not answer. Caddy's log:  ${compose[*]} logs --tail 50 caddy" >&2
  exit 1
}

domain() {
  grep -E '^DOMAIN=' "$here/.env" | tail -n 1 | cut -d= -f2- | tr -d "\"' "
}

main "$@"
exit
