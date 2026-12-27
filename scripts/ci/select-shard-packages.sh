#!/usr/bin/env bash
# Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
#
# select-shard-packages -- the Test Core package set, decided from the event.
#
#   OS_SHARD_EVENT_NAME=pull_request OS_SHARD_PR_BASE_REF=main \
#   OS_SHARD_PR_PINNED_BASE_SHA=<sha> RUNNER_TEMP=/tmp/rt \
#     bash scripts/ci/select-shard-packages.sh
#   OS_SHARD_EVENT_NAME=merge_group OS_SHARD_MERGE_GROUP_BASE_SHA=<sha> \
#   RUNNER_TEMP=/tmp/rt bash scripts/ci/select-shard-packages.sh
#   bash scripts/ci/select-shard-packages.selftest.sh   # every branch, offline
#
# Environment in, `$RUNNER_TEMP/turbo-ls.json` out (a `turbo ls --output=json`
# payload, ready for partition-test-shards.mjs), `::warning::` lines out for
# every fallback. Exit 0 on every decided outcome -- a fallback to the full
# list is a decision, not a failure; exit 2 on a usage error; exit 1 when the
# checkout is shallow and HEAD's history cannot be fetched (#22034, below); and
# a failing `turbo ls` exits with turbo's own status, exactly as it did under
# `bash -e` when this text lived inline in ci.yml (see below).
#
# ## What decides the set, per event (#16453)
#
#   pull_request  affected set against merge-base(origin/<base ref>, HEAD),
#                 unioned with the cross-package scans the diff touches.
#   merge_group   affected set against the group's own base --
#                 `github.event.merge_group.base_sha` -- with the same union.
#                 The queue builds each entry as merged onto the current main
#                 (or onto the entry ahead of it) and NAMES that base, so there
#                 is no merge-base to compute and no frozen sha to drift from.
#   push          affected set against the push base -- the last commit a push
#                 run tested, which is the previous push only when that push
#                 had a run of its own (scripts/ci/scheduled-full-run.mjs
#                 HALF 5) -- with the same union (#16467). A push to main gates nobody and re-tests a tree the
#                 merge group has just verified, so re-running the FULL list on
#                 every merge bought coverage nobody read: measured over 60 push
#                 runs, 36 were cancelled by the next merge before they finished.
#                 A ZERO before sha (a branch's first push, or a force-push that
#                 rewrote history) has no previous commit to diff from and falls
#                 back to the FULL list, loudly.
#   schedule      the FULL list. This is the 4-hourly run (#16467, #25771) that keeps
#   workflow_     "main is green" a statement about the WHOLE workspace, and it
#     dispatch    -- not the push run -- is the measurement the shard-timings
#                 refresh reads (scripts/ci/select-shard-timings-run.mjs).
#                 `workflow_dispatch` is the same battery on demand.
#   anything      the FULL list, by falling through every guard below. There is
#     else        no "skip" default in this file.
#
# ## Cut down to one package (#43502)
#
# The merge queue runs the tests of ONE package. ci.yml's `test-plan` and `test`
# jobs hand its name over in `OS_SHARD_ONLY` on merge_group, and the set decided
# above is cut down to that package, or to nothing when the set does not hold
# it. The cut comes LAST, so every fallback to the FULL list still holds the
# package: a selection that cannot be read runs its tests, never skips them.
#
# ⛔ An explicit input, never `if merge_group` in here: lint.yml's workspace type
# check runs this script on merge_group too, and it needs the whole set. ⛔ And
# never on another event: `OS_SHARD_ONLY` set there is a usage error, because a
# pull_request or push run cut down like this would be green over packages nobody
# tested.
#
# ## Comment and test changes stay in their package (#44100)
#
# With `OS_SHARD_NARROW=true` a file whose change is in comments only, or a
# test file, selects its own package and the scans that declare it, not the
# packages that depend on its package: they read built output, and neither is in
# it. scripts/ci/changed-code.mjs decides which files those are and says why; a
# file it cannot tell counts in full, and when it fails every file does.
#
# ⛔ An explicit input for the reason above: the type check needs the whole set.
# ⛔ And pull_request only: the push run on `main` and the scheduled full run
# are the net under this rule, so the variable on another event is a usage error.
#
# An EMPTY affected set on merge_group is legitimate -- a docs-only group has
# nothing to test -- and the plan is then `[]`: no shard starts and the
# `Test Core` gate expects zero credentials, an honest green.
# It is NOT the #10057 case; that guard is pull_request-only, and the comment
# beside it below says why the two cannot be told apart anywhere else.
#
# ## Why this is a script and not the step's `run:` block
#
# The selection used to be ~120 lines of inline shell with `${{ }}` expressions
# in it, which cannot be run anywhere but on a runner -- so a `merge_group`
# branch, which by construction cannot run until the PR is already in the
# queue, could not be proved before it landed. Reading plain environment
# variables instead lets the selftest drive every branch offline with a fake
# `turbo` on PATH, and lets a reviewer run the four event shapes locally.
# The pull_request branch was moved here VERBATIM: its comments, warnings and
# fallbacks (#6195, #10057) are the lines of the original step, and the only
# edits are the variable plumbing at the top and the merge_group additions.
#
# ## The interface
#
#   OS_SHARD_EVENT_NAME             `github.event_name`
#   OS_SHARD_PR_BASE_REF            `github.event.pull_request.base.ref`
#   OS_SHARD_PR_PINNED_BASE_SHA     `github.event.pull_request.base.sha` -- the
#                                   payload's FROZEN base, printed for the drift
#                                   reading and never diffed from (#6195)
#   OS_SHARD_MERGE_GROUP_BASE_SHA   `github.event.merge_group.base_sha`
#   OS_SHARD_PUSH_BEFORE_SHA        the push base ci.yml's `filter` job resolved
#                                   (`--push-base`): the nearest ancestor whose
#                                   push run reached a verdict. Empty when none
#                                   was resolved, which is the FULL list. ⛔ Not
#                                   `github.event.before`: push runs on main
#                                   run one at a time, and the previous push
#                                   may be one no run tested
#   OS_SHARD_ONLY                   merge_group only: the one package name to cut
#                                   the set down to (#43502, above). Empty, the
#                                   default, cuts nothing
#   OS_SHARD_NARROW                 pull_request only: `true` keeps comment and
#                                   test changes in their package (#44100,
#                                   above). Empty, the default, counts every
#                                   changed file in full
#   RUNNER_TEMP                     the runner's temp dir; the outputs land here
#
# Variables absent from the event are empty strings, which is what the runner
# hands over for an expression that does not apply to the event -- so a local
# run sets only the ones its event carries.
set -euo pipefail

