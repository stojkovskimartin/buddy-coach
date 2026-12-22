#!/usr/bin/env bash
# The merge gate (docs/development.md): a branch reaches main only when, for its exact last commit,
#   1. it contains the newest main, so its checks ran on the combination that will be on main,
#   2. every CI check in REQUIRED succeeded,
#   3. the reviewer agent approved that commit (commit status "review/agent").
# A new commit has neither checks nor a review, so it starts again from zero.
#
#   scripts/ship.sh review <branch> approve|block "<summary>"   record the reviewer's verdict
#   scripts/ship.sh check  <branch>                             say what is missing (exit 1)
#   scripts/ship.sh wait   <branch>                             wait for CI, stop at the first failure
#   scripts/ship.sh merge  <branch> "<title>" <N>               check, merge as "Merge: <title> (#N)", push
#
# Needs git and gh, logged in. SHIP_TRAILERS (optional) is added to the merge commit's message.
set -euo pipefail

REQUIRED=(
  "Backend (lint, types, tests)"
  "Frontend (types, tests, contract drift)"
  "End-to-end (browser)"
  "Deploy setup (scripts, Caddy, images)"
)
REVIEW="review/agent"
WAIT_SECONDS="${SHIP_WAIT_SECONDS:-1500}"

die() { echo "$*" >&2; exit 1; }
repo() { gh repo view --json nameWithOwner --jq .nameWithOwner; }
head_of() { git rev-parse --verify --quiet "origin/$1^{commit}" || die "No branch '$1' on origin: push it first."; }

# "<status> <conclusion>" of the newest run of a check on a commit; empty when it has not started.
check_state() {
  gh api "repos/$1/commits/$2/check-runs?per_page=100" \
    | CHECK="$3" jq -r '[.check_runs[] | select(.name == env.CHECK)] | sort_by(.id) | last // empty | "\(.status) \(.conclusion)"'
}

# "<state> <summary>" of the reviewer's newest verdict on a commit; empty when there is none.
review_state() {
  gh api "repos/$1/commits/$2/status" \
    | REVIEW="$REVIEW" jq -r '.statuses[] | select(.context == env.REVIEW) | "\(.state) \(.description)"'
}

gate() {
  local repo="$1" sha="$2" name state missing=0
  if ! git merge-base --is-ancestor origin/main "$sha"; then
    echo "MISSING  newest main: rebase onto origin/main, push, let CI and the reviewer run again"
    missing=1
  fi
  for name in "${REQUIRED[@]}"; do
    state="$(check_state "$repo" "$sha" "$name")"
    if [ "$state" != "completed success" ]; then
      echo "MISSING  CI: $name (${state:-not started})"
      missing=1
    fi
  done
  state="$(review_state "$repo" "$sha")"
  if [ "${state%% *}" != "success" ]; then
    echo "MISSING  approval by the reviewer agent (${state:-not reviewed})"
    missing=1
  fi
  return "$missing"
}

wait_for_ci() {
  local repo="$1" sha="$2" name state pending end=$((SECONDS + WAIT_SECONDS))
  while :; do
    pending=0
    for name in "${REQUIRED[@]}"; do
      state="$(check_state "$repo" "$sha" "$name")"
      case "$state" in
        "completed success") ;;
        completed*) die "FAILED   $name (${state#completed })" ;;
        *) pending=1 ;;
      esac
    done
    [ "$pending" -eq 0 ] && { echo "GREEN    $sha"; return 0; }
    [ "$SECONDS" -ge "$end" ] && die "TIMEOUT  CI has not finished on $sha"
    sleep 20
  done
}

command="${1:-}"
branch="${2:-}"
[ -n "$command" ] && [ -n "$branch" ] || die "Usage: see the top of scripts/ship.sh"
git fetch --quiet origin
sha="$(head_of "$branch")"
repo="$(repo)"

case "$command" in
  review)
    case "${3:-}" in
      approve) state=success ;;
      block) state=failure ;;
      *) die 'Usage: scripts/ship.sh review <branch> approve|block "<summary>"' ;;
    esac
    [ -n "${4:-}" ] || die "A verdict needs a summary."
    gh api "repos/$repo/statuses/$sha" -f state="$state" -f context="$REVIEW" -f description="${4:0:140}" --silent
    echo "Recorded $3 for $sha"
    ;;
  check)
    gate "$repo" "$sha" || die "Not ready: $branch ($sha)"
    echo "READY    $branch ($sha)"
    ;;
  wait)
    wait_for_ci "$repo" "$sha"
    ;;
  merge)
    title="${3:-}"
    number="${4:-}"
    [ -n "$title" ] && [[ "$number" =~ ^[0-9]+$ ]] || die 'Usage: scripts/ship.sh merge <branch> "<title>" <N>'
    gate "$repo" "$sha" || die "Refused: $branch is not merged."
    [ -z "$(git status --porcelain)" ] || die "Refused: this checkout has uncommitted changes."
    git switch --quiet main
    git merge --quiet --ff-only origin/main
    git merge --quiet --no-ff "$sha" -m "Merge: $title (#$number)" ${SHIP_TRAILERS:+-m "$SHIP_TRAILERS"}
    git push --quiet origin main
    echo "MERGED   $branch as #$number"
    ;;
  *) die "Unknown command '$command': see the top of scripts/ship.sh" ;;
esac
