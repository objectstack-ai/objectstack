#!/usr/bin/env bash
#
# Self-test for scripts/ci/select-shard-packages.sh (#16453).
#
# The script decides the Test Core package set from the event, and every one
# of its fallbacks is a `::warning::` plus the FULL list -- so the property
# under test is not "does it exit 0" (it nearly always does) but WHICH branch
# it took: which `turbo ls` calls it made and with what `TURBO_SCM_BASE`,
# whether the cross-package union ran and over which changed-file list, which
# warnings it printed, and what landed in `turbo-ls.json`. Every case pins all
# of those, and pins the ABSENCE of the warnings it must not print (the
# #10057 guard on a merge group is the one that matters most: an empty
# docs-only group has to select nothing without complaint).
#
# Hermetic and offline: a throwaway upstream + clone (+ shallow clones) under
# $TMPDIR, a fake `pnpm`/`turbo` pair on PATH that answers from control files
# and records every call, and a stub `check-cross-package-test-inputs.mjs`
# inside the fixture that records its argv and appends what it is told to.
# The REAL union script has its own self-test (`check:cross-package-test-
# inputs`); what is pinned here is that the selection script hands it the
# right files and ships its answer. Needs git, node and bash; ~2s.
#
# Run: bash scripts/ci/select-shard-packages.selftest.sh
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1

# The two repo paths this self-test judges, each spelled as a quoted repo-relative
# literal on purpose: the dispatch derivation (scripts/pm/dispatch-gates.mjs)
# reads a gate's quoted path literals as the population it watches, so a card
# touching the script schedules this family. Every other path below is a
# throwaway fixture under $TMPDIR, and none is spelled as a repo path -- a
# quoted literal with a slash in it would read as a declared population that reaches
# nothing (check:declared-population-live refuses exactly that).
SCRIPT_REL='scripts/ci/select-shard-packages.sh'
SCRIPT="$PWD/$SCRIPT_REL"
RULE_REL='scripts/ci/changed-code.mjs'
FIX=$(mktemp -d "${TMPDIR:-/tmp}/os-select-shard-selftest.XXXXXX") || exit 1
trap 'rm -rf "$FIX"' EXIT INT TERM

fail=0
cases=0
checks=0

git_q() {
  git -c user.name=selftest -c user.email=selftest@example.invalid -c commit.gpgsign=false "$@"
}

# ── The fakes ───────────────────────────────────────────────────────────────
mkdir -p "$FIX/bin"
cat > "$FIX/bin/pnpm" <<EOF
#!/usr/bin/env bash
# fake pnpm: the script only ever spells \`pnpm exec turbo ...\`.
if [ "\${1:-}" != exec ] || [ "\${2:-}" != turbo ]; then
  echo "fake pnpm: unexpected argv: \$*" >&2
  exit 97
fi
shift 2
exec "$FIX/bin/turbo" "\$@"
EOF
cat > "$FIX/bin/turbo" <<EOF
#!/usr/bin/env bash
# fake turbo: records the call (argv and TURBO_SCM_BASE), answers from the
# control files, exits as told.
case " \$* " in
  *" --affected "*)
    # A narrowed run (#44100) hands turbo a head of its own: the files that head
    # changes are recorded, since its sha is new on every run.
    code=''
    [ -n "\${TURBO_SCM_HEAD:-}" ] && code=" code=[\$(git diff --name-only "\$TURBO_SCM_BASE...\$TURBO_SCM_HEAD" | paste -sd, -)]"
    printf 'affected argv=[%s] TURBO_SCM_BASE=%s%s\n' "\$*" "\${TURBO_SCM_BASE:-unset}" "\$code" >> "$FIX/turbo-calls.log"
    cat "$FIX/affected.json"
    exit "\$(cat "$FIX/affected-exit")"
    ;;
  *)
    printf 'full argv=[%s] TURBO_SCM_BASE=%s\n' "\$*" "\${TURBO_SCM_BASE:-unset}" >> "$FIX/turbo-calls.log"
    cat "$FIX/full.json"
    exit 0
    ;;
esac
EOF
chmod +x "$FIX/bin/pnpm" "$FIX/bin/turbo"

# The stub union script, committed into the fixture upstream's scripts/ dir.
write_union_stub() {
  mkdir -p "$1/scripts"
  cat > "$1/scripts/check-cross-package-test-inputs.mjs" <<EOF
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
const FIX = '$FIX';
const argv = process.argv.slice(2);
appendFileSync(FIX + '/union.log', 'argv ' + argv.join(' ') + '\n');
const list = argv[argv.indexOf('--union-into') + 1];
const changed = argv[argv.indexOf('--changed') + 1];
const files = readFileSync(changed, 'utf8').split('\n').filter(Boolean);
appendFileSync(FIX + '/union.log', 'changed ' + (files.join(',') || '(none)') + '\n');
const doc = JSON.parse(readFileSync(list, 'utf8'));
const add = readFileSync(FIX + '/union-add', 'utf8').trim();
if (add) {
  doc.packages.items.push({ name: add, path: add });
  doc.packages.count = doc.packages.items.length;
}
writeFileSync(list, JSON.stringify(doc));
process.exit(Number(readFileSync(FIX + '/union-exit', 'utf8').trim() || 0));
EOF
}