if [ -z "${RUNNER_TEMP:-}" ]; then
  echo "usage: RUNNER_TEMP=<dir> OS_SHARD_EVENT_NAME=<event> [OS_SHARD_PR_BASE_REF=… OS_SHARD_PR_PINNED_BASE_SHA=… OS_SHARD_MERGE_GROUP_BASE_SHA=…] bash scripts/ci/select-shard-packages.sh" >&2
  exit 2
fi

# Every path below is repo-relative (`scripts/...`, `pnpm exec`), so stand on
# the repository root whatever directory the caller stood on.
cd "$(git rev-parse --show-toplevel)"

EVENT_NAME="${OS_SHARD_EVENT_NAME:-}"
BASE_REF="${OS_SHARD_PR_BASE_REF:-}"
PINNED_BASE_SHA="${OS_SHARD_PR_PINNED_BASE_SHA:-}"
MERGE_GROUP_BASE_SHA="${OS_SHARD_MERGE_GROUP_BASE_SHA:-}"
PUSH_BEFORE_SHA="${OS_SHARD_PUSH_BEFORE_SHA:-}"
ONLY_PACKAGE="${OS_SHARD_ONLY:-}"
if [ -n "$ONLY_PACKAGE" ] && [ "$EVENT_NAME" != "merge_group" ]; then
  echo "::error::OS_SHARD_ONLY='$ONLY_PACKAGE' on a '$EVENT_NAME' event: only the merge queue may cut the package set down to one package. Every other run would be green over packages nobody tested (#43502)." >&2
  exit 2
