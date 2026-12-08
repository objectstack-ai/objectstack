#!/usr/bin/env bash
# PROBE ONLY. Every history reader the five fetch-history jobs run after the
# fetch (ci.yml `test-plan`, `test`, `type-check-ui`, `test-ui-plan`,
# `test-ui`), each run the way its step runs it, its answer written to OUT:
#
#   select/   scripts/ci/select-shard-packages.sh (turbo ls --affected, the
#             merge-base / base_sha / before resolution, git diff --name-only,
#             the cross-package union): turbo-ls.json, changed-files.txt, log
#   plan.out  plan-test-core-shards.mjs on that selection (shards + digest)
#   ui-*      the Test UI select step: merge-base (pull_request) or base_sha,
#             then ui/scripts/select-affected-tests.mjs (git diff base...HEAD)
#   tcui-*    Type Check UI's affected scope, turbo `--filter=...[BASE]` as a
#             --dry=json package list
#   lock.out  check:lockfile-integrity (pull_request only): merge-base + git show
#   i18n.out  check:i18n-drift: merge-base discovery + git cat-file --batch
#   spec.out  spec-readers.sh (spec build's anchor reads)
#
# Order: the Test UI / Type Check UI readers and spec's anchor first, on the
# history the fetch left (those jobs have no deepen guard); then the Test Core
# selection, whose script deepens a shallow clone itself; the tag read last.
# Wall seconds per reader go to OUT/timings.txt (not compared).
#
#   CASE_EVENT=merge_group|pull_request|push CASE_PR_BASE_REF CASE_PINNED_BASE
#   CASE_MG_BASE CASE_PUSH_BEFORE  bash readers.sh OUT RUNNER_TEMP NODE_MODULES_ROOT
set -uo pipefail
OUT=$1 RT=$2 NM=$3
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$OUT/select" "$RT"
ln -sfn "$NM/node_modules" node_modules
ln -sfn "$NM/ui/node_modules" ui/node_modules
export TURBO_TELEMETRY_DISABLED=1 TURBO_NO_UPDATE_NOTIFIER=1 DO_NOT_TRACK=1 TURBO_DAEMON=false
EV=$CASE_EVENT
t() { local name=$1; shift; local s e; s=$(date +%s.%N); "$@"; local rc=$?; e=$(date +%s.%N)
  printf '%s %.1f exit=%s\n' "$name" "$(echo "$e - $s" | bc)" "$rc" >> "$OUT/timings.txt"; return $rc; }

# 2. Test UI select (test-ui-plan and every test-ui leg), as the step computes it
uisel() {
  local base=''
  case "$EV" in
    pull_request) base=$(git merge-base "refs/remotes/origin/$CASE_PR_BASE_REF" HEAD) || base='' ;;
    merge_group) base=$CASE_MG_BASE ;;
    *) echo "mode=full (event $EV)" > "$OUT/ui-select.out"; return 0 ;;
  esac
  echo "Diff base: $base" > "$OUT/ui-select.out"
  node ui/scripts/select-affected-tests.mjs --base "$base" --out "$OUT/ui-affected.txt" \
    --lane-out "$OUT/ui-always-on.txt" >> "$OUT/ui-select.out" 2>&1
  echo "exit=$?" >> "$OUT/ui-select.out"
}
t ui-select uisel

# 3. Type Check UI affected scope (frozen payload base.sha on pull_request, base_sha on merge_group)
tcui() {
  local base=''
  case "$EV" in pull_request) base=$CASE_PINNED_BASE ;; merge_group) base=$CASE_MG_BASE ;; esac
  if [ -z "$base" ]; then echo "full scope ($EV)" > "$OUT/tcui-packages.txt"; return 0; fi
  pnpm exec turbo run type-check --dry=json "--filter=...[$base]" --filter='!./ui' --filter='!./packages/**' \
    --filter='!./apps/**' --filter='!./examples/**' > "$RT/tcui.json" 2> "$OUT/tcui.err"
  local rc=$?
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.packages.join("\n"))' "$RT/tcui.json" > "$OUT/tcui-packages.txt" 2>> "$OUT/tcui.err"
  echo "exit=$rc" >> "$OUT/tcui-packages.txt"
}
t tcui tcui

# 4. check:lockfile-integrity (pull_request only)
lock() {
  [ "$EV" = pull_request ] || { echo "skipped ($EV)" > "$OUT/lock.out"; return 0; }
  (cd ui && node scripts/check-lockfile-integrity.mjs --base-ref "origin/$CASE_PR_BASE_REF") > "$OUT/lock.out" 2>&1
  echo "exit=$?" >> "$OUT/lock.out"
}
t lock lock

# 5. check:i18n-drift (GITHUB_BASE_REF is set on pull_request only)
i18n() {
  local gbr=''
  [ "$EV" = pull_request ] && gbr=$CASE_PR_BASE_REF
  (cd ui && GITHUB_BASE_REF=$gbr node scripts/check-i18n-en-drift.mjs) > "$OUT/i18n.out" 2>&1
  echo "exit=$?" >> "$OUT/i18n.out"
}
t i18n i18n

# 6. spec build's anchor reads
t spec bash -c "bash '$HERE/spec-readers.sh' anchor > '$OUT/spec.out' 2>&1"

# 1. Test Core selection (test-plan and every test shard)
sel() {
  OS_SHARD_EVENT_NAME=$EV OS_SHARD_PR_BASE_REF=${CASE_PR_BASE_REF:-} OS_SHARD_PR_PINNED_BASE_SHA=${CASE_PINNED_BASE:-} \
    OS_SHARD_MERGE_GROUP_BASE_SHA=${CASE_MG_BASE:-} OS_SHARD_PUSH_BEFORE_SHA=${CASE_PUSH_BEFORE:-} RUNNER_TEMP=$RT \
    bash scripts/ci/select-shard-packages.sh > "$OUT/select/log" 2>&1
  echo "exit=$?" >> "$OUT/select/log"
  cp "$RT/turbo-ls.json" "$OUT/select/turbo-ls.json" 2> /dev/null
  cp "$RT/changed-files.txt" "$OUT/select/changed-files.txt" 2> /dev/null
}
t select sel
plan() {
  : > "$OUT/plan.out"
  node scripts/ci/plan-test-core-shards.mjs "$RT/turbo-ls.json" --exclude @objectstack/dogfood --github-output "$OUT/plan.out" > "$OUT/plan.log" 2>&1
  echo "exit=$?" >> "$OUT/plan.log"
}
t plan plan

# 7. spec build's tombstone-tag read, last: its depth-1 tag fetch re-grafts the
# clone shallow at the tag commit (measured), which would change every reader
# after it.
t spec-tag bash -c "bash '$HERE/spec-readers.sh' tag > '$OUT/spec-tag.out' 2>&1"

# Informational (the script's own closing line): not compared.
echo "commits=$(git rev-list --count HEAD) shallow=$(git rev-parse --is-shallow-repository) promisor=$(git config remote.origin.promisor || echo no)" > "$OUT/history.info"
git count-objects -vH >> "$OUT/history.info"