# ── Control files ───────────────────────────────────────────────────────────
# The `path` of a fake package is its bare name: the script under test never
# reads it, and a slash here would spell a repo-path literal (see SCRIPT_REL).
full_json='{"packageManager":"pnpm@10.0.0","packages":{"count":3,"items":[{"name":"a","path":"a"},{"name":"b","path":"b"},{"name":"c","path":"c"}]}}'
printf '%s\n' "$full_json" > "$FIX/full.json"

# set_affected <name>...  -- what the fake `turbo ls --affected` answers
set_affected() {
  local items='' name
  for name in "$@"; do
    [ -n "$items" ] && items="$items,"
    items="$items{\"name\":\"$name\",\"path\":\"$name\"}"
  done
  printf '{"packageManager":"pnpm@10.0.0","packages":{"count":%d,"items":[%s]}}\n' "$#" "$items" > "$FIX/affected.json"
}
reset_controls() {
  set_affected a
  printf '0' > "$FIX/affected-exit"
  : > "$FIX/union-add"
  printf '0' > "$FIX/union-exit"
}

# ── Fixture repositories ────────────────────────────────────────────────────
UP="$FIX/upstream"
mkdir -p "$UP"
git_q -C "$UP" init -q
git_q -C "$UP" symbolic-ref HEAD refs/heads/main
mkdir -p "$UP/packages/a" "$UP/docs"
printf '{"name":"fixture","private":true}\n' > "$UP/package.json"
printf 'export const a = 1;\n' > "$UP/packages/a/index.ts"
printf '# guide\n' > "$UP/docs/guide.md"
# The REAL comment and test change rule (#44100) and its two siblings: what the
# narrowed cases pin is the script and that rule together.
mkdir -p "$UP/scripts/ci"
cp "$RULE_REL" "$UP/scripts/ci/"
cp scripts/js-comment-mask.mjs scripts/invoked-as.mjs "$UP/scripts/"
# The stub union script is part of C0, so every commit carries it unchanged
# and no changed-file list below ever names it.
write_union_stub "$UP"
git_q -C "$UP" add -A
git_q -C "$UP" commit -q -m 'C0: root'
C0=$(git_q -C "$UP" rev-parse HEAD)
printf 'export const a = 2;\n' > "$UP/packages/a/index.ts"
git_q -C "$UP" commit -q -am 'C1: a moves'
C1=$(git_q -C "$UP" rev-parse HEAD)
# A merge group's base is fetched BY SHA; a local upstream has to be told to
# serve one (GitHub does so for every reachable commit -- actions/checkout
# itself fetches the merge ref by sha).
git_q -C "$UP" config uploadpack.allowReachableSHA1InWant true
git_q -C "$UP" config uploadpack.allowAnySHA1InWant true

REPO="$FIX/repo"
git_q clone -q "$UP" "$REPO"
git_q -C "$REPO" checkout -q -b feature
printf 'export const leaf = 1;\n' > "$REPO/packages/a/leaf.ts"
git_q -C "$REPO" add -A
git_q -C "$REPO" commit -q -m 'F1: leaf change on the feature branch'
F1=$(git_q -C "$REPO" rev-parse HEAD)
# The queue's HEAD: this entry merged onto its base.
git_q -C "$REPO" checkout -q --detach "$C1"
git_q -C "$REPO" merge -q --no-ff -m 'M: feature merged onto C1' feature
M=$(git_q -C "$REPO" rev-parse HEAD)
# A docs-only entry on top of that.
printf '# guide, revised\n' > "$REPO/docs/guide.md"
git_q -C "$REPO" commit -q -am 'D: docs only'
D=$(git_q -C "$REPO" rev-parse HEAD)
# Created AFTER the clone, so the clone has no refs/remotes/origin/release:
# the pull_request fetch path has something to fetch.
git_q -C "$UP" branch release "$C1"

SHALLOW="$FIX/shallow"
git_q clone -q --depth 1 "file://$UP" "$SHALLOW" 2>/dev/null
# A SECOND shallow clone, for the push fetch case. One clone cannot serve both:
# the fetch under test mutates it, so the case that ran second would open on a
# checkout that already holds the object -- its precondition would fail, and if
# the precondition were dropped instead, the case would pass with the fetch
# removed from the script entirely.
SHALLOW_PUSH="$FIX/shallow-push"
git_q clone -q --depth 1 "file://$UP" "$SHALLOW_PUSH" 2>/dev/null
# Two more, for the #22034 guard: one whose deepen cannot reach its remote (the
# refusal), and one a full-battery event runs in (no deepen at all).
SHALLOW_OFFLINE="$FIX/shallow-offline"
git_q clone -q --depth 1 "file://$UP" "$SHALLOW_OFFLINE" 2>/dev/null
git_q -C "$SHALLOW_OFFLINE" remote set-url origin "file://$FIX/no-such-upstream"
SHALLOW_SCHEDULE="$FIX/shallow-schedule"
git_q clone -q --depth 1 "file://$UP" "$SHALLOW_SCHEDULE" 2>/dev/null

ZEROS=0000000000000000000000000000000000000000
# Well-formed, and in no fixture repository: the "resolvable shape, absent
# object" case, which is what a force-pushed-away previous tip looks like.
ABSENT=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef

# ── The runner and the assertions ───────────────────────────────────────────
at() { git_q -C "$REPO" checkout -q --detach "$1"; }