fi
NARROW="${OS_SHARD_NARROW:-}"
if [ -n "$NARROW" ] && { [ "$NARROW" != "true" ] || [ "$EVENT_NAME" != "pull_request" ]; }; then
  echo "::error::OS_SHARD_NARROW='$NARROW' on a '$EVENT_NAME' event: it is 'true' on a pull_request or not set. The runs on main are the net under what a pull request leaves out, and select in full (#44100)." >&2
  exit 2
fi
# The sha GitHub sends for "there was no previous commit". Spelled once, matched
# exactly: a PREFIX test would also swallow a real commit whose id starts with
# zeroes, and this value decides whether a run tests the workspace or a diff.
ZERO_SHA='0000000000000000000000000000000000000000'

# ── A SHALLOW CHECKOUT IS DEEPENED FIRST, OR THE STEP FAILS (#22034) ───────
# The jobs that run this script check out at depth 1 and fetch HEAD's history
# and the base branch in their own step ("Fetch this commit's history and the
# base branch" in ci.yml), instead of `fetch-depth: 0`'s every head and tag.
# This is the guard for the day that step is missing. On a shallow clone the
# readers below do not fail, they answer wrong: with the base present but the
# path from HEAD to it cut by the graft, `turbo ls --affected` printed "unable
# to detect git range, assuming all files have changed" and selected every
# package, exit 0 (measured on turbo 2.11.10, a depth-1 merge ref, 131
# packages), and the pull_request merge-base takes the full-list fallback.
#
# So every event that diffs deepens HEAD here, by its sha, without tags. A
# deepen that fails exits 1 with an `::error::`, not the full-list fallback:
# on a shallow clone that fallback would be the same wrong answer, read as a
# decision. The full-battery events read no history and are left alone.
case "$EVENT_NAME" in
  pull_request | merge_group | push)
    if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
      echo "This checkout is shallow: fetching HEAD's history (no tags) before choosing a diff base (#22034)."
      if ! git fetch --no-tags --quiet --unshallow origin "$(git rev-parse HEAD)"; then
        echo "::error::This checkout is shallow and HEAD's history could not be fetched, so no diff base can be trusted here: on a shallow clone \`turbo ls --affected\` selects every package without failing. Refusing to select (#22034)."
        exit 1
      fi
    fi
    ;;
esac

SCM_BASE=''
if [ "$EVENT_NAME" = "pull_request" ]; then
  if [ -z "$BASE_REF" ]; then
    echo "::warning::This pull_request event carries no base branch, so the affected-set diff base cannot be computed."
  else
    # The job's own fetch step already makes this resolve (#22034) — the
    # fetch is the guard for the day that changes, not the normal path.
    #
    # `git cat-file -e` rather than the more idiomatic strict
    # `git rev-parse --verify` spelling. That is history rather than
    # style, and it is written down because it used to be a live
    # hazard: the pre-#6589 check-shard-attestation.mjs classified a
    # job as an aggregate GATE when the script's basename and its
    # `--verify` flag merely CO-OCCURRED as substrings anywhere in
    # the job's joined `run:` text. This job always carries the
    # basename (its `--emit` step at the bottom), so spelling
    # `--verify` anywhere in this step — comments included, since
    # they were part of `run:` — silently reclassified the shard job
    # as a gate.
    #
    # #6589 closed that by construction. Classification is now by
    # INVOCATION: within one command the flag must follow the
    # script's own name as an argument, the test is applied per STEP
    # and never over the job's joined text, and the lexer drops shell
    # comments — all three pinned by that script's `--self-test`,
    # which is why this comment can now name the flag at all. Either
    # spelling is safe here; `git cat-file -e` stays because
    # churning it would buy nothing.
    if ! git cat-file -e "refs/remotes/origin/$BASE_REF^{commit}" 2>/dev/null; then
      git fetch --no-tags --quiet origin "+refs/heads/$BASE_REF:refs/remotes/origin/$BASE_REF" \
        || echo "::warning::Could not fetch origin/$BASE_REF; the merge-base resolution below will decide."
    fi
    # `if !` rather than a bare assignment on purpose: these steps run
    # under `bash -e`, where a failing command substitution kills the
    # step with no message at all.
    if ! SCM_BASE=$(git merge-base "refs/remotes/origin/$BASE_REF" HEAD); then
      SCM_BASE=''
    fi
  fi
