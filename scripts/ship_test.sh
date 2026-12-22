#!/usr/bin/env bash
# Tests scripts/ship.sh against a throwaway origin and a stand-in for gh. Run in CI ("Deploy setup").
set -euo pipefail
ship="$(cd "$(dirname "$0")" && pwd)/ship.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
export STUB="$work/stub" PATH="$work/bin:$PATH" SHIP_WAIT_SECONDS=0
mkdir -p "$work/bin" "$STUB"

# gh: answers from files named after the commit; a recorded verdict is written back to them.
cat >"$work/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
[ "$1" = repo ] && { echo owner/repo; exit; }
case "$2" in
  */check-runs*) sha="${2#*/commits/}"; cat "$STUB/${sha%%/*}.ci" 2>/dev/null || echo '{"check_runs":[]}' ;;
  */status) sha="${2#*/commits/}"; cat "$STUB/${sha%%/*}.review" 2>/dev/null || echo '{"statuses":[]}' ;;
  */statuses/*) echo "{\"statuses\":[{\"context\":\"review/agent\",\"state\":\"${4#state=}\",\"description\":\"d\"}]}" >"$STUB/${2##*/}.review" ;;
esac
GH
chmod +x "$work/bin/gh"

# ci <sha> <conclusion of the last check> [check left out]
ci() {
  jq -n --arg last "$2" --arg skip "${3:-}" '{check_runs: [
    ["Backend (lint, types, tests)", "success"], ["Frontend (types, tests, contract drift)", "success"],
    ["End-to-end (browser)", "success"], ["Deploy setup (scripts, Caddy, images)", $last]
  ] | to_entries | map({id: .key, name: .value[0], status: "completed", conclusion: .value[1]})
    | map(select(.name != $skip))}' >"$STUB/$1.ci"
}
refused() { # <what> <expected text> <command...>
  local what="$1" text="$2" out; shift 2
  if out="$("$@" 2>&1)"; then echo "FAIL $what: was allowed"; exit 1; fi
  grep -qF -- "$text" <<<"$out" || { echo "FAIL $what: $out"; exit 1; }
  echo "ok   refused: $what"
}
commit() { echo "$2" >"$1"; git add "$1"; git commit -qm "$2"; }

git init -q --bare -b main "$work/origin.git"
git clone -q "$work/origin.git" "$work/repo" 2>/dev/null
cd "$work/repo"
git switch -qc main; commit a one; git push -qu origin main
git switch -qc feat; commit b two; git push -qu origin feat
sha="$(git rev-parse HEAD)"

refused "nothing ran yet" "not started" "$ship" merge feat T 1
ci "$sha" success
refused "no review" "not reviewed" "$ship" merge feat T 1
"$ship" review feat block "bug" >/dev/null
refused "blocked by the reviewer" "failure" "$ship" merge feat T 1
"$ship" review feat approve "read it" >/dev/null
ci "$sha" failure
refused "a failed check" "completed failure" "$ship" merge feat T 1
refused "waiting on a failed check" "FAILED" "$ship" wait feat
ci "$sha" success "End-to-end (browser)"
refused "a missing check" "End-to-end (browser) (not started)" "$ship" merge feat T 1
refused "waiting past the limit" "TIMEOUT" "$ship" wait feat
ci "$sha" success
"$ship" check feat >/dev/null

commit c three; git push -q origin feat
ci "$(git rev-parse HEAD)" success
refused "a commit after the review" "not reviewed" "$ship" merge feat T 1
"$ship" review feat approve "read it again" >/dev/null

git switch -q main; commit d four; git push -q origin main
refused "main moved on" "newest main" "$ship" merge feat T 1

git switch -q feat; git rebase -q main; git push -qf origin feat
sha="$(git rev-parse HEAD)"; ci "$sha" success
"$ship" review feat approve "read it after the rebase" >/dev/null
"$ship" wait feat >/dev/null
"$ship" merge feat "A feature" 7 >/dev/null
[ "$(git log -1 --format=%s origin/main)" = "Merge: A feature (#7)" ] || { echo "FAIL merge message"; exit 1; }
[ "$(git rev-parse origin/main^2)" = "$sha" ] || { echo "FAIL merged another commit"; exit 1; }
echo "ok   merged when everything is there"