RT=''
rc=0
# run_case <label> <cwd> <event> <pr base ref> <pr pinned sha> <merge-group base sha> [push before sha] [only package] [narrow]
#
# The trailing argument is OPTIONAL and defaults to empty, so every case
# written before push gained a diff base (#16467) drives the script with the
# variable absent -- which is what the runner hands over for a field the event
# does not carry, and what those cases were always asserting about.
run_case() {
  label=$1
  cases=$((cases + 1))
  RT="$FIX/rt-$cases"
  mkdir -p "$RT"
  : > "$FIX/turbo-calls.log"
  : > "$FIX/union.log"
  (
    cd "$2" && PATH="$FIX/bin:$PATH" RUNNER_TEMP="$RT" \
      OS_SHARD_EVENT_NAME="$3" OS_SHARD_PR_BASE_REF="$4" \
      OS_SHARD_PR_PINNED_BASE_SHA="$5" OS_SHARD_MERGE_GROUP_BASE_SHA="$6" \
      OS_SHARD_PUSH_BEFORE_SHA="${7:-}" OS_SHARD_ONLY="${8:-}" \
      OS_SHARD_NARROW="${9:-}" \
      bash "$SCRIPT"
  ) > "$RT/out.txt" 2>&1
  rc=$?
  echo "case: $label"
}

# Captured script output is echoed INDENTED: the Actions runner parses a
# `::warning::` at line start into a real annotation, and the failing case
# must not mint one on the lint job's behalf.
show_output() {
  echo "        -- output --"
  sed 's/^/        | /' "$RT/out.txt"
}