fi
# merge_group (#16453): the payload names the base outright, so there is no
# merge-base to compute and no frozen sha to drift from. `base_sha` is an
# ancestor of HEAD -- the queue built HEAD by merging this entry onto it --
# and `git diff base_sha HEAD` is exactly what this entry adds. Every failure
# shape mirrors the pull_request branch above: an absent field, a sha the
# checkout cannot resolve even after a fetch, and further down a failed scan
# all fall back to the FULL list with a `::warning::` naming the reason,
# never to a silent narrower set.
if [ "$EVENT_NAME" = "merge_group" ]; then
  if [ -z "$MERGE_GROUP_BASE_SHA" ]; then
    echo "::warning::This merge_group event carries no base_sha, so the affected-set diff base cannot be computed."
  else
    # HEAD's history (the job's fetch step, or the deepen above) already
    # holds it -- the fetch is the guard for the day that changes, exactly as
    # it is above. Fetched
    # by sha, not by ref: a merge group's base is a commit, and the queue
    # branch it sits on is transient.
    if ! git cat-file -e "$MERGE_GROUP_BASE_SHA^{commit}" 2>/dev/null; then
      git fetch --no-tags --quiet origin "$MERGE_GROUP_BASE_SHA" \
        || echo "::warning::Could not fetch the merge group's base $MERGE_GROUP_BASE_SHA; the resolution below will decide."
    fi
    if git cat-file -e "$MERGE_GROUP_BASE_SHA^{commit}" 2>/dev/null; then
      SCM_BASE="$MERGE_GROUP_BASE_SHA"
    fi
  fi
fi
# push (#16467): the workflow names the base outright, so like merge_group
# there is no merge-base to compute. It is the last commit a push run tested
# (see OS_SHARD_PUSH_BEFORE_SHA above), it is an ancestor of HEAD, and
# `git diff base HEAD` is every merge since that run. Every failure
# shape mirrors the two branches above -- an absent field, the zero sha, a sha
# the checkout cannot resolve even after a fetch -- and every one of them falls
# back to the FULL list with a `::warning::` naming the reason, never to a
# silent narrower set.
#
# ⛔ The zero sha is checked BEFORE the fetch, not left to it. `git fetch origin
# 0000...` fails and `git cat-file -e` then declines, so the fallback would be
# reached either way -- but the log would read "could not fetch", which invites
# someone to go looking for a network fault that never happened. A first push
# and a force-push are not faults; they are events with no previous commit.
if [ "$EVENT_NAME" = "push" ]; then
  if [ -z "$PUSH_BEFORE_SHA" ]; then
    echo "::warning::This push run was handed no push base (ci.yml's push-base step resolved none), so the affected-set diff base cannot be computed."
  elif [ "$PUSH_BEFORE_SHA" = "$ZERO_SHA" ]; then
    echo "::warning::This push event's before sha is all zeroes -- the branch's first push, or a force-push that rewrote history -- so there is no previous commit to diff from."
  else
    # HEAD's history already holds it (#22034); the fetch is the guard for
    # the day that changes. By sha, as on merge_group: after a force-push the
    # previous tip may be unreachable from any ref.
    if ! git cat-file -e "$PUSH_BEFORE_SHA^{commit}" 2>/dev/null; then
      git fetch --no-tags --quiet origin "$PUSH_BEFORE_SHA" \
        || echo "::warning::Could not fetch this push's previous commit $PUSH_BEFORE_SHA; the resolution below will decide."
    fi
    if git cat-file -e "$PUSH_BEFORE_SHA^{commit}" 2>/dev/null; then
      SCM_BASE="$PUSH_BEFORE_SHA"
    fi
  fi
fi
if [ -n "$SCM_BASE" ]; then
  if [ "$EVENT_NAME" = "pull_request" ]; then
    # The drift is printed, not just corrected: nothing in this log ever
    # said which commit the affected diff started from, which is why the
    # decay was invisible.
    DRIFT=$(git rev-list --count "$PINNED_BASE_SHA..$SCM_BASE" 2>/dev/null || echo '?')
    echo "Affected-set diff base: $SCM_BASE  (merge-base of origin/$BASE_REF and HEAD)"
    echo "Frozen payload base.sha: $PINNED_BASE_SHA  -- $BASE_REF has moved $DRIFT commit(s) since it was frozen, and that drift is exactly what this step used to charge to this PR."
  elif [ "$EVENT_NAME" = "push" ]; then
    echo "Affected-set diff base: $SCM_BASE  (this push's before sha)"
  else
    echo "Affected-set diff base: $SCM_BASE  (the merge group's base_sha)"
  fi
  # #44100: turbo diffs the base to a commit that holds the code changes alone;
  # the packages of the other changed files are added to its answer below. Empty
  # is "nothing to narrow", and also what a failure leaves: every file counts.
  CODE_HEAD=''
  if [ -n "$NARROW" ]; then
    if ! pnpm exec turbo ls --output=json > "$RUNNER_TEMP/turbo-ls-all.json" \
      || ! CODE_HEAD=$(node scripts/ci/changed-code.mjs --turbo-head --base "$SCM_BASE" \
           --packages "$RUNNER_TEMP/turbo-ls-all.json" --own "$RUNNER_TEMP/own-packages.json"); then
      echo "::warning::Could not tell comment and test changes from code changes; every changed file counts for the packages that depend on it (#44100)."
      CODE_HEAD=''
    fi
  fi
  if [ -n "$CODE_HEAD" ]; then
    TURBO_SCM_BASE="$SCM_BASE" TURBO_SCM_HEAD="$CODE_HEAD" pnpm exec turbo ls --affected --output=json > "$RUNNER_TEMP/turbo-ls.json"
    if ! node scripts/ci/changed-code.mjs --add-own "$RUNNER_TEMP/own-packages.json" --into "$RUNNER_TEMP/turbo-ls.json"; then
      echo "::warning::Could not add the packages whose own tests or comments changed; falling back to the full package list for this shard (#44100)."
      pnpm exec turbo ls --output=json > "$RUNNER_TEMP/turbo-ls.json"
    fi
  else
    TURBO_SCM_BASE="$SCM_BASE" pnpm exec turbo ls --affected --output=json > "$RUNNER_TEMP/turbo-ls.json"
  fi
  # `turbo ls --affected` answers "which packages does the dependency
  # GRAPH reach from this diff" — and some suites read files the graph
  # does not connect them to. spec's api-methods-batch-conformance scan
  # walks every `*.object.ts` in the monorepo while spec declares no
  # dependency on the packages it judges (nor should it: the scan reads
  # source text precisely to avoid inverting the spec -> * direction).
  # A platform-objects-only diff therefore left it unrun, and #7769
  # landed a violation on `main` that only PRs touching `spec` ever saw.
  # Measured on turbo 2.10.7: 51 packages affected by that diff, spec
  # not among them.
  #
  # So packages that declare a cross-package input radius are unioned
  # back in when the diff touches it. The declarations, and the static
  # detector that refuses to let a new cross-package scan go
  # undeclared, live in the script (`pnpm check:cross-package-test-inputs`).
  #
  # Failure here falls back to the FULL package list, never to the
  # affected-only set: same posture as the merge-base fallback below
  # (#6195), and the same reason — the full list is a strict superset,
  # so doubt costs minutes rather than coverage. This is the FILTER
  # CONTRACT's half 1 applied one layer down.
  if ! git diff --name-only "$SCM_BASE" HEAD > "$RUNNER_TEMP/changed-files.txt" \
    || ! node scripts/check-cross-package-test-inputs.mjs \
         --union-into "$RUNNER_TEMP/turbo-ls.json" \
         --changed "$RUNNER_TEMP/changed-files.txt"; then
    echo "::warning::Could not union cross-package scans into the affected set; falling back to the full package list for this shard."
    pnpm exec turbo ls --output=json > "$RUNNER_TEMP/turbo-ls.json"
  # A fourth signal the failure branches do not cover: a producer that
  # exits 0 with a wrong, plausible, EMPTY answer. Only that `git
  # diff`'s exit STATUS was checked, never its emptiness, so a
  # merge-base resolving to something wrong-but-valid gave an empty
  # changed-file list -> zero affected packages -> a green shard that
  # tested nothing, with every log line reading like a normal quiet PR
  # (#10057). The shard attestation (#6082) does not cover it: it
  # attests "shard N ran and every step passed", which is exactly what
  # a shard that tested nothing does.
  #
  # Empty is decidable as BROKEN here, and only here: a pull_request
  # always differs from its merge-base. At the partitioner zero is
  # frequently the CORRECT answer (a docs-only PR genuinely affects no
  # package, and with 6 shards a small change legitimately leaves
  # shards empty), so a blanket "red on empty" belongs there least of
  # all -- this is the one place selection-failed and nothing-selected
  # can be told apart.
  #
  # Scoping this to pull_request is an explicit test now that merge_group
  # (#16453) and push (#16467) reach this branch too: a merge group whose diff
  # against its base lists nothing is a group whose tree IS its base's tree --
  # already validated as main, nothing new to test -- and a push whose diff
  # against `event.before` lists nothing added no files to `main` (a merge whose
  # tree equals its first parent's, a tag-only push). Both are the honest
  # nothing, not the #10057 shape, which remains pull_request-only: only there
  # is an empty diff impossible by construction.
  elif [ "$EVENT_NAME" = "pull_request" ] && [ ! -s "$RUNNER_TEMP/changed-files.txt" ]; then
    echo "::warning::The diff against merge-base $SCM_BASE listed no changed files, which a pull_request cannot legitimately produce; falling back to the full package list for this shard rather than selecting nothing (#10057)."
    pnpm exec turbo ls --output=json > "$RUNNER_TEMP/turbo-ls.json"
  fi