ok() { checks=$((checks + 1)); printf '  ok    %s\n' "$1"; }
bad() {
  checks=$((checks + 1))
  fail=1
  printf '  FAIL  %s\n' "$1"
  shift
  while [ $# -gt 0 ]; do printf '        %s\n' "$1"; shift; done
  show_output
}

expect_rc() {
  if [ "$rc" -eq "$1" ]; then ok "exit $1"; else bad "exit $1" "got exit $rc"; fi
}

# expect_file_is <label> <file> <expected content, newline-separated>
expect_file_is() {
  printf '%s' "$3" > "$RT/want.txt"
  if [ -n "$3" ]; then printf '\n' >> "$RT/want.txt"; fi
  if diff -u "$RT/want.txt" "$2" > "$RT/diff.txt"; then
    ok "$1"
  else
    bad "$1" "$(sed 's/^/diff: /' "$RT/diff.txt" | tr '\n' ' ')"
  fi
}

expect_warnings() {
  grep '^::warning::' "$RT/out.txt" > "$RT/warnings.txt"
  expect_file_is "warnings: ${1:-none}" "$RT/warnings.txt" "$2"
}
expect_turbo() { expect_file_is "turbo calls: $1" "$FIX/turbo-calls.log" "$2"; }
expect_union() { expect_file_is "union: $1" "$FIX/union.log" "$2"; }

# The package set that landed in turbo-ls.json, as `count:name,name`.
expect_packages() {
  local got
  got=$(node -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.stdout.write(j.packages.count + ":" + j.packages.items.map((i) => i.name).sort().join(","));
  ' "$RT/turbo-ls.json" 2>&1)
  if [ "$got" = "$1" ]; then ok "turbo-ls.json = $1"; else bad "turbo-ls.json = $1" "got: $got"; fi
}
expect_line() {
  if grep -qF -- "$1" "$RT/out.txt"; then ok "prints: $1"; else bad "prints: $1"; fi
}
expect_no_line() {
  if grep -qF -- "$1" "$RT/out.txt"; then bad "does not print: $1"; else ok "does not print: $1"; fi
}
# expect_shallow <true|false> <clone>  -- what `--is-shallow-repository` says after the run
expect_shallow() {
  local got
  got=$(git_q -C "$2" rev-parse --is-shallow-repository)
  if [ "$got" = "$1" ]; then ok "the clone is shallow=$1 after the run"; else bad "the clone is shallow=$1 after the run" "got: $got"; fi
}

DEEPEN_LINE="This checkout is shallow: fetching HEAD's history (no tags) before choosing a diff base (#22034)."
W_UNION='::warning::Could not union cross-package scans into the affected set; falling back to the full package list for this shard.'
affected_call() { echo "affected argv=[ls --affected --output=json] TURBO_SCM_BASE=$1"; }
full_call='full argv=[ls --output=json] TURBO_SCM_BASE=unset'
union_lines() { printf 'argv --union-into %s/turbo-ls.json --changed %s/changed-files.txt\nchanged %s' "$RT" "$RT" "$1"; }

echo "select-shard-packages selftest  (fixture: C0=${C0:0:7} C1=${C1:0:7} F1=${F1:0:7} M=${M:0:7} D=${D:0:7})"

# ── usage ───────────────────────────────────────────────────────────────────
reset_controls
cases=$((cases + 1)); RT="$FIX/rt-$cases"; mkdir -p "$RT"
(cd "$REPO" && env -u RUNNER_TEMP PATH="$FIX/bin:$PATH" OS_SHARD_EVENT_NAME=push bash "$SCRIPT") > "$RT/out.txt" 2>&1
rc=$?
echo "case: usage: no RUNNER_TEMP is a usage error, not a selection"
expect_rc 2
expect_line 'usage: RUNNER_TEMP='

# ── push (#16467) ───────────────────────────────────────────────────────────
# push now takes the affected set against `github.event.before`. Every fallback
# below is the FULL list plus a `::warning::`; there is no branch anywhere in
# this section that selects a narrower set quietly.
reset_controls; at "$M"
run_case 'push: affected against event.before, unioned' "$REPO" push '' '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = before sha' "$(affected_call "$C1")"
expect_union 'the diff before..HEAD' "$(union_lines packages/a/leaf.ts)"
expect_packages '1:a'
expect_line "Affected-set diff base: $C1  (this push's before sha)"
expect_no_line 'Frozen payload base.sha'
expect_no_line "the merge group's base_sha"

reset_controls; at "$M"
run_case 'push: the event decides -- the pull_request and merge_group fields are ignored' "$REPO" push main "$C0" "$C0" "$C1"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = before sha (NOT the pinned or group sha)' "$(affected_call "$C1")"
expect_packages '1:a'
expect_no_line 'Frozen payload base.sha'

# The ZERO sha is the branch's first push or a force-push that rewrote history.
# It is NOT reported as a fetch failure: there is nothing to fetch.
reset_controls; at "$M"
run_case 'push: a ZERO before sha is the FULL list, loudly' "$REPO" push '' '' '' "$ZEROS"
expect_rc 0
expect_warnings 'zero sha + resolve' "::warning::This push event's before sha is all zeroes -- the branch's first push, or a force-push that rewrote history -- so there is no previous commit to diff from.
::warning::Could not resolve this push's previous commit '$ZEROS' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16467)."
expect_no_line 'Could not fetch'
expect_turbo 'full only' "$full_call"
expect_union 'not invoked' ''
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'push: no before sha in the payload' "$REPO" push '' '' '' ''
expect_rc 0
expect_warnings 'no before + resolve' "::warning::This push run was handed no push base (ci.yml's push-base step resolved none), so the affected-set diff base cannot be computed.
::warning::Could not resolve this push's previous commit '' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16467)."
expect_turbo 'full only' "$full_call"
expect_union 'not invoked' ''
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'push: an unresolvable before sha warns twice and falls back' "$REPO" push '' '' '' "$ABSENT"
expect_rc 0
expect_warnings 'fetch + resolve' "::warning::Could not fetch this push's previous commit $ABSENT; the resolution below will decide.
::warning::Could not resolve this push's previous commit '$ABSENT' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16467)."
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

# An empty diff on push means the push added no files to the branch. That is a
# legitimate nothing, exactly as on merge_group -- the #10057 guard stays
# pull_request-only, where an empty diff is impossible by construction.
reset_controls; at "$C1"; set_affected
run_case 'push: an EMPTY diff is NOT #10057 -- nothing selected, no warning' "$REPO" push '' '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_no_line '#10057'
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_union 'ran over an empty list' "$(union_lines '(none)')"
expect_packages '0:'

reset_controls
if git_q -C "$SHALLOW_PUSH" cat-file -e "$C0^{commit}" 2>/dev/null; then
  bad 'precondition: the push shallow clone lacks C0 before the fetch case'
else
  ok 'precondition: the push shallow clone lacks C0 before the fetch case'
fi
# #22034: the deepen of HEAD now brings the before sha in (it is HEAD's
# parent here), so the by-sha fetch below it finds the object present. What is
# pinned is that the run deepened, and that turbo diffed from a base the path
# from HEAD reaches: a by-sha fetch alone left C1 grafted, and the real turbo
# then answers "all files changed".
run_case 'push: a shallow checkout is deepened, then diffed from the before sha (#22034)' "$SHALLOW_PUSH" push '' '' '' "$C0"
expect_rc 0
expect_warnings '' ''
expect_line "$DEEPEN_LINE"
expect_shallow false "$SHALLOW_PUSH"
if git_q -C "$SHALLOW_PUSH" cat-file -e "$C0^{commit}" 2>/dev/null; then
  ok 'C0 is present after the run (the fetch happened)'
else
  bad 'C0 is present after the run (the fetch happened)'
fi
if git_q -C "$SHALLOW_PUSH" merge-base "$C0" HEAD > /dev/null 2>&1; then
  ok 'merge-base(C0, HEAD) answers after the run (HEAD is no longer grafted)'
else
  bad 'merge-base(C0, HEAD) answers after the run (HEAD is no longer grafted)'
fi
expect_turbo 'affected only, base = before sha' "$(affected_call "$C0")"
expect_packages '1:a'

reset_controls; at "$M"; printf '1' > "$FIX/affected-exit"
run_case 'push: a failing `turbo ls --affected` reds the step, exactly as on the other two events' "$REPO" push '' '' '' "$C1"
expect_rc 1
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_union 'not reached' ''

# ── the full-battery events (#16467) ────────────────────────────────────────
# `schedule` is the 4-hourly full run and `workflow_dispatch` is the same battery
# on demand. Neither carries a diff base, and neither may acquire one by
# accident: both cases below hand the script every base variable it knows and
# pin that it still asks `turbo ls` for the whole workspace.
reset_controls; at "$M"
run_case 'schedule: the FULL list, one turbo call, no warnings' "$REPO" schedule '' '' '' ''
expect_rc 0
expect_warnings '' ''
expect_turbo 'full only' "$full_call"
expect_union 'not invoked' ''
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'schedule: still FULL with every base variable set' "$REPO" schedule main "$C0" "$C1" "$C1"
expect_rc 0
expect_warnings '' ''
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'workflow_dispatch: the FULL list' "$REPO" workflow_dispatch '' '' '' ''
expect_rc 0
expect_warnings '' ''
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'an event nobody listed: the FULL list, fail-open' "$REPO" repository_dispatch '' '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

# ── pull_request ────────────────────────────────────────────────────────────
reset_controls; at "$F1"
run_case 'pull_request: affected against merge-base(origin/main, HEAD), unioned' "$REPO" pull_request main "$C0" ''
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = merge-base' "$(affected_call "$C1")"
expect_union 'the diff base..HEAD' "$(union_lines packages/a/leaf.ts)"
expect_packages '1:a'
expect_line "Affected-set diff base: $C1  (merge-base of origin/main and HEAD)"
expect_line "Frozen payload base.sha: $C0  -- main has moved 1 commit(s) since it was frozen"

reset_controls; at "$F1"; printf 'spec' > "$FIX/union-add"
run_case 'pull_request: the union adds a declaring package and the set ships it' "$REPO" pull_request main "$C0" ''
expect_rc 0
expect_warnings '' ''
expect_packages '2:a,spec'

reset_controls; at "$F1"; printf '1' > "$FIX/union-exit"
run_case 'pull_request: a failed union falls back to the FULL list, loudly' "$REPO" pull_request main "$C0" ''
expect_rc 0
expect_warnings 'union fallback' "$W_UNION"
expect_turbo 'affected, then full' "$(affected_call "$C1")
$full_call"
expect_packages '3:a,b,c'

reset_controls; at "$C1"; set_affected
run_case 'pull_request: an EMPTY diff is #10057 -- the FULL list, never an empty set' "$REPO" pull_request main "$C0" ''
expect_rc 0
expect_warnings '#10057' "::warning::The diff against merge-base $C1 listed no changed files, which a pull_request cannot legitimately produce; falling back to the full package list for this shard rather than selecting nothing (#10057)."
expect_turbo 'affected, then full' "$(affected_call "$C1")
$full_call"
expect_union 'ran over an empty list' "$(union_lines '(none)')"
expect_packages '3:a,b,c'

reset_controls; at "$F1"
run_case 'pull_request: no base branch in the payload' "$REPO" pull_request '' "$C0" ''
expect_rc 0
expect_warnings 'no base + #6195' '::warning::This pull_request event carries no base branch, so the affected-set diff base cannot be computed.
::warning::Could not resolve merge-base(origin/, HEAD); falling back to the full package list for this shard rather than diffing from the frozen base.sha (#6195).'
expect_turbo 'full only' "$full_call"
expect_union 'not invoked' ''
expect_packages '3:a,b,c'

reset_controls; at "$F1"
if git_q -C "$REPO" rev-parse -q --verify refs/remotes/origin/release > /dev/null; then
  bad 'precondition: origin/release is absent before the fetch case'
else
  ok 'precondition: origin/release is absent before the fetch case'
fi
run_case 'pull_request: a base ref absent locally is fetched, then diffed' "$REPO" pull_request release "$C1" ''
expect_rc 0
expect_warnings '' ''
if git_q -C "$REPO" rev-parse -q --verify refs/remotes/origin/release > /dev/null; then
  ok 'origin/release exists after the run (the fetch happened)'
else
  bad 'origin/release exists after the run (the fetch happened)'
fi
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_packages '1:a'
expect_line "Frozen payload base.sha: $C1  -- release has moved 0 commit(s) since it was frozen"

reset_controls; at "$F1"
run_case 'pull_request: an unfetchable base ref warns twice and falls back' "$REPO" pull_request nope "$C0" ''
expect_rc 0
expect_warnings 'fetch + #6195' '::warning::Could not fetch origin/nope; the merge-base resolution below will decide.
::warning::Could not resolve merge-base(origin/nope, HEAD); falling back to the full package list for this shard rather than diffing from the frozen base.sha (#6195).'
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

reset_controls; at "$F1"; printf '1' > "$FIX/affected-exit"
run_case 'pull_request: a failing `turbo ls --affected` reds the step (bash -e parity), no fallback' "$REPO" pull_request main "$C0" ''
expect_rc 1
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_union 'not reached' ''

# NEGATIVE CONTROL (#16467). The pull_request branch must be exactly what it
# was before push gained a diff base, so it is driven once with the new
# variable set to a REAL, resolvable commit -- the value that would change the
# answer if it leaked -- and pinned to the same base, the same union input and
# the same package set as the first pull_request case above.
reset_controls; at "$F1"
run_case 'pull_request: the push before sha is not read' "$REPO" pull_request main "$C0" '' "$C0"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = merge-base (NOT the before sha)' "$(affected_call "$C1")"
expect_union 'the diff base..HEAD' "$(union_lines packages/a/leaf.ts)"
expect_packages '1:a'
expect_line "Affected-set diff base: $C1  (merge-base of origin/main and HEAD)"
expect_no_line "this push's before sha"

# ── merge_group ─────────────────────────────────────────────────────────────
reset_controls; at "$M"
run_case 'merge_group: affected against the group base_sha, unioned' "$REPO" merge_group '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = base_sha' "$(affected_call "$C1")"
expect_union 'the diff base_sha..HEAD' "$(union_lines packages/a/leaf.ts)"
expect_packages '1:a'
expect_line "Affected-set diff base: $C1  (the merge group's base_sha)"
expect_no_line 'Frozen payload base.sha'

reset_controls; at "$D"; set_affected
run_case 'merge_group: a docs-only group selects NOTHING and warns about nothing' "$REPO" merge_group '' '' "$M"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only -- no fallback to full' "$(affected_call "$M")"
expect_union 'the docs file' "$(union_lines docs/guide.md)"
expect_packages '0:'

reset_controls; at "$C1"; set_affected
run_case 'merge_group: an EMPTY diff is NOT #10057 -- nothing selected, no warning' "$REPO" merge_group '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_no_line '#10057'
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_union 'ran over an empty list' "$(union_lines '(none)')"
expect_packages '0:'

reset_controls; at "$M"; printf 'spec' > "$FIX/union-add"
run_case 'merge_group: the union adds a declaring package and the set ships it' "$REPO" merge_group '' '' "$C1"
expect_rc 0
expect_warnings '' ''
expect_packages '2:a,spec'

reset_controls; at "$M"; printf '1' > "$FIX/union-exit"
run_case 'merge_group: a failed union falls back to the FULL list, loudly' "$REPO" merge_group '' '' "$C1"
expect_rc 0
expect_warnings 'union fallback' "$W_UNION"
expect_turbo 'affected, then full' "$(affected_call "$C1")
$full_call"
expect_packages '3:a,b,c'

reset_controls
if git_q -C "$SHALLOW" cat-file -e "$C0^{commit}" 2>/dev/null; then
  bad 'precondition: the shallow clone lacks C0 before the fetch case'
else
  ok 'precondition: the shallow clone lacks C0 before the fetch case'
fi
run_case 'merge_group: a shallow checkout is deepened, then diffed from the base_sha (#22034)' "$SHALLOW" merge_group '' '' "$C0"
expect_rc 0
expect_warnings '' ''
expect_line "$DEEPEN_LINE"
expect_shallow false "$SHALLOW"
if git_q -C "$SHALLOW" cat-file -e "$C0^{commit}" 2>/dev/null; then
  ok 'C0 is present after the run (the fetch happened)'
else
  bad 'C0 is present after the run (the fetch happened)'
fi
expect_turbo 'affected only, base = base_sha' "$(affected_call "$C0")"
expect_union 'the diff C0..C1' "$(union_lines packages/a/index.ts)"
expect_packages '1:a'

reset_controls; at "$M"
run_case 'merge_group: an unfetchable base_sha warns twice and falls back' "$REPO" merge_group '' '' "$ZEROS"
expect_rc 0
expect_warnings 'fetch + resolve' "::warning::Could not fetch the merge group's base $ZEROS; the resolution below will decide.
::warning::Could not resolve the merge group's base '$ZEROS' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16453)."
expect_turbo 'full only' "$full_call"
expect_union 'not invoked' ''
expect_packages '3:a,b,c'

reset_controls; at "$M"
run_case 'merge_group: no base_sha in the payload' "$REPO" merge_group '' '' ''
expect_rc 0
expect_warnings 'no base + resolve' "::warning::This merge_group event carries no base_sha, so the affected-set diff base cannot be computed.
::warning::Could not resolve the merge group's base '' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16453)."
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

reset_controls; at "$M"; printf '1' > "$FIX/affected-exit"
run_case 'merge_group: a failing `turbo ls --affected` reds the step, exactly as on pull_request' "$REPO" merge_group '' '' "$C1"
expect_rc 1
expect_turbo 'affected only' "$(affected_call "$C1")"
expect_union 'not reached' ''

# NEGATIVE CONTROL (#16467), the merge_group half. Same argument as the
# pull_request control above: a resolvable before sha that is NOT the group's
# base, pinned not to move the answer.
reset_controls; at "$M"
run_case 'merge_group: the push before sha is not read' "$REPO" merge_group '' '' "$C1" "$C0"
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = base_sha (NOT the before sha)' "$(affected_call "$C1")"
expect_union 'the diff base_sha..HEAD' "$(union_lines packages/a/leaf.ts)"
expect_packages '1:a'
expect_line "Affected-set diff base: $C1  (the merge group's base_sha)"
expect_no_line "this push's before sha"

# ── merge_group, cut down to one package (#43502) ───────────────────────────
# ci.yml's Test Core hands the queue's one package over; lint.yml's type check
# hands nothing over and keeps the whole set (every merge_group case above).
# `b` stands for the package, `a` and `c` for the rest of the workspace.
reset_controls; at "$M"; set_affected a b
run_case 'merge_group, one package: the set holds it, and it alone is left' "$REPO" merge_group '' '' "$C1" '' b
expect_rc 0
expect_warnings '' ''
expect_turbo 'affected only, base = base_sha' "$(affected_call "$C1")"
expect_packages '1:b'
expect_line 'The merge queue tests one package: b, one of the 2 selected (#43502).'

reset_controls; at "$M"; printf 'b' > "$FIX/union-add"
run_case 'merge_group, one package: the cross-package union brought it in, so it is left' "$REPO" merge_group '' '' "$C1" '' b
expect_rc 0
expect_packages '1:b'

reset_controls; at "$M"
run_case 'merge_group, one package: the set does not hold it, so NOTHING is left' "$REPO" merge_group '' '' "$C1" '' b
expect_rc 0
expect_warnings '' ''
expect_packages '0:'
expect_line 'The merge queue tests one package, b, and it is not among the 1 selected: nothing to test here (#43502).'

# A selection that cannot be read is the FULL list, which holds the package: its
# tests run. Each way the selection can fail to be read, the cut comes after it.
reset_controls; at "$M"; printf '1' > "$FIX/union-exit"
run_case 'merge_group, one package: a failed union still leaves it' "$REPO" merge_group '' '' "$C1" '' b
expect_rc 0
expect_warnings 'union fallback' "$W_UNION"
expect_packages '1:b'

reset_controls; at "$M"
run_case 'merge_group, one package: an unfetchable base_sha still leaves it' "$REPO" merge_group '' '' "$ZEROS" '' b
expect_rc 0
expect_turbo 'full only' "$full_call"
expect_packages '1:b'

reset_controls; at "$M"
run_case 'merge_group, one package: no base_sha in the payload still leaves it' "$REPO" merge_group '' '' '' '' b
expect_rc 0
expect_turbo 'full only' "$full_call"
expect_packages '1:b'

reset_controls; at "$M"; printf 'not json\n' > "$FIX/affected.json"
run_case 'merge_group, one package: an affected list nobody can parse is the full list, and still leaves it' "$REPO" merge_group '' '' "$C1" '' b
expect_rc 0
expect_turbo 'affected, then full' "$(affected_call "$C1")
$full_call"
expect_packages '1:b'

# With the full list unreadable too there is nothing to cut, and the step reds.
reset_controls; at "$M"; printf 'not json\n' > "$FIX/full.json"
run_case 'merge_group, one package: a full list nobody can parse reds the step, never an empty set' "$REPO" merge_group '' '' "$ZEROS" '' b
expect_rc 1
printf '%s\n' "$full_json" > "$FIX/full.json"

for ev in pull_request push schedule workflow_dispatch; do
  reset_controls; at "$M"
  run_case "$ev: cut down to one package is refused, before turbo" "$REPO" "$ev" main "$C0" '' "$C1" b
  expect_rc 2
  expect_line "::error::OS_SHARD_ONLY='b' on a '$ev' event"
  expect_turbo 'not reached' ''
done

# ── comment and test changes stay in their package (#44100) ─────────────────
# The fake turbo answers what the case tells it to; what is pinned is the diff it
# is HANDED (`code=[…]`, the code changes alone), the package added to its
# answer, and that the union still reads every changed file.
IN_A='packages/a'
printf '%s\n' "$full_json" | sed "s#\"path\":\"a\"#\"path\":\"$IN_A\"#" > "$FIX/full-paths.json"
at "$C1"
printf '{"name":"a"}\n' > "$REPO/$IN_A/package.json"
printf 'test(1);\n' > "$REPO/$IN_A/a.test.ts"
git_q -C "$REPO" add -A
git_q -C "$REPO" commit -q -m 'N0: a with a manifest and a test'
N0=$(git_q -C "$REPO" rev-parse HEAD)
git_q -C "$REPO" update-ref refs/remotes/origin/narrow "$N0"
# change <file> <text>...  -- a commit on N0 that writes each file
change() {
  at "$N0"
  while [ $# -gt 0 ]; do printf '%b' "$2" > "$REPO/$IN_A/$1"; shift 2; done
  git_q -C "$REPO" commit -q -am 'N: a change'
}
narrow_case() {
  cp "$FIX/full-paths.json" "$FIX/full.json"
  run_case "pull_request, narrowed: $1" "$REPO" pull_request narrow "$N0" '' '' '' true
}
narrowed_call() { printf '%s\naffected argv=[ls --affected --output=json] TURBO_SCM_BASE=%s code=[%s]' "$full_call" "$N0" "$1"; }
COMMENT='// What a is.\nexport const a = 2;\n'

reset_controls; set_affected
change index.ts "$COMMENT"
narrow_case 'a comment only -- its own package, no dependents'
expect_rc 0
expect_warnings '' ''
expect_turbo 'handed no code change' "$(narrowed_call '')"
expect_union 'reads the changed file all the same' "$(union_lines "$IN_A/index.ts")"
expect_packages '1:a'
expect_line 'only comments changed'

reset_controls; set_affected a b
change index.ts "// @ts-expect-error wrong on purpose\nexport const a = 2;\n"
narrow_case 'a comment that is a directive is code'
expect_rc 0
expect_warnings '' ''
expect_turbo 'the whole diff, as before the rule' "$(printf '%s\n%s' "$full_call" "$(affected_call "$N0")")"
expect_packages '2:a,b'

reset_controls; set_affected
change a.test.ts 'test(2);\n'
narrow_case 'a test only -- its own package, no dependents'
expect_rc 0
expect_warnings '' ''
expect_turbo 'handed no code change' "$(narrowed_call '')"
expect_packages '1:a'

reset_controls; set_affected a b
change a.test.ts 'test(2);\n' index.ts 'export const a = 3;\n'
narrow_case 'a test and a source file -- the source selects its dependents'
expect_rc 0
expect_turbo 'handed the source alone' "$(narrowed_call "$IN_A/index.ts")"
expect_union 'reads both' "$(union_lines "$IN_A/a.test.ts,$IN_A/index.ts")"
expect_packages '2:a,b'

reset_controls; set_affected; printf 'c' > "$FIX/union-add"
change a.test.ts 'test(2);\n'
narrow_case "a test file that another package's scan reads -- that package runs"
expect_rc 0
expect_union 'reads the test file' "$(union_lines "$IN_A/a.test.ts")"
expect_packages '2:a,c'

reset_controls; set_affected a b
change index.ts "$COMMENT"
printf 'not json' > "$FIX/full-paths.bad"
cp "$FIX/full-paths.json" "$FIX/full-paths.keep"; mv "$FIX/full-paths.bad" "$FIX/full-paths.json"
narrow_case 'the rule fails -- every changed file counts, with a warning'
mv "$FIX/full-paths.keep" "$FIX/full-paths.json"
expect_rc 0
expect_warnings 'says so' '::warning::Could not tell comment and test changes from code changes; every changed file counts for the packages that depend on it (#44100).'
expect_turbo 'the whole diff' "$(printf '%s\n%s' "$full_call" "$(affected_call "$N0")")"
expect_packages '2:a,b'

reset_controls; set_affected a b
change index.ts "$COMMENT"
run_case 'pull_request, not narrowed: a comment counts in full (the type check)' "$REPO" pull_request narrow "$N0" ''
expect_turbo 'the whole diff, and no list of every package' "$(affected_call "$N0")"
expect_packages '2:a,b'

reset_controls; set_affected a b
run_case 'push: a comment counts in full' "$REPO" push '' '' '' "$N0"
expect_turbo 'the whole diff' "$(affected_call "$N0")"
expect_packages '2:a,b'
printf '%s\n' "$full_json" > "$FIX/full.json"

for ev in merge_group push schedule workflow_dispatch; do
  run_case "$ev: narrowing is refused, before turbo" "$REPO" "$ev" '' '' "$N0" "$N0" '' true
  expect_rc 2
  expect_line "::error::OS_SHARD_NARROW='true' on a '$ev' event"
  expect_turbo 'not reached' ''
done
run_case 'pull_request: a value that is not true is refused' "$REPO" pull_request narrow "$N0" '' '' '' yes
expect_rc 2
expect_turbo 'not reached' ''

# ── a shallow checkout (#22034) ─────────────────────────────────────────────
# The jobs check out at depth 1 and fetch HEAD's history in their own step; the
# script's deepen is the guard for a caller without that step. A deepen that
# cannot reach the remote is a red step that never reaches `turbo`, on every
# diffing event: on a shallow clone the full-list fallback would be turbo's
# own silent "all files changed", read as a decision.
for ev in pull_request merge_group push; do
  reset_controls
  case "$ev" in
    pull_request) run_case "$ev: a shallow checkout whose deepen fails refuses, red, before turbo" "$SHALLOW_OFFLINE" "$ev" main "$C0" '' ;;
    merge_group) run_case "$ev: a shallow checkout whose deepen fails refuses, red, before turbo" "$SHALLOW_OFFLINE" "$ev" '' '' "$C0" ;;
    push) run_case "$ev: a shallow checkout whose deepen fails refuses, red, before turbo" "$SHALLOW_OFFLINE" "$ev" '' '' '' "$C0" ;;
  esac
  expect_rc 1
  expect_line "$DEEPEN_LINE"
  expect_line '::error::This checkout is shallow and HEAD'"'"'s history could not be fetched'
  expect_warnings '' ''
  expect_turbo 'never called' ''
  expect_union 'not invoked' ''
  if [ -e "$RT/turbo-ls.json" ]; then bad 'no turbo-ls.json is written'; else ok 'no turbo-ls.json is written'; fi
  expect_shallow true "$SHALLOW_OFFLINE"
done

# The full battery reads no history, so a shallow checkout is left as it is.
reset_controls
run_case 'schedule: a shallow checkout is not deepened -- the FULL list reads no history' "$SHALLOW_SCHEDULE" schedule '' '' '' ''
expect_rc 0
expect_warnings '' ''
expect_no_line "$DEEPEN_LINE"
expect_shallow true "$SHALLOW_SCHEDULE"
expect_turbo 'full only' "$full_call"
expect_packages '3:a,b,c'

# ── Verdict ─────────────────────────────────────────────────────────────────
# #4690: a battery that ran nothing is a failure, never a pass.
# The floor RATCHETS: it was 20/80 when this battery covered three events, and
# it is raised here to what push's own diff base and the two full-battery
# events actually register (#16467). It is a floor, never a target -- a run
# below it means cases stopped running, and the remedy is to find which,
# never to lower the number. Raised again for the shallow-checkout guard
# (#22034): 32/158 -> 36/193, and for the comment and test cases (#44100).
if [ "$cases" -lt 61 ] || [ "$checks" -lt 272 ]; then
  echo "SELFTEST FAILED: only $cases case(s) / $checks check(s) ran -- the battery is short"
  exit 1
fi
if [ "$fail" -ne 0 ]; then
  echo "SELFTEST FAILED ($cases cases, $checks checks)"
  exit 1
fi
echo "all $cases cases passed ($checks checks)"