else
  # Falling back to the FULL package list, never to the frozen
  # base.sha. This is not the #4690 silent-skip anti-pattern: that is
  # about a gate PASSING on input it could not read, and the full list
  # is a strict superset of the affected one — this shard still runs
  # everything it would have run and more. Cost is minutes; the
  # alternative is a red Test Core on a PR with nothing wrong with it.
  # Push builds used to take this branch BY DESIGN, on the argument that a push
  # to main gates nobody and its full run is the ground truth the shard-timings
  # refresh reads. Both halves of that are retired (#16467): the full run cost
  # ~90 machine-hours a day to re-test a tree the merge group had just verified,
  # and 36 of 60 of those runs never finished, so it was not ground truth for
  # anything -- the 4-HOURLY `schedule` run is, and `scripts/ci/select-shard-
  # timings-run.mjs` now reads that event by name. Since #16467 a push lands
  # here only when its `before` sha is absent, zero, or unresolvable, and says
  # so just below; merge groups likewise since #16453. What still takes this
  # branch unconditionally is `schedule`, `workflow_dispatch` and every other
  # event: no guard above assigns them a base, which is the fail-open default.
  if [ "$EVENT_NAME" = "pull_request" ]; then
    echo "::warning::Could not resolve merge-base(origin/$BASE_REF, HEAD); falling back to the full package list for this shard rather than diffing from the frozen base.sha (#6195)."
  fi
  if [ "$EVENT_NAME" = "merge_group" ]; then
    echo "::warning::Could not resolve the merge group's base '$MERGE_GROUP_BASE_SHA' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16453)."
  fi
  if [ "$EVENT_NAME" = "push" ]; then
    echo "::warning::Could not resolve this push's previous commit '$PUSH_BEFORE_SHA' in this checkout; falling back to the full package list for this shard rather than selecting nothing (#16467)."
  fi
  pnpm exec turbo ls --output=json > "$RUNNER_TEMP/turbo-ls.json"
fi

# The queue's cut (#43502): the header says why it is last and why it is an
# input. An unparseable list throws, so the step reds instead of selecting nothing.
if [ -n "$ONLY_PACKAGE" ]; then
  node -e '
    const { readFileSync, writeFileSync } = require("node:fs");
    const [file, only] = process.argv.slice(1);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const before = doc.packages.items.length;
    doc.packages.items = doc.packages.items.filter((item) => item.name === only);
    doc.packages.count = doc.packages.items.length;
    writeFileSync(file, JSON.stringify(doc));
    console.log(
      doc.packages.count > 0
        ? `The merge queue tests one package: ${only}, one of the ${before} selected (#43502).`
        : `The merge queue tests one package, ${only}, and it is not among the ${before} selected: nothing to test here (#43502).`,
    );
  ' "$RUNNER_TEMP/turbo-ls.json" "$ONLY_PACKAGE"
fi
