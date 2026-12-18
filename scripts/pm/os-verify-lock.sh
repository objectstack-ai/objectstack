#!/usr/bin/env bash
# os-verify-lock.sh — the single entry point for this container's shared
# heavy-verify lock (`/tmp/os-heavy-verify.lock`).
#
#   scripts/pm/os-verify-lock.sh -c 'pnpm --filter @objectstack/core test'
#   scripts/pm/os-verify-lock.sh -- pnpm --filter @objectstack/core test
#   scripts/pm/os-verify-lock.sh --status        # holder, how long it has held, the queue,
#                                                # and whether each recorded process still exists
#   scripts/pm/os-verify-lock.sh --depth         # arrival depth vs LOCK_DEPTH_HOLD: exit 0 go, 1 wait
#   scripts/pm/os-verify-lock.sh --show-budget   # the acquisition budget this call would use
#   scripts/pm/os-verify-lock.sh --self-test     # verify this script
#
# Exit codes: 99 means THIS CALL NEVER ACQUIRED the lock (the same code the
# free-hand `flock -E 99` convention this replaces used, so callers migrate
# without changing how they branch). Anything else is the wrapped command's own
# exit code — including a command that itself exits 99, which is why every run
# ends with a VERDICT line naming which of the two happened. Read the verdict
# line, never a bare `$?`.
#
# `--status` is the one mode with an exit code of its own: 3 means the liveness
# control at the foot of its output failed, so it printed no reading at all
# rather than one it cannot stand behind. It takes no lock, so 99 is not
# something it can ever mean. `--depth` shares that 3 and adds 0 (go) and 1
# (wait) -- see `mode_depth`.
#
# A host with no usable `flock` runs in DECLARED UNLOCKED MODE (see the block
# below): the command runs and its own exit code passes through, so 99 keeps
# meaning exactly what it meant — "never got a turn" — and never doubles as
# "this host has no lock". The VERDICT line is where the difference is stated.
#
# ---------------------------------------------------------------------------
# WHY AN ENTRY POINT AND NOT A CONVENTION
#
# The convention it replaces was: `flock -E 99 -w 540 /tmp/os-heavy-verify.lock
# -c '<cmd>'`, with the 540 explained in prose. Three mechanisms were measured
# in this container while that was the whole mechanism:
#
#   1. WAITER ASYMMETRY — the one that makes obeying the rule a losing strategy.
#      `flock(2)` is not FIFO: it grants to whichever waiter happens to be
#      blocked when the lock frees, so the DUTY CYCLE of a waiter decides who
#      wins, not its arrival. A compliant waiter (`-w 540`) is present for nine
#      minutes, times out, goes off to do lock-free work, and comes back — it is
#      absent from the queue for part of every cycle. A waiter that wrote
#      `-w 3000` is continuously resident for fifty. Measured, one container,
#      five live waiters: three exceeded the declared cap, by up to 6x, and the
#      two compliant ones were the ones not verifying. One dev burned 68 minutes
#      over 9 attempts, every one returning 99, and correctly declared its
#      ablation unrun rather than running unlocked.
#
#   2. LONG HOLDERS — a single run held the lock 28+ minutes straight, which
#      lengthens every cycle underneath (1). Nothing made that holder visible
#      except another agent going and looking with `fuser`.
#
#   3. ORPHANED FD HOLDERS — a backgrounded child inherited the caller's lock
#      fd and kept the lock long after the caller was gone (diagnosed in the
#      dev-server lifecycle block of the since-retired scripts/gen-sdui-manifest.sh;
#      scripts/publish-smoke.sh carries the same discipline).
#
# A declared cap that nothing enforces is not a convention when its violators
# win. So the cap moves from prose into the call site: this entry point takes no
# `-w` at all, and the only knob (`OS_VERIFY_LOCK_WAIT`) can lower the budget,
# never raise it. That is (a). Grants are ordered by a ticket file, so presence
# stops deciding winners — (b). And every run reports how long it held, loudly
# past a threshold, so the next long holder names itself instead of waiting to
# be found — (c).
#
# ---------------------------------------------------------------------------
# HOW THE ORDERING WORKS, AND WHAT IT DELIBERATELY DOES NOT DO
#
# `flock` remains the ONLY mutual-exclusion primitive. The ticket queue is
# ADVISORY ORDER layered on top of it and holds no exclusion of its own. That
# split is the whole coexistence story, so it is stated rather than implied:
#
#   - Every entry-point call drops a ticket file named by arrival time into
#     `<lock>.q/`. Only the ticket at the HEAD of the live queue ever calls
#     `flock`; everyone else polls. Head-only means no thundering herd.
#
#     ⚠️ HEADSHIP IS STABLE AMONG ENTRY-POINT CALLERS WITH EXACTLY ONE MEASURED
#     EXCEPTION — A RESUMING SLOT. This bullet used to end "headship is stable
#     — tickets sort by arrival and the ones ahead of you can only disappear."
#     That sentence was TRUE WHEN WRITTEN (47c1021b4, #9921) and was overtaken
#     six days later by the slot mechanism (c312a562e, #12335), which had no
#     reason to come back here and re-read it. A parked slot keeps its ORIGINAL
#     arrival stamp and re-enters the live queue at that stamp on resume ⇒
#     ⭐ A TICKET AHEAD OF YOU CAN APPEAR, not only disappear (#15581).
#
#     ⭐ AND THE EXCEPTION IS BOUNDED — the half that keeps this from being a
#     starvation mechanism. A resuming slot cannot DISPLACE an incumbent head:
#     once a caller leaves the queue loop at `pos == 1` it is blocked inside
#     `flock` and never re-reads its position, so the ordering layer has nothing
#     left to ask it to yield with. The resumed place is delivered against every
#     caller that is merely POLLING, and against nobody else. ⇒ The slip is
#     EXACTLY ONE POSITION, and only ever to the caller already inside `flock`;
#     FIFO among entry-point callers is otherwise intact. Measured three-party
#     trace (#15581): acquisition went newcomer A (already in `flock`), then the
#     returner, then newcomer B — though the returner's stamp was older than
#     both. `--self-test` pins both halves.
#
#     ⛔ THAT ONE-POSITION SLIP IS ACCEPTED, NOT UNNOTICED, and the cost is
#     written down so a later reader knows it was measured rather than missed.
#     The price is one holder's hold: on the ledger AS READ FOR #14944, p50 95s,
#     p90 418s, max 643s — a reading of that ledger at that time, not a constant,
#     and not something this script measures. On a deep queue that is enough to
#     turn a would-be acquisition into an exit 99, on precisely the population
#     the slot exists to protect: the caller that obeyed the cap, left, and
#     came back.
#
#     ⛔ THE OBVIOUS REPAIR DOES NOT CLOSE THE WINDOW, which is why none is
#     attempted here. Having the incumbent head re-check headship after each
#     failed `flock` slice still loses: `SLICE_S` is 30s, so a slot resuming
#     inside the last slice before a release arrives after the check it would
#     have had to win. Tightening further means abandoning blocking `flock` for
#     `flock -n` plus polling — a CONTRACT CHANGE to the ordering layer, which
#     is the maintainer's and not a fix on sight. Known, unfixed boundary,
#     recorded rather than closed (#15581).
#
#   - A LEGACY free-hand `flock` user (an agent still on the old line, or any
#     script that locks this file directly) contends on the same file with the
#     same primitive. Mutual exclusion is unaffected — it cannot corrupt the
#     queue, deadlock it, or run concurrently with an entry-point holder. What
#     it can do is win a grant ahead of the queue head, because it never took a
#     ticket. So during rollout the guarantee degrades to: entry-point callers
#     are FIFO AMONG THEMSELVES, legacy callers behave exactly as they do today,
#     and nobody loses exclusion. `--status` still names a legacy holder (via
#     `fuser`/`lsof`), it just cannot report its duration — it never registered.
#
#   - A waiter that dies, is killed, or times out leaves at most one stale
#     ticket, and a stale ticket cannot wedge the queue: tickets are pruned by
#     liveness (pid present AND its `/proc` start time unchanged, so a reused
#     pid does not resurrect a dead ticket) and by an absolute age bound. If the
#     queue directory cannot be used at all, acquisition FALLS BACK to a plain
#     capped `flock` with a warning: the ordering layer is best-effort, the cap
#     and the exclusion are not.
#
# The lock fd is closed in the wrapped command's child (`9>&-`), so a process
# the command leaves behind cannot inherit the lock — mechanism 3 above.
# Release still belongs to the fd: this script never hand-rolls a lockfile, and
# a kill -9 at any point releases the lock the moment the process dies.
#
# ---------------------------------------------------------------------------
# WHAT THIS LOCK DOES NOT COVER — THE GUARANTEE IS NARROWER THAN THE NAME
#
# What this lock guarantees is: NO CONCURRENT LOCKED HEAVY JOB. What every
# reader has assumed it means is: AN IDLE BOX. Those are not the same sentence,
# and until this block existed nothing anywhere said so.
#
# The gap is not a defect in the acquisition path — exclusion works exactly as
# described above. It is a POPULATION gap. Only what comes through this entry
# point is serialised, and the discipline routes builds and test suites here and
# nothing else. Gate scripts (`pnpm check:*`, the `node scripts/check-*.mjs`
# family) are neither a build nor a suite, so nothing routes them; neither is a
# dev server, a `pnpm install`, a docs build, or any free-hand command a sibling
# agent types at a prompt. All of it runs ALONGSIDE a holder, on the same cores.
# (One gate routes the single step of its own that IS a build: `check:type-check-debt`
# takes this lock around its closure build, #23470. Its reads still run unlocked.)
#
# ⚠️ THE FAILURE MODE IS SILENCE, which is why this is stated and not merely
# true. Nothing is red, nothing is skipped, no verdict changes, and a wall-clock
# absolute taken while holding the lock looks EXACTLY as authoritative as one
# taken on a quiet box. A timing card acquires, believes it has the machine, and
# publishes seconds it never measured the conditions of.
#
# Observed once, in this container, during a real cost measurement (2026-08-25,
# alongside a locked 13m14s hold): a neighbour's UNLOCKED gate script at ~130%
# CPU, with 1-minute load averaging 4.36 and peaking at 6.97 on 4 cores. ⛔ That
# is a HISTORICAL OBSERVATION OF ONE RUN — not a constant, not a prediction, and
# not something this script measures. Do not quote it as current. What is
# durable, and what the messages below carry, is the BOUNDARY; the magnitude on
# any given day is whatever the neighbours happen to be doing.
#
# ⛔ THIS IS A DISCLOSURE, NOT A REPAIR, and the difference is deliberate.
# Routing CPU-heavy gate runs through this entry point would make the name match
# the guarantee — and it would trade every seat's PARALLELISM for contention on
# a resource the lock does not cover today. That trade has since been MEASURED,
# and it came back one-directional: see
# docs/audits/2026-08-verify-lock-gate-routing-measurement.md. Serialising gate
# runs was never the throughput maximum at any concurrency tested (W=1 lost to
# W=4 by 2.38x on an unsaturated box and tied on a saturated one), and every
# routing policy raised the exit-99 rate — the NOT MEASURED outcome — above
# today's 2.0%, best case 4.0%, across a 64-cell sweep. The two heaviest
# families cost 534.5s together against this file's 540s budget, so one routed
# sweep can consume another caller's whole acquisition budget on its own. ⛔ The
# measurement did not decide the policy and this file still implements no
# routing: what is serialised here is unchanged. Nothing here
# refuses, shortens or reshapes a hold on account of coverage: same doctrine as
# the filter preflight and declared unlocked mode — say the true thing loudly,
# never silently narrow what the caller asked for.
#
# Consequence for anyone quoting a number from this wrapper: the seconds are
# SHARED-BOX seconds. State that beside the absolute, or quote RATIOS, which are
# what survived when #11707 re-ran a set of absolutes on another machine.
#
# ---------------------------------------------------------------------------
# THE LOCK IS LINUX-ONLY, AND A HOST WITHOUT `flock` SAYS SO RATHER THAN STOPS
#
# Maintainer ruling, 2026-08-22: the shared verification lock is declared
# Linux-only. `flock` is util-linux; a stock macOS does not ship it, and it is
# the only mutual-exclusion primitive here. On such a host this entry point runs
# in DECLARED UNLOCKED MODE — it runs the command, with no exclusion, and writes
# the degradation into the VERDICT line so it is visible and auditable — instead
# of refusing at exit 99 and leaving the agent with no route at all.
#
# Three properties of that mode, each load-bearing:
#
#   - IT IS NOT A SECOND PRIMITIVE. No lockfile, no PID file, no holder record,
#     no queue ticket — nothing is created that could outlive the process, so
#     there is nothing to reap and `kill -9` stays free. A hand-rolled lockfile
#     was the option this ruling rejected; anything here that needs reaping is
#     that option built by accident.
#
#   - IT BRANCHES ON THE PRIMITIVE, NOT ON THE PLATFORM. The trigger is the
#     FUNCTIONAL flock probe in `preflight` failing — so a Linux container
#     without util-linux degrades the same way, and a macOS host that HAS
#     `flock` (brew) takes the ordinary locked path. `uname` is never consulted.
#
#   - IT IS LOUD, AND IT HANDS OVER THE DISCLOSURE TEXT. Verification that runs
#     unlocked has to be declared in the PR body; two cards did that by hand
#     before this mode existed, and their wording is the official format
#     `unlocked_disclosure` prints — ready to paste, so the declaration is a
#     copy rather than a composition.
#
# Everything above this block is unchanged by that mode: where `flock` works,
# the acquisition path, the ordering layer, the budget and every verdict are
# exactly what they were.
#
# ---------------------------------------------------------------------------
# A CALL MADE FROM INSIDE A HOLD RUNS IN THAT HOLD — IT DOES NOT QUEUE BEHIND IT
#
# A locked command can reach this entry point again: a gate that takes the lock
# around the one step of its own that rewrites `dist/` (`check:type-check-debt`'s
# closure build, #23470), run by a caller who already wrapped the whole gate.
# Nothing here could tell that call from a stranger's. The wrapped command gets
# no lock fd (`9>&-`, mechanism 3 above), a `flock(2)` lock belongs to an open
# file description and not to a process tree, and no marker was exported — so
# the inner call queued behind its own ancestor for its whole budget and exited
# 99. Measured on a private lock: a 6s inner budget, `VERDICT queue-timeout
# (exit 99)`, waiting on the holder that had started it.
#
# So the wrapped command is told whose hold it runs in —
# `OS_VERIFY_LOCK_HELD_BY=<holder pid>:<lock file>`, exported to that command
# and nothing else — and a call carrying it runs its command at once, inside
# that hold, with NESTED on its VERDICT line, when ALL of these hold. Anything
# less queues like any other call, so a wrong "no" costs the old bounded wait
# and never an unlocked run:
#
#   - the marker names THIS lock file: a hold on another lock excludes nothing
#     here;
#   - the holder record names the same pid: it is this lock's registered
#     holder, not a string somebody typed;
#   - that pid is an ANCESTOR of this call. The marker is an inherited string,
#     and a process the wrapped command leaves behind still carries it after the
#     hold has ended. Ancestry is what proves the hold is the one we are inside.
#
# A nested run creates nothing — no ticket, no holder record, no ledger row:
# the hold, its wait and its duration are the outer call's, and the outer call
# records them. The filter preflight and the verdict word still apply to it.
#
# ---------------------------------------------------------------------------
# WHAT `command-exit` CERTIFIES, AND WHY A BATCH GETS A DIFFERENT WORD
#
# Measured 2026-08-25 (#12288), against this wrapper, in this container:
#
#     os-verify-lock.sh -c 'echo one; sh -c "exit 1"; echo three'
#     → VERDICT command-exit 0
#
# A failure in the MIDDLE of that batch is announced as a pass. Nothing is red
# anywhere: the lock was held, the command ran, the verdict says 0. And
# `VERDICT command-exit N` is the exact line every dispatch brief tells a dev to
# quote as proof a suite passed -- so this instrument failed in the GREEN
# direction, on the one line a reviewer is instructed to trust. Same family as
# the restore-leg hazards (#11539, #11648, #12204): an instrument that reports
# success while measuring the wrong thing.
#
# The mechanism is not a defect in the acquisition path. `-c '<string>'` runs
# the string in a shell, and a shell's exit status is its LAST command's. The
# wrapper reported the wrapped command's own exit code, exactly as the contract
# at the top of this file says it does. What was wrong was the WORD:
# `command-exit` reads as a verdict on everything the caller passed, and for a
# `;`-sequenced string it is a verdict on the tail of it.
#
# The card offered three remedies. The two NOT taken are recorded here because
# both look better than they are:
#
#   AGGREGATE THE PER-COMMAND EXITS AND REPORT THE WORST -- rejected twice over.
#   This wrapper never sees per-command exits: it is handed ONE opaque string
#   and hands it to a shell, so aggregating means parsing shell, and a partial
#   shell parser that got `;` inside quotes or a `case` arm wrong would itself
#   be an instrument answering confidently and wrongly -- this card's own
#   defect, shipped by the fix for it. And "worst" is undefined: exit codes are
#   not ordered by severity (is 2 worse than 1? is 143 -- SIGTERM -- worse than
#   either?), and 99 here is not a failure at all but NOT MEASURED. A max() over
#   that set is a number with no meaning.
#
#   MAKE THE STRING'S EXIT MEAN "ALL OF IT PASSED" -- inject `set -e`, or an ERR
#   trap, into the caller's string. Rejected: it changes what the caller's
#   command DOES (`set -e` truncates the batch at the first failure, so the rest
#   of a deliberate sequence never runs), and `set -e`'s own footguns -- an
#   arithmetic expression evaluating to 0, an assignment from a failing
#   substitution -- would turn correct green runs RED. An ERR trap avoids the
#   truncation but not the holes: a failure inside a pipeline's non-final
#   element never fires it, so it would certify the `pnpm test | tee log` case
#   while missing exactly the failure it claimed to catch. This wrapper does not
#   change the meaning of the command it is given.
#
# REFUSING THE BATCH OUTRIGHT (the card's remedy 3) was the closer call, and the
# reason against it is precedent in this file rather than taste. Where this
# wrapper cannot deliver its full guarantee, the maintainer's 2026-08-22 ruling
# on declared unlocked mode chose a LOUD DECLARED DEGRADATION over a refusal
# that leaves the agent with no route -- and the filter preflight below refuses
# only what is CERTAINLY worthless (a command that will measure nothing at all),
# fail-open in every other direction. A batch is not worthless: it runs real
# verification, and only the one-line summary is uncertifiable. A blanket
# refusal would also block correct work -- `-c 'export CI=1; pnpm --filter x
# test'` is sequenced and perfectly answerable -- and this file's doctrine is
# that a wrong refusal is worse than a miss.
#
# So: the run is unchanged, the exit code is unchanged, and the WORD changes.
# A string whose exit status can only be 0 if every part of it exited 0 keeps
# `command-exit`. Anything else prints `batch-last-exit`, which says on its own
# line that it is the last part's exit and not a verdict on the whole, and names
# the repair (`&&`). Neither line can be misquoted as the other -- which is what
# makes the `--self-test` pin possible at all: a mid-batch failure must never
# print `command-exit 0`.
#
# WHAT IS CERTIFIED, STATED NARROWLY SO IT CANNOT BE OVER-READ. `command-exit`
# means: the string is one command, or a chain joined only by `&&`, so bash's
# documented short-circuit semantics make a 0 impossible unless every element of
# that chain exited 0. It does NOT mean no failure can hide anywhere. An element
# that is itself a shell (`bash -c 'a; b'`), a subshell `(a; b)`, or a pipeline
# inside an element still reports only its own last status, and this wrapper
# cannot see inside it. That limit is declared here rather than papered over:
# the whole defect being repaired was a line that claimed more than it measured.
# ---------------------------------------------------------------------------
# THE BASH 3.2 FLOOR, AND WHY A MISSING BUILTIN IS THE WORST FAILURE HERE
#
# `/usr/bin/env bash` is bash 3.2.57 on macOS. A bash 4+/5+ construct in this
# file therefore does not fail on a fringe host; it fails on the ordinary one.
# And it does not fail LOUDLY. Measured against the version of this script that
# used `mapfile` and `EPOCHSECONDS`, run under a bash 3.2.57 built from source
# for the purpose: 4870 error lines in 20 seconds — 1623 acquisition passes,
# ~81 per second — the wrapped command never run, and ZERO `VERDICT` lines. The
# run ended because a 20s `timeout` killed it, not because anything in the
# script concluded. The caller is told to read the verdict, and there was none
# to read.
#
# The mechanism is worth stating because it is what makes the class dangerous
# rather than merely broken: `EPOCHSECONDS` unbound makes `now_s` empty, so
# `deadline` is 540 and `now` is 0, so `((now >= deadline))` is false FOREVER.
# The acquisition budget cannot expire, because the thing that expires it is the
# thing that broke. A missing builtin turns a bounded wait into an unbounded
# spin that burns CPU against the very build the lock exists to protect.
#
# Hence, in this file: no `mapfile`/`readarray`, no bare `EPOCHSECONDS` or
# `EPOCHREALTIME`, no `exec {fd}>` auto-allocation (fd 9 is used explicitly and
# closed in the child), no `${x^^}`/`${x,,}`, no `declare -A`, and no
# `"${arr[@]}"` on a possibly-empty array (fatal under `set -u` before 4.4).
# `--self-test` enforces this both ways: a static scan for the parse-level
# constructs, and a run with `EPOCHSECONDS`/`EPOCHREALTIME` unset and
# `mapfile`/`readarray` disabled, which is what bash 3.2 actually looks like.
#
# Host capabilities are checked up front instead (`preflight`), for the same
# reason: a `flock` that exits 127 on every slice is an unbounded retry, not a
# wait. At second zero, WITH a verdict, is where that has to be decided — a
# silent spin is the one outcome this wrapper must never produce. WHICH verdict
# depends on what failed: a missing clock or an unusable arrival stamp is still
# a refusal (`lock-unusable`, exit 99), because without them the wait itself is
# unbounded; a missing `flock` is the declared unlocked run above, because there
# is nothing left to wait FOR.
# ---------------------------------------------------------------------------

set -uo pipefail

# The declared invariant, in one place: an acquisition wait must fit inside a
# single foreground agent call (harness ceiling: 10 minutes). Everything above
# this is unrepresentable through this entry point — that is the point of the
# entry point, so it is a constant and not an option.
#
# ⛔ THIS IS NOT THE NUMBER TO RAISE, AND THE REASON IS ARITHMETIC RATHER THAN
# TASTE. It was filed as one (#12538): holds on this lock were measured at 1164s
# while the budget is 540s, so "raise the budget above the p95 legitimate hold"
# reads as the obvious repair. It cannot be done. The budget is spent INSIDE one
# foreground agent turn, and that turn is killed at ~600s by a ceiling nothing in
# this file can move. A budget of, say, 1200s does not buy 1200s of waiting; it
# buys a SIGTERM at 600s — no VERDICT line, no ledger record, no NOT MEASURED
# note, the caller left with the one outcome this whole file exists to prevent
# (see the bash 3.2 block above: 20 seconds of spinning and ZERO verdicts). The
# cap at 540s is what keeps the refusal REPORTABLE, with ~60s of headroom for the
# verdict and the ledger append. Raising it converts an honest exit 99 into an
# unreportable exit 143.
#
# So a wait longer than one turn is not a longer BUDGET. It is a place kept
# ACROSS turns — the slot mechanism further down, whose ageing bound is the
# number that actually has to cover a long hold. The card's arithmetic is real;
# it just indicts SLOT_MAX_AGE_S, not this constant.
readonly HARD_CAP_S=540
readonly DEFAULT_WAIT_S=540

# Past this, a holder is loud about itself on release. 15 minutes: the measured
# long holder was 28+, an ordinary targeted package build is well under.
readonly LONG_HOLD_WARN_S="${OS_VERIFY_LOCK_LONG_HOLD_WARN:-900}"

readonly POLL_S=1          # queue poll while not head
readonly SLICE_S=30        # flock slice while head, so waiting still reports
readonly PROGRESS_EVERY_S=30

# `OS_VERIFY_LOCK_FILE` exists so --self-test can run real two-process
# contention without touching the shared lock. Pointing real verification at a
# private lock defeats the serialisation the lock exists for; don't.
LOCK_FILE="${OS_VERIFY_LOCK_FILE:-/tmp/os-heavy-verify.lock}"

# `flock` is the ONLY mutual-exclusion primitive here, so its absence is the
# whole of the degradation: no flock, no exclusion, and the run says so.
# `OS_VERIFY_LOCK_FLOCK` exists so --self-test can drive that path with a flock
# that is missing on purpose. Pointing real verification at a flock that isn't
# one removes the exclusion the lock exists for; don't.
FLOCK_BIN="${OS_VERIFY_LOCK_FLOCK:-flock}"

# See `pid_alive` for what this is, why it exists and why it is announced on
# every invocation. Empty in every real run.
SIM_LIVENESS="${OS_VERIFY_LOCK_SIM_LIVENESS:-}"

QUEUE_DIR="${LOCK_FILE}.q"
HOLDER_FILE="${LOCK_FILE}.holder"
# `OS_VERIFY_LOCK_LEDGER` exists for the same reason `OS_VERIFY_LOCK_FILE` does:
# so --self-test can exercise the recording without writing fixtures into the
# fleet's real measurement record. Pointing real verification at a private
# ledger just makes its runs invisible to `--report`; don't.
LEDGER_FILE="${OS_VERIFY_LOCK_LEDGER:-${LOCK_FILE}.ledger}"
readonly TICKET_MAX_AGE_S=$((HARD_CAP_S + 300))

# How long a PARKED slot keeps the arrival stamp it is holding a place with,
# measured from when it was LAST RELINQUISHED rather than from the original
# arrival — see the ageing paragraph in the slots block below for why the clock
# moved. Long enough that an agent doing lock-free work between attempts still
# finds its place; short enough that a place nobody is coming back for stops
# carrying priority over later arrivals.
readonly SLOT_MAX_AGE_S=$((HARD_CAP_S * 3))

# Past this the ledger stops growing. A record is ~150 bytes, so this is tens
# of thousands of runs; `--report` says so rather than silently reporting on a
# truncated population.
readonly LEDGER_MAX_BYTES=8388608

SELF="${BASH_SOURCE[0]}"
TICKET=""
HOLDING=0
BUDGET_NOTE=""
SLOT_SLUG=""
ARRIVAL_DEPTH=-1
LEDGER_WRITTEN=0
LABEL_FOR_LEDGER="?"
# Which word this run's verdict may use. Decided once, from the command
# string, before anything runs -- see the certification block at the top.
VERDICT_WORD="command-exit"
CERTIFIABLE_NOTE=""

log() { printf 'os-verify-lock: %s\n' "$*" >&2; }

# Seconds since epoch. `EPOCHSECONDS` is bash 5.0+ and is FATAL under `set -u`
# on anything older, so it is read guarded and `date +%s` is the floor. Failing
# loudly (return 1) matters more than returning something: an empty clock is
# what made the acquisition deadline unreachable.
now_s() {
  local s="${EPOCHSECONDS:-}"
  case "$s" in '' | *[!0-9]*) s="$(date +%s 2> /dev/null)" ;; esac
  case "$s" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s' "$s"
}

# Which sub-second clock this host can offer `now_stamp`:
#   ns — `EPOCHREALTIME` (bash 5+) or GNU `date +%s%N`
#   us — perl Time::HiRes (present on stock macOS, where the two above are not)
#   s  — nothing better than whole seconds
# BSD/macOS `date` has no `%N`: it echoes the literal `N`, `printf '%020d'`
# rejects the result, and the ticket filename comes out EMPTY — which is the
# `<queue-dir>/: No such file or directory` line in the bug report. So the
# result of `date +%s%N` is validated rather than assumed.
stamp_resolution() {
  [[ -n "${EPOCHREALTIME:-}" ]] && {
    printf 'ns'
    return 0
  }
  case "$(date +%s%N 2> /dev/null)" in
    '' | *[!0-9]*) ;;
    *)
      printf 'ns'
      return 0
      ;;
  esac
  if perl -MTime::HiRes -e 1 > /dev/null 2>&1; then
    printf 'us'
    return 0
  fi
  printf 's'
}

# Sub-second arrival stamp, zero-padded so plain lexical (glob) order IS arrival
# order. `EPOCHREALTIME` renders its separator per locale, hence the character
# class. On a host with only whole-second resolution the ordering layer degrades
# to per-second FIFO with pid tie-breaks — declared, not silent: `--status` says
# so, and exclusion and the cap are unaffected either way.
now_stamp() {
  local raw='' secs
  case "$(stamp_resolution)" in
    ns)
      raw="${EPOCHREALTIME:-}"
      raw="${raw/[.,]/}"
      case "$raw" in '' | *[!0-9]*) raw="$(date +%s%N 2> /dev/null)" ;; esac
      ;;
    us)
      raw="$(perl -MTime::HiRes -e 'my $t = Time::HiRes::time(); printf "%d%06d000", int($t), int(($t - int($t)) * 1000000);' 2> /dev/null)"
      ;;
  esac
  case "$raw" in
    '' | *[!0-9]*)
      secs="$(now_s 2> /dev/null)" || secs=''
      case "$secs" in '' | *[!0-9]*) secs=0 ;; esac
      raw="${secs}000000000"
      ;;
  esac
  printf '%020d' "$raw"
}

# Is this pid still around? `/proc` where there is one — fork-free, and the
# authoritative answer on Linux — and `kill -0` where there is not (macOS/BSD
# have no `/proc` at all). Same-user only, which is the case here: every agent
# in a container runs as the same user.
pid_alive() {
  # ⛔ TEST-ONLY, AND A LIE ON PURPOSE. `OS_VERIFY_LOCK_SIM_LIVENESS=alive`
  # makes every pid read alive, `=dead` makes every pid read dead. It exists
  # because the ONE failure the liveness control further down is built to catch
  # — a prober broken in the reassuring direction — cannot be produced by
  # arranging real processes, and a control nothing has ever been seen to fail
  # is not a control. Setting it anywhere else makes the ordering layer read
  # dead tickets as waiters (or live ones as corpses); exclusion and the cap are
  # untouched, and every invocation announces it at second zero so that it
  # cannot be set quietly.
  case "$SIM_LIVENESS" in
    alive) return 0 ;;
    dead) return 1 ;;
  esac
  if [[ -d /proc/self ]]; then
    [[ -d "/proc/${1}" ]]
  else
    kill -0 "$1" 2> /dev/null
  fi
}

# A stable ALL-DIGIT identity for a pid's start time, so a reused pid cannot
# resurrect a dead ticket. Two implementations, and they are NOT equivalent:
#
#   Field 22 of /proc/<pid>/stat (Linux) — clock-tick resolution, exact. Strips
#   through the LAST ') ' first: field 2 is the comm, which may itself contain
#   spaces and parens.
#
#   `ps -p <pid> -o lstart=` (macOS/BSD) — WHOLE-SECOND resolution, run through
#   `cksum` because the ticket format is space-separated and `lstart` is not. A
#   pid reused inside the same second is not distinguished, which is strictly
#   weaker; that is why the `/proc` path stays first rather than being replaced.
proc_starttime() {
  local pid="$1" stat rest out
  if [[ -r "/proc/${pid}/stat" ]]; then
    stat="$(< "/proc/${pid}/stat")" || return 1
    rest="${stat##*) }"
    [[ "$rest" != "$stat" ]] || return 1
    awk '{ print $20 }' <<< "$rest"
    return 0
  fi
  # `/proc` exists but this pid has no stat file: the pid is gone, not remote.
  [[ -d /proc/self ]] && return 1
  out="$(ps -p "$pid" -o lstart= 2> /dev/null)" || return 1
  [[ -n "$out" ]] || return 1
  printf '%s' "$out" | cksum | awk '{ print $1 }'
}

# Can ticket liveness be decided AT ALL on this host? If not, the ordering layer
# would prune every ticket including our own on the next scan, we would never
# reach the head, and the loop would re-mint tickets until something killed it.
# Unordered acquisition is the correct answer there — the cap and the exclusion
# do not depend on the queue.
liveness_usable() {
  local mine
  mine="$(proc_starttime "$$" 2> /dev/null)" || return 1
  case "$mine" in '' | *[!0-9]*) return 1 ;; esac
  return 0
}

# --- budget -----------------------------------------------------------------

# Sets BUDGET (seconds) and BUDGET_NOTE. The clamp is the enforcement half:
# a caller asking for more than the cap gets the cap, and gets told.
effective_budget() {
  local want="${OS_VERIFY_LOCK_WAIT:-$DEFAULT_WAIT_S}"
  BUDGET_NOTE=""
  case "$want" in
    '' | *[!0-9]*)
      BUDGET_NOTE="OS_VERIFY_LOCK_WAIT='${want}' is not a number — using the default ${DEFAULT_WAIT_S}s"
      want="$DEFAULT_WAIT_S"
      ;;
  esac
  if ((want > HARD_CAP_S)); then
    BUDGET_NOTE="OS_VERIFY_LOCK_WAIT=${want} exceeds the declared cap — clamped to ${HARD_CAP_S}s (an acquisition wait must fit inside one foreground call)"
    want="$HARD_CAP_S"
  fi
  ((want < 1)) && want=1
  BUDGET="$want"
}

# --- ticket queue -----------------------------------------------------------

queue_usable() {
  mkdir -p "$QUEUE_DIR" 2> /dev/null || return 1
  chmod 1777 "$QUEUE_DIR" 2> /dev/null || true
  [[ -w "$QUEUE_DIR" ]]
}

# ticket file: "<pid> <starttime> <taken-epoch> <label>"
#
# ⭐ THE PLACE IS THE FILENAME, NOT THE THIRD FIELD (#36532). The queue is
# ordered by the filename's sub-second arrival prefix and nothing else, so that
# prefix is the place, and a resumed slot keeps it by keeping its file. The
# third field is the epoch at which the CALL NOW BEHIND THE RECORD took it: for
# a fresh ticket that is its arrival, for a resumed slot it is the resume. That
# is the clock the waiter-age bound below must run on, because what the bound
# catches is a call that outlived its own budget. It used to carry the original
# arrival forward on resume, which read every resumer as over-age a few minutes
# into its second wait; the next scan deleted the ticket and re-minted the
# caller at the back -- so the call that had waited longest was the one that
# never acquired. Writing the resume time into the FIELD, rather than teaching
# the reader a new one, also holds against an older copy of this script in a
# sibling worktree: every copy shares the queue directory, and every copy
# already ages a live ticket from this field. The original arrival, where a
# reader wants it, is read back from the filename (`ticket_arrival_s`).
#
# A PARKED slot writes pid 0 -- there is no process behind it, which is the
# whole point -- so pid 0 is what tells the two kinds apart. It is not a value a
# real ticket can carry: no waiter here runs as pid 0.
#
# In a parked record the STARTTIME field carries the relinquish time instead:
# there is no process, so there is no start time to hold, and the age that
# decides whether the place is still wanted is measured from there (see the
# ageing paragraph in the slots block). The field is reused rather than appended
# because the label is last and must stay last -- a label containing spaces
# cannot be allowed to displace a field. A 0 there means no relinquish time was
# recorded (a record written before this, or one whose clock failed), and those
# age from arrival exactly as they did.
#
# Three states, not two, and the third is why this is a classifier rather than
# the predicate it replaced. `dead` is removed from disk, `active` is queued,
# and `parked` is RETAINED but not queued: retained because its arrival stamp
# is the place it is keeping, not queued because nobody is waiting behind it.
# Collapsing parked into either of the others loses one of those two halves --
# into `dead` and the place is gone, into `active` and a caller that walked
# away blocks the head.
ticket_state() {
  local file="$1" pid start stamp now age
  read -r pid start stamp _ < "$file" 2> /dev/null || {
    printf 'dead'
    return 0
  }
  case "$pid$start$stamp" in
    '' | *[!0-9]*)
      printf 'dead'
      return 0
      ;;
  esac
  now="$(now_s)" || {
    # No clock: say nothing is dead rather than pruning the whole queue on a
    # reading we could not take. Over-retention costs a slower scan; the
    # opposite would delete every waiter's place, our own included.
    printf 'parked'
    return 0
  }
  age=$((now - stamp))
  if [[ "$pid" == 0 ]]; then
    # A parked place ages from when it was PUT DOWN, not from when it was first
    # taken. `start` carries that instant for a parked record; a 0 or an
    # unreadable one falls back to the arrival stamp, which is what every record
    # written before this did. `since` can only move the age DOWN -- the
    # relinquish is never earlier than the arrival -- so a clock that went
    # backwards cannot lengthen a place's life past the arrival-based bound.
    local since="$stamp"
    case "$start" in
      '' | *[!0-9]*) ;;
      *) ((start > since)) && since="$start" ;;
    esac
    age=$((now - since))
    ((age <= SLOT_MAX_AGE_S)) && {
      printf 'parked'
      return 0
    }
    printf 'dead'
    return 0
  fi
  if ! pid_alive "$pid" || [[ "$(proc_starttime "$pid" 2> /dev/null || echo x)" != "$start" ]]; then
    # The process behind this ticket is gone. For an ORDINARY ticket that is
    # the end of it -- prune. For a SLOT it is a DEMOTION to parked, and this
    # is the case that matters most in practice rather than an edge one.
    #
    # Parking is written by the EXIT trap, and a trap is exactly what the real
    # killer here does not run. Measured while building this: a foreground
    # agent turn holding a queued call was killed at its ~10-minute ceiling,
    # the wait was ~210s in, and the ticket was reaped as an ordinary dead one
    # -- so the call that most needed its place kept was the one that lost it.
    # SIGTERM leaves through the trap; SIGKILL, and a harness that kills the
    # process group, do not. A mechanism that only survives the polite exit
    # would advertise a guarantee it does not have.
    #
    # A slot whose owner died IS a place whose owner walked away, which is
    # already exactly what parked means -- so the state is READ from the file's
    # identity rather than requiring the dying process to have written it. It
    # costs nothing and wedges nothing: parked blocks nobody, and the ageing
    # bound below is the same one every other parked place is held to.
    #
    # This shape carries no relinquish time -- the field holds the dead
    # process's real start time -- so it ages from when that dead call TOOK the
    # ticket (its arrival, or its resume), the shorter of the two windows. Stated rather than fixed, because the direction is the safe
    # one: such a place expires EARLIER than a politely parked one, never later,
    # so the worst case is a caller sent to the back, never a line-cut that
    # outlives its bound. It is also transient in practice -- SIGTERM (what the
    # foreground ceiling sends) leaves through the trap and parks properly, and
    # the next resume rewrites the record, so only a slot SIGKILLed on every
    # turn it ever takes stays in this shape.
    case "${file##*/}" in
      *-s?*)
        ((age <= SLOT_MAX_AGE_S)) && {
          printf 'parked'
          return 0
        }
        ;;
    esac
    printf 'dead'
    return 0
  fi
  ((age <= TICKET_MAX_AGE_S)) || {
    printf 'dead'
    return 0
  }
  printf 'active'
}

# Kept for the self-test's liveness cases and for any caller that only wants
# the yes/no: a ticket is "alive" when a process is really waiting behind it.
ticket_alive() {
  [[ "$(ticket_state "$1")" == active ]]
}

# Live tickets, FIFO order, pruning the dead ones on the way past. Parked slots
# are skipped WITHOUT being removed -- they hold a place, they do not hold up a
# queue.
queue_live() {
  local file
  shopt -s nullglob
  for file in "$QUEUE_DIR"/*; do
    [[ -f "$file" ]] || continue
    case "$(ticket_state "$file")" in
      active) printf '%s\n' "$file" ;;
      parked) ;;
      *) rm -f "$file" 2> /dev/null || true ;;
    esac
  done
  shopt -u nullglob
}

# Parked slots only, for --status. A place being kept is fleet state, and state
# nobody can see is how the last mechanism in this file came to need a dispatch
# seat to correlate it by hand.
queue_parked() {
  local file
  shopt -s nullglob
  for file in "$QUEUE_DIR"/*; do
    [[ -f "$file" ]] || continue
    [[ "$(ticket_state "$file")" == parked ]] && printf '%s\n' "$file"
  done
  shopt -u nullglob
}

# Find this call's parked slot, if it left one behind on an earlier turn. The
# slot name lives in the FILENAME rather than the file body so that finding it
# is a glob and not a scan -- and the arrival stamp stays the filename's
# prefix, so a resumed slot keeps sorting exactly where it did.
slot_ticket_path() {
  local file out=''
  shopt -s nullglob
  for file in "$QUEUE_DIR"/*-s"$1"; do
    [[ -f "$file" ]] && out="$file"
  done
  shopt -u nullglob
  [[ -n "$out" ]] && printf '%s' "$out"
}

# The epoch second a ticket's PLACE was taken at, read from its filename -- the
# one part of a record that nothing rewrites. The prefix is `now_stamp`'s
# zero-padded sub-second count, whose resolution is the host's (microseconds
# from `EPOCHREALTIME`, nanoseconds from `date +%s%N`), so the seconds are its
# leading ten significant digits rather than a fixed division. A prefix too
# short to carry an epoch (a hand-made fixture) answers nothing, and callers
# fall back to the record's own field.
ticket_arrival_s() {
  local name="${1##*/}" prefix
  prefix="${name%%-*}"
  case "$prefix" in '' | *[!0-9]*) return 1 ;; esac
  prefix="${prefix#"${prefix%%[!0]*}"}"
  ((${#prefix} >= 13)) || return 1
  printf '%s' "${prefix:0:10}"
}

take_ticket() {
  local label="$1" start existing now0 arrived0
  start="$(proc_starttime "$$" 2> /dev/null || true)"

  # Resume a place kept on an earlier foreground call, if there is one and it
  # has not aged out. The FILE is kept, because its name is the place; the
  # record inside is rewritten for the call now behind it, taken-time included
  # -- see the ticket-format block above for why carrying the original arrival
  # forward in that field cost the resumer the very place it came back for.
  if [[ -n "$SLOT_SLUG" ]]; then
    existing="$(slot_ticket_path "$SLOT_SLUG")"
    if [[ -n "$existing" && "$(ticket_state "$existing")" != dead ]]; then
      # No clock: carry the record's own field forward rather than refuse the
      # resume -- the place is worth more than the freshness of its age.
      now0="$(now_s 2> /dev/null)" || read -r _ _ now0 _ < "$existing" 2> /dev/null || now0=''
      case "$now0" in
        '' | *[!0-9]*) ;;
        *)
          if printf '%s %s %s %s\n' "$$" "$start" "$now0" "$label" > "$existing" 2> /dev/null; then
            TICKET="$existing"
            if arrived0="$(ticket_arrival_s "$existing")"; then
              log "resumed slot '${SLOT_SLUG}' — keeping the place it took $(human_s $((now0 - arrived0))) ago"
            else
              log "resumed slot '${SLOT_SLUG}' — keeping the place it already held"
            fi
            return 0
          fi
          ;;
      esac
    fi
  fi

  if [[ -n "$SLOT_SLUG" ]]; then
    TICKET="${QUEUE_DIR}/$(now_stamp)-s${SLOT_SLUG}"
  else
    TICKET="${QUEUE_DIR}/$(now_stamp)-$$"
  fi
  printf '%s %s %s %s\n' "$$" "$start" "$(now_s)" "$label" > "$TICKET" 2> /dev/null || {
    TICKET=""
    return 1
  }
  return 0
}

# Turn our ticket into a kept place instead of deleting it. Writing pid 0 is
# what makes it parked; the arrival stamp is preserved verbatim, because that
# stamp IS the place. The relinquish time goes where the starttime was -- a
# parked record has no process, so it has no start time, and the age that
# decides whether this place is still wanted runs from here.
#
# A clock that will not answer is not a reason to refuse the park: the place is
# worth more than the freshness of its age. Such a record writes 0 and is aged
# from arrival, exactly as records written before this mechanism are.
park_ticket() {
  local pid0 start0 stamp0 label0 parked_at
  [[ -n "$TICKET" && -f "$TICKET" ]] || return 1
  read -r pid0 start0 stamp0 label0 < "$TICKET" 2> /dev/null || return 1
  case "$stamp0" in '' | *[!0-9]*) return 1 ;; esac
  parked_at="$(now_s 2> /dev/null)" || parked_at=0
  case "$parked_at" in '' | *[!0-9]*) parked_at=0 ;; esac
  printf '0 %s %s %s\n' "$parked_at" "$stamp0" "${label0:-?}" > "$TICKET" 2> /dev/null || return 1
  return 0
}

# Runs on EVERY exit from the acquisition path, the killed ones included --
# which is the case that matters most here. A call cut short by the harness's
# foreground ceiling while queued is precisely the caller that should not lose
# its place, and it has no chance to ask for that on the way out.
cleanup() {
  if [[ -n "$TICKET" ]]; then
    if ((HOLDING == 0)) && [[ -n "$SLOT_SLUG" ]] && park_ticket; then
      : # place kept
    else
      rm -f "$TICKET" 2> /dev/null
    fi
  fi
  if ((HOLDING == 1)); then rm -f "$HOLDER_FILE" 2> /dev/null; fi
  return 0
}

# --- holder reporting -------------------------------------------------------

# holder file: "<pid> <starttime> <acquired-epoch> <label>"
write_holder() {
  local label="$1" start
  start="$(proc_starttime "$$" 2> /dev/null || true)"
  printf '%s %s %s %s\n' "$$" "$start" "$(now_s)" "$label" > "$HOLDER_FILE" 2> /dev/null || true
}

# One line describing whoever holds the lock right now, for a waiter's progress
# output and for --status. Three cases, and it says which one it is: a
# registered entry-point holder (duration known), a legacy holder that never
# registered (named, duration unknown), or free.
holder_line() {
  local pid start stamp label held
  if [[ -f "$HOLDER_FILE" ]] && read -r pid start stamp label < "$HOLDER_FILE" 2> /dev/null; then
    if pid_alive "$pid" && [[ "$(proc_starttime "$pid" 2> /dev/null || echo x)" == "$start" ]]; then
      held=$(($(now_s) - stamp))
      printf 'holder pid %s, held %ss — %s' "$pid" "$held" "${label:-?}"
      return 0
    fi
    rm -f "$HOLDER_FILE" 2> /dev/null || true
  fi
  if lock_is_held; then
    printf 'holder did NOT come through this entry point (no duration available); processes with the lock file open: %s' \
      "$(open_file_pids)"
    return 0
  fi
  printf 'lock is free'
}

# Definitive held/free: a non-blocking acquisition attempt in a child. `fuser`
# alone cannot answer this — it lists every process with the file OPEN, which
# includes the waiters.
lock_is_held() {
  "$FLOCK_BIN" -n -E 99 "$LOCK_FILE" -c true > /dev/null 2>&1
  (($? == 99))
}

# Whoever has the lock file open, for the legacy-holder line. `fuser` is
# util-linux and absent on macOS, so `lsof` is tried too before giving up.
open_file_pids() {
  local out=''
  if command -v fuser > /dev/null 2>&1; then
    out="$(fuser "$LOCK_FILE" 2> /dev/null | tr -s ' ')"
  fi
  if [[ -z "${out// /}" ]] && command -v lsof > /dev/null 2>&1; then
    out="$(lsof -t "$LOCK_FILE" 2> /dev/null | tr '\n' ' ')"
  fi
  [[ -n "${out// /}" ]] && {
    printf '%s' "$out"
    return 0
  }
  printf 'unknown'
}

# Seconds → the same seconds, plus a scaled reading a human can hold. The
# scaled part is a CONVENIENCE and the `%ss` prefix is the fact: every branch
# prints the exact second count first, so no reading here is ever the only
# copy of the number.
#
# ⚠ THE HOUR BRANCH IS NOT COSMETIC SUGAR ON THE MINUTE ONE. Two of this
# script's call sites -- `--report`'s span and the floor it reaches back to --
# are CALENDAR-scale figures, and the question a reader brings to them ("does
# this population cover my hold from the 26th?") is answered by comparing
# against a date. Rendered minute-only, an 8h24m window prints `504m05s` and
# the reader has to divide before they can compare. The report elsewhere
# refuses to leave arithmetic on the page -- the arrival-depth block spells out
# `⇒ waiters already ahead = this minus 1` for exactly this reason -- so
# leaving a division here was the odd one out.
#
# ⛔ The 3600 threshold is deliberate and the sub-hour text is deliberately
# UNTOUCHED: the long-hold warning fires at 900s and `900s (15m00s)` reads
# correctly at minute scale. Widening the hour branch downward would "unify"
# the formats and make that warning worse.
#
# ⛔ bash 3.2 floor: plain arithmetic and `printf` only. In particular the
# minute term is `s % 3600 / 60`, NOT `s / 60` -- the latter is the natural
# typo and it prints 3661s as `1h61m01s`, a well-formed string that is wrong.
human_s() {
  local s="$1"
  if ((s >= 3600)); then
    printf '%ss (%dh%02dm%02ds)' "$s" $((s / 3600)) $((s % 3600 / 60)) $((s % 60))
  elif ((s >= 60)); then
    printf '%ss (%dm%02ds)' "$s" $((s / 60)) $((s % 60))
  else
    printf '%ss' "$s"
  fi
}

# Epoch seconds → a UTC instant a reader can compare against a dated report, or
# NOTHING (return 1) when this host's `date` cannot produce one. Two spellings
# exist and they are not interchangeable: GNU takes `-d @N`, BSD/macOS takes
# `-r N`. ⚠ The failure this guards is not the rejected flag -- it is that on
# macOS `-d` means something else entirely (it sets the DST flag), so
# `date -u -d @N '+…'` there formats NOW and returns a perfectly well-formed
# string for the WRONG INSTANT. A shape check cannot tell that apart from a real
# conversion, so neither spelling is trusted on shape: each is probed against an
# epoch whose answer is known, and only a `date` that turns 0 into 1970-01-01 is
# asked to turn anything else into anything. Same discipline as
# `stamp_resolution` above, for the same reason -- a caller that cannot get a
# right answer here must be handed no answer, never a confident wrong one.
utc_stamp() {
  local fmt='+%Y-%m-%dT%H:%M:%SZ' out
  if [[ "$(date -u -d @0 "$fmt" 2> /dev/null)" == '1970-01-01T00:00:00Z' ]]; then
    out="$(date -u -d "@${1}" "$fmt" 2> /dev/null)"
  elif [[ "$(date -u -r 0 "$fmt" 2> /dev/null)" == '1970-01-01T00:00:00Z' ]]; then
    out="$(date -u -r "$1" "$fmt" 2> /dev/null)"
  else
    return 1
  fi
  case "$out" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z)
      printf '%s' "$out"
      return 0
      ;;
  esac
  return 1
}

# --- the liveness reading ---------------------------------------------------
#
# ⭐ WHY THIS IS A READING AND NOT A FOURTH OPINION. Measured 2026-09-13
# (#17966), one dispatch seat, one round: a dev whose turn had ENDED WHILE
# WAITING was still listed `running` by the harness, `--status` said the lock
# was free and the queue empty, and a queued message never woke it. Three
# instruments, three definitions, and the truth took a fourth reading typed by
# hand — `ps -e` showing zero node/vitest/pnpm processes NEXT TO two pids known
# to be alive. Thirty-three minutes of a batch slot were spent waiting on a
# corpse, and it was caught only because somebody thought to take that reading.
#
# What is added here is ONE COMMAND answering, for a reader who already runs
# `--status`: is the process behind each of this lock's records still there?
#
# ⚠ WHAT IT JUDGES, NARROWLY, SO IT CANNOT BE OVER-READ: the HOLDER RECORD and
# the TICKETS. Nothing else. A process that never reached this lock leaves
# nothing here, so `no records to judge` is NOT an all-clear — it is the same
# boundary the `covers:` block declares, and the measured instance was exactly
# that shape. The block prints that sentence rather than leaving an absence to
# be read as good news, which is how the 33 minutes were spent.
#
# ⭐ THE ADDITION IS THE DEAD ONES, AND THE ORDER IS THE MECHANISM.
# `holder_line` and `queue_live` already decide this very question for the grant
# logic — and both then DELETE the record and say nothing about it. That is
# right for ordering (a dead ticket must not wedge the queue) and it is exactly
# why the reading a seat needs was never on the page: by the time `--status`
# prints, the evidence that a run died holding this lock has been reaped
# silently. So the snapshot is taken BEFORE those two run, and every verdict is
# printed from it.
#
# ⛔ NOTHING HERE PRUNES, GRANTS OR DECIDES. It reads and it reports; pruning
# stays with the paths that own it. A reading that reaped what it reported would
# be a second definition of liveness competing with the grant logic's — this
# card's own defect, rebuilt one layer up.

# Every record this lock keeps, captured verbatim BEFORE anything prunes one.
# One snapshot line per record: "<kind> <name> <pid> <start> <stamp> <label...>".
# The label is last because it is the only field that can contain a space; the
# four before it are digits or a single `-` standing in for a field the record
# did not carry, so the field COUNT is stable whatever is on disk and a
# malformed record is REPORTED rather than dropped.
LIVENESS_SNAPSHOT=""

liveness_snapshot() {
  local file pid start stamp label
  LIVENESS_SNAPSHOT=""
  if [[ -f "$HOLDER_FILE" ]]; then
    pid=''
    start=''
    stamp=''
    label=''
    read -r pid start stamp label < "$HOLDER_FILE" 2> /dev/null || true
    LIVENESS_SNAPSHOT="holder - ${pid:--} ${start:--} ${stamp:--} ${label:-?}"$'\n'
  fi
  if [[ -d "$QUEUE_DIR" ]]; then
    shopt -s nullglob
    for file in "$QUEUE_DIR"/*; do
      [[ -f "$file" ]] || continue
      pid=''
      start=''
      stamp=''
      label=''
      read -r pid start stamp label < "$file" 2> /dev/null || true
      LIVENESS_SNAPSHOT="${LIVENESS_SNAPSHOT}ticket ${file##*/} ${pid:--} ${start:--} ${stamp:--} ${label:-?}"$'\n'
    done
    shopt -u nullglob
  fi
  return 0
}

# ⭐ THE READING CARRIES ITS OWN CONTROL, OR IT IS NOT A READING. A prober broken
# in the ALIVE direction reports every corpse as running — an instrument
# answering confidently, wrongly, and in the reassuring direction, which is the
# shape this whole card is about. So both directions are proved in the same
# output, against pids whose answer is known before the test is run:
#
#   ALIVE leg — this very process. Anything that reads it as dead cannot be
#   trusted to read anything else.
#
#   DEAD leg — a child this call started and REAPED. It existed and it is gone,
#   and `wait` guarantees the kernel released it before the check. A
#   never-allocated pid would be cheaper and weaker: it never exercises the
#   transition every verdict here is about.
#
# A pid can be REUSED between the reap and the check — an alive reading through
# no fault of the instrument — so the dead leg retries before concluding.
#
# ⛔ A FAILED CONTROL PRINTS NO READING AT ALL — not a reading with a caveat, and
# not merely no verdicts. Every holder, waiter and parked line `--status` prints
# is decided by this same `pid_alive`, so an unlit prober invalidates the whole
# listing and `--status` refuses it entire, naming which leg failed.
readonly LIVENESS_REFUSAL_EXIT=3
LIVENESS_CONTROL_LINE=""
LIVENESS_IDENTITY_READABLE=0

liveness_control() {
  local dead='' attempt
  LIVENESS_CONTROL_LINE=''
  LIVENESS_IDENTITY_READABLE=0
  liveness_usable && LIVENESS_IDENTITY_READABLE=1
  if ! pid_alive "$$"; then
    LIVENESS_CONTROL_LINE="instrument: NOT LIT — this prober reads its OWN pid ($$) as DEAD, so nothing it could say about any other pid is worth reading."
    return 1
  fi
  for attempt in 1 2 3; do
    (exit 0) &
    dead=$!
    wait "$dead" > /dev/null 2>&1 || true
    if ! pid_alive "$dead"; then
      if ((LIVENESS_IDENTITY_READABLE == 1)); then
        LIVENESS_CONTROL_LINE="instrument: lit — own pid $$ reads ALIVE, a child this call started and reaped (pid ${dead}) reads DEAD, and start times are readable here, so a reused pid is told apart from the original."
      else
        LIVENESS_CONTROL_LINE="instrument: lit for PRESENCE ONLY — own pid $$ reads ALIVE and a child this call reaped (pid ${dead}) reads DEAD, but this host will not give a pid's start time, so a REUSED pid cannot be told from the original and every verdict below is presence-only."
      fi
      return 0
    fi
  done
  LIVENESS_CONTROL_LINE="instrument: NOT LIT — a child this call started and reaped (pid ${dead}) still reads ALIVE after 3 attempts. That is precisely the failure this control exists for: a prober broken this way reports every corpse as running."
  return 1
}

# One verdict line per record, each naming the pid so a reader can carry it
# straight to the process table.
liveness_verdict() {
  local kind="$1" name="$2" pid="$3" start="$4" stamp="$5" label="$6" now="$7"
  local subject verb gone reap ident age='' at='' since_live='' since_rec='' agetxt nowstart
  case "$kind" in
    holder)
      subject='liveness holder'
      verb='holding'
      gone='the run recorded as holding this lock is gone'
      reap='the grant path prunes this record, so this is the one reading you get'
      ;;
    *)
      subject="liveness waiter ticket ${name}"
      verb='waiting'
      gone='nothing is waiting behind this ticket'
      reap='the next queue scan prunes it, so this is the one reading you get'
      ;;
  esac
  case "$stamp" in
    '' | *[!0-9]*) ;;
    *)
      case "$now" in
        '' | *[!0-9]*) ;;
        *) age="$(human_s $((now - stamp)))" ;;
      esac
      at="$(utc_stamp "$stamp" 2> /dev/null || true)"
      ;;
  esac
  agetxt="${age:-an unknown time}"
  if [[ -n "$at" ]]; then
    since_live=", since ${at}"
    since_rec=", at ${at}"
  fi
  if ((LIVENESS_IDENTITY_READABLE == 1)); then
    ident=' and still the same process (start time matches the record)'
  else
    ident=" (presence only — this host will not give a pid's start time, so a reused pid would read the same)"
  fi
  case "$pid" in
    '' | *[!0-9]*)
      printf '%s: UNREADABLE RECORD — the pid field reads %s, so nothing here can be judged — %s\n' \
        "$subject" "$pid" "$label"
      return 0
      ;;
  esac
  if [[ "$pid" == 0 ]]; then
    printf 'liveness parked %s: pid 0 — BY DESIGN no process to judge; a place kept, not a waiter, taken %s ago%s — %s\n' \
      "$name" "$agetxt" "$since_rec" "$label"
    return 0
  fi
  if ! pid_alive "$pid"; then
    printf '%s: pid %s DOES NOT EXIST — %s; the record was written %s ago%s, and %s — %s\n' \
      "$subject" "$pid" "$gone" "$agetxt" "$since_rec" "$reap" "$label"
    return 0
  fi
  nowstart="$(proc_starttime "$pid" 2> /dev/null || true)"
  if ((LIVENESS_IDENTITY_READABLE == 1)) && [[ "$start" != '-' && -n "$nowstart" && "$nowstart" != "$start" ]]; then
    printf '%s: pid %s EXISTS BUT IS NOT THE RECORDED PROCESS (start time %s recorded, %s now) — %s and its pid has been reused; %s — %s\n' \
      "$subject" "$pid" "$start" "$nowstart" "$gone" "$reap" "$label"
    return 0
  fi
  printf '%s: pid %s ALIVE%s — %s %s%s — %s\n' \
    "$subject" "$pid" "$ident" "$verb" "$agetxt" "$since_live" "$label"
  return 0
}

liveness_verdicts() {
  local kind name pid start stamp label now n=0
  now="$(now_s 2> /dev/null)" || now=''
  while IFS=' ' read -r kind name pid start stamp label; do
    [[ -n "${kind:-}" ]] || continue
    n=$((n + 1))
    liveness_verdict "$kind" "$name" "$pid" "$start" "$stamp" "${label:-?}" "$now"
  done <<< "$LIVENESS_SNAPSHOT"
  if ((n == 0)); then
    printf 'liveness: no records to judge — this lock has no holder and no tickets.\n'
    printf '          ⚠ That is NOT evidence that whatever you are waiting on is alive. A\n'
    printf '          process that never reached this lock leaves nothing here to judge,\n'
    printf '          which is the exact shape #17966 measured: the harness said running,\n'
    printf '          this command said free and empty, and the process was already dead.\n'
    printf '          Read the process table next to a pid you KNOW is alive before you\n'
    printf '          conclude anything about a run that left no record here.\n'
  fi
  return 0
}

# --- the ledger -------------------------------------------------------------
#
# WHY A LEDGER AND NOT MORE STDERR.
#
# Every number this wrapper already knows -- how long a call queued, how long
# it held, how deep the queue was when it arrived -- is printed to the stderr
# of ONE agent and then gone. That is the reason contention on this lock could
# only ever be characterised anecdotally: each agent sees its own bad luck, and
# establishing that the bad luck is systemic took a dispatch seat correlating
# three devs' reports by hand across one shift. A per-run line that nobody
# keeps cannot answer "which command dominates hold time", which is the only
# question that says where a fix should go.
#
# So each terminal outcome appends ONE record here, and `--report` aggregates
# them. Two properties are deliberate:
#
#   - IT RECORDS THE NON-RUNS TOO. A `queue-timeout` and a `lock-unusable` are
#     the records that matter most, because they are the ones whose evidence
#     otherwise vanishes: the run produced no output to keep, and the next
#     reader is left with whatever older artifact is lying around. A ledger
#     that only recorded successful acquisitions would make the fleet look
#     healthier the more it starved.
#
#   - IT NEVER FAILS THE CALL. Every write is best-effort and its failure is
#     swallowed. This file exists to measure verification, and a measurement
#     apparatus that can redden a gate has become part of the thing it
#     measures. An unwritable /tmp loses records; it does not lose runs.
#
# Format: one line, space-separated `key=value` with the free-text label LAST,
# so a label containing spaces cannot displace a field. Appends are a single
# short `printf` to an O_APPEND fd, which is atomic on Linux for writes this
# size -- concurrent agents interleave records, never characters.
ledger_append() {
  local outcome="$1" waited="$2" held="$3" rc="$4" label="$5" ts size
  ((LEDGER_WRITTEN == 1)) && return 0
  LEDGER_WRITTEN=1
  ts="$(now_s 2> /dev/null)" || ts=0
  case "$ts" in '' | *[!0-9]*) ts=0 ;; esac
  if [[ -f "$LEDGER_FILE" ]]; then
    size="$(wc -c < "$LEDGER_FILE" 2> /dev/null | tr -d ' ')"
    case "$size" in
      '' | *[!0-9]*) ;;
      *) ((size > LEDGER_MAX_BYTES)) && return 0 ;;
    esac
  fi
  # Newlines and tabs would break the one-record-per-line contract; the label
  # is a command string and can contain either.
  label="$(printf '%s' "$label" | tr '\n\t' '  ' | cut -c1-200)"
  printf '%s outcome=%s waited=%s held=%s depth=%s rc=%s pid=%s label=%s\n' \
    "$ts" "$outcome" "$waited" "$held" "$ARRIVAL_DEPTH" "$rc" "$$" "$label" \
    >> "$LEDGER_FILE" 2> /dev/null || true
  chmod 666 "$LEDGER_FILE" 2> /dev/null || true
  return 0
}

# --- the boot marker --------------------------------------------------------
#
# WHY A SECOND FILE, WHEN THERE IS ALREADY A LEDGER.
#
# The ledger's population begins where the ledger FILE begins, and WHY it
# begins there is uncharacterised: on this fleet the file, and every record in
# it, has been measured PREDATING the boot `/proc/uptime` reports -- twice, on
# two boxes, each reading carrying both of its controls. Two same-direction
# readings disqualify a mechanism; they do not establish its negation, so
# nothing in this file claims one, and the slots block and `--report`'s scope
# block both state the floor as what it provably is and leave the reason
# unasserted. THAT WORDING IS CORRECT AND THIS BLOCK DOES NOT TOUCH IT.
#
# What this block adds is the only thing that could ever retire it: a
# measurement that accumulates as a SIDE EFFECT of the fleet running normally.
# Maintainer ruling, 2026-08-29: a piggyback passive marker, no dedicated
# multi-container restart campaign. The form is the point -- the measurement
# happens because of what gets typed, not because someone remembers to run it.
#
# ⛔ IT IS DELIBERATELY NOT PART OF THE LEDGER, for two independent reasons:
#
#   1. `LEDGER_MAX_BYTES` GATES THE LEDGER'S APPENDS. Note the shape: past the
#      bound `ledger_append` returns early -- it does not trim, roll or rotate,
#      so nothing is truncated and NEW records simply stop being written. A boot
#      record living there would stop being written at exactly the point the
#      population became long enough to be worth reading.
#   2. `--report` parses the ledger as one record per RUN. This is one record
#      per distinct BOOT, which is a different population; interleaving them
#      would put a row in every outcome census that is not a run.
#
# ⭐ WHERE IT LIVES, AND WHY THAT LOCATION IS THE MEASUREMENT. The marker sits
# beside the lock, in the same directory as the ledger it is about -- so it is
# ITSELF subject to whatever happens to that directory across a reset. That is
# the point and not an oversight: a marker written somewhere known-durable
# would measure nothing at all. It must be somewhere (a) no size bound of this
# file's can stop it being written, (b) normal operation writes without anyone
# remembering, and (c) exposed to the phenomenon under study.
#
# ⭐ WHAT ONE RECORD CARRIES, AND WHY EVERY FIELD IS THERE. A reading without
# its controls is not a reading -- the two existing observations each carried
# both, in one command, and this file's records carry the same two plus the
# identity fields that let readings from different boxes be told apart:
#
#   bootid=      the kernel's own boot identity (`/proc/sys/kernel/random/boot_id`,
#                truncated). This is the KEY: it is exact, needs no clock
#                arithmetic and no tolerance. Where it is unavailable the key
#                falls back to the derived boot with a tolerance, and the field
#                records `-` so a reader knows which key was used.
#   boot= up=    the derived boot (now minus `/proc/uptime`) and the uptime it
#                came from -- the same quantity both existing readings used.
#   btime=       NEGATIVE CONTROL, half one. The kernel's own record of when it
#                booted (`/proc/stat`). If this and `boot=` disagree by more
#                than rounding, the wall clock moved and the reading is suspect.
#   pid1after=   NEGATIVE CONTROL, half two. Seconds between the derived boot
#                and PID 1's start. A small positive number says the PROCESS
#                TREE restarted with the clock -- so a marker file older than
#                the boot means the FILESYSTEM did not restart with them, not
#                that the clock is wrong. Both existing readings recorded
#                0.27-0.32s here. ⚠ It can come out slightly NEGATIVE: the
#                derived boot is a whole-second subtraction against a
#                centisecond uptime, so it and `btime` can disagree by a
#                second, and a PID 1 that started 0.46s in then reads -0.54.
#                That is rounding, not disagreement -- what the control says
#                is that the number is SMALL, in either direction.
#   pos=         POSITIVE CONTROL. A file written at this instant, read back
#                through the same `stat` and compared against the same derived
#                boot, must read `after`. If it ever reads `before`, the
#                comparison is not live and every `markerpre=` in this file is
#                worthless. This is the field that makes a `yes` a reading.
#   prev=        THE EVIDENCE ITSELF, and the strongest field here because it
#                is pure CONTENT rather than a filesystem timestamp: the boot
#                identity recorded on the previous line of this same file. If
#                it names a DIFFERENT boot, this file was present before that
#                restart and is being appended to after it -- the marker
#                outlived the restart, with no clock comparison involved.
#   markerbirth= markerpre=   this file's own birth (`stat %W`) and whether it
#                predates the derived boot -- the timestamp-based corroboration
#                of `prev=`, and the row the two existing readings printed.
#                ⚠ Both read `-` on a container's FIRST record, and correctly:
#                the marker is created by that very append, so at the moment of
#                measurement there was no marker to date. It says the same
#                thing `prev=-` says.
#   ledgerbirth= ledgerpre=   the same two for the LEDGER, which is a second
#                marker with an independent lifetime, and the exact row those
#                two readings were filed over.
#   fs=          the filesystem type under the marker. Recorded, not reasoned
#                from: it is an input to a future conclusion, never a
#                substitute for one.
#   machine=     a truncated `/etc/machine-id`, so readings carried off two
#                boxes can be told apart -- and so a FRESH marker on a box that
#                previously reported one is distinguishable from a first run on
#                a new box. See the limits block in `--report`: that
#                distinction cannot be made on-box, because a wipe takes the
#                history with it.
#
# ⛔ WHAT IT COSTS, WHICH IS THE CONSTRAINT IT WAS BUILT UNDER. This runs on
# EVERY invocation of this script, in every agent container. #12783's triage
# fenced ledger persistence under two constraints -- this file must create
# nothing that outlives a process and needs REAPING, and it must never redden a
# gate -- and both bind here:
#
#   - The common path FORKS NOTHING on bash 5.0+, which is what the fleet runs.
#     It reads `/proc/uptime` and the boot id with the `read` builtin, reads
#     this file with ONE builtin read, compares, and returns; nothing is
#     written, because on all but the first run of a boot there is nothing to
#     record. Below 5.0 it costs exactly one command substitution -- the
#     `now_s` fallback in `boot_derive`, and that is the only one there is.
#     Measured on this fleet, A/B against the same file without it, worst case
#     (`--show-budget`, which does nothing else): +1.2 to 1.5 ms per
#     invocation, of which ~1.1 ms is bash PARSING the added source and
#     ~0.2-0.8 ms is the mechanism. Against a run that holds this lock for tens
#     to hundreds of seconds that is under one part in a hundred thousand.
#   - A record is appended ONCE PER BOOT, not once per run, so the file grows
#     by one line per restart and is bounded besides.
#   - NOTHING HERE NEEDS REAPING. Two fixed paths, exactly as `.holder` and
#     `.ledger` already are: the marker is append-only and bounded, the probe
#     is overwritten in place and never grows. Neither accumulates a file per
#     process, which is what that fence was against.
#   - EVERY WRITE IS BEST-EFFORT and every failure is swallowed, exactly as the
#     ledger's are. An unwritable path loses records; it does not lose runs.
#     A measurement apparatus that can redden a gate has become part of the
#     thing it measures.
#
# ⚠️ CONCURRENCY. Several agents in one container invoke this concurrently.
# Appends are a single short `printf` to an O_APPEND fd, well under PIPE_BUF,
# which is atomic on Linux -- the same argument the ledger's format rests on,
# so records interleave and never tear. The read-then-append sequence is NOT
# atomic and deliberately takes no lock (a lock round-trip here would cost more
# than the measurement): two runs that both notice the same new boot can each
# append a record for it. That is benign and is stated rather than prevented --
# `--report` groups by boot identity, so a duplicated boot reads as one boot,
# and a duplicate carries its own controls anyway.
# `OS_VERIFY_LOCK_BOOTS` exists for exactly the reason `OS_VERIFY_LOCK_LEDGER`
# does: so --self-test can drive the recording -- including the paths where it
# CANNOT write -- without putting fixtures into the fleet's real measurement
# record. Pointing real verification at a private marker just makes its boots
# invisible to `--report`; don't.
BOOTS_FILE="${OS_VERIFY_LOCK_BOOTS:-${LOCK_FILE}.boots}"
BOOTS_PROBE="${BOOTS_FILE}.probe"

# Past this the marker stops recording, same doctrine and same honesty as
# LEDGER_MAX_BYTES: a record is ~230 bytes, so this is several hundred boots,
# and `--report` says so rather than presenting a stopped file as a whole
# history.
readonly BOOTS_MAX_BYTES=65536

# Only used on a host with no boot id, where the key is the derived boot and
# that number jitters by a second or so between runs (whole-second `now_s`
# against a centisecond uptime). Generous, because boots are hours apart and a
# false "new boot" costs a spurious record while a missed one costs a reading.
readonly BOOT_SAME_TOLERANCE_S=120

BOOT_DERIVED=''
BOOT_UPTIME=''
BOOT_ID=''
BOOTS_LAST_ID=''
BOOTS_LAST_BOOT=''

# ⭐ THE INSTRUMENT, factored out so the self-test can drive BOTH of its answers
# with injected numbers. Every `pre` verdict in the marker file is this
# function; a `yes` that could not have been a `no` is not a reading, and the
# only way to show `no` was reachable is to reach it.
ts_vs_boot() {
  local ts="$1" boot="$2"
  case "$ts" in '' | *[!0-9]*) printf '%s' '-'; return 0 ;; esac
  case "$boot" in '' | *[!0-9]*) printf '%s' '-'; return 0 ;; esac
  # A birth time of 0 is `stat`'s way of saying this filesystem does not record
  # one. Read as an instant it is 1970, which would answer `before` on every
  # host that cannot answer at all -- the single most dangerous wrong answer
  # this function could give, because it is the one the card is about.
  ((ts == 0)) && { printf '%s' '-'; return 0; }
  ((ts >= boot)) && { printf 'after'; return 0; }
  printf 'before'
  return 0
}

# Does a file stamped `ts` PREDATE the boot -- the one sentence this whole
# mechanism accumulates. The inversion is its own function rather than folded
# into `ts_vs_boot`, so the instrument keeps one meaning and this verdict can
# be driven to all three of its answers by the self-test without needing a
# filesystem that does or does not record birth times.
pre_verdict() {
  case "$(ts_vs_boot "$1" "$2")" in
    before) printf 'yes' ;;
    after) printf 'no' ;;
    *) printf '%s' '-' ;;
  esac
  return 0
}

# Derived boot and boot identity for THIS moment. Returns 1 -- and the whole
# mechanism then does nothing at all, no file, no probe, no cost -- on any host
# without `/proc/uptime`, which is the macOS hosts this file's bash-3.2 floor
# exists for.
boot_derive() {
  local up rest nowts raw
  BOOT_DERIVED=''
  BOOT_UPTIME=''
  BOOT_ID=''
  [[ -r /proc/uptime ]] || return 1
  read -r up rest < /proc/uptime 2> /dev/null || return 1
  up="${up%%.*}"
  case "$up" in '' | *[!0-9]*) return 1 ;; esac
  # ⭐ The guarded `EPOCHSECONDS` read is `now_s`'s own spelling, repeated here
  # rather than called, and the reason is the cost budget: a call would be
  # `$(now_s)`, and a command substitution FORKS even for a shell function.
  # This is the common path, taken by every invocation of this script, and the
  # claim above -- that it forks nothing -- has to be true rather than nearly
  # true. `now_s` remains the fallback, so a host below the 5.0 floor still
  # gets an answer, at one fork.
  nowts="${EPOCHSECONDS:-}"
  case "$nowts" in
    '' | *[!0-9]*) nowts="$(now_s 2> /dev/null)" || return 1 ;;
  esac
  case "$nowts" in '' | *[!0-9]*) return 1 ;; esac
  ((nowts >= up)) || return 1
  BOOT_DERIVED=$((nowts - up))
  BOOT_UPTIME="$up"
  if [[ -r /proc/sys/kernel/random/boot_id ]]; then
    read -r raw < /proc/sys/kernel/random/boot_id 2> /dev/null || raw=''
    raw="${raw//-/}"
    case "$raw" in
      '' | *[!0-9a-fA-F]*) ;;
      *) BOOT_ID="${raw:0:12}" ;;
    esac
  fi
  return 0
}

# The identity on the LAST line of the marker file. One builtin read of the
# whole file rather than a `tail`: this is the common path and it must not
# fork. Returns 1 when there is no usable last line.
boots_last() {
  local all last tok
  BOOTS_LAST_ID=''
  BOOTS_LAST_BOOT=''
  [[ -f "$BOOTS_FILE" ]] || return 1
  IFS= read -r -d '' all < "$BOOTS_FILE" 2> /dev/null
  [[ -n "$all" ]] || return 1
  all="${all%$'\n'}"
  last="${all##*$'\n'}"
  [[ -n "$last" ]] || return 1
  for tok in $last; do
    case "$tok" in
      bootid=*)
        case "${tok#bootid=}" in '-' | '') ;; *) BOOTS_LAST_ID="${tok#bootid=}" ;; esac
        ;;
      boot=*)
        case "${tok#boot=}" in '' | *[!0-9]*) ;; *) BOOTS_LAST_BOOT="${tok#boot=}" ;; esac
        ;;
    esac
  done
  [[ -n "$BOOTS_LAST_ID" || -n "$BOOTS_LAST_BOOT" ]] || return 1
  return 0
}

# Is the boot we are in DIFFERENT from the one the last record names? Exact on
# a host with a boot id, tolerance-based on one without -- and the two are
# never mixed: a record written with an id is only ever compared by id.
boot_is_new() {
  local d
  if [[ -n "$BOOT_ID" && -n "$BOOTS_LAST_ID" ]]; then
    [[ "$BOOT_ID" == "$BOOTS_LAST_ID" ]] && return 1
    return 0
  fi
  case "$BOOTS_LAST_BOOT" in '' | *[!0-9]*) return 0 ;; esac
  d=$((BOOT_DERIVED - BOOTS_LAST_BOOT))
  ((d < 0)) && d=$((0 - d))
  ((d <= BOOT_SAME_TOLERANCE_S)) && return 1
  return 0
}

# `stat -c` is GNU, and this whole path is reached only where `/proc/uptime`
# exists, so it is reached only on Linux. Still guarded: a failure here must
# cost a field, never a run.
boots_birth() {
  local out
  [[ -f "$1" ]] || { printf '%s' '-'; return 0; }
  out="$(stat -c %W "$1" 2> /dev/null)" || out=''
  case "$out" in '' | *[!0-9]*) printf '%s' '-'; return 0 ;; esac
  printf '%s' "$out"
  return 0
}

# One record, appended once for a boot this file has not seen. Everything here
# is on the once-per-boot path, so it may fork; the common path above may not.
boot_marker_record() {
  local ts boot up btime pid1after pos mb mpre lb lpre fs machine size
  local line rest hz ticks i k f hund whole probe_mtime fsdir
  ts="$(now_s 2> /dev/null)" || return 0
  case "$ts" in '' | *[!0-9]*) return 0 ;; esac
  boot="$BOOT_DERIVED"
  up="$BOOT_UPTIME"

  if [[ -f "$BOOTS_FILE" ]]; then
    size="$(wc -c < "$BOOTS_FILE" 2> /dev/null | tr -d ' ')"
    case "$size" in
      '' | *[!0-9]*) ;;
      *) ((size > BOOTS_MAX_BYTES)) && return 0 ;;
    esac
  fi

  # Negative control, half one: the kernel's own boot instant.
  btime='-'
  if [[ -r /proc/stat ]]; then
    while read -r k rest; do
      case "$k" in
        btime)
          case "$rest" in '' | *[!0-9]*) ;; *) btime="$rest" ;; esac
          break
          ;;
      esac
    done < /proc/stat
  fi

  # Negative control, half two: how long after the derived boot PID 1 started.
  # `/proc/1/stat` field 22 is start time in clock ticks since boot; field 2 is
  # a parenthesised command name that can contain spaces, so the fields are
  # taken from after the LAST `)` -- where start time is the 20th.
  pid1after='-'
  ticks=''
  if [[ -r /proc/1/stat ]]; then
    read -r line < /proc/1/stat 2> /dev/null || line=''
    if [[ -n "$line" ]]; then
      rest="${line##*) }"
      i=0
      for f in $rest; do
        i=$((i + 1))
        if ((i == 20)); then
          case "$f" in '' | *[!0-9]*) ;; *) ticks="$f" ;; esac
          break
        fi
      done
    fi
  fi
  if [[ -n "$ticks" && "$btime" != '-' ]]; then
    hz="$(getconf CLK_TCK 2> /dev/null)" || hz=''
    case "$hz" in '' | *[!0-9]* | 0) hz=100 ;; esac
    # Hundredths, so this stays integer arithmetic on the bash 3.2 floor.
    hund=$(((btime - boot) * 100 + ticks * 100 / hz))
    if ((hund < 0)); then
      whole=$((0 - hund))
      pid1after="-$(printf '%d.%02d' "$((whole / 100))" "$((whole % 100))")"
    else
      pid1after="$(printf '%d.%02d' "$((hund / 100))" "$((hund % 100))")"
    fi
  fi

  # Positive control: a file written at this instant must read as AFTER the
  # derived boot. Written before the record so its verdict can travel on the
  # same line -- a control recorded on a later line is a control for a
  # different reading.
  pos='-'
  # ⚠ `2> /dev/null` comes FIRST. Redirections are applied left to right, so
  # with it on the right a failed open of the target reports itself on the
  # caller's stderr before it is ever silenced -- a lost record turning into a
  # diagnostic in the middle of someone's build output.
  printf '%s\n' "$ts" 2> /dev/null > "$BOOTS_PROBE" || true
  if [[ -f "$BOOTS_PROBE" ]]; then
    probe_mtime="$(stat -c %Y "$BOOTS_PROBE" 2> /dev/null)" || probe_mtime=''
    pos="$(ts_vs_boot "$probe_mtime" "$boot")"
  fi

  mb="$(boots_birth "$BOOTS_FILE")"
  lb="$(boots_birth "$LEDGER_FILE")"
  # `pre` = the file is OLDER than the boot this run reports, which is the one
  # sentence this whole mechanism exists to accumulate. `before` from the
  # instrument is `yes` here; the inversion is spelled out rather than folded
  # into the instrument, so the instrument keeps one meaning.
  mpre="$(pre_verdict "$mb" "$boot")"
  lpre="$(pre_verdict "$lb" "$boot")"

  # ⚠ Measured on the marker's DIRECTORY, never on the marker. On the first
  # record the file does not exist yet -- it is created by the append two
  # dozen lines below -- so statting the file answers `-` on exactly the
  # reading that establishes a container's baseline. The directory is on the
  # same filesystem by construction and always exists.
  fsdir="${BOOTS_FILE%/*}"
  [[ "$fsdir" == "$BOOTS_FILE" ]] && fsdir='.'
  fs="$(stat -f -c %T "$fsdir" 2> /dev/null)" || fs=''
  # ⚠ Constrained to a safe charset, not merely to "no spaces". Records are
  # read back by splitting a line on whitespace with the shell's own word
  # splitting, so a field carrying a glob character would expand against the
  # reader's cwd -- a token silently becoming a filename, and a misparse with
  # no error anywhere. Every other field here is an epoch, a hex id or one of a
  # closed set of words; this is the only one whose text comes from outside.
  case "$fs" in '' | *[!A-Za-z0-9/._-]*) fs='-' ;; esac
  machine='-'
  if [[ -r /etc/machine-id ]]; then
    read -r f < /etc/machine-id 2> /dev/null || f=''
    case "$f" in
      '' | *[!0-9a-fA-F]*) ;;
      *) machine="${f:0:12}" ;;
    esac
  fi

  printf '%s bootid=%s boot=%s up=%s btime=%s pid1after=%s prev=%s prevboot=%s markerbirth=%s markerpre=%s ledgerbirth=%s ledgerpre=%s pos=%s fs=%s machine=%s pid=%s\n' \
    "$ts" "${BOOT_ID:--}" "$boot" "$up" "$btime" "$pid1after" \
    "${BOOTS_LAST_ID:--}" "${BOOTS_LAST_BOOT:--}" \
    "$mb" "$mpre" "$lb" "$lpre" "$pos" "$fs" "$machine" "$$" \
    2> /dev/null >> "$BOOTS_FILE" || true
  chmod 666 "$BOOTS_FILE" 2> /dev/null || true
  chmod 666 "$BOOTS_PROBE" 2> /dev/null || true
  return 0
}

# The entry point, called once per invocation before anything else happens.
# ⛔ It can return nothing but 0: no caller branches on it and no run may ever
# be decided by it.
boot_marker_observe() {
  boot_derive || return 0
  if boots_last; then
    boot_is_new || return 0
  fi
  boot_marker_record
  return 0
}

# --- slots: keeping a place across foreground calls -------------------------
#
# THE PROBLEM THIS SOLVES, STATED EXACTLY, BECAUSE IT IS NOT THE OBVIOUS ONE.
#
# An agent's call runs inside a foreground turn with a hard wall-clock ceiling
# (~10 minutes, imposed by the harness -- nothing in this script can change
# that, and this mechanism does not pretend to). The acquisition budget is
# capped at 540s precisely so a queued wait fits inside one such turn. When the
# budget is spent, the caller is told to go do lock-free work and come back.
#
# The trap is what "come back" used to cost. A ticket is removed when its
# process exits, so the returning caller minted a FRESH ticket with a FRESH
# arrival stamp and went to the BACK of the queue -- behind every agent that
# arrived while it was away. That is waiter asymmetry (mechanism 1 at the top
# of this file) reappearing one level up: the caller that obeys the cap and
# leaves is overtaken by the caller that sits resident, so obeying the cap is
# again the losing strategy. Measured on this container: an agent whose job ran
# for 8.3 seconds spent 7 minutes at the head of the queue, and a 9-minute
# request never acquired at all.
#
# `OS_VERIFY_LOCK_SLOT=<name>` makes leaving cheap. A call that never acquires
# PARKS its ticket instead of deleting it, and the next call naming the same
# slot RESUMES that ticket -- keeping the ORIGINAL arrival stamp, so it sits
# where it was rather than at the back.
#
# ⚠️ THE INVARIANT THAT KEEPS THIS FROM BEING A STARVATION MECHANISM: a parked
# slot HOLDS A PLACE BUT BLOCKS NOBODY. Parked tickets are retained on disk and
# excluded from the live queue, so the head of the queue is always a ticket
# with a live process actually waiting behind it. A caller that parks and never
# returns therefore costs the fleet exactly nothing -- which is the whole
# difference between this and simply letting a dead ticket linger. The price is
# stated rather than hidden: a slot CAN be overtaken while parked, because
# while parked it was not waiting. It resumes its place among the callers
# waiting now, which is the honest meaning of the place it kept.
#
# And the priority a slot carries is bounded: past SLOT_MAX_AGE_S the slot is
# pruned like any dead ticket and the caller starts a fresh one at the back.
# Without that bound a long-lived slot would cut ahead of newer arrivals
# indefinitely, which is the same unfairness in the other direction.
#
# ⭐ THAT AGE IS MEASURED FROM THE LAST RELINQUISH, NOT FROM THE ORIGINAL
# ARRIVAL, and the difference is the whole of #12538. Measured against the
# original-arrival clock: legitimate holds on this lock reach 1164s, and a
# caller queued behind two of them needs to keep its place for ~40 minutes,
# while the bound was 27 (3 × the cap). So the caller that did everything right
# — named a slot, came back every turn, never ran unlocked — was still dropped
# to the back of the queue by the ageing bound, for the offence of the queue
# ahead of it being long. That is waiter asymmetry (mechanism 1 at the top of
# this file) reappearing a third time: obeying the cap remains the losing
# strategy, now because obedience takes more turns than the place survives.
#
# ⚠️ The repair is NOT a bigger constant, and the reason is that the number to
# size it against does not exist. The ledger cannot price a p95 of legitimate
# holds: its population starts where the ledger FILE starts and no earlier —
# for reasons nobody has characterised, stated below — so what it holds is
# whatever ran since, a stretch of hours in every reading so far and never a
# fleet history. Read on 2026-08-27 it was 24 records, max hold 344s, max wait 3s,
# ZERO queue-timeouts and arrival depth 1 on every single record, i.e. not one
# contended run of the kind this card is about. Picking `HARD_CAP_S * 6` off
# the back of four hand-correlated anecdotes would be a constant with the same
# standing as the one it replaced, and it would be wrong again the first time
# three long holds queue up instead of two.
#
# ⛔ WHAT USED TO STAND WHERE THAT FLOOR STANDS, AND WHY IT IS GONE. This
# paragraph reasoned from "it lives in this container's /tmp and starts empty
# on every reset". That mechanism is NOT RELIABLE, and it was measured not
# holding — twice, against two different ledger files: on 2026-08-28T01:00Z all
# 74 records in the live ledger, and the file's own birth time, PREDATED the
# boot `/proc/uptime` reported, the oldest by 8h11m; at 08:26Z the same day, on
# a ledger born after that reading, all 14 records and the file's birth
# predated the reported boot again, the oldest by 2h03m. Both readings carry
# both controls, in one command: a file touched at that moment read as AFTER
# the derived boot, so the comparison can return either answer; and PID 1
# started under half a second after that boot, so `/proc/uptime` and the
# process tree agree with EACH OTHER. It is the FILESYSTEM that did not restart
# with them, not the clock that is wrong. The default path cannot carry the
# claim either: `OS_VERIFY_LOCK_LEDGER` redirects the ledger, and a path is a
# LOCATION while a population is an INTERVAL. `--report`'s scope block states
# this same floor the same way, and for this same reason.
#
# ⛔ AND THE OPPOSITE PREMISE IS NOT CLAIMED: nothing above measured that /tmp
# SURVIVES a reset. Two readings disqualify a mechanism; they do not establish
# its negation, and WHY these files outlive a reported boot is uncharacterised
# — establishing that is a real measurement across several restarts and several
# hosts, not a comment edit. ⭐ The arithmetic above needs NEITHER answer: it
# rests on the population being BOUNDED and thin, which every reading agrees
# on, and never on why it begins where it does.
#
# What the bound is actually FOR is discarding a place nobody is coming back
# for. So it asks that, and nothing else: the age is the time since the slot
# was last put down. A caller that keeps returning — the compliant one, the one
# that spent its turn waiting and came back — keeps its place for as long as it
# keeps coming back, and its priority is still exactly its arrival stamp, so it
# is FIFO and not a line-cut. A caller that walks away ages out on the same
# clock it always did, from the moment it walked away. Nothing here is
# unbounded: a returning caller can only ever be ahead of arrivals it genuinely
# preceded, and the tickets ahead of IT can only disappear, so it reaches the
# head in finite time and its ticket is consumed there.
#
# ⛔ None of this touches `flock`. Slots are advisory ordering only, exactly as
# the ticket queue is; exclusion, the budget and the hard cap are untouched,
# and a slot cannot acquire, hold or release anything.
slot_slug() {
  printf '%s' "$1" | tr -c 'A-Za-z0-9_.-' '_' | cut -c1-40
}

# The ORDINARY refusal: the budget elapsed and we never got the lock. One
# function because more than one check can be the one that notices, and a
# timeout that describes itself differently depending on WHICH check noticed is
# exactly how an ordinary full-budget wait came to be reported as a clock fault.
# The optional note is the only thing that varies, and it says where the wait
# was spent — never why the deadline passed, which is not in question here.
verdict_queue_timeout() {
  local waited="$1" note="${2:-}"
  if [[ -n "$note" ]]; then
    log "VERDICT queue-timeout (exit 99) · never acquired · waited $(human_s "$waited") · ${note} · $(holder_line)"
  else
    log "VERDICT queue-timeout (exit 99) · never acquired · waited $(human_s "$waited") · $(holder_line)"
  fi
  not_measured_note
  ledger_append queue-timeout "$waited" 0 99 "${LABEL_FOR_LEDGER:-?}"
}

# What exit 99 MEANS, said in the one place a reader is already looking.
#
# ⚠️ The wording is the whole of this: 99 is neither a pass nor a failure, and
# both misreadings have a cost. Read as a failure, it sends an agent hunting a
# regression that no run ever observed -- and the worst version of that is
# someone "fixing" a ratchet baseline to make an imaginary red go green. Read
# as a pass, it puts an unrun gate into a green count, which is the failure
# this fleet's whole verification discipline is built to prevent.
#
# ⛔ This does not replace the discipline; three devs in the shift that made
# this a card read exit 99 correctly with no help from the wrapper at all, and
# that was good practice rather than good wording. It removes the excuse, not
# the obligation. Worth exactly what it costs, which is nothing -- and it is
# NOT a substitute for shortening the wait, which is what the other half of
# this change is for.
not_measured_note() {
  log "  ⇒ NOT MEASURED. Exit 99 means this call never got a turn: nothing was built, nothing"
  log "    was tested, and no gate was decided. It is NOT a failure and NOT a pass — record it"
  log "    as NOT MEASURED, ⛔ never as a red, and ⛔ never inside a green count."
  log "    If an ablation or a mutation was in flight, its restore is YOUR trap, not this"
  log "    wrapper's: \`trap '<restore>' EXIT INT TERM\` — a call killed mid-mutation leaves a"
  log "    mutated tree, and the next gate run on it returns a well-formed wrong answer."
  # The promise is made only when there is a ticket on disk for the EXIT trap
  # to park. Without one -- removed while this call waited, or never taken on
  # the unordered fallback -- the next call with this name finds nothing and
  # mints a new place at the back, and being told otherwise is how a caller
  # comes back expecting a place that no longer exists.
  if [[ -n "$SLOT_SLUG" && -n "$TICKET" && -f "$TICKET" ]]; then
    log "    Your place is KEPT as slot '${SLOT_SLUG}'. Re-run with the same OS_VERIFY_LOCK_SLOT"
    log "    to resume it instead of starting again at the back of the queue."
  elif [[ -n "$SLOT_SLUG" ]]; then
    log "    ⚠ Your place as slot '${SLOT_SLUG}' was LOST: this call holds no ticket to park"
    log "    (it was removed while the call waited, or the queue was unusable). The next call"
    log "    with the same OS_VERIFY_LOCK_SLOT starts a NEW place at the back of the queue."
  else
    log "    Set OS_VERIFY_LOCK_SLOT=<name> to keep your place across calls: come back with the"
    log "    same name and you resume where you were, rather than behind everyone who arrived"
    log "    while you were away."
  fi
}

# ⭐ WHAT A QUEUEING CALLER IS TOLD AT SECOND ZERO, AND WHY IT IS NOT LEFT TO
# THE EXIT-99 MESSAGE.
#
# The slot mechanism above works, and it is the only thing in this file that can
# serve a wait longer than one foreground turn. Both devs who used it in the
# shift that produced #12538 found it the same way: from `not_measured_note`,
# after spending the full 540s budget. That is nine minutes late by
# construction, and not by a little -- the place a timed-out call loses is
# EXACTLY the thing a slot would have kept, so learning the name at the moment
# of loss is learning it after the only moment it was worth anything. A slot
# named on the next call starts a fresh place at the back.
#
# So the disclosure moves to arrival, where it is still actionable, and it is
# spent only where it buys something: a caller that walks up to a free lock with
# nobody ahead is told nothing, because it is about to acquire.
#
# ⛔ It does NOT refuse, shorten or reshape the wait. Predicting that a wait will
# not fit and acting on the prediction would be this file's own doctrine
# inverted -- the filter preflight refuses only what is CERTAINLY worthless and
# fails open in every other direction, and a queue can drain far faster than any
# estimate. The full budget is still spent; the caller just gets to decide,
# before spending it, whether to spend it holding a place.
announce_arrival() {
  local depth="$1" ahead=-1 holder contended=0
  case "$depth" in
    '' | *[!0-9]*) ;;
    *) ((depth > 0)) && ahead=$((depth - 1)) ;;
  esac
  holder="$(holder_line)"
  ((ahead > 0)) && contended=1
  ((contended == 0)) && lock_is_held && contended=1
  if ((ahead >= 0)); then
    log "queued: ${ahead} ahead of you · budget ${BUDGET}s · ${holder}"
  else
    log "queued: unordered fallback (no ticket) · budget ${BUDGET}s · ${holder}"
  fi
  ((contended == 1)) || return 0
  if [[ -n "$SLOT_SLUG" ]]; then
    log "  slot '${SLOT_SLUG}' is set — if the budget runs out, this place is KEPT, not lost."
    return 0
  fi
  log "⚠ NO SLOT IS SET and this call is queueing behind someone else."
  log "⚠   The budget above is capped at ${HARD_CAP_S}s because an acquisition wait has to fit"
  log "⚠   inside ONE foreground agent turn. It is NOT raisable — and holds on this lock have"
  log "⚠   been measured at 19 minutes, so a queue can outlast the whole budget honestly."
  log "⚠   What spans several turns is a SLOT: re-run with OS_VERIFY_LOCK_SLOT=<name> and a"
  log "⚠   call that gives up PARKS its place instead of returning to the back of the queue"
  log "⚠   behind everyone who arrived while it was away."
  log "⚠   ⛔ Set it NOW, not after this call exits: a slot named later starts a NEW place —"
  log "⚠   it cannot recover the one this call is about to lose."
  log "⚠   (\`--status\` shows who holds it and who is queued; \`--report\` shows the holds.)"
  return 0
}

# ⭐ WHAT THE HOLDER IS TOLD IT ACTUALLY HAS, AT THE MOMENT IT BELIEVES IT HAS
# THE MACHINE.
#
# The coverage block at the top of this file explains the gap; this is the same
# sentence delivered where the misbelief is formed. A caller reaches this line
# having just been told ACQUIRED, and the next thing it does is measure
# something. Told nothing, it measures a shared box and publishes the number as
# if the lock had cleared it — the silent failure this text exists for.
#
# It is UNCONDITIONAL, unlike the arrival notice above, and the asymmetry is the
# point rather than an oversight. The arrival notice is spent only where it buys
# something because it is ACTIONABLE ADVICE (set a slot) that a caller walking
# up to a free lock has no use for. This is not advice, it is the SCOPE OF WHAT
# WAS JUST GRANTED, and it is equally untrue for a contended acquisition and an
# uncontended one — an idle queue says nothing at all about the unlocked gate
# script running beside it. A holder that is told the boundary only when the
# queue happened to be busy learns it in exactly the runs where it was most
# likely to have guessed anyway.
#
# ⛔ It carries no numbers. This script does not sample load, and a disclosure
# that quoted the one observation behind it as if it were today's would be the
# defect it repairs, one level up.
coverage_note() {
  log "  ⚠ WHAT YOU NOW HOLD: exclusion against other LOCKED runs — the ones that came in"
  log "    through this entry point — and NOTHING ELSE. Unlocked sibling work (\`check:*\` gate"
  log "    scripts, dev servers, installs, any free-hand command) is NOT excluded by this lock"
  log "    and runs alongside this hold, on the same cores."
  log "    ⇒ ⛔ Holding this lock is NOT having an idle box. A wall-clock absolute measured"
  log "      under it is a reading about a SHARED box: state that condition beside the number,"
  log "      or quote RATIOS, which survive contention where absolutes do not."
}

# Does a count-based backstop have grounds to blame the CLOCK?
#
# Both backstops below bound this script by counting something that cannot lie
# about the passage of time (seconds handed to `flock`, or polling passes that
# each sleep). Reaching such a bound proves the loop ran; it does NOT by itself
# prove anything about the clock. So the accusation gets its own predicate, and
# it is the comparison the accusation has always claimed to have made: the
# counted real seconds against what the polled clock says elapsed over the SAME
# stretch. `2 * elapsed < counted` — the clock accounted for less than half the
# time the count proves went by.
#
# Scale-free on purpose (no tolerance constant to tune): a stalled clock reports
# ~0 whatever the budget, while the benign disagreements — whole-second
# truncation at each read, a `flock -w N` returning a hair early — are a few
# seconds against a budget of hundreds and can never reach half of it.
clock_disagrees() {
  local counted="$1" elapsed="$2"
  ((elapsed * 2 < counted))
}

# --- host preflight ---------------------------------------------------------

# What this entry point needs from the host, checked ONCE, before any waiting.
# Every item here is something that used to fail INSIDE the acquisition loop,
# where a failure is indistinguishable from a busy lock and therefore spins.
# Fills PREFLIGHT_PROBLEMS (one per line) and returns 1 if there are any.
PREFLIGHT_PROBLEMS=""

# The flock finding is kept OUT of PREFLIGHT_PROBLEMS, because the two lead to
# opposite outcomes and summing them into one verdict is what would hide that:
# a problem in that list is a refusal, while "no usable flock" is the declared
# unlocked run. A host can have neither, one, or both.
PREFLIGHT_NO_FLOCK=0
PREFLIGHT_NO_FLOCK_NOTE=""

pf_add() { PREFLIGHT_PROBLEMS="${PREFLIGHT_PROBLEMS}${1}"$'\n'; }

preflight() {
  PREFLIGHT_PROBLEMS=""
  PREFLIGHT_NO_FLOCK=0
  PREFLIGHT_NO_FLOCK_NOTE=""
  local probe

  if ((BASH_VERSINFO[0] < 3 || (BASH_VERSINFO[0] == 3 && BASH_VERSINFO[1] < 2))); then
    pf_add "bash ${BASH_VERSION} is below the 3.2 floor this script targets — upgrade the shell (macOS: \`brew install bash\`)."
  fi

  if ! now_s > /dev/null 2>&1; then
    pf_add "no usable seconds clock: neither the bash 5+ epoch-seconds variable nor \`date +%s\` returned digits. Without a clock the acquisition deadline can never be reached — that is an UNBOUNDED wait, not a slow one."
  fi

  probe="$(now_stamp 2> /dev/null)"
  case "$probe" in
    '' | *[!0-9]*) pf_add "no usable arrival stamp (\`now_stamp\` produced '${probe}'); the ticket filename would be malformed." ;;
  esac

  # Probe flock FUNCTIONALLY, on a private file: 'present on PATH' does not
  # distinguish a flock that does not understand `-E`, and both failures land in
  # the same place — a slice that can never succeed and is retried forever. It
  # is also why this is not a platform test: `uname` would send a Linux
  # container without util-linux down the locked path and a brew-equipped macOS
  # down the unlocked one, which is backwards in both directions.
  #
  # The probe file's CREATION is checked separately from the lock on it, and the
  # split is load-bearing rather than tidy. A probe file that cannot be created
  # says nothing whatever about flock — the temp dir is unusable, which is also
  # where the lock file itself lives, so `exec 9>>` would fail next — and that
  # stays a refusal. Only flock failing on a file we demonstrably own is the
  # "this host has no usable flock" finding the declared unlocked mode rests on.
  # Merged, a full or read-only /tmp on an ordinary Linux host would read as
  # "no flock" and silently drop serialisation for the whole container, which is
  # the one regression this mode must not be able to cause.
  probe="${TMPDIR:-/tmp}/os-verify-lock.probe.$$"
  if ! : > "$probe" 2> /dev/null; then
    pf_add "cannot create a probe file at ${probe}, so flock usability cannot be decided here. The lock file lives in the same place, so this is a refusal and not a degradation."
  elif ! "$FLOCK_BIN" -n -E 99 "$probe" -c true > /dev/null 2>&1; then
    PREFLIGHT_NO_FLOCK=1
    PREFLIGHT_NO_FLOCK_NOTE="\`${FLOCK_BIN}\` could not take a test lock on ${probe}. flock is util-linux and the ONLY mutual-exclusion primitive this entry point has; a stock macOS does not ship it (\`brew install util-linux\`, or run verification on the Linux container, restores the locked path)."
  fi
  rm -f "$probe" 2> /dev/null || true

  [[ -z "$PREFLIGHT_PROBLEMS" ]]
}

# --- filter preflight -------------------------------------------------------

# ⛔ `pnpm --filter <name>` EXITS 0 when the filter matches no project (#10853):
#
#     $ pnpm --filter @objectstack/adapter-hono test --maxWorkers=2
#     No projects matched the filters in "/home/user/objectstack"
#     $ echo $?
#     0
#
# That is the one failure this wrapper is worst placed to let through. Every
# discipline built on top of it reads the exit code -- `cmd > log 2>&1; ec=$?`,
# the VERDICT line below, a dev's report saying "suite green, exit 0" -- and all
# of them would be TRUE AND WORTHLESS, because nothing ran. A whole verification
# round can be fictitious with every exit code in it genuine. It is the same
# shape as the `--`-before-vitest-args trap: exit 0, nothing measured, output
# that reads like success.
#
# So the check happens HERE, at the entry point every heavy verify in this
# container is contracted to come through, and BEFORE the lock is taken: a
# command that will measure nothing should not spend the fleet's lock to do it.
#
# ⚠️ FAIL-OPEN in every direction, deliberately. A wrong refusal would make this
# wrapper the thing that blocks correct work, while a miss leaves today's
# behaviour exactly as it is. No node, no resolver on disk, a resolver that
# errors, a selector that cannot be decided (a glob, a path, an interpolation),
# or a command that changes directory -- all of them PROCEED. The only refusal
# is a plain package name that this workspace does not have. The resolver reads
# `pnpm-workspace.yaml` and the manifests it names and nothing else: no network,
# no pnpm invocation, no lockfile, so it cannot become the unbounded wait this
# file exists to prevent.
#
# Escape hatch, per call: OS_VERIFY_LOCK_NO_FILTER_CHECK=1.
filter_preflight() {
  local label="$1" self_dir resolver out ec line

  [[ "${OS_VERIFY_LOCK_NO_FILTER_CHECK:-}" == "1" ]] && return 0
  case "$label" in
    *--filter*) ;;
    *) return 0 ;;
  esac
  command -v node > /dev/null 2>&1 || return 0

  self_dir="$(cd "$(dirname "$SELF")" 2> /dev/null && pwd)" || return 0
  resolver="${self_dir}/../pnpm-filter-targets.mjs"
  [[ -f "$resolver" ]] || return 0

  out="$(node "$resolver" --preflight "$label" 2> /dev/null)"
  ec=$?
  # Exit 3 is the resolver's ONLY refusal code. Anything else -- 0, a crash, a
  # missing dependency -- means proceed.
  [[ "$ec" -eq 3 ]] || return 0

  log "✗ this command would measure NOTHING:"
  while IFS= read -r line; do
    [[ -n "$line" ]] && log "  $line"
  done <<< "$out"
  return 1
}

# --- can this exit code certify the whole command? ---------------------------
#
# Why this exists: see "WHAT `command-exit` CERTIFIES" at the top of this file.
# The question here is deliberately small, and it is the only one asked: can the
# exit status of the string we are about to hand to a shell be 0 ONLY IF every
# part of it succeeded? True for a single command, and for a chain joined by
# `&&` -- which short-circuits, so a 0 at the end proves every link ran and
# passed. False for `;` and for a newline (the exit is the tail's), for `|` (the
# exit is the right-hand end's, so `pnpm test | tee log` is green when the test
# is red), for `||` (the exit is the fallback's, which is the point of `||`),
# and for `&`.
#
# It is a SCANNER, not a shell parser, and that difference is what makes it
# trustworthy rather than clever. It tracks three states of quoting and a
# parenthesis depth, decides one question, and can only ever err toward
# `batch-last-exit`: over-labelling costs a warning on a run nobody had to act
# on, while under-labelling would be the very defect this repairs. So anything
# it cannot read with confidence -- a backtick substitution, an unbalanced quote
# -- comes out uncertified by construction rather than by analysis.
#
# Operators count only at parenthesis depth 0 and outside quotes, and that is
# correctness rather than leniency: a `;` inside `$(echo a; echo b)`, or inside
# a quoted argument, belongs to one ELEMENT of the chain and not to the chain,
# and the element's own exit status is what the chain sees either way.
#
# ---------------------------------------------------------------------------
# A REDIRECTION IS NOT AN OPERATOR, AND `&` / `|` EACH APPEAR IN BOTH ROLES
#
# Only one of the two roles joins parts, so the scanner carries ONE CHARACTER of
# look-behind -- the redirection operator it just passed. Look-behind, because
# the character that disambiguates these tokens is the one BEFORE them, not the
# one after: in `2>&1` the `&` is followed by `1`, exactly as a backgrounding
# `&` before a next command would be.
#
#   2>&1  >&2  >&/dev/null  2>&-  <&0  <&-  2>&1-     the `&` follows `>` or `<`
#   &>log                                              the `&` is followed by `>`
#   >|log                                              the `|` follows `>`
#
# Read off bash's own parser rather than assumed -- `declare -f` re-prints a
# function body from the parsed AST, so it says what bash DID with each token
# (bash 5.2.21; `bash -c` is what runs the string here, so bash's grammar, not
# POSIX sh's, is the authority):
#
#   f() { true 2>&1 && true; }    ->  true 2>&1 && true       redirection
#   f() { true&>/dev/null; }      ->  true &> /dev/null       redirection
#   f() { true & > /dev/null; }   ->  true & > /dev/null      BACKGROUND
#   f() { echo \>&true; }         ->  echo \> & true          BACKGROUND
#   f() { printf "a>"&true; }     ->  printf "a>" & true      BACKGROUND
#   f() { true 2>&1& true; }      ->  true 2>&1 & true        one of each
#   f() { true |& cat; }          ->  true 2>&1 | cat         a PIPELINE
#
# Three consequences, and each is why this is scanner STATE and not a look-back
# into the raw string at `i-1`:
#
#   - The `>` must be UNESCAPED and UNQUOTED. `echo \>&true` and
#     `printf "a>"&true` both background, and in both the character at `i-1` is
#     a `>`. Only the scanner's own quote and escape state separates them, so
#     every path that skips a character clears the look-behind as it goes.
#   - `&>` must be ADJACENT. `true &> log` redirects; `true & > log`
#     backgrounds. The test is therefore the next CHARACTER, never the next
#     token.
#   - Consuming a redirection's `&` must not swallow a later backgrounding one.
#     `true 2>&1& true` carries both, in that order, and the second still flags.
#
# `|&` needs no case of its own: bash rewrites it to `2>&1 |`, so it really is a
# pipeline and the `|` branch below already answers it correctly. `<|` is a bash
# syntax error, so the `>|` case is guarded on `>` alone.
#
# THE APPEND-BOTH FORM IS DELIBERATELY LEFT UNCERTIFIED, and it is the one place
# here where the answer is not a property of the string. An `&` before a DOUBLED
# `>` appends both streams on bash 4.0+, but this file is held to a 3.2 floor
# (`/usr/bin/env bash` is 3.2.57 on macOS, and `bash -c` is what runs the string
# — so the host's bash, not this script's reading, decides), and 3.2 parses it
# as `&` then `>>`: it really is backgrounded there. A token whose meaning
# depends on the host is exactly what "cannot be read with confidence" means, so
# it takes the uncertified exit this scanner reserves for that, with a note
# naming the portable spelling (`>> file 2>&1`) — which this scanner certifies.
# ⚠️ There is no `st_case` for it, and that is not an oversight: writing the
# token in this repo's shell is itself a `check:bash32-floor` violation (it
# fires on quoted occurrences too, measured on the first draft of this change),
# so the gate that forbids the spelling is also what keeps the pin unwritable.
# The same reason removed a `|&` case — `|&` is bash 4.0 as well.
#
# The direction of the old defect is worth keeping in view: it labelled a
# `&&`-joined command `batch-last-exit` and told the caller to join the parts
# with `&&` -- a remedy already satisfied, so no action could clear it. That is
# how a banner stops being read, including on the `;` / `|` / `&` cases where it
# is right. Over-labelling is the cheap direction of this scanner's error, but
# it is not free.
# ---------------------------------------------------------------------------
#
# Sets CERTIFIABLE_NOTE to the reason when it answers no; returns 0 for yes.
exit_certifiable() {
  local kind="$1" s="$2" n i ch nx sq=0 dq=0 depth=0 prev_redir=''
  CERTIFIABLE_NOTE=""

  # `-- argv` never reaches a shell: one command, its own exit, nothing to scan.
  [[ "$kind" == argv ]] && return 0

  n=${#s}
  i=0
  while ((i < n)); do
    ch="${s:i:1}"

    # Inside single quotes nothing is special but the closing quote.
    if ((sq == 1)); then
      [[ "$ch" == "'" ]] && sq=0
      prev_redir=''
      i=$((i + 1))
      continue
    fi
    # Inside double quotes a backslash still escapes, so it is honoured here or
    # a `\"` would be read as the end of the string.
    if ((dq == 1)); then
      case "$ch" in
        '\')
          prev_redir=''
          i=$((i + 2))
          continue
          ;;
        '"') dq=0 ;;
      esac
      prev_redir=''
      i=$((i + 1))
      continue
    fi

    case "$ch" in
      "'") sq=1 ;;
      '"') dq=1 ;;
      '\')
        # The escaped character is a literal, so a `\>` never arms the
        # look-behind: `echo \>&true` really does background.
        prev_redir=''
        i=$((i + 2))
        continue
        ;;
      '`')
        CERTIFIABLE_NOTE="it contains a backtick substitution, which this scanner does not read"
        return 1
        ;;
      '(') depth=$((depth + 1)) ;;
      ')') ((depth > 0)) && depth=$((depth - 1)) ;;
      ';')
        ((depth == 0)) && {
          CERTIFIABLE_NOTE="its parts are sequenced with ';'"
          return 1
        }
        ;;
      $'\n')
        ((depth == 0)) && {
          CERTIFIABLE_NOTE="its parts are on separate lines"
          return 1
        }
        ;;
      '&')
        # `&&` is the one joiner that certifies, so it is consumed, not flagged.
        nx="${s:i+1:1}"
        if [[ "$nx" == '&' ]]; then
          prev_redir=''
          i=$((i + 2))
          continue
        fi
        # A redirection's `&` joins nothing, so it is consumed too -- `2>&1`,
        # `>&2`, `2>&-`, `<&0` (the `&` follows `>` or `<`) and `&>log` (the `&`
        # is followed by a single `>`). See the block above this function for
        # the bash parses these are read off.
        if [[ "$prev_redir" == '>' || "$prev_redir" == '<' ]]; then
          prev_redir=''
          i=$((i + 1))
          continue
        fi
        if [[ "$nx" == '>' ]]; then
          # ... but an `&` before a DOUBLED `>` is the append-both form, which
          # is bash 4.0. On the 3.2 floor this file is held to, bash parses it
          # as `&` then `>>` -- it really does background there. Its meaning is
          # therefore a property of the host's bash, which is the definition of
          # something this scanner cannot read with confidence, so it comes out
          # uncertified BY CONSTRUCTION rather than guessed either way.
          if [[ "${s:i+2:1}" != '>' ]]; then
            prev_redir=''
            i=$((i + 1))
            continue
          fi
          ((depth == 0)) && {
            CERTIFIABLE_NOTE="it appends both streams with an '&' before a doubled '>', which bash 3.2 (this repo's floor) parses as backgrounding — write '>> file 2>&1' instead"
            return 1
          }
        fi
        ((depth == 0)) && {
          CERTIFIABLE_NOTE="a part of it is backgrounded with '&'"
          return 1
        }
        ;;
      '|')
        # `>|` is the noclobber-override REDIRECTION, not a pipeline. Guarded on
        # `>` alone because `<|` is a bash syntax error, so there is no input
        # form to admit here.
        if [[ "$prev_redir" == '>' ]]; then
          prev_redir=''
          i=$((i + 1))
          continue
        fi
        if ((depth == 0)); then
          nx="${s:i+1:1}"
          if [[ "$nx" == '|' ]]; then
            CERTIFIABLE_NOTE="its parts are joined with '||', so a 0 can be the fallback's"
          else
            CERTIFIABLE_NOTE="it is a pipeline, so the exit is the RIGHT-HAND end's"
          fi
          return 1
        fi
        ;;
    esac
    # One character of look-behind for the redirection cases above. Maintained
    # HERE, at the end of the unquoted path, so it can only ever be armed by a
    # `>` or `<` this scanner read as an operator: every path that skips over a
    # quoted or escaped character clears it on the way past instead.
    case "$ch" in
      '>' | '<') prev_redir="$ch" ;;
      *) prev_redir='' ;;
    esac
    i=$((i + 1))
  done

  # A string this scanner did not read to the end is not one it may certify.
  if ((sq == 1 || dq == 1)); then
    CERTIFIABLE_NOTE="it has an unbalanced quote, which this scanner does not read"
    return 1
  fi
  return 0
}

# The ONE place the verdict word and its caveat become text, so the locked and
# the unlocked verdict lines cannot drift apart -- and so the caveat travels
# with the number rather than sitting on a line above it that a quote would
# leave behind.
verdict_head() {
  if [[ "$VERDICT_WORD" == command-exit ]]; then
    printf 'VERDICT command-exit %s' "$1"
    return 0
  fi
  printf "VERDICT batch-last-exit %s · ⚠ NOT A VERDICT ON THE WHOLE COMMAND — %s, so this number is the LAST part's exit and a failure in an earlier part is NOT in it · join the parts with '&&' to get a verdict that covers all of them" \
    "$1" "$CERTIFIABLE_NOTE"
}

# --- modes ------------------------------------------------------------------

usage() {
  cat >&2 << 'USAGE'
usage:
  os-verify-lock.sh -c '<shell command>'    run it under the shared verify lock
  os-verify-lock.sh -- <argv...>            same, without a shell
  os-verify-lock.sh --status                who holds the lock, for how long, who is queued
  os-verify-lock.sh --depth                 arrival depth vs LOCK_DEPTH_HOLD before the next
                                            dispatch: exit 0 go, 1 wait, 3 cannot read
  os-verify-lock.sh --show-budget           the acquisition budget this call would use
  os-verify-lock.sh --report                aggregate the ledger: waits, holds, queue depth,
                                            which commands own the lock-seconds, and the
                                            boot marker with what it cannot conclude
  os-verify-lock.sh --self-test             verify this script

WHAT THE LOCK COVERS, AND WHAT IT DOES NOT. Holding it means NO OTHER LOCKED
HEAVY JOB is running -- no other run that came in through this entry point. It
does NOT mean an idle box. Gate scripts (`pnpm check:*`), dev servers, installs
and any free-hand command a sibling agent types are not routed here by anything,
are not excluded, and run on the same cores as your hold. ⇒ Seconds measured
under this lock are SHARED-BOX seconds. Say so beside any absolute you publish,
or quote ratios, which survive contention. Every acquiring run prints this
boundary, and the VERDICT line repeats it beside the numbers it carries.

`--status` ENDS WITH A LIVENESS READING: one line per holder and per queued
ticket saying whether the process behind it still exists, and whether it is
still the same process (by its start time), preceded by a line proving the
prober itself works -- its own pid must read alive and a child it reaped must
read dead. If that control fails, `--status` prints NO reading at all and exits
3. ⚠ It judges only what took a ticket here: `no records to judge` is not an
all-clear for a run that never reached this lock.

There is deliberately no -w / --timeout: the acquisition budget is capped at the
call site. OS_VERIFY_LOCK_WAIT may LOWER it; a value above the cap is clamped.
⛔ The cap is not a tuning knob and raising it is not the remedy for a long
queue: the budget is spent inside ONE foreground agent turn, which is killed at
its own ~600s ceiling, so a larger number buys a kill with no VERDICT line
instead of a longer wait. A wait longer than one turn is a SLOT, below.

KEEPING YOUR PLACE ACROSS CALLS -- ⭐ SET THIS BEFORE YOU QUEUE, NOT AFTER YOU
TIME OUT. An acquisition wait is capped so it fits inside one foreground agent
turn; nothing here can stop that turn's own ceiling from counting the wait, so
the remedy is not to spend a second turn re-queueing from the back. Set
OS_VERIFY_LOCK_SLOT=<name> and a call that never acquires PARKS its place instead
of losing it; the next call with the same name resumes it, keeping its ORIGINAL
arrival stamp. A parked slot BLOCKS NOBODY -- it can be overtaken while you are
away, which is the honest meaning of a place kept by someone who was not waiting.
Its priority is bounded by an age measured from when the place was last PUT DOWN,
so a caller that keeps coming back keeps its place however long the queue ahead
of it is, while a place nobody returns for expires and stops cutting the line.
Being killed mid-wait parks it too. A call that queues behind somebody with no
slot set is told all this at second zero -- naming it in the timeout message
alone is naming it one whole budget too late to be worth anything.

EXIT 99 IS NOT A RESULT. It means this call never got a turn: nothing built,
nothing tested, no gate decided. Record it as NOT MEASURED -- never as a red
(there is no observed failure to explain, and a ratchet baseline "fixed" against
one is a real regression written to make an imaginary one go away), and never
inside a green count. If you are mid-ablation, the restore is your own
`trap '<restore>' EXIT INT TERM`: this wrapper cannot un-mutate your tree.

A `pnpm --filter <name>` that matches no project is refused BEFORE the lock is
taken, because pnpm exits 0 on it and the run would measure nothing (#10853).
OS_VERIFY_LOCK_NO_FILTER_CHECK=1 skips that check for one call.

A verdict says `command-exit` only when the exit status can CERTIFY the command:
one command, or a chain joined by `&&`. A string sequenced with `;` or newlines,
a pipeline, `||`, or `&` gets `batch-last-exit` instead — the run, the exit code
and this wrapper's behaviour are unchanged, but that number is the LAST part's,
so a failure earlier in the string is not in it and it must not be quoted as
proof the whole command passed (#12288). Join the parts with `&&` for a verdict
that covers all of them.
Exit 99 means this call never acquired the lock; every run prints a VERDICT line
— including the refusals: `lock-unusable` (this host cannot operate the lock at
all) and `usage-error`. A run that prints no verdict is a bug in this script.

The lock is declared Linux-only. A host with no usable `flock` does not refuse:
the command runs UNLOCKED with no mutual exclusion, its own exit code passes
through, and the VERDICT line says `UNLOCKED (declared)`. That run prints the
disclosure its PR body must carry — paste it, do not rewrite it.

A call made from INSIDE a locked command runs inside that hold at once instead
of queueing behind its own holder: the wrapped command's environment carries
OS_VERIFY_LOCK_HELD_BY, and a call whose ancestor is the holder it names says
NESTED on its VERDICT line. It takes no second lock and writes no ledger row.
USAGE
}

# --- declared unlocked mode -------------------------------------------------

# The disclosure a PR body must carry when verification ran without the lock.
#
# This is a QUOTE, not a composition. Two cards ran verification unlocked and
# declared it by hand before this mode existed, and the maintainer's 2026-08-22
# ruling made their wording the official format. What they wrote, between them,
# filled four slots: (a) `scripts/pm/os-verify-lock.sh` could not be used on this
# host, (b) why — no flock here, (c) the commands "were therefore run directly",
# without the lock, and (d) "a declared narrowing, not a silent one." All four
# are reproduced below, filled in for THIS run, so that declaring an unlocked
# verification is a copy rather than a fresh composition each time.
#
# Printed WITHOUT the `os-verify-lock: ` prefix every other line in this file
# carries. That is deliberate and this is the only place it happens: the block
# exists to be pasted into a PR body, and a prefix would have to be stripped
# line by line by whoever pastes it — which is how a quoted format stops being
# one.
unlocked_disclosure() {
  local label="$1"
  cat >&2 << DISCLOSURE

**Declared narrowing — verification ran UNLOCKED.** \`scripts/pm/os-verify-lock.sh\`
could not take the shared verify lock on this host: no usable \`flock\`. The shared
verify lock is declared Linux-only (\`flock\` is util-linux, and a stock macOS does
not ship it), so the command below was run directly, without the lock —
a declared narrowing, not a silent one. No serialization guarantee held for this
run, nor for any sibling agent in this container while it ran.

    ${label}

DISCLOSURE
}

# Run the command with NO lock, because this host has no primitive to take one
# with (maintainer ruling 2026-08-22: the lock is Linux-only, and macOS gets a
# declared unlocked mode rather than a refusal).
#
# It creates NOTHING: no lock file, no holder record, no queue ticket, no fd 9 —
# so a `kill -9` anywhere in here leaves nothing behind to reap, and no sibling
# can read stale state and conclude the lock is held. That is not incidental
# tidiness; a hand-rolled lockfile is the option this ruling rejected, and
# anything in this function that outlived the process would be that option
# rebuilt by accident. There is deliberately no `9>&-` on the command either:
# closing an fd nobody opened would only imply one was.
#
# ⚠ THE CLAIM IS ABOUT THIS FUNCTION, NOT ABOUT THE INVOCATION. The boot marker
# runs before dispatch, so on a Linux host two of its files can appear beside
# the lock path even on this route. They are not lock state and not this
# function's: nothing reads them to decide whether the lock is held, and they
# are never reaped. The self-test pins the difference rather than the glob.
run_unlocked() {
  local kind="$1" label="$2"
  shift 2
  local started ended ran rc=0

  log "⚠ NO USABLE flock ON THIS HOST — running in DECLARED UNLOCKED MODE."
  log "⚠   · ${PREFLIGHT_NO_FLOCK_NOTE}"
  log "⚠   · Nothing is serialised: this run takes no lock, so every sibling agent"
  log "⚠     in this container is unserialised against it for as long as it runs."
  log "⚠   · Nothing is created either — no lockfile, no holder record, no ticket —"
  log "⚠     so there is nothing here for a kill -9 to leave behind."
  log "⚠ This must be declared in the PR body. The official wording follows; paste it:"
  unlocked_disclosure "$label"

  started="$(now_s 2> /dev/null)"
  case "$started" in '' | *[!0-9]*) started=0 ;; esac
  log "RUNNING UNLOCKED — ${label}"

  if [[ "$kind" == shell ]]; then
    bash -c "$1" || rc=$?
  else
    "$@" || rc=$?
  fi

  ended="$(now_s 2> /dev/null)"
  case "$ended" in '' | *[!0-9]*) ended="$started" ;; esac
  ran=$((ended - started))
  log "$(verdict_head "$rc") · UNLOCKED (declared) · no usable \`${FLOCK_BIN}\` on this host, so the shared verify lock was NEVER taken and NOTHING was serialized · ran $(human_s "$ran") · declare it in the PR body · ${label}"
  ledger_append unlocked 0 "$ran" "$rc" "$label"
  exit "$rc"
}

# --- nested calls -----------------------------------------------------------

# The parent of a pid, or failure. Same two readers as `proc_starttime`, same
# order: `/proc/<pid>/stat` field 4 (ppid) stripped through the LAST ') ' —
# field 2 is the comm and may hold spaces and parens — and `ps` where there is
# no `/proc`.
parent_pid() {
  local pid="$1" stat rest out
  if [[ -r "/proc/${pid}/stat" ]]; then
    stat="$(< "/proc/${pid}/stat")" || return 1
    rest="${stat##*) }"
    [[ "$rest" != "$stat" ]] || return 1
    out="$(awk '{ print $2 }' <<< "$rest")"
  else
    [[ -d /proc/self ]] && return 1
    out="$(ps -o ppid= -p "$pid" 2> /dev/null | tr -d ' ')"
  fi
  case "$out" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s' "$out"
}

# Is pid $1 a strict ancestor of this process? Bounded: a chain that does not
# reach pid 1 inside 64 hops is unreadable, and unreadable is "no".
is_ancestor() {
  local want="$1" pid="$$" hops=0
  while ((hops < 64)); do
    pid="$(parent_pid "$pid")" || return 1
    [[ "$pid" == "$want" ]] && return 0
    ((pid <= 1)) && return 1
    hops=$((hops + 1))
  done
  return 1
}

# Does this call run inside a hold of THIS lock, taken by one of its own
# ancestors? Every clause is in the header's nested-calls block; each failing
# clause answers "no", which queues the call like any other.
NESTED_HOLDER=""
nested_hold() {
  local marker="${OS_VERIFY_LOCK_HELD_BY:-}" pid file hpid _rest
  [[ -n "$marker" ]] || return 1
  pid="${marker%%:*}"
  file="${marker#*:}"
  case "$pid" in '' | *[!0-9]*) return 1 ;; esac
  [[ "$file" == "$LOCK_FILE" ]] || return 1
  [[ -f "$HOLDER_FILE" ]] && read -r hpid _rest < "$HOLDER_FILE" 2> /dev/null || return 1
  [[ "$hpid" == "$pid" ]] || return 1
  is_ancestor "$pid" || return 1
  NESTED_HOLDER="$pid"
  return 0
}

# Run the command inside the ancestor's hold, and exit with its code. Like
# `run_unlocked`, it creates nothing: the outer call holds the lock, owns the
# holder record and writes the ledger row for the whole hold.
run_nested() {
  local kind="$1" label="$2"
  shift 2
  local rc=0
  log "NESTED — this call runs inside a hold its own ancestor (pid ${NESTED_HOLDER}) already has on ${LOCK_FILE}, so it takes no second lock and waits for nothing — running: ${label}"
  if [[ "$kind" == shell ]]; then
    bash -c "$1" || rc=$?
  else
    "$@" || rc=$?
  fi
  log "$(verdict_head "$rc") · NESTED inside the hold of pid ${NESTED_HOLDER} · no second acquisition and no ledger row of its own — the outer call holds the lock and records the hold · ${label}"
  exit "$rc"
}

mode_status() {
  local n=0 file pid start stamp label problem
  # ⭐ TAKEN FIRST, AND THAT ORDER IS THE MECHANISM. `holder_line` and
  # `queue_live` below DELETE every record they judge dead, so a snapshot taken
  # after them can only ever report the survivors — which is exactly how a run
  # that died holding this lock leaves no trace on the one surface a seat reads.
  liveness_snapshot
  # ⛔ AND THE CONTROL IS SETTLED BEFORE A SINGLE LINE IS PRINTED. Every holder,
  # waiter and parked line below is decided by the same `pid_alive` the verdicts
  # use, so an unlit prober does not produce a partly-trustworthy listing — it
  # produces none, and names the leg that failed.
  if ! liveness_control; then
    printf 'lock: %s\n' "$LOCK_FILE"
    printf '%s\n' "$LIVENESS_CONTROL_LINE"
    printf 'refusing: every holder, waiter and parked line this command prints is decided by\n'
    printf '          that same probe, so it prints NO reading at all rather than one with a\n'
    printf '          caveat. Take the reading by hand — the process table next to a pid you\n'
    printf '          know is alive — and record the liveness of this box as NOT MEASURED.\n'
    return "$LIVENESS_REFUSAL_EXIT"
  fi
  printf 'lock: %s\n' "$LOCK_FILE"
  # ⚠ Everything printed below is about LOCKED work only. Said here because
  # `--status` is what an agent reads to answer "is this box busy?", and the
  # honest answer is that this command cannot see the half of the load that
  # never took a ticket. An empty queue here is not an idle machine.
  printf 'covers: LOCKED runs only — this listing sees runs that came through this entry\n'
  printf '        point (plus a free-hand flock holder, unnamed). It does NOT see unlocked\n'
  printf '        sibling work — `check:*` gate scripts, dev servers, installs — which is\n'
  printf '        never excluded by this lock. An empty queue is NOT an idle box.\n'
  if ! preflight; then
    printf 'host: CANNOT OPERATE THIS LOCK — a run here refuses with VERDICT lock-unusable:\n'
    while IFS= read -r problem; do
      [[ -n "$problem" ]] && printf '  · %s\n' "$problem"
    done <<< "$PREFLIGHT_PROBLEMS"
  elif ((PREFLIGHT_NO_FLOCK == 1)); then
    printf 'host: NO USABLE flock — the shared verify lock is Linux-only, so a run here does\n'
    printf '      NOT refuse: it runs in DECLARED UNLOCKED MODE, with no mutual exclusion,\n'
    printf '      prints the disclosure its PR body must carry, and ends with\n'
    printf '      VERDICT command-exit N · UNLOCKED (declared) ...\n'
    printf '  · %s\n' "$PREFLIGHT_NO_FLOCK_NOTE"
  fi
  case "$(stamp_resolution)" in
    s) printf 'note: whole-second arrival stamps only on this host — FIFO ordering degrades to per-second granularity (exclusion and the cap are unaffected).\n' ;;
  esac
  # `holder_line` decides held-vs-free by attempting the lock, so on a host with
  # no flock it would answer 'lock is free' — true only in the sense that nobody
  # can hold it. Say the useful thing instead of the technically-true one.
  if ((PREFLIGHT_NO_FLOCK == 1)); then
    printf 'state: no exclusion on this host — nothing can hold this lock here, and this entry point takes it from nobody.\n'
  else
    printf 'state: %s\n' "$(holder_line)"
  fi
  if [[ -d "$QUEUE_DIR" ]]; then
    while IFS= read -r file; do
      [[ -n "$file" ]] || continue
      read -r pid start stamp label < "$file" 2> /dev/null || continue
      n=$((n + 1))
      printf 'queue %d: pid %s waiting %ss — %s\n' "$n" "$pid" "$(($(now_s) - stamp))" "${label:-?}"
    done < <(queue_live)
  fi
  ((n == 0)) && printf 'queue: empty (entry-point waiters only — a free-hand flock waiter takes no ticket)\n'
  # Parked slots are shown APART from the queue, and the line says they block
  # nobody. Listed among the waiters they would read as a deeper queue than
  # there is; omitted entirely, a place being kept would be invisible fleet
  # state — and invisible state on this lock is what took a whole shift to
  # characterise last time.
  local p=0 pfile
  if [[ -d "$QUEUE_DIR" ]]; then
    while IFS= read -r pfile; do
      [[ -n "$pfile" ]] || continue
      read -r pid start stamp label < "$pfile" 2> /dev/null || continue
      p=$((p + 1))
      # Kept since the place was TAKEN, which is the filename's arrival; the
      # record's own field is the last resume (see the ticket-format block).
      ticket_arrival_s "$pfile" > /dev/null 2>&1 && stamp="$(ticket_arrival_s "$pfile")"
      printf 'parked %d: slot %s, place kept %ss (blocks nobody) — %s\n' \
        "$p" "$(basename "$pfile" | sed 's/^[0-9]*-s//')" "$(($(now_s) - stamp))" "${label:-?}"
    done < <(queue_parked)
  fi
  if [[ -f "$LEDGER_FILE" ]]; then
    printf 'ledger: %s (%s records) — `--report` aggregates it\n' \
      "$LEDGER_FILE" "$(wc -l < "$LEDGER_FILE" 2> /dev/null | tr -d ' ')"
  else
    printf 'ledger: %s (no records yet)\n' "$LEDGER_FILE"
  fi
  # The boot marker, named here because `--status` is the surface an agent
  # already runs, and a measurement nobody meets accumulates for nobody.
  if [[ -f "$BOOTS_FILE" ]]; then
    printf 'boots: %s (%s recorded) — `--report` reads them back with their controls\n' \
      "$BOOTS_FILE" "$(wc -l < "$BOOTS_FILE" 2> /dev/null | tr -d ' ')"
  else
    printf 'boots: %s (nothing recorded yet)\n' "$BOOTS_FILE"
  fi
  # The liveness reading, from the snapshot taken before anything above pruned
  # it. Last because a reader scanning for the queue depth must not have to
  # scroll past it, and because it is the line to act on once the rest is read.
  printf '%s\n' "$LIVENESS_CONTROL_LINE"
  liveness_verdicts
  return 0
}

# --- depth ------------------------------------------------------------------

# The dispatching seat's hold: before the 2nd and every later dev of a batch,
# it waits while the arrival depth is at or above this. pm-dispatch
# `references/execution-duties.md` names the value, and the self-test holds the
# two equal.
readonly LOCK_DEPTH_HOLD=2

# `--depth`: the arrival depth a dispatching seat used to count by eye off
# `--status`. Depth = live `queue N:` tickets + 1, the dev about to be
# dispatched counting as an arrival; the `state:` holder and every parked slot
# are NOT counted -- the holder has arrived already and a parked place blocks
# nobody. Exit 0 go (depth below the hold), 1 wait, 3 when the liveness probe
# that decides which tickets are live is not lit, or the lock cannot operate
# on this host: ⛔ an unread depth is never read as 1.
#
# ⭐ IT COUNTS WITHOUT PRUNING. `queue_live` deletes every ticket it judges
# dead, and `--status` takes `liveness_snapshot` first for exactly that reason:
# a dev whose turn ended while waiting leaves its evidence in a dead ticket.
# This mode runs before every dispatch, so pruning here would delete that
# evidence where no seat ever reads it. It judges each ticket with the same
# `ticket_state`, leaves the dead ones in place, and names them, so the next
# `--status` still prints their liveness verdicts.
mode_depth() {
  local q=0 p=0 d=0 file pid start stamp label
  if ! liveness_control; then
    printf '%s\n' "$LIVENESS_CONTROL_LINE"
    printf 'depth: CANNOT READ — the probe that decides which tickets are live is not lit; ⛔ never read as depth 1.\n'
    return "$LIVENESS_REFUSAL_EXIT"
  fi
  if ! preflight; then
    printf 'depth: CANNOT READ — this host cannot operate the lock (`--status` names why); ⛔ never read as depth 1.\n'
    return "$LIVENESS_REFUSAL_EXIT"
  fi
  local dead_lines=''
  if [[ -d "$QUEUE_DIR" ]]; then
    shopt -s nullglob
    for file in "$QUEUE_DIR"/*; do
      [[ -f "$file" ]] || continue
      case "$(ticket_state "$file")" in
        active) q=$((q + 1)) ;;
        parked) p=$((p + 1)) ;;
        *)
          d=$((d + 1))
          pid=''
          start=''
          stamp=''
          label=''
          read -r pid start stamp label < "$file" 2> /dev/null || true
          dead_lines="${dead_lines}dead ${d}: ticket ${file##*/}, pid ${pid:--} — ${label:-?}"$'\n'
          ;;
      esac
    done
    shopt -u nullglob
  fi
  local depth=$((q + 1)) verdict=go
  ((depth >= LOCK_DEPTH_HOLD)) && verdict=wait
  printf 'depth %d (queue %d + 1) · hold at %d → %s · not counted: the holder, %d parked slot(s), %d dead ticket(s)\n' \
    "$depth" "$q" "$LOCK_DEPTH_HOLD" "$verdict" "$p" "$d"
  if ((d > 0)); then
    printf 'dead tickets LEFT IN PLACE, not pruned — `--status` prints their liveness verdicts and then prunes them:\n'
    printf '%s' "$dead_lines"
  fi
  if ((PREFLIGHT_NO_FLOCK == 1)); then
    printf 'host: NO USABLE flock — a run here takes no ticket and runs in DECLARED UNLOCKED MODE, with no\n'
    printf '      mutual exclusion, so this depth counts nothing a run on this host waits behind.\n'
    printf '  · %s\n' "$PREFLIGHT_NO_FLOCK_NOTE"
  fi
  [[ "$verdict" == go ]] && return 0
  return 1
}

# --- report -----------------------------------------------------------------

# Percentile of a numeric column, by sorting it. `sort -n` rather than an awk
# array so this stays bash-3.2/POSIX-awk clean (`asort` is a gawk extension and
# would fail on exactly the hosts this file's portability block is about).
pct_of() {
  local file="$1" want="$2" n idx
  n="$(wc -l < "$file" 2> /dev/null | tr -d ' ')"
  case "$n" in '' | *[!0-9]* | 0) printf '-'; return 0 ;; esac
  idx=$(((n * want + 99) / 100))
  ((idx < 1)) && idx=1
  ((idx > n)) && idx="$n"
  sed -n "${idx}p" "$file"
}

# The accumulated boot marker, read back. It lives inside `--report` rather
# than behind a mode of its own on purpose: `--report` is the aggregate-reading
# surface agents already run, and a reading nobody meets accumulates for
# nobody. Writing the records is automatic; only reading them is a choice, and
# this is the cheapest place to put that choice in front of someone.
boot_report() {
  local total size stamp line tok
  local ts bootid boot btime pid1 prev mpre lpre pos fs machine
  printf '\nboot marker: %s\n' "$BOOTS_FILE"
  printf 'what it is: ONE record per distinct boot this marker file has seen — appended by\n'
  printf '  whichever run first noticed the boot had changed, never one per run. It is the\n'
  printf '  passive half of characterising what /tmp does across a container reset, which\n'
  printf '  on this fleet is uncharacterised: the ledger above has been measured outliving\n'
  printf '  a reported boot, and nothing here claims to know why.\n'
  if [[ ! -f "$BOOTS_FILE" ]]; then
    printf 'no boots recorded yet — the first invocation on a host with /proc/uptime writes one.\n'
    return 0
  fi
  total="$(wc -l < "$BOOTS_FILE" 2> /dev/null | tr -d ' ')"
  size="$(wc -c < "$BOOTS_FILE" 2> /dev/null | tr -d ' ')"
  printf 'records: %s\n' "$total"
  case "$size" in
    '' | *[!0-9]*) ;;
    *) ((size > BOOTS_MAX_BYTES)) && printf '⚠ the marker has reached its %s-byte bound and is NO LONGER RECORDING — the boots below are the ones up to that point, not every boot since.\n' "$BOOTS_MAX_BYTES" ;;
  esac

  # The three censuses that decide whether anything below is a reading at all.
  # POSIX awk only -- no `length(array)`, which is a gawk extension and would
  # answer 0 on the hosts this file's portability block exists for.
  awk '{
         id = "-"; pr = "-"; mp = "-"; lp = "-"; po = "-"; mc = "-"
         for (i = 2; i <= NF; i++) {
           if (index($i, "bootid=") == 1) id = substr($i, 8)
           else if (index($i, "prev=") == 1) pr = substr($i, 6)
           else if (index($i, "markerpre=") == 1) mp = substr($i, 11)
           else if (index($i, "ledgerpre=") == 1) lp = substr($i, 11)
           else if (index($i, "pos=") == 1) po = substr($i, 5)
           else if (index($i, "machine=") == 1) mc = substr($i, 9)
         }
         if (id == "-") { for (i = 2; i <= NF; i++) if (index($i, "boot=") == 1) id = substr($i, 6) }
         boots[id] = 1
         if (mc != "-") mach[mc] = 1
         if (pr != "-") surv++
         pcnt[po]++; mpcnt[mp]++; lpcnt[lp]++
       }
       END {
         nb = 0; for (k in boots) nb++
         nm = 0; for (k in mach) nm++
         printf "distinct boots: %d   distinct machines: %d\n", nb, nm
         printf "crossings: %d — records whose `prev` names a DIFFERENT boot. Each one is one\n", surv + 0
         printf "  restart this marker file was present both before and after, carried by CONTENT\n"
         printf "  rather than by a clock comparison.\n"
         printf "positive control (a file written at that instant, read back): "
         for (k in pcnt) printf "%s=%d ", k, pcnt[k]
         printf "\n  ⇒ anything but `after` on a record means the comparison was not live for it,\n"
         printf "    and that records `markerpre`/`ledgerpre` are worth nothing.\n"
         printf "marker predates its boot: "
         for (k in mpcnt) printf "%s=%d ", k, mpcnt[k]
         printf "\nledger predates that boot: "
         for (k in lpcnt) printf "%s=%d ", k, lpcnt[k]
         printf "\n"
       }' "$BOOTS_FILE" 2> /dev/null

  # The records themselves, most recent last, in the shape the two readings on
  # the card were filed in. Bounded, because a file that has accumulated for
  # months should not bury the census above.
  printf '\nthe last records (each carries both of its controls):\n'
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    ts=''; bootid='-'; boot=''; btime='-'; pid1='-'; prev='-'
    mpre='-'; lpre='-'; pos='-'; fs='-'; machine='-'
    for tok in $line; do
      case "$tok" in
        bootid=*) bootid="${tok#bootid=}" ;;
        boot=*) boot="${tok#boot=}" ;;
        btime=*) btime="${tok#btime=}" ;;
        pid1after=*) pid1="${tok#pid1after=}" ;;
        prev=*) prev="${tok#prev=}" ;;
        markerpre=*) mpre="${tok#markerpre=}" ;;
        ledgerpre=*) lpre="${tok#ledgerpre=}" ;;
        pos=*) pos="${tok#pos=}" ;;
        fs=*) fs="${tok#fs=}" ;;
        machine=*) machine="${tok#machine=}" ;;
        *) [[ -z "$ts" ]] && ts="$tok" ;;
      esac
    done
    stamp="$(utc_stamp "$ts")" || stamp="$ts"
    printf '  %s  boot %s (%s)\n' "$stamp" "${bootid:--}" "$(utc_stamp "$boot" 2> /dev/null || printf '%s' "$boot")"
    printf '      prev boot %s · marker predates boot: %s · ledger predates boot: %s\n' "$prev" "$mpre" "$lpre"
    printf '      controls — positive: %s · negative: btime %s, PID 1 +%ss after derived boot\n' "$pos" "$btime" "$pid1"
    printf '      fs %s · machine %s\n' "$fs" "$machine"
  done < <(tail -12 "$BOOTS_FILE" 2> /dev/null)
  case "$total" in
    '' | *[!0-9]*) ;;
    *) ((total > 12)) && printf '  (%s earlier record(s) not shown — the censuses above cover all of them)\n' "$((total - 12))" ;;
  esac

  # ⛔ THE LIMITS, PRINTED WITH THE NUMBERS RATHER THAN FILED BESIDE THEM. The
  # defect this whole file keeps repairing is an instrument that answers
  # confidently about something it did not measure; a boot table with no limits
  # block is that defect wearing this mechanism's clothes.
  printf '\n⛔ WHAT THIS CAN AND CANNOT CONCLUDE — read this before quoting a number above.\n'
  printf '  CAN: that this marker file was present before a restart AND after it, once per\n'
  printf '    crossing counted above. That is a positive fact about one path on one box,\n'
  printf '    carried by content rather than by a clock, with both controls per reading.\n'
  printf '  ⛔ CANNOT: that /tmp survives a reset. A wipe takes this file with it, so on this\n'
  printf '    box a wipe is INDISTINGUISHABLE from a first run on a fresh container — both\n'
  printf '    read as a marker whose only record says `prev=-`. The negative direction is\n'
  printf '    visible only OFF-box: a reading carried away earlier, compared against a later\n'
  printf '    one from the same `machine=`.\n'
  printf '  ⛔ CANNOT: that any of it generalises. One file, one path, one container, and only\n'
  printf '    the restart kinds this box happened to perform. From inside one host a per-host\n'
  printf '    quirk reads exactly like a fleet rule.\n'
  printf '  ⇒ WHAT WOULD WARRANT THE DATED LINE. Not a count of same-direction observations:\n'
  printf '    two disqualified a mechanism and did not establish its negation, and twenty\n'
  printf '    would not either. What is establishable is a BOUND — with k observed restarts\n'
  printf '    all survived, the one-sided 95%% upper bound on the wipe rate is 1-0.05^(1/k):\n'
  printf '    k=10 ⇒ ~26%%, k=20 ⇒ ~14%%, k=30 ⇒ ~9.5%%. So: k >= 10 crossings on each of\n'
  printf '    >= 3 distinct `machine=` values, and the line is PHRASED AS THAT BOUND —\n'
  printf '    "survived k/k observed restarts on N boxes, wipe rate under X%%" — never as\n'
  printf '    "/tmp survives". ⭐ ONE observed non-survival settles the other direction at\n'
  printf '    k=1; file it the day it is seen.\n'
  return 0
}

# The standing answer to "where does the hold time go", which until now could
# only be assembled by hand from several agents' reports after the fact.
mode_report() {
  local tmp field
  printf 'ledger: %s\n' "$LEDGER_FILE"
  if [[ ! -f "$LEDGER_FILE" ]]; then
    printf 'no records yet — every run through this entry point appends one.\n'
    boot_report
    return 0
  fi
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/os-verify-lock-report.XXXXXX")" || return 1
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT

  local total first last
  total="$(wc -l < "$LEDGER_FILE" 2> /dev/null | tr -d ' ')"
  first="$(awk 'NR==1{print $1}' "$LEDGER_FILE" 2> /dev/null)"
  last="$(awk 'END{print $1}' "$LEDGER_FILE" 2> /dev/null)"
  case "$first$last" in
    '' | *[!0-9]*) printf 'records: %s\n' "$total" ;;
    *) printf 'records: %s, spanning %s\n' "$total" "$(human_s $((last - first)))" ;;
  esac

  # ⚠ THE POPULATION, AND WHERE ITS FLOOR ACTUALLY IS. Everything below is
  # computed over ONE file -- the path printed at the top -- and that file's
  # history is not the fleet's. This script already knew that: the ageing
  # paragraph in the slots block had to state it in order to explain why a
  # constant could not be sized against a p95 that does not exist. But it stated
  # it in a comment eight hundred lines from the only surface that prints these
  # numbers, so no reader of a REPORT ever met it, while the report went on
  # ranking commands under a fleet-scale heading. An agent asking "is a
  # 19-minute hold normal here?" got a confident, well-formed answer over a
  # population that structurally could not contain one -- the same shape as the
  # two mixed-population hazards the blocks below already have to warn about,
  # one level up: an instrument answering in the green direction about something
  # it did not measure.
  #
  # The path alone does not discharge this. A path is a LOCATION; a population
  # is an INTERVAL, and no reader can derive the second from the first -- the
  # ledger is redirectable (`OS_VERIFY_LOCK_LEDGER`), so even the `/tmp` in the
  # default is not a fixed premise, and `/tmp` would still not say WHEN the
  # records begin. So the floor is printed as a number, from data this report
  # already holds.
  #
  # ⛔ WHAT THIS DELIBERATELY DOES NOT SAY is "since this container started",
  # and it does not print an uptime beside the first record. That pairing is the
  # obvious spelling and it is MEASURED WRONG. On the box this was written on,
  # `/proc/uptime` reported 878s -- while ALL 74 records in the live ledger, and
  # the ledger file's own birth time, predated that boot, the oldest by 8h11m
  # (positive control, same command: a file touched at that moment read as after
  # the boot, so the comparison can return both answers). The uptime clock and
  # the filesystem holding the ledger are not guaranteed to restart together.
  # `/proc/uptime` also does not exist on the macOS hosts this file's bash-3.2
  # floor exists for. A report that prints a confident wrong boundary is worse
  # than one that prints none -- that is the very defect being repaired here --
  # so the floor is stated as what it provably is, the first record, and the
  # reason it sits there is left unasserted.
  local nowts age fstamp floor
  printf 'scope: every figure below is computed over ONE file — the ledger named above —\n'
  printf '  and over nothing else.\n'
  # Both halves of the floor, because they answer different questions and either
  # can be unavailable: the INSTANT is what a reader compares a dated
  # observation against ("my 19-minute hold was on the 26th — is it in here?"),
  # the AGE is what tells them how much shift this population is. Whichever can
  # be established is printed; if neither can, the two sentences either side
  # still state the shape of the bound, which is the half that cannot be wrong.
  floor=''
  case "$first" in
    '' | *[!0-9]*) ;;
    *)
      fstamp="$(utc_stamp "$first")" || fstamp=''
      nowts="$(now_s 2> /dev/null)" || nowts=''
      age=''
      case "$nowts" in
        '' | *[!0-9]*) ;;
        *) ((nowts >= first)) && age="$(human_s $((nowts - first))) ago" ;;
      esac
      if [[ -n "$fstamp" && -n "$age" ]]; then
        floor="${fstamp}, ${age}"
      elif [[ -n "$fstamp" ]]; then
        floor="$fstamp"
      else
        floor="$age"
      fi
      ;;
  esac
  [[ -n "$floor" ]] && printf '  ⇒ it reaches back to its first record and no further: %s.\n' "$floor"
  printf '  ⇒ runs from before that, and runs recorded against any other copy of this path,\n'
  printf '    are absent from every figure below. Absent is not the same as counted zero.\n'
  local size
  size="$(wc -c < "$LEDGER_FILE" 2> /dev/null | tr -d ' ')"
  case "$size" in
    '' | *[!0-9]*) ;;
    *) ((size > LEDGER_MAX_BYTES)) && printf '⚠ the ledger has reached its %s-byte bound and is NO LONGER RECORDING — the figures below describe the runs up to that point only, not the fleet since.\n' "$LEDGER_MAX_BYTES" ;;
  esac

  printf '\noutcomes:\n'
  awk '{ for (i = 2; i <= NF; i++) if (substr($i, 1, 8) == "outcome=") { c[substr($i, 9)]++; break } }
       END { for (k in c) printf "  %-24s %6d\n", k, c[k] }' "$LEDGER_FILE" 2> /dev/null | sort -k2 -rn
  printf '  ⇒ queue-timeout and lock-unusable are NOT MEASURED runs: no gate was decided by them.\n'
  # The bucket above is NOT homogeneous, and nothing in the row says so. Every
  # record written before the verdict-word fix carries `command-exit`
  # unconditionally -- the word was the outcome's name, not a claim about it --
  # so a ledger that spans the fix mixes certified runs with runs that were
  # never certified, under one heading, ranked next to a `batch-last-exit`
  # count that IS a claim. A reader totting up `command-exit N` reads N
  # certified runs; across the boundary that is false, and it is false in the
  # green direction, which is how the original defect survived. Only the
  # positive word can be trusted retrospectively, so the block says which one
  # that is rather than leaving the two looking comparable.
  #
  # The second line pre-empts the repair a reader reaches for next: scanning
  # the labels for a sequencing operator. That scan is a LOWER BOUND by
  # construction and saying so here is cheaper than saying it after someone
  # reports a census -- `ledger_append` cuts the label at 200 chars, and it
  # flattens newlines to spaces BEFORE that cut, so a newline-sequenced batch
  # (one of the very forms the word distinguishes) leaves no operator in the
  # label at any length.
  printf '  ⇒ command-exit is NOT one population: rows written before the verdict-word fix\n'
  printf '    carry it unconditionally, so the bucket mixes certified with never-certified\n'
  printf '    runs. Only batch-last-exit is a positive signal.\n'
  printf '  ⇒ a label scan for a top-level ";", "|", "||" or "&" LOWER-BOUNDS that mixture\n'
  printf '    and cannot census it: labels are cut at 200 chars, and a newline -- itself one\n'
  printf '    of the sequencing forms -- is flattened to a space BEFORE the cut.\n'

  # waits and holds, as distributions rather than a single mean -- the tail is
  # the whole complaint on this lock, and a mean hides it.
  for field in waited held depth; do
    awk -v f="$field=" '{ for (i = 2; i <= NF; i++) if (index($i, f) == 1) { v = substr($i, length(f) + 1); if (v ~ /^[0-9]+$/ && v > 0) print v; break } }' \
      "$LEDGER_FILE" 2> /dev/null | sort -n > "${tmp}/${field}"
  done
  printf '\nacquisition wait, over runs that waited at all (seconds):\n'
  printf '  n=%s  p50=%s  p90=%s  max=%s\n' \
    "$(wc -l < "${tmp}/waited" | tr -d ' ')" "$(pct_of "${tmp}/waited" 50)" \
    "$(pct_of "${tmp}/waited" 90)" "$(pct_of "${tmp}/waited" 100)"
  # ⚠ THE FILTER, NOT THE ACQUISITION. `v > 0` above is shared by all three
  # buckets, and it is the `waited` heading it fits: a recorded `waited` of 0 IS
  # "did not wait at all", so that one describes its population and ⛔ must not be
  # touched. It does NOT describe an acquisition. `held` is written by every
  # terminal outcome, so `held=0` names two disjoint things at once -- a run that
  # never acquired (queue-timeout, lock-unusable and filter-matches-nothing each
  # record a literal 0) and a run that acquired and released inside one clock
  # tick -- and the old heading, "over runs that acquired", claimed the bucket
  # held the second kind while the filter drops it. Measured: 3 of 69 rows on the
  # ledger this was filed from, one of which had waited 78s for the lock. The
  # direction is the awkward one -- the dropped rows are the FASTEST holds, so
  # p50 and p90 read high, and they read higher the better the fleet gets at
  # holding the lock briefly.
  #
  # ⛔ THE REPAIR IS THE HEADING AND NOT THE FILTER, and that is not a matter of
  # taste. Admitting `held=0` here would move `n`, `p50` and `p90` for every
  # ledger, past and future: a figure quoted from an older report would stop
  # matching a re-run over the very same rows, with nothing in either report
  # saying why. That is a change of DEFINITION and it is carved out to its own
  # card; this line only stops the report naming a population it does not have.
  #
  # ⛔ AND IT SAYS "RECORDED", not "held it for at least a second" -- the obvious
  # spelling, and measurably false. `held` is a difference of two whole-second
  # clock reads (`now_s`), so a 200ms hold that straddles a tick records 1 while
  # a 900ms hold inside one records 0. The filter admits a recorded VALUE;
  # promoting that to a claim about true duration would rebuild this card's own
  # defect one line further down.
  printf 'lock hold, over runs whose RECORDED hold is 1s or more (seconds):\n'
  printf '  n=%s  p50=%s  p90=%s  max=%s\n' \
    "$(wc -l < "${tmp}/held" | tr -d ' ')" "$(pct_of "${tmp}/held" 50)" \
    "$(pct_of "${tmp}/held" 90)" "$(pct_of "${tmp}/held" 100)"
  printf '  ⇒ this n is BELOW the record count at the top, and the gap is not rounding:\n'
  printf '    every row recording held=0 is absent. That is the runs that never acquired\n'
  printf '    AND the runs that acquired and let go inside one clock tick, so the fastest\n'
  printf '    holds are the missing ones and p50/p90 read high by exactly that omission.\n'
  printf '  ⇒ 1 is not a claim that a full second was held: the field is a difference of\n'
  printf '    whole-second clock reads, so a sub-second hold records 0 or 1 depending only\n'
  printf '    on where it fell against the tick.\n'
  printf '  ⇒ an `unlocked` run is IN this bucket and held nothing -- on a host with no\n'
  printf '    usable flock the command runs unserialized and its RUNTIME lands in this\n'
  printf '    field. Read the outcomes block above before reading these as contention.\n'
  # ⚠ THE LABEL, NOT THE RECORD. The field counts the arriving run itself: the
  # depth is read AFTER `take_ticket` has minted this call's own ticket, so its
  # floor is 1 and a completely uncontended fleet printed "1 waiter already
  # ahead" on every row it had. The record was never wrong -- `announce_arrival`
  # derives `ahead = depth - 1` from the same number and has always said "0
  # ahead of you" on a free lock -- so the repair is this heading, and ⛔ NOT the
  # recorded value: rewriting the field would put a meaning boundary through the
  # middle of the ledger, which is the mixed-population hazard the outcomes
  # block above already has to warn about for `command-exit`.
  #
  # The second ⇒ is the misreading the first one leaves behind. A run that
  # queued behind a busy holder with nobody in front of it records exactly what
  # a run that walked up to a free lock records, because a holder deletes its
  # ticket at the moment it acquires; measured on both paths, both 1. So this
  # column is evidence about the QUEUE and about nothing else -- `held` and the
  # outcomes block are where "was the lock busy" is answered.
  printf 'queue depth on arrival (the arriving run INCLUDED — 1 means nobody was ahead):\n'
  printf '  n=%s  p50=%s  p90=%s  max=%s\n' \
    "$(wc -l < "${tmp}/depth" | tr -d ' ')" "$(pct_of "${tmp}/depth" 50)" \
    "$(pct_of "${tmp}/depth" 90)" "$(pct_of "${tmp}/depth" 100)"
  printf '  ⇒ waiters already ahead = this minus 1. The depth is read after this call mints\n'
  printf '    its own ticket, so 1 is the floor, not a waiter.\n'
  printf '  ⇒ it does not count the HOLDER either — queueing behind a busy lock with nobody\n'
  printf '    in front of you records 1, exactly as walking up to a free lock does. This\n'
  printf '    column measures the queue, never whether the lock was held.\n'

  # ⭐ The table this whole mechanism exists for. Ranked by TOTAL seconds held,
  # not by the worst single run: the command that decides how much the fleet
  # queues is the one that owns the most lock-seconds, which a per-run maximum
  # can point away from entirely.
  # ⛔ The heading is bound to the population, not to the fleet. The old wording
  # -- "this is where hold time actually goes" -- is the one sentence this
  # report PRINTS that makes a fleet-scale claim; the two similar phrasings
  # elsewhere in this file are source comments about the mechanism's purpose and
  # are not output. Leaving it beside the scope block above would have shipped
  # the disclosure and the claim it contradicts in the same report.
  printf '\nlock-seconds held, by command (top 10 — where the hold time in THIS ledger went):\n'
  awk '{
         h = ""; lbl = ""
         for (i = 2; i <= NF; i++) {
           if (index($i, "held=") == 1) h = substr($i, 6)
           else if (index($i, "label=") == 1) { lbl = substr($i, 7); for (j = i + 1; j <= NF; j++) lbl = lbl " " $j; break }
         }
         if (h ~ /^[0-9]+$/ && lbl != "") { tot[lbl] += h; runs[lbl]++ }
       }
       END { for (k in tot) printf "%8d %5d %s\n", tot[k], runs[k], k }' "$LEDGER_FILE" 2> /dev/null \
    | sort -rn | head -10 \
    | awk '{ t = $1; r = $2; $1 = ""; $2 = ""; sub(/^  /, ""); printf "  %6ss total  %3s run(s)  %s\n", t, r, substr($0, 1, 96) }'
  boot_report
  return 0
}

mode_show_budget() {
  effective_budget
  printf 'budget: %ss (hard cap %ss, default %ss)\n' "$BUDGET" "$HARD_CAP_S" "$DEFAULT_WAIT_S"
  [[ -n "$BUDGET_NOTE" ]] && printf 'note: %s\n' "$BUDGET_NOTE"
  return 0
}

# Acquire in FIFO order within the budget, then run the command. Never returns.
mode_run() {
  local kind="$1" label="$2"
  shift 2
  LABEL_FOR_LEDGER="$label"
  [[ -n "${OS_VERIFY_LOCK_SLOT:-}" ]] && SLOT_SLUG="$(slot_slug "${OS_VERIFY_LOCK_SLOT}")"

  # Refuse before waiting. A caller is told to read the VERDICT line, so the
  # host-is-wrong path prints one too — that is the whole difference between
  # this and the unbounded spin it replaces.
  if ! preflight; then
    local problem
    log "✗ this host cannot operate the shared verify lock:"
    while IFS= read -r problem; do
      [[ -n "$problem" ]] && log "  · $problem"
    done <<< "$PREFLIGHT_PROBLEMS"
    log "VERDICT lock-unusable (exit 99) · never acquired · refused before waiting · nothing was built or tested · ${label}"
    ledger_append lock-unusable 0 0 99 "$label"
    exit 99
  fi

  # A filter that matches nothing is a CALLER error, not a busy lock, so it
  # exits 2 (the usage-error code) rather than 99. 99 means "never got a turn"
  # and invites a retry; retrying this command would just reproduce the same
  # silent green.
  if ! filter_preflight "$label"; then
    log "VERDICT filter-matches-nothing (exit 2) · never acquired · refused before waiting · nothing was built or tested · ${label}"
    ledger_append filter-matches-nothing 0 0 2 "$label"
    exit 2
  fi


  # Which word this run's verdict may use, decided from the command string and
  # said at second zero as well as in the verdict itself. The placement is
  # chosen twice over: AFTER the refusals above, because a refused run prints a
  # different verdict entirely and an instrument that predicts the wrong one is
  # this card's own defect in miniature; and BEFORE the wait, because a dev
  # about to spend the fleet's lock on a string whose result cannot be quoted
  # should learn it while the repair still costs nothing.
  VERDICT_WORD="command-exit"
  if ! exit_certifiable "$kind" "$label"; then
    VERDICT_WORD="batch-last-exit"
    log "⚠ THIS COMMAND'S EXIT CODE CANNOT CERTIFY IT — ${CERTIFIABLE_NOTE}."
    log "⚠   A shell string's exit status is its LAST part's, so a failure in an earlier"
    log "⚠   part exits 0 and reads as a pass (#12288). If this run reaches a verdict it"
    log "⚠   will therefore read batch-last-exit, not command-exit, and that number must"
    log "⚠   NOT be quoted as proof that the whole command passed."
    log "⚠   Join the parts with '&&' instead and the verdict certifies every one of them."
    log "⚠   Nothing here refuses, truncates or alters your command — only the word changes."
  fi

  # No usable flock on this host: the declared unlocked run, and it never
  # returns. Its position is chosen, not incidental. AFTER the filter preflight,
  # because a command that would measure nothing is refused whether or not there
  # is a lock to spend on it — the two checks are independent and both still
  # apply. BEFORE everything below, because none of it means anything without
  # the primitive: there is no budget to spend, no queue to be head of, and no
  # fd to release.
  if ((PREFLIGHT_NO_FLOCK == 1)); then
    run_unlocked "$kind" "$label" "$@"
  fi

  # Inside a hold this call's own ancestor already has: run there, never queue
  # behind it (the nested-calls block at the top). After both refusals, which
  # apply to a nested call too; after the unlocked branch, because a host with
  # no flock exports no marker to recognise.
  if nested_hold; then
    run_nested "$kind" "$label" "$@"
  fi

  effective_budget
  [[ -n "$BUDGET_NOTE" ]] && log "⚠ $BUDGET_NOTE"

  local started deadline waited=0 ordered=1
  started="$(now_s)"
  deadline=$((started + BUDGET))

  trap cleanup EXIT
  trap 'cleanup; exit 130' INT TERM HUP
  if liveness_usable && queue_usable && take_ticket "$label"; then
    # Queue depth AT ARRIVAL, recorded once. It is the number that turns "I
    # waited a long time" into "N of us were waiting", which is the difference
    # between an anecdote and a measurement of contention — and it has to be
    # read here, because by the time this call finishes the queue it arrived
    # into is gone.
    ARRIVAL_DEPTH="$(queue_live | wc -l | tr -d ' ')"
    case "$ARRIVAL_DEPTH" in '' | *[!0-9]*) ARRIVAL_DEPTH=-1 ;; esac
    announce_arrival "$ARRIVAL_DEPTH"
  else
    ordered=0
    log "⚠ ticket queue at ${QUEUE_DIR} is unusable — falling back to unordered acquisition (the cap and the lock itself are unaffected)."
  fi

  # Wait for headship. Only the head touches flock, so this loop is pure
  # polling and costs the lock nothing.
  #
  # Two independent bounds, and they catch different failures on purpose. The
  # DEADLINE is the declared acquisition budget. The PASS COUNT is what catches
  # a clock that is not advancing — the shape that made this loop unbounded,
  # where `now` was the empty string on every pass and `now >= deadline` was
  # `0 >= 540` forever. One pass costs at least POLL_S of sleep, so a run that
  # burns through the whole budget's worth of passes and more has learned
  # something the deadline check could not.
  #
  # ORDER MATTERS, and it is the same order as in the flock-slice loop below:
  # read the clock, test the DEADLINE, and only then the count. A backstop that
  # gets to answer first answers for the ordinary case too, and then an ordinary
  # timeout is reported as an infrastructure fault. With the deadline first, a
  # working clock always ends this loop by the ordinary route (it reaches the
  # budget in BUDGET seconds, long before BUDGET+60 passes), and reaching the
  # count at all means the clock did not get there — which the wording then
  # states as the measured disagreement rather than as an assertion.
  local -a q
  q=()
  local last_report=0 now pos i qline elapsed
  local passes=0 remints=0
  local max_passes=$((BUDGET / POLL_S + 60))
  local max_remints=5
  while ((ordered == 1)); do
    passes=$((passes + 1))
    now="$(now_s)" || {
      log "VERDICT lock-unusable (exit 99) · never acquired · the seconds clock stopped answering mid-wait · refusing to spin · nothing was built or tested"
      ledger_append lock-unusable 0 0 99 "$label"
      exit 99
    }
    elapsed=$((now - started))
    if ((now >= deadline)); then
      verdict_queue_timeout "$elapsed" 'never reached the head of the queue'
      exit 99
    fi
    if ((passes > max_passes)); then
      if clock_disagrees $((passes * POLL_S)) "$elapsed"; then
        log "VERDICT lock-unusable (exit 99) · never acquired · the queue loop ran ${passes} passes, each sleeping ${POLL_S}s, while the clock this script polls advanced only ${elapsed}s over the same stretch — the two accounts disagree, so the ${BUDGET}s deadline could never expire · refusing to spin · nothing was built or tested"
        ledger_append lock-unusable 0 0 99 "$label"
        exit 99
      fi
      verdict_queue_timeout "$elapsed" "gave up after ${passes} queue passes inside a ${BUDGET}s budget"
      exit 99
    fi
    q=()
    while IFS= read -r qline; do
      [[ -n "$qline" ]] && q+=("$qline")
    done < <(queue_live)
    pos=0
    for i in "${!q[@]}"; do
      [[ "${q[$i]}" == "$TICKET" ]] && {
        pos=$((i + 1))
        break
      }
    done
    # Our own ticket pruned out from under us (over-age, or a hostile cleanup):
    # take a fresh one rather than silently waiting on a queue we left. Bounded,
    # and it sleeps: a host where liveness cannot be decided prunes our ticket on
    # EVERY scan, and re-minting that at loop speed is the bug amplifying itself.
    # After a few rounds the honest conclusion is that the ordering layer does
    # not work here, not that we were unlucky.
    if ((pos == 0)); then
      remints=$((remints + 1))
      if ((remints > max_remints)); then
        log "⚠ our queue ticket was pruned ${remints} times without ever appearing in the live queue — the ordering layer is not working on this host. Falling back to unordered acquisition (the cap and the lock itself are unaffected)."
        ordered=0
        break
      fi
      take_ticket "$label" || {
        ordered=0
        break
      }
      sleep "$POLL_S"
      continue
    fi
    ((pos == 1)) && break
    if ((now - last_report >= PROGRESS_EVERY_S)); then
      last_report="$now"
      log "waiting: position ${pos}/${#q[@]}, $((deadline - now))s of budget left · $(holder_line)"
    fi
    sleep "$POLL_S"
  done

  # Head of the queue (or unordered fallback): block on the real lock, in
  # slices so a long holder is still reported while we wait. Re-locking is
  # immediate, so the gap a legacy free-hand waiter could exploit is
  # microseconds — worth it for progress output that names the holder.
  #
  # fd 9 explicitly, not `exec {lfd}>`: fd auto-allocation is bash 4.1+, and on
  # 3.2 `exec {lfd}>>file` parses as running a command named `{lfd}`.
  # `slices_spent` is the SECOND bound here, and it is the one that does not
  # trust the clock. The deadline check below is computed from `now_s`; if that
  # clock is frozen or running backwards, `remaining` stays positive forever and
  # this loop retries `flock -w` for as long as the process is left alive — an
  # unbounded wait that prints no verdict, which is the exact failure that
  # bound was added for, merely relocated from the queue loop into this one.
  # Measured while fixing it: with the clock frozen and the lock held, this loop
  # was still running when a 40s timeout killed it, having printed zero VERDICT
  # lines.
  #
  # So elapsed time is ALSO accumulated from the one ruler here that cannot lie:
  # the timeout just handed to `flock`, which really did block for that long. It
  # rises by at least 1 each pass, so the loop terminates within BUDGET passes
  # whatever the clock claims. A flock that fails EARLY over-counts, which errs
  # toward terminating — the safe direction.
  #
  # WHAT THAT BOUND MUST NOT DO IS EXPLAIN THE ORDINARY CASE.
  #
  # It used to. A waiter that reaches the head of the queue and then spends its
  # whole budget here spends it ENTIRELY in slices — 18 × 30s = 540s = BUDGET —
  # so `slices_spent >= BUDGET` came true at the bottom of pass 18, one check
  # before `remaining <= 0` would have come true at the top of pass 19. The
  # backstop won that tie by position and printed "the clock this script polls
  # reported none of it" for a completely healthy clock: the same run's own 18
  # progress lines, decrementing 510 → 30 in exact 30s steps with the holder's
  # `held` counter rising in lockstep, are proof the clock answered every poll.
  # That reads as an infrastructure fault no retry can fix, when the truth was
  # the mundane and actionable one — a sibling held the lock longer than one
  # full budget. The two readings lead to opposite next moves, and the misread
  # has already cost a seat an agent.
  #
  # Hence the order below, which is the whole fix: check the WALL-CLOCK DEADLINE
  # after each slice, BEFORE the slice backstop, so a budget that genuinely
  # elapsed always reports the ordinary timeout. The backstop keeps its job of
  # terminating the loop, but it only gets to blame the clock when the clock is
  # actually caught out — `clock_disagrees`, the comparison the old sentence
  # asserted it had made and never made. When the two accounts agree, hitting
  # the backstop means nothing more than "the budget is spent", and it says so.
  local remaining flock_rc slices_spent=0
  exec 9>> "$LOCK_FILE" || {
    log "✗ cannot open ${LOCK_FILE} for locking."
    log "VERDICT lock-unusable (exit 99) · never acquired · ${LOCK_FILE} could not be opened for locking · nothing was built or tested"
    ledger_append lock-unusable 0 0 99 "$label"
    exit 99
  }
  while :; do
    now="$(now_s)" || {
      log "VERDICT lock-unusable (exit 99) · never acquired · the seconds clock stopped answering mid-wait · refusing to spin · nothing was built or tested"
      ledger_append lock-unusable 0 0 99 "$label"
      exit 99
    }
    remaining=$((deadline - now))
    if ((remaining <= 0)); then
      verdict_queue_timeout $((now - started))
      exit 99
    fi
    ((remaining > SLICE_S)) && remaining="$SLICE_S"
    flock_rc=0
    "$FLOCK_BIN" -w "$remaining" 9 || flock_rc=$?
    ((flock_rc == 0)) && break
    # 126/127 is "the primitive is gone", not "someone else holds it". Retrying
    # that costs a fork per slice and can never succeed, so it is a verdict —
    # and it is tested BEFORE the two bounds below, because it is a cause this
    # script has actually established. A cause that is KNOWN outranks one that
    # is inferred: left underneath, a flock that returns instantly every pass
    # ran the accounting up to BUDGET in no time at all and was reported as a
    # clock that had stopped. Same misattribution as the one above, one branch
    # over.
    if ((flock_rc == 126 || flock_rc == 127)); then
      log "VERDICT lock-unusable (exit 99) · never acquired · \`${FLOCK_BIN}\` exited ${flock_rc} (not found / not executable) · nothing was built or tested"
      ledger_append lock-unusable 0 0 99 "$label"
      exit 99
    fi
    slices_spent=$((slices_spent + remaining))
    # Re-read the clock now that the slice has really gone by, and let the
    # DEADLINE answer first. This is the check whose absence made the backstop
    # below the default explanation for an ordinary full-budget wait.
    now="$(now_s)" || {
      log "VERDICT lock-unusable (exit 99) · never acquired · the seconds clock stopped answering mid-wait · refusing to spin · nothing was built or tested"
      ledger_append lock-unusable 0 0 99 "$label"
      exit 99
    }
    elapsed=$((now - started))
    if ((elapsed >= BUDGET)); then
      verdict_queue_timeout "$elapsed"
      exit 99
    fi
    if ((slices_spent >= BUDGET)); then
      if clock_disagrees "$slices_spent" "$elapsed"; then
        log "VERDICT lock-unusable (exit 99) · never acquired · spent ${slices_spent}s of a ${BUDGET}s budget in flock slices while the clock this script polls advanced only ${elapsed}s over the same stretch — the two accounts disagree, so the deadline could never expire · refusing to spin · nothing was built or tested · $(holder_line)"
        ledger_append lock-unusable 0 0 99 "$label"
        exit 99
      fi
      # The count is spent and the clock agrees it is: an ordinary timeout that
      # whole-second rounding kept a hair short of the deadline test above.
      # Report the larger of the two accounts — both are lower bounds on the
      # real wait, and understating it is what invites a pointless retry.
      if ((elapsed > slices_spent)); then
        verdict_queue_timeout "$elapsed"
      else
        verdict_queue_timeout "$slices_spent"
      fi
      exit 99
    fi
    if ((now - last_report >= PROGRESS_EVERY_S)); then
      last_report="$now"
      log "waiting: at the head of the queue, $((deadline - now))s of budget left · $(holder_line)"
    fi
  done

  HOLDING=1
  write_holder "$label"
  [[ -n "$TICKET" ]] && {
    rm -f "$TICKET" 2> /dev/null
    TICKET=""
  }
  local acquired_at
  acquired_at="$(now_s)"
  waited=$((acquired_at - started))
  log "ACQUIRED after $(human_s "$waited") — running: ${label}"
  coverage_note

  # The marker goes to the wrapped command alone, never into this shell's own
  # environment: it is how a call that command makes is recognised as NESTED.
  local rc=0
  if [[ "$kind" == shell ]]; then
    OS_VERIFY_LOCK_HELD_BY="$$:${LOCK_FILE}" bash -c "$1" 9>&- || rc=$?
  else
    OS_VERIFY_LOCK_HELD_BY="$$:${LOCK_FILE}" "$@" 9>&- || rc=$?
  fi

  local held
  held=$(($(now_s) - acquired_at))
  HOLDING=0
  rm -f "$HOLDER_FILE" 2> /dev/null || true
  log "$(verdict_head "$rc") · held the lock $(human_s "$held") · waited $(human_s "$waited") · ⚠ SHARED-BOX SECONDS — this lock excluded other LOCKED runs, NOT unlocked sibling work (\`check:*\` gates and the rest), so these are not idle-box figures"
  ledger_append "$VERDICT_WORD" "$waited" "$held" "$rc" "$label"
  if ((held >= LONG_HOLD_WARN_S)); then
    log "⚠ THIS RUN held the shared verify lock for $(human_s "$held"). Every sibling agent"
    log "⚠ in this container queued behind it, and a long holder lengthens every cycle for"
    log "⚠ all of them. Command: ${label}"
    log "⚠ If that is normal for this command rather than a one-off, it is a finding worth"
    log "⚠ filing (holder-side starvation) — narrow the run, or say so on the card."
  fi
  exit "$rc"
}

# --- self-test --------------------------------------------------------------

st_fail=0
st_case() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" == "$want" ]]; then
    printf '  ✓ %s\n' "$name"
  else
    printf '  ✗ %s\n      want: %s\n      got:  %s\n' "$name" "$want" "$got"
    st_fail=$((st_fail + 1))
  fi
}

mode_self_test() {
  local tmp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/os-verify-lock-selftest.XXXXXX")"
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  local L="${tmp}/lock"

  # ⚠ THE SUITE MUST TEST THE SCRIPT, NOT THE SHELL IT WAS LAUNCHED FROM. Every
  # knob below changes what a case OBSERVES while leaving it well-formed, and
  # they are exactly the knobs an agent has in its environment when it runs this
  # suite from inside a wrapped call. Measured while adding the arrival-notice
  # cases (#12538): a self-test invoked from a shell carrying
  # OS_VERIFY_LOCK_SLOT put every child on the has-a-slot branch, so a case
  # asserting the no-slot notice failed against a script that was behaving
  # correctly. The failure direction was the lucky one; the same inheritance can
  # silence a case instead (OS_VERIFY_LOCK_NO_FILTER_CHECK=1 skips the very
  # check two cases below assert). The cases that want one of these set it
  # themselves, per command, which still works.
  # OS_VERIFY_LOCK_HELD_BY too: run from inside a real hold, this suite would
  # otherwise carry the marker of a lock it is not testing.
  unset OS_VERIFY_LOCK_SLOT OS_VERIFY_LOCK_WAIT OS_VERIFY_LOCK_NO_FILTER_CHECK OS_VERIFY_LOCK_BOOTS \
    OS_VERIFY_LOCK_SIM_LIVENESS OS_VERIFY_LOCK_HELD_BY

  # Both halves matter: the export reaches the child invocations, and the three
  # globals redirect the helpers called IN THIS PROCESS. Without the second, a
  # self-test would serialise the real fleet behind its own fixtures.
  export OS_VERIFY_LOCK_FILE="$L"
  export OS_VERIFY_LOCK_LEDGER="${L}.ledger"
  LOCK_FILE="$L"
  QUEUE_DIR="${L}.q"
  HOLDER_FILE="${L}.holder"
  LEDGER_FILE="${L}.ledger"
  BOOTS_FILE="${L}.boots"
  BOOTS_PROBE="${L}.boots.probe"

  printf 'os-verify-lock --self-test\n'

  # (a) the cap, the half that makes the declared invariant structural.
  st_case 'hard cap fits one foreground agent call (<= 560s)' "$((HARD_CAP_S <= 560 && HARD_CAP_S > 0))" 1
  (
    unset OS_VERIFY_LOCK_WAIT
    effective_budget
    printf '%s' "$BUDGET"
  ) > "${tmp}/b" 2> /dev/null
  st_case 'default budget is the declared cap' "$(< "${tmp}/b")" "$DEFAULT_WAIT_S"
  OS_VERIFY_LOCK_WAIT=60 effective_budget
  st_case 'a lower budget is honoured' "$BUDGET" 60
  OS_VERIFY_LOCK_WAIT=3000 effective_budget
  st_case 'a budget above the cap is clamped' "$BUDGET" "$HARD_CAP_S"
  st_case 'and the clamp says so' "$([[ "$BUDGET_NOTE" == *clamped* ]] && echo yes || echo no)" yes
  OS_VERIFY_LOCK_WAIT=abc effective_budget
  st_case 'a non-numeric budget falls back to the default' "$BUDGET" "$DEFAULT_WAIT_S"
  OS_VERIFY_LOCK_WAIT=0 effective_budget
  st_case 'a zero budget still makes one attempt' "$BUDGET" 1
  st_case 'no -w is accepted from the caller' \
    "$(OS_VERIFY_LOCK_WAIT=1 bash "$SELF" -w 3000 -c true > /dev/null 2>&1 || echo "$?")" 2

  # liveness predicates, no contention needed.
  st_case 'proc_starttime reads our own start time' \
    "$([[ "$(proc_starttime "$$")" =~ ^[0-9]+$ ]] && echo yes || echo no)" yes
  st_case 'proc_starttime fails on a pid that does not exist' \
    "$(proc_starttime 999999 > /dev/null 2>&1 && echo yes || echo no)" no
  st_case 'pid_alive is true for us, false for a pid that does not exist' \
    "$(pid_alive $$ && printf live; pid_alive 999999 && printf BAD; printf .)" 'live.'
  st_case 'now_s returns digits' \
    "$([[ "$(now_s)" =~ ^[0-9]+$ ]] && echo yes || echo no)" yes
  st_case 'liveness is decidable on this host (otherwise ordering is off)' \
    "$(liveness_usable && echo yes || echo no)" yes

  # (b) the bash 3.2 floor. This is not hygiene: on 3.2 these constructs do not
  # fail loudly, they turn the acquisition loop UNBOUNDED (see the portability
  # block at the top of this file). Both halves are needed because they catch
  # different things — a static scan for the parse-level constructs `enable -n`
  # cannot simulate, and a real run with the runtime ones taken away.
  # Scanned region: the top of the file down to this self-test section — i.e.
  # everything that runs during an acquisition, which is where one of these
  # constructs turns a bounded wait into an unbounded spin. The self-test region
  # is exempt on purpose: it has to NAME the constructs it hunts (this pattern,
  # the `enable -n` line below, the case labels), and it is covered instead by
  # the simulated-3.2 run that follows.
  local pat bad4
  pat='exec[[:space:]]+\{[A-Za-z_]'
  pat="${pat}"'|\$\{[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?(\^|,)'
  pat="${pat}"'|(declare|local|typeset)[[:space:]]+-[A-Za-z]*A[[:space:]]'
  pat="${pat}"'|(mapfile|readarray)[[:space:]]'
  pat="${pat}"'|EPOCH[A-Z]*([^:A-Z]|$)'
  bad4="$(sed -n '1,/^# --- self-test/p' "$SELF" | grep -nE "$pat" | grep -vE '^[0-9]+:[[:space:]]*#' || true)"
  st_case 'the acquisition path uses no bash 4+/5+ construct (fd auto-alloc, ^^/,,, declare -A, mapfile, unguarded EPOCH*)' \
    "$bad4" ''

  # A real acquisition with bash 3.2's world imposed on a bash 5 host: `unset`
  # strips the dynamic attribute from EPOCHSECONDS/EPOCHREALTIME (they really do
  # come back empty), and `enable -n` really does make mapfile/readarray
  # "command not found". A fresh `bash -c` is used so the readonly constants in
  # this file can be re-sourced; the budget is short so a reintroduced builtin
  # fails this case in seconds instead of hanging it.
  local sim simrc
  sim="$(OS_VERIFY_LOCK_WAIT=5 bash -c '
      unset EPOCHSECONDS EPOCHREALTIME
      enable -n mapfile readarray 2> /dev/null
      set -- -c "printf SIM-RAN"
      . "$0"
    ' "$SELF" 2>&1)"
  simrc=$?
  st_case 'acquires with EPOCHSECONDS/EPOCHREALTIME unset and mapfile disabled' "$simrc" 0
  st_case 'and actually ran the command under that shell' \
    "$([[ "$sim" == *SIM-RAN* ]] && echo yes || echo no)" yes
  st_case 'and printed a command-exit verdict, not nothing' \
    "$([[ "$sim" == *'VERDICT command-exit 0'* ]] && echo yes || echo no)" yes

  # (c) the two host-failure outcomes, which are DIFFERENT and must stay so.
  #
  # A host that cannot operate the lock still has to produce a VERDICT at second
  # zero — the failure this replaces produced none at all for as long as it was
  # left running. What that verdict SAYS now depends on WHICH capability is
  # missing (maintainer ruling 2026-08-22: the lock is declared Linux-only):
  #
  #   no usable flock         → DECLARED UNLOCKED run. The command runs, its own
  #                             exit code passes through, the degradation is
  #                             written into the VERDICT line, and nothing is
  #                             left on disk.
  #   any other host problem  → refusal, exit 99, VERDICT lock-unusable — the
  #                             behaviour that was there before, unchanged.
  #
  # "did it run?" is a FILE, not a string in the output: the verdict line names
  # the command, so any marker inside the command TEXT is echoed back whether or
  # not it ran. That false green is the first thing these cases caught.
  local t0 t1 unl unlrc ranfile ulock
  ulock="${tmp}/unlocked-lock"
  ranfile="${tmp}/unlocked-command-ran"
  rm -f "$ranfile"
  t0="$(now_s)"
  unl="$(OS_VERIFY_LOCK_FILE="$ulock" OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" \
    bash "$SELF" -c ": > '${ranfile}'" 2>&1)"
  unlrc=$?
  t1="$(now_s)"
  st_case 'an unusable flock RUNS the command unlocked instead of refusing' "$unlrc" 0
  st_case 'and the command really ran' \
    "$([[ -e "$ranfile" ]] && echo ran || echo 'did not run')" ran
  st_case 'and the VERDICT carries the degradation, so the run cannot read as an ordinary one' \
    "$([[ "$unl" == *'VERDICT command-exit 0 · UNLOCKED (declared)'* ]] && echo yes || echo no)" yes
  st_case 'and names what was lost, not merely that something was' \
    "$([[ "$unl" == *'NEVER taken and NOTHING was serialized'* ]] && echo yes || echo no)" yes
  st_case 'and never claims to have acquired anything' \
    "$([[ "$unl" == *ACQUIRED* ]] && echo CLAIMED-ACQUIRED || echo no)" no
  st_case 'and hands over the disclosure wording the PR body must carry' \
    "$([[ "$unl" == *'a declared narrowing, not a silent one'* ]] && echo yes || echo no)" yes
  st_case 'and proceeds immediately instead of spinning (<= 10s)' \
    "$((t1 - t0 <= 10))" 1

  # THE INVARIANT THIS MODE IS MOST EASILY LOST TO. The option this ruling
  # rejected was a hand-rolled lockfile, whose whole cost is that a killed
  # holder leaves the lock HELD and needs reaping. So the unlocked path is
  # pinned to create nothing at all — after an ordinary exit, and again after a
  # `kill -9` mid-run, which is exactly where a lockfile would show itself.
  st_case 'an unlocked run leaves no lock file' \
    "$([[ -e "$ulock" ]] && echo yes || echo no)" no
  st_case 'no holder record' \
    "$([[ -e "${ulock}.holder" ]] && echo yes || echo no)" no
  st_case 'no queue ticket directory' \
    "$([[ -e "${ulock}.q" ]] && echo yes || echo no)" no
  local killpid
  OS_VERIFY_LOCK_FILE="$ulock" OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" \
    bash "$SELF" -c 'sleep 5' > /dev/null 2>&1 &
  killpid=$!
  sleep 1.5
  kill -9 "$killpid" 2> /dev/null
  wait "$killpid" 2> /dev/null
  # ⚠ NARROWED ONCE, AND THE NARROWING IS THE WHOLE OF THE CASE RATHER THAN AN
  # ACCOMMODATION OF IT. This asserted that NOTHING AT ALL sat beside the lock
  # path -- a convenient spelling of the invariant back when the only files that
  # could be there were lock state. The boot marker puts two files beside it
  # that are not: they carry no lock semantics, nothing reads them to decide
  # whether the lock is held, a `kill -9` leaves them in a valid state because
  # an append either landed whole or did not land, and REAPING them would
  # destroy the measurement rather than tidy anything. So the assertion is
  # re-spelled to the property it was always protecting -- no LOCK STATE
  # survives an unlocked run -- and paired with a positive, because a narrowed
  # assertion that counts only what it chose to look at is how a pin stops
  # catching the regression it exists for. The residue is counted twice: once
  # for what must not be there, once for what must.
  local marker_expected=0
  [[ -r /proc/uptime ]] && marker_expected=2
  st_case 'and a kill -9 mid-run leaves no LOCK STATE behind to reap' \
    "$(ls -A "${ulock}"* 2> /dev/null | grep -vc '\.boots$\|\.boots\.probe$')" 0
  st_case "and the only residue is the boot marker pair this host can write (${marker_expected})" \
    "$(ls -A "${ulock}"* 2> /dev/null | grep -c '\.boots$\|\.boots\.probe$')" "$marker_expected"

  # THE OTHER OUTCOME, and the reason the probe file's CREATION is checked apart
  # from the lock taken on it. A temp dir that cannot hold the probe says
  # nothing whatever about flock, and stays a refusal. Merged into one finding,
  # a full or read-only /tmp on an ordinary Linux host would read as "no flock"
  # and silently drop serialisation for every agent in the container — the one
  # regression this mode must not be able to cause. This case is what keeps the
  # two apart, and it asserts BOTH halves: the refusal fires, and the unlocked
  # mode does not.
  local refuse refuserc rranfile
  rranfile="${tmp}/refused-command-ran"
  rm -f "$rranfile"
  refuse="$(TMPDIR="${tmp}/no-such-dir" bash "$SELF" -c ": > '${rranfile}'" 2>&1)"
  refuserc=$?
  st_case 'a host problem that is NOT the flock one still exits 99' "$refuserc" 99
  st_case 'and says lock-unusable, not queue-timeout' \
    "$([[ "$refuse" == *'VERDICT lock-unusable'* ]] && echo yes || echo no)" yes
  st_case 'and does not run the command' \
    "$([[ -e "$rranfile" ]] && echo ran || echo 'did not run')" 'did not run'
  st_case 'and does NOT degrade to unlocked — flock was never the thing that failed' \
    "$([[ "$refuse" == *UNLOCKED* ]] && echo DEGRADED || echo no)" no

  # and the same split, seen through --status.
  st_case '--status calls a no-flock host unlocked rather than unusable' \
    "$(OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" bash "$SELF" --status 2>&1 | grep -c 'DECLARED UNLOCKED MODE')" 1
  st_case 'and does not report a free lock it has no primitive to observe' \
    "$(OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" bash "$SELF" --status 2>&1 | grep -c 'lock is free')" 0
  st_case '--status still reports a genuinely unusable host as unusable' \
    "$(TMPDIR="${tmp}/no-such-dir" bash "$SELF" --status 2>&1 | grep -c 'CANNOT OPERATE THIS LOCK')" 1

  # The other direction, and the one a regression here would be silent about:
  # this host HAS flock, so nothing may take the unlocked path. A wrapper that
  # degraded when it did not have to would remove serialisation for every agent
  # in the container without failing anybody's PR.
  st_case 'a host WITH a working flock never enters unlocked mode' \
    "$(bash "$SELF" -c true 2>&1 | grep -c 'UNLOCKED')" 0

  # A STOPPED CLOCK, with the lock genuinely held. This is the same bug class as
  # the one this card is about but in the other loop: the deadline is computed
  # from the clock, so a clock that never advances makes the deadline
  # unreachable and the flock-slice loop retries forever. Measured against the
  # loop before it grew its `slices_spent` bound: killed by a 40s timeout, zero
  # VERDICT lines. The bound must come from the flock timeouts actually spent,
  # not from the clock, so this case asserts a verdict AND a bounded wall time.
  local frozen holdpid froze frozerc fz0 fz1 franfile
  frozen="${tmp}/frozenbin"
  mkdir -p "$frozen"
  {
    printf '#!/bin/sh\n'
    printf '# a clock that does not advance, and no %%N (BSD-shaped)\n'
    printf 'for a in "$@"; do case "$a" in *%%N*) echo 1787290000N; exit 0;; +%%s) echo 1787290000; exit 0;; esac; done\n'
    printf 'echo 1787290000\n'
  } > "${frozen}/date"
  chmod +x "${frozen}/date"
  franfile="${tmp}/frozen-command-ran"
  rm -f "$franfile"
  bash "$SELF" -c 'sleep 25' > /dev/null 2>&1 &
  holdpid=$!
  sleep 1.5
  fz0="$(now_s)"
  froze="$(PATH="${frozen}:$PATH" OS_VERIFY_LOCK_WAIT=3 bash -c '
      unset EPOCHSECONDS EPOCHREALTIME
      set -- -c ": > \"$1\""
      . "$0"
    ' "$SELF" "$franfile" 2>&1)"
  frozerc=$?
  fz1="$(now_s)"
  kill "$holdpid" 2> /dev/null
  wait "$holdpid" 2> /dev/null
  st_case 'a stopped clock still exits 99 instead of waiting forever' "$frozerc" 99
  st_case 'and prints a verdict naming the slices it really spent' \
    "$([[ "$froze" == *VERDICT*'in flock slices'* ]] && echo yes || echo no)" yes
  st_case 'and does not run the command' \
    "$([[ -e "$franfile" ]] && echo yes || echo no)" no
  st_case 'and gives up in bounded wall time (<= 20s on a 3s budget)' \
    "$((fz1 - fz0 <= 20))" 1
  # CASE 2 OF THE PAIR BELOW: this is the ONE situation entitled to the
  # clock-fault wording, and it must still fire — a message that can never fire
  # is its own defect, and the fix that stopped it firing for ordinary timeouts
  # would be worthless if it also silenced the case it guards. The frozen shim
  # pins both numbers: `started` and `now` are the same constant, so the clock
  # reports exactly 0s against a slice account of 3s.
  st_case 'and the clock-fault wording DOES still fire when the clock really stalls' \
    "$([[ "$froze" == *'the clock this script polls advanced only 0s over the same stretch'* ]] && echo yes || echo no)" yes
  st_case 'and prints both accounts, so the accusation can be checked rather than believed' \
    "$([[ "$froze" == *'spent 3s of a 3s budget in flock slices'*'the two accounts disagree'* ]] && echo yes || echo no)" yes
  st_case 'and calls a stalled clock lock-unusable, not a timeout (nothing timed out)' \
    "$([[ "$froze" == *'VERDICT lock-unusable'* ]] && echo yes || echo no)" yes

  # CASE 1 OF THE PAIR: an ORDINARY full-budget wait, healthy clock, real
  # holder — the situation that used to print the clock-fault sentence above.
  #
  # The shape is the whole point: a waiter that reaches the HEAD of the queue
  # spends its entire budget inside the flock-slice loop, so slice accounting
  # reaches BUDGET at the bottom of a pass one check before the deadline test at
  # the top of the next one would have. The backstop won that tie by position
  # and accused a clock that the same run's own progress lines proved was
  # answering every poll. An agent reading that concludes the container is
  # broken and no retry can help; the truth was that a sibling held the lock for
  # longer than one full budget, which is ordinary and actionable. Both readings
  # cannot be right, and this case is what keeps them apart.
  #
  # Budget 3s reproduces it exactly at 1/180th of the size: one 3s slice fills
  # the budget in slices with nothing left over, which is what 18 × 30s did.
  local ordhold ordout ordrc ordranfile
  ordranfile="${tmp}/ordinary-command-ran"
  rm -f "$ordranfile"
  bash "$SELF" -c 'sleep 25' > /dev/null 2>&1 &
  ordhold=$!
  sleep 1.5
  ordout="$(OS_VERIFY_LOCK_WAIT=3 bash "$SELF" -c ": > '${ordranfile}'" 2>&1)"
  ordrc=$?
  kill "$ordhold" 2> /dev/null
  wait "$ordhold" 2> /dev/null
  st_case 'an ordinary full-budget wait at the head of the queue exits 99' "$ordrc" 99
  st_case 'and reports the ORDINARY timeout' \
    "$([[ "$ordout" == *'VERDICT queue-timeout'*'never acquired · waited'* ]] && echo yes || echo no)" yes
  st_case 'and accuses no clock — the fault this branch used to assert by default' \
    "$([[ "$ordout" == *clock* ]] && echo ACCUSED-THE-CLOCK || echo no)" no
  st_case 'and names the holder instead, which is the half an agent can act on' \
    "$([[ "$ordout" == *'holder pid '* ]] && echo yes || echo no)" yes
  st_case 'and does not run the command' \
    "$([[ -e "$ordranfile" ]] && echo yes || echo no)" no

  # every exit path prints a verdict, argument errors included.
  st_case 'a usage error prints a verdict too' \
    "$(bash "$SELF" -w 3000 -c true 2>&1 | grep -c 'VERDICT usage-error (exit 2)')" 1

  # --- the exit-99 wording --------------------------------------------------
  #
  # Asserted on the OUTPUT OF A REAL TIMEOUT, not by grepping this file for the
  # sentence. A message that exists in the source and never reaches a caller is
  # the phantom-check shape, and it is the one this particular fix could most
  # easily be: the whole value of the wording is that it appears at the moment
  # somebody is deciding what a 99 meant.
  st_case 'a real queue-timeout says NOT MEASURED in so many words' \
    "$([[ "$ordout" == *'NOT MEASURED'* ]] && echo yes || echo no)" yes
  st_case 'and rules out BOTH misreadings, not just the failure one' \
    "$([[ "$ordout" == *'NOT a failure and NOT a pass'* ]] && echo yes || echo no)" yes
  st_case 'and points at the trap the caller owns, since this wrapper cannot restore a tree' \
    "$([[ "$ordout" == *'EXIT INT TERM'* ]] && echo yes || echo no)" yes
  st_case 'and tells a caller with no slot how to keep its place next time' \
    "$([[ "$ordout" == *OS_VERIFY_LOCK_SLOT* ]] && echo yes || echo no)" yes

  # --- and the same name, at second zero (#12538) ---------------------------
  #
  # ⭐ THE ASSERTION IS THE ORDER, NOT THE PRESENCE. The exit-99 message above
  # already names the slot, and naming it there was measured to be nine minutes
  # too late: the place a timed-out call loses is precisely what the slot would
  # have kept, so a caller reading the name in the verdict reads it after the
  # only moment it was worth anything. Asserting only that the string appears
  # SOMEWHERE would pass on the version this fix exists to replace. So the pin
  # is that the first mention precedes the VERDICT line — the same output,
  # early enough to act on.
  local firsthint firstverdict
  firsthint="$(printf '%s\n' "$ordout" | grep -n 'OS_VERIFY_LOCK_SLOT' | head -1 | cut -d: -f1)"
  firstverdict="$(printf '%s\n' "$ordout" | grep -n 'VERDICT ' | head -1 | cut -d: -f1)"
  st_case 'and named the slot BEFORE the wait was spent, not only in the verdict' \
    "$(case "$firsthint" in
         '' | *[!0-9]*) echo 'NO-ARRIVAL-HINT' ;;
         *) case "$firstverdict" in
              '' | *[!0-9]*) echo 'NO-VERDICT-LINE' ;;
              *) ((firsthint < firstverdict)) && echo yes || echo no ;;
            esac ;;
       esac)" yes
  st_case 'and the arrival line says how many are ahead and what the budget is' \
    "$([[ "$ordout" == *'ahead of you · budget '* ]] && echo yes || echo no)" yes

  # ⛔ AND IT IS NOT PRINTED WHEN IT WOULD BUY NOTHING. A caller walking up to a
  # free lock is about to acquire; telling it how to keep a place it is not
  # about to lose is the noise that gets a warning filtered out, and this one
  # has to still be read the day it matters.
  local freeout
  freeout="$(bash "$SELF" -c true 2>&1)"
  st_case 'an uncontended call is not told to set a slot' \
    "$([[ "$freeout" == *OS_VERIFY_LOCK_SLOT* ]] && echo yes || echo no)" no

  # --- the coverage boundary ------------------------------------------------
  #
  # ⭐ THESE ARE PRESENCE PINS, and that is the design rather than a style. The
  # defect repaired here was SILENCE: nothing red, nothing skipped, and a
  # wall-clock absolute that looked exactly as authoritative as a clean one
  # because no line ever said what it was taken against. A pin written as "the
  # output does not claim an idle box" passes just as happily against a script
  # that prints NOTHING AT ALL — i.e. against the defect itself. So every case
  # below asserts a sentence IS PRESENT in the output a real caller gets, and
  # the one absence case carries its own positive control.
  #
  # `freeout` is reused on purpose: it is an UNCONTENDED acquisition (free lock,
  # nobody ahead), which is where the arrival notice two cases above deliberately
  # says nothing. The boundary is not advice, it is the scope of what was just
  # granted, and an idle QUEUE says nothing about the unlocked gate script
  # running beside it — so it must be there in this run too. That asymmetry
  # between the two notices is what these cases hold in place.
  st_case 'an acquiring run is told what this lock does NOT exclude' \
    "$([[ "$freeout" == *'NOT excluded by this lock'* ]] && echo yes || echo no)" yes
  st_case 'and says it in the words of the misreading — not an idle box' \
    "$([[ "$freeout" == *'NOT having an idle box'* ]] && echo yes || echo no)" yes
  st_case 'and names the population nothing routes through here (`check:*` gates)' \
    "$([[ "$freeout" == *'check:*'* ]] && echo yes || echo no)" yes

  # ⭐ AND THE CAVEAT TRAVELS ON THE LINE THAT CARRIES THE SECONDS. Same reason
  # `verdict_head` exists at all: the VERDICT line is the one every dispatch
  # brief tells a dev to quote, and a caveat sitting on the line above it is
  # left behind by the quote. So this case reads the VERDICT LINE ALONE and
  # requires the boundary INSIDE it — an implementation that printed the same
  # sentence as a separate following line would satisfy a whole-output match
  # and fail this one, which is the difference that matters.
  st_case 'the VERDICT line itself carries the boundary, beside its own seconds' \
    "$(printf '%s\n' "$freeout" | grep 'held the lock' | grep -c 'SHARED-BOX SECONDS')" 1

  # ⛔ THE ONE ABSENCE, WITH ITS POSITIVE CONTROL. What is durable is the
  # BOUNDARY. The magnitude behind it is a single historical observation of a
  # single run (a neighbouring unlocked gate script at ~130% CPU, 1-minute load
  # 4.36 on 4 cores) and this script does not sample load at all — reprinting
  # those figures as though they described THIS run would be this card's own
  # defect rebuilt one level up. The control term is `ACQUIRED`: present in the
  # same capture, and not a substring of anything under test, so a zero above
  # cannot be a zero produced by a capture that was simply empty.
  st_case 'the disclosure quotes no load figure this script never measured' \
    "$(printf '%s\n' "$freeout" | grep -c '130%\|4\.36')" 0
  st_case 'and that zero is a real zero — the same capture matches a control term' \
    "$(printf '%s\n' "$freeout" | grep -c 'ACQUIRED')" 1

  # The other two surfaces a caller reads. `--status` is what an agent runs to
  # answer "is this box busy?", and its honest answer is that it cannot see the
  # half of the load that never took a ticket.
  st_case '--status declares that its listing cannot see unlocked work' \
    "$(bash "$SELF" --status 2>&1 | grep -c 'An empty queue is NOT an idle box')" 1
  st_case 'and --help states the coverage boundary as well' \
    "$(bash "$SELF" --help 2>&1 | grep -c 'WHAT THE LOCK COVERS')" 1

  # --- the ledger -----------------------------------------------------------
  #
  # The two directions that matter, and the second is the one a ledger gets
  # wrong: it must record the runs that MEASURED NOTHING as well as the ones
  # that ran. A ledger of successes only would make the fleet read healthier
  # exactly as it starved.
  local realled="${L}.ledger"
  rm -f "$realled"
  bash "$SELF" -c true > /dev/null 2>&1
  st_case 'an acquiring run appends a ledger record' \
    "$(grep -c 'outcome=command-exit' "$realled" 2> /dev/null || true)" 1
  st_case 'and the record carries the wait, the hold and the queue depth' \
    "$(grep -c 'waited=[0-9]* held=[0-9]* depth=' "$realled" 2> /dev/null || true)" 1
  # ⛔ THE RECORDED FIELD IS PINNED AT ITS FLOOR, on purpose. The run above was
  # uncontended, and it still records 1, because the depth is read after this
  # call has minted its own ticket. That is the value `--report`'s heading now
  # describes, and the repair for the heading being wrong was the heading --
  # subtracting one HERE instead would read better for a day and then put a
  # meaning boundary through the middle of a ledger nothing can re-date.
  st_case 'and the depth it records counts the arriving run itself — floor 1, never 0' \
    "$(grep -c ' depth=1 ' "$realled" 2> /dev/null || true)" 1
  st_case 'and exactly one record per run, not one per verdict line' \
    "$(wc -l < "$realled" | tr -d ' ')" 1

  local ledhold ledbefore
  ledbefore="$(grep -c 'outcome=queue-timeout' "$realled" 2> /dev/null || true)"
  # A missing file makes grep print NOTHING (rather than 0), and an empty
  # operand is an arithmetic syntax error rather than a zero.
  case "$ledbefore" in '' | *[!0-9]*) ledbefore=0 ;; esac
  bash "$SELF" -c 'sleep 5' > /dev/null 2>&1 &
  ledhold=$!
  sleep 1.5
  OS_VERIFY_LOCK_WAIT=2 bash "$SELF" -c true > /dev/null 2>&1
  kill "$ledhold" 2> /dev/null
  wait "$ledhold" 2> /dev/null
  st_case 'a run that NEVER acquired is recorded too — the non-runs are the point' \
    "$(ledafter="$(grep -c 'outcome=queue-timeout' "$realled" 2> /dev/null || true)"
       case "$ledafter" in '' | *[!0-9]*) ledafter=0 ;; esac
       echo $((ledafter > ledbefore)))" 1
  st_case '--report reads the ledger back and names where hold time goes' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'lock-seconds held, by command')" 1
  st_case 'and --report labels the non-runs as NOT MEASURED rather than counting them' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'NOT MEASURED')" 1
  # The outcomes block ranks a word that certifies next to a word that did not
  # always mean anything, and a ledger spanning the verdict-word fix holds
  # both. These two pin the caveat that keeps the ranking honest -- without
  # them the block silently invites `command-exit N` to be read as N certified
  # runs, which is the original defect wearing the ledger's clothes.
  st_case 'and --report refuses to present command-exit as one population' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'NOT one population')" 1
  st_case 'and says a label scan lower-bounds the mixture rather than censusing it' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'LOWER-BOUNDS that mixture')" 1
  st_case 'and names the newline flattening, which no label length can recover' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'flattened to a space BEFORE the cut')" 1
  # The arrival-depth heading, which said "waiters already ahead" over a number
  # whose floor is 1 -- so an idle fleet read as one-deep on every row and a
  # reader had no way to tell whether the label or the record was the wrong one.
  # The last case is the one that would have caught it: asserting only that the
  # true wording is PRESENT would also pass on a report that kept the old
  # heading beside it, and the defect was a heading, not a missing sentence.
  local rpt
  rpt="$(bash "$SELF" --report 2>&1)"
  st_case 'and --report says the arrival depth counts the arriving run itself' \
    "$(printf '%s\n' "$rpt" | grep -c 'the arriving run INCLUDED')" 1
  st_case 'and hands over the conversion rather than leaving it as arithmetic' \
    "$(printf '%s\n' "$rpt" | grep -c 'waiters already ahead = this minus 1')" 1
  st_case 'and blocks the next misreading: 1 is not evidence the lock was free' \
    "$(printf '%s\n' "$rpt" | grep -c 'it does not count the HOLDER either')" 1
  st_case 'and the off-by-one heading itself is gone, not merely annotated' \
    "$(printf '%s\n' "$rpt" | grep -c 'waiters already ahead):')" 0

  # The hold bucket's heading, which is the SAME defect one line up and was
  # filed while the depth heading above was being repaired: `v > 0` drops every
  # sub-second hold, and the heading said "over runs that acquired" -- a run
  # that acquired, and one that waited 78s to do it, did acquire. The last two
  # cases are the load-bearing ones and they guard opposite mistakes. Asserting
  # only that the true wording is PRESENT would also pass on a report that kept
  # the old heading beside it, which is how a heading defect survives a fix; and
  # ⛔ the `waited` heading is CORRECT -- `waited > 0` literally is "waited at
  # all" -- so it is pinned present here, because the likeliest way to get this
  # repair wrong is to make the three headings "consistent" and break the one
  # that was already true.
  st_case 'and --report heads the hold bucket by what its filter admits' \
    "$(printf '%s\n' "$rpt" | grep -c 'whose RECORDED hold is 1s or more')" 1
  st_case 'and accounts for the gap between that n and the record count' \
    "$(printf '%s\n' "$rpt" | grep -c 'the gap is not rounding')" 1
  st_case 'and refuses to read a recorded 1 as a full second actually held' \
    "$(printf '%s\n' "$rpt" | grep -c 'not a claim that a full second was held')" 1
  st_case 'and names the unlocked rows sitting in a bucket titled about holds' \
    "$(printf '%s\n' "$rpt" | grep -c 'run is IN this bucket and held nothing')" 1
  st_case 'and the acquisition-shaped heading is gone, not merely annotated' \
    "$(printf '%s\n' "$rpt" | grep -c 'over runs that acquired')" 0
  st_case 'and the wait heading, which was already true of its filter, is untouched' \
    "$(printf '%s\n' "$rpt" | grep -c 'over runs that waited at all')" 1

  # --- the scope of the population, and the clock that names its floor ------
  #
  # The report used to state its span and never its POSITION: `records: N,
  # spanning T` says how wide the window is and nothing about where it starts,
  # while the ranking below it was headed with a fleet-scale claim. So an agent
  # asking "is a 19-minute hold normal here?" was answered over a population
  # that could not contain one, and nothing printed said so. These cases are
  # spelled against the SAME capture as the four above, which each assert a 1 --
  # so a zero here cannot be a zero produced by a capture that came back empty.
  st_case 'and --report states that its population is one file, not the fleet' \
    "$(printf '%s\n' "$rpt" | grep -c 'computed over ONE file')" 1
  st_case 'and names the floor of that population rather than only its width' \
    "$(printf '%s\n' "$rpt" | grep -c 'it reaches back to its first record and no further')" 1
  st_case 'and says the runs outside it are absent, which is not a measured zero' \
    "$(printf '%s\n' "$rpt" | grep -c 'Absent is not the same as counted zero')" 1
  # ⛔ BOTH SIDES, because the defect was a HEADING and not a missing sentence:
  # a report that kept "this is where hold time actually goes" beside the new
  # scope block would satisfy every presence assertion above while still
  # printing the fleet-scale claim the scope block contradicts.
  st_case 'and the ranking is headed by its population, not by the fleet' \
    "$(printf '%s\n' "$rpt" | grep -c 'where the hold time in THIS ledger went')" 1
  st_case 'and the fleet-scale heading is gone, not merely annotated' \
    "$(printf '%s\n' "$rpt" | grep -c 'this is where hold time actually goes')" 0

  # `human_s`, which supplies the AGE in that floor line and the width in the
  # `spanning` line above it. Fixed inputs to fixed strings, for the same
  # reason `utc_stamp` is pinned that way just below: the failure here is not
  # an error, it is a well-formed duration carrying the wrong reading, and only
  # a fixed expected value separates those.
  st_case 'human_s leaves a sub-minute duration as bare seconds' \
    "$(human_s 45)" '45s'
  st_case 'and renders a minute-scale duration in minutes, as it always did' \
    "$(human_s 754)" '754s (12m34s)'
  # ⛔ Pinned because it must NOT move: the long-hold warning fires at 900s and
  # reads correctly at minute scale. A future "unification" that pulls the hour
  # branch below an hour would make that warning worse, not better.
  st_case 'and leaves the 900s long-hold scale reading in minutes' \
    "$(human_s 900)" '900s (15m00s)'
  st_case 'and keeps the last sub-hour second in minutes, not hours' \
    "$(human_s 3599)" '3599s (59m59s)'
  st_case 'and switches to hours at exactly one hour' \
    "$(human_s 3600)" '3600s (1h00m00s)'
  # ⛔ THE LOAD-BEARING CASE. Writing the minute term as `s / 60` instead of
  # `s % 3600 / 60` renders this as `1h61m01s` -- well-formed, wrong, and
  # invisible to any case that merely checks an `h` appeared.
  st_case 'and carries minutes WITHIN the hour, not minutes since zero' \
    "$(human_s 3661)" '3661s (1h01m01s)'
  # The two figures this card was filed over, read from a live --report.
  st_case 'and renders the reported span as hours rather than 504 minutes' \
    "$(human_s 30245)" '30245s (8h24m05s)'
  st_case 'and the population floor age beside it, rather than 514 minutes' \
    "$(human_s 30841)" '30841s (8h34m01s)'
  # The scaled reading is a convenience; the second count is the fact. This
  # asserts the fact survived in every branch, which is what lets the scaled
  # part be approximate-looking without any information being lost.
  st_case 'and prints the exact second count in every branch, hours included' \
    "$(human_s 45; printf ' '; human_s 754; printf ' '; human_s 30245)" \
    '45s 754s (12m34s) 30245s (8h24m05s)'

  # `utc_stamp`, which supplies the instant in that floor. A KNOWN epoch mapped
  # to a KNOWN string, because the failure mode here is not an error: it is a
  # well-formed string for the wrong instant (see the helper's own comment), and
  # only a fixed expected value can tell those apart.
  st_case 'utc_stamp converts a known epoch rather than formatting now' \
    "$(utc_stamp 1787849472)" '2026-08-27T16:51:12Z'
  st_case 'and converts the epoch its own probe is built on' \
    "$(utc_stamp 0)" '1970-01-01T00:00:00Z'
  st_case 'and hands back NOTHING, loudly, rather than a guess it cannot make' \
    "$(utc_stamp not-an-epoch; printf 'rc=%s' "$?")" 'rc=1'

  # ⚠ THE macOS BRANCH, ACTUALLY EXERCISED. `-r` exists in `utc_stamp` for a
  # host CI never runs on — the same blind spot the bash-3.2 floor gate exists
  # for — so without these two cases it is a guard nobody has ever seen fire.
  # The fake below is macOS-SHAPED, not macOS: `-r` reads an epoch and `-d` does
  # not, which is the actual difference. Two directions, and the second is the
  # one that keeps the first honest: the helper must still answer the RIGHT
  # instant through the fake (only reachable via `-r`), and the fake must be
  # shown to really mis-answer `-d` — otherwise the first case would pass
  # against a fake that was quietly just GNU `date`.
  local fakebin realdate
  realdate="$(command -v date)"
  fakebin="${tmp}/fakebin"
  mkdir -p "$fakebin"
  cat > "${fakebin}/date" << FAKEDATE
#!/usr/bin/env bash
# macOS-shaped: -r takes an epoch, -d sets a flag and swallows its operand.
epoch=""
fmt=""
while [[ \$# -gt 0 ]]; do
  case "\$1" in
    -u) ;;
    -d) shift ;;
    -r) epoch="\$2"; shift ;;
    +*) fmt="\$1" ;;
  esac
  shift
done
[[ -n "\$epoch" ]] && exec "$realdate" -u -d "@\${epoch}" "\$fmt"
exec "$realdate" -u "\$fmt"
FAKEDATE
  chmod +x "${fakebin}/date"
  st_case 'utc_stamp answers a macOS-shaped date through -r, with the right instant' \
    "$(PATH="${fakebin}:$PATH"; utc_stamp 1787849472)" '2026-08-27T16:51:12Z'
  st_case 'and that fake really is macOS-shaped — its own -d formats now, not the epoch' \
    "$(PATH="${fakebin}:$PATH"; date -u -d @0 '+%Y')" "$(date -u '+%Y')"
  # A measurement apparatus that can redden a gate has become part of the thing
  # it measures. This is the case that keeps it out of the way.
  st_case 'an unwritable ledger loses records, never runs' \
    "$(OS_VERIFY_LOCK_LEDGER=/proc/nonexistent/nope bash "$SELF" -c true > /dev/null 2>&1; echo $?)" 0

  # --- the boot marker ------------------------------------------------------
  #
  # The mechanism this suite has to hold honest is a MEASUREMENT, so the cases
  # are written to the standard the card that ordered it set: a zero is a
  # reading only when something in the same run proves the instrument can
  # return non-zero, and the dual. Hence the instrument is driven to every one
  # of its answers before any case reads a field it produced.
  #
  # ⛔ The one thing a self-test cannot manufacture is a filesystem that DOES
  # record a birth time predating a boot -- `touch` cannot set a birth. So the
  # three answers of the birth comparison are pinned on the FUNCTION, and the
  # live cases assert only the direction that would be dangerous if wrong: a
  # file created seconds ago must never read as predating an earlier boot.
  local bfile="${L}.boots"

  st_case 'ts_vs_boot answers `after` for a stamp past the boot' "$(ts_vs_boot 100 50)" after
  st_case 'and `before` for one under it — the direction this card is about' "$(ts_vs_boot 10 50)" before
  st_case 'and `-` for a birth of 0, which is `stat` saying it records none' "$(ts_vs_boot 0 50)" '-'
  st_case 'and `-` for an unparseable stamp, never a confident 1970' "$(ts_vs_boot abc 50)" '-'
  st_case 'and `-` when the boot itself is unknown' "$(ts_vs_boot 100 '')" '-'
  st_case 'pre_verdict says yes when the file predates the boot' "$(pre_verdict 10 50)" yes
  st_case 'and no when it does not' "$(pre_verdict 100 50)" no
  st_case 'and - when the question cannot be answered at all' "$(pre_verdict 0 50)" '-'

  rm -f "$bfile" "${bfile}.probe"
  bash "$SELF" -c true > /dev/null 2>&1
  if [[ -r /proc/uptime ]]; then
    st_case 'a run writes exactly one boot record' \
      "$(wc -l < "$bfile" 2> /dev/null | tr -d ' ')" 1
    st_case 'the first record has no predecessor to name' \
      "$(grep -c ' prev=- ' "$bfile")" 1
    st_case 'POSITIVE CONTROL: a file written at that instant reads as AFTER the boot' \
      "$(grep -c ' pos=after ' "$bfile")" 1
    st_case 'NEGATIVE CONTROL: PID 1 is timed against the derived boot, as a number' \
      "$(grep -cE ' pid1after=-?[0-9]+\.[0-9][0-9] ' "$bfile")" 1
    st_case 'and the other half of it — the kernel says when it booted, too' \
      "$(grep -cE ' btime=[0-9]+ ' "$bfile")" 1

    # THE COST CLAIM, AS AN ASSERTION. Once per boot, not once per run, is the
    # whole reason this can sit on a path every invocation of this script takes.
    bash "$SELF" -c true > /dev/null 2>&1
    bash "$SELF" --status > /dev/null 2>&1
    st_case 'later runs in the same boot append NOTHING — once per boot, not per run' \
      "$(wc -l < "$bfile" 2> /dev/null | tr -d ' ')" 1

    # THE CROSSING, which is the evidence the whole mechanism exists to
    # accumulate -- and the field that carries it is pure content, so it needs
    # no clock comparison and no filesystem that records births.
    printf '1 bootid=deadbeefcafe boot=1 up=1 btime=1 pid1after=0.10 prev=- prevboot=- markerbirth=- markerpre=- ledgerbirth=- ledgerpre=- pos=after fs=- machine=- pid=1\n' > "$bfile"
    bash "$SELF" -c true > /dev/null 2>&1
    st_case 'a run under a boot this marker has not seen appends a record' \
      "$(wc -l < "$bfile" 2> /dev/null | tr -d ' ')" 2
    st_case 'and it NAMES the boot it succeeded — one restart this file spanned' \
      "$(grep -c ' prev=deadbeefcafe ' "$bfile")" 1
    st_case 'a marker file younger than the boot never reads as predating it' \
      "$(tail -1 "$bfile" | grep -c ' markerpre=yes ')" 0
    st_case 'and it does carry that field, so the zero above is an answer, not an absence' \
      "$(tail -1 "$bfile" | grep -cE ' markerpre=(yes|no|-) ')" 1

    # A NON-RUN INVOCATION RECORDS TOO. The measurement is passive: it must not
    # be gated on someone actually taking the lock, or the boots it sees are
    # only the boots somebody happened to verify under.
    rm -f "$bfile" "${bfile}.probe"
    bash "$SELF" --status > /dev/null 2>&1
    st_case 'even --status records the boot — the measurement is not gated on a run' \
      "$(wc -l < "$bfile" 2> /dev/null | tr -d ' ')" 1
  else
    # The other host. Not a skip: an assertion that the mechanism does nothing
    # at all rather than half of something.
    st_case 'a host without /proc/uptime records nothing at all — no file, no probe' \
      "$([[ -e "$bfile" || -e "${bfile}.probe" ]] && echo wrote || echo 'wrote nothing')" 'wrote nothing'
    st_case 'and --report says so rather than printing an empty table as a result' \
      "$(bash "$SELF" --report 2>&1 | grep -c 'no boots recorded yet')" 1
  fi

  # THE BOUND, same doctrine as the ledger's: past it the marker stops
  # recording, and the report says so rather than presenting a stopped file as
  # a whole history. 600 records is comfortably past 65536 bytes.
  local bigboots="${tmp}/big.boots"
  awk 'BEGIN { for (i = 0; i < 600; i++) printf "1 bootid=deadbeefcafe boot=1 up=1 btime=1 pid1after=0.10 prev=- prevboot=- markerbirth=- markerpre=- ledgerbirth=- ledgerpre=- pos=after fs=- machine=- pid=1\n" }' > "$bigboots"
  st_case 'the bound fixture really is past the bound (a fixture under it proves nothing)' \
    "$(($(wc -c < "$bigboots" | tr -d ' ') > BOOTS_MAX_BYTES))" 1
  OS_VERIFY_LOCK_BOOTS="$bigboots" bash "$SELF" -c true > /dev/null 2>&1
  st_case 'past its bound the marker stops recording — it never trims or rolls' \
    "$(wc -l < "$bigboots" | tr -d ' ')" 600
  st_case 'and --report says the file has stopped rather than reading it as a whole history' \
    "$(OS_VERIFY_LOCK_BOOTS="$bigboots" bash "$SELF" --report 2>&1 | grep -c 'the marker has reached its')" 1

  # A measurement apparatus that can redden a gate has become part of the thing
  # it measures — the same case the ledger has, for the same reason.
  st_case 'an unwritable marker loses boots, never runs' \
    "$(OS_VERIFY_LOCK_BOOTS=/proc/nonexistent/nope bash "$SELF" -c true > /dev/null 2>&1; echo $?)" 0
  st_case 'and it stays quiet about it — a lost record is not a diagnostic for the caller' \
    "$(OS_VERIFY_LOCK_BOOTS=/proc/nonexistent/nope bash "$SELF" -c true 2>&1 > /dev/null | grep -c 'No such file')" 0

  # The two surfaces a reader meets it through. A measurement nobody meets
  # accumulates for nobody.
  st_case '--status names the boot marker' \
    "$(bash "$SELF" --status 2>&1 | grep -c 'boots: ')" 1
  st_case '--report reads the marker back' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'boot marker:')" 1
  st_case 'and prints the crossings census, which is the fact being accumulated' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'crossings:')" 1
  st_case 'and states what it CANNOT conclude beside the numbers, not away from them' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'CANNOT: that /tmp survives a reset')" 1
  st_case 'and refuses to let a count of same-direction readings stand in for a bound' \
    "$(bash "$SELF" --report 2>&1 | grep -c 'upper bound on the wipe rate')" 1

  # --- slots: keeping a place across calls ----------------------------------
  #
  # Four properties, and the middle two are the ones that make this safe rather
  # than merely useful. A place that blocks nobody is the difference between
  # place-keeping and a starvation mechanism; a place that ages out is the
  # difference between priority and a permanent line-cut.
  local sq="${L}.q"
  rm -rf "$sq"
  bash "$SELF" -c 'sleep 6' > /dev/null 2>&1 &
  local slotholder=$!
  sleep 1.5
  OS_VERIFY_LOCK_SLOT=probe-slot OS_VERIFY_LOCK_WAIT=2 bash "$SELF" -c true > /dev/null 2>&1
  local parked_n parked_file parked_stamp
  parked_n=0
  for parked_file in "$sq"/*-sprobe-slot; do
    [[ -f "$parked_file" ]] && parked_n=$((parked_n + 1))
  done
  st_case 'a timed-out call with a slot PARKS its ticket instead of losing it' "$parked_n" 1
  read -r _ _ parked_stamp _ < "$sq"/*-sprobe-slot 2> /dev/null || parked_stamp=''
  st_case 'and the parked ticket carries pid 0 — nobody is waiting behind it' \
    "$(awk '{print $1}' "$sq"/*-sprobe-slot 2> /dev/null)" 0
  # The relinquish time is what the ageing bound is measured from (#12538), so
  # a park that did not record one would silently restore the arrival clock.
  local parked_at parked_at_ok=no
  parked_at="$(awk '{print $2}' "$sq"/*-sprobe-slot 2> /dev/null)"
  case "$parked_at" in
    '' | *[!0-9]*) ;;
    *) ((parked_at > 0 && parked_at >= $(now_s) - 120)) && parked_at_ok=yes ;;
  esac
  st_case 'and it records WHEN it was put down, not a start time it does not have' \
    "$parked_at_ok" yes

  # THE SAFETY INVARIANT. Another caller must acquire straight past the parked
  # place while the lock is free — if a parked slot could hold the head, one
  # walked-away agent would stall the whole container.
  wait "$slotholder" 2> /dev/null
  local past0 past1
  past0="$(now_s)"
  OS_VERIFY_LOCK_WAIT=5 bash "$SELF" -c true > /dev/null 2>&1
  local pastrc=$?
  past1="$(now_s)"
  st_case 'a parked slot blocks nobody — an unrelated call acquires normally' "$pastrc" 0
  st_case 'and is not made to wait by it' "$((past1 - past0 <= 3))" 1

  # And the place really is the ORIGINAL one: resuming must not re-stamp
  # arrival, or the caller is quietly sent to the back while being told it
  # resumed.
  OS_VERIFY_LOCK_SLOT=probe-slot bash "$SELF" -c true > /dev/null 2>&1
  st_case 'resuming a slot consumes it once acquired' \
    "$(ls "$sq"/*-sprobe-slot 2> /dev/null | wc -l | tr -d ' ')" 0

  # ⭐ THE KILL THIS MECHANISM EXISTS FOR, and the one the EXIT trap cannot
  # cover. A queued agent turn does not usually end by timing out politely; it
  # ends when the harness's foreground ceiling kills it, and a SIGKILL (or a
  # kill delivered to the whole process group) runs no trap at all. Measured
  # while building this: a real queued call was killed at its ceiling ~210s
  # into the wait and its ticket was reaped as an ordinary dead one -- the call
  # that most needed its place kept was precisely the one that lost it.
  #
  # So the place must survive a killed owner, and an ORDINARY ticket must still
  # be reaped exactly as before. Both directions are asserted: a mechanism that
  # kept every dead ticket would be a queue that never drains.
  rm -rf "$sq"
  bash "$SELF" -c 'sleep 8' > /dev/null 2>&1 &
  local killholder=$!
  sleep 1.5
  OS_VERIFY_LOCK_SLOT=kill-slot OS_VERIFY_LOCK_WAIT=30 bash "$SELF" -c true > /dev/null 2>&1 &
  local killwaiter=$!
  sleep 2
  kill -9 "$killwaiter" 2> /dev/null
  wait "$killwaiter" 2> /dev/null
  local killed_n=0 kf
  for kf in "$sq"/*-skill-slot; do
    [[ -f "$kf" ]] && killed_n=$((killed_n + 1))
  done
  st_case 'a slot whose owner was SIGKILLed keeps its place (no trap ran)' "$killed_n" 1
  st_case 'and the queue scan reads it as parked, not as a waiter' \
    "$(ticket_state "$(slot_ticket_path kill-slot)")" parked
  st_case 'and it is not counted as waiting' "$(queue_live | wc -l | tr -d ' ')" 0
  st_case 'while an ORDINARY killed ticket is still reaped as dead' \
    "$(printf '999999 12345 %s ordinary\n' "$(now_s)" > "${sq}/00000000000000000011-999999"
       ticket_state "${sq}/00000000000000000011-999999")" dead
  kill "$killholder" 2> /dev/null
  wait "$killholder" 2> /dev/null
  rm -rf "$sq"
  mkdir -p "$sq"

  # Ageing: a place older than SLOT_MAX_AGE_S is pruned like any dead ticket,
  # so the priority it carries is bounded rather than indefinite. These two
  # fixtures carry NO relinquish time (field 2 is 0) — the shape every record
  # written before #12538 has — and they must still age from arrival.
  mkdir -p "$sq"
  printf '0 0 %s stale-slot\n' "$(($(now_s) - SLOT_MAX_AGE_S - 60))" > "${sq}/00000000000000000009-sstale"
  printf '0 0 %s fresh-slot\n' "$(now_s)" > "${sq}/00000000000000000010-sfresh"
  st_case 'an over-age parked slot is dead' "$(ticket_state "${sq}/00000000000000000009-sstale")" dead
  st_case 'a fresh parked slot is parked, not active and not dead' \
    "$(ticket_state "${sq}/00000000000000000010-sfresh")" parked

  # ⭐ WHICH CLOCK THE BOUND RUNS ON (#12538). The two fixtures below differ ONLY
  # in the relinquish time, and both have an arrival stamp far past the bound —
  # so under the arrival clock both are dead and this pair cannot pass. It is
  # the pair that pins the fix rather than either case alone: a caller that
  # keeps coming back keeps its place however long the queue ahead of it has
  # been, and a place nobody has come back for still expires on schedule.
  printf '0 %s %s returning-slot\n' "$(now_s)" "$(($(now_s) - SLOT_MAX_AGE_S * 4))" \
    > "${sq}/00000000000000000012-sreturning"
  printf '0 %s %s abandoned-slot\n' "$(($(now_s) - SLOT_MAX_AGE_S - 60))" "$(($(now_s) - SLOT_MAX_AGE_S * 4))" \
    > "${sq}/00000000000000000013-sabandoned"
  st_case 'a slot put down just now keeps its place however old its arrival is' \
    "$(ticket_state "${sq}/00000000000000000012-sreturning")" parked
  st_case 'while one nobody came back for still ages out on the same bound' \
    "$(ticket_state "${sq}/00000000000000000013-sabandoned")" dead
  rm -f "${sq}/00000000000000000012-sreturning" "${sq}/00000000000000000013-sabandoned"
  queue_live > /dev/null 2>&1
  st_case 'and a queue scan removes the stale one' \
    "$([[ -e "${sq}/00000000000000000009-sstale" ]] && echo yes || echo no)" no
  st_case 'while RETAINING the live parked place it scanned past' \
    "$([[ -e "${sq}/00000000000000000010-sfresh" ]] && echo yes || echo no)" yes
  st_case 'a parked place is never counted as a waiter' \
    "$(queue_live | wc -l | tr -d ' ')" 0
  st_case 'but --status still shows it, with the fact that it blocks nobody' \
    "$(bash "$SELF" --status 2>&1 | grep -c 'blocks nobody')" 1
  rm -rf "$sq"

  # ⭐ A RESUMED SLOT IS A LIVE WAITER, AND IT IS AGED AS ONE (#36532). A place
  # kept across turns has, by construction, an arrival older than one call —
  # that is what keeping it means. The waiter-age bound (TICKET_MAX_AGE_S) exists
  # to catch a call that outlived its own budget, so it must run from when THIS
  # call took the ticket. Run from the arrival it read a resumer as over-age a
  # few minutes into its second wait: the next scan deleted the ticket, the
  # caller was re-minted at the back of the queue, and the call that had waited
  # longest was the one that never acquired. The fixture's arrival is past that
  # bound on purpose, so this pair cannot pass while the bound reads arrival.
  mkdir -p "$sq"
  local la_arrival la_name la_out la_n la_f la_p la_scale=1 la_i
  la_arrival=$(($(now_s) - TICKET_MAX_AGE_S - 120))
  # The fixture's place is spelled at THIS host's stamp resolution, so it
  # sorts among real tickets exactly as a real arrival that long ago would.
  la_p="$(now_stamp)"
  la_p="${la_p#"${la_p%%[!0]*}"}"
  for ((la_i = 10; la_i < ${#la_p}; la_i++)); do la_scale=$((la_scale * 10)); done
  la_name="$(printf '%020d' $((la_arrival * la_scale)))-slong-wait"
  printf '0 %s %s long-wait\n' "$(now_s)" "$la_arrival" > "${sq}/${la_name}"
  bash "$SELF" -c 'sleep 6' > /dev/null 2>&1 &
  local laholder=$!
  sleep 1.5
  la_out="$(OS_VERIFY_LOCK_SLOT=long-wait OS_VERIFY_LOCK_WAIT=3 bash "$SELF" -c true 2>&1)"
  st_case 'a slot whose arrival is older than one call still resumes it' \
    "$(printf '%s\n' "$la_out" | grep -c "resumed slot 'long-wait' — keeping the place it took")" 1
  st_case 'and the place it parks again is that SAME place, not a fresh one at the back' \
    "$([[ -f "${sq}/${la_name}" ]] && echo yes || echo no)" yes
  la_n=0
  for la_f in "$sq"/*-slong-wait; do
    [[ -f "$la_f" ]] && la_n=$((la_n + 1))
  done
  st_case 'and no second place was minted for the slot while it waited' "$la_n" 1
  st_case 'and the resume line still reports the age of the ORIGINAL arrival' \
    "$(printf '%s\n' "$la_out" | grep -c "keeping the place it took 9[6-9][0-9]s")" 1
  st_case '--status reports the kept place by its arrival, not by its last resume' \
    "$(OS_VERIFY_LOCK_FILE="$L" bash "$SELF" --status 2>&1 | grep -cE "^parked 1: slot long-wait, place kept (9[6-9][0-9]|1[0-9]{3})s")" 1
  # The other half, in-process: the RESUMED record a live caller writes reads
  # active. Ticket globals are this shell's, so they are restored after.
  local la_qsave="$QUEUE_DIR" la_ssave="$SLOT_SLUG" la_tsave="$TICKET"
  QUEUE_DIR="$sq"
  SLOT_SLUG=long-wait
  take_ticket in-process-resume 2> /dev/null
  st_case 'and the resumed record reads as an ACTIVE waiter, not an over-age corpse' \
    "$(ticket_state "$TICKET")" active
  st_case 'and a resume keeps the filename — the place — exactly' "${TICKET##*/}" "$la_name"
  QUEUE_DIR="$la_qsave"
  SLOT_SLUG="$la_ssave"
  TICKET="$la_tsave"
  kill "$laholder" 2> /dev/null
  wait "$laholder" 2> /dev/null
  rm -rf "$sq"

  # And the exit-99 promise is only made when it is true. A slot whose ticket
  # is gone when the budget runs out has nothing to park, so "your place is
  # KEPT" would send the caller back expecting a place the next call cannot
  # find. The ticket is removed by hand here — the hostile-cleanup shape; the
  # over-age shape above can no longer produce it.
  mkdir -p "$sq"
  bash "$SELF" -c 'sleep 6' > /dev/null 2>&1 &
  local lsholder=$!
  sleep 1.5
  local ls_log="${tmp}/lost-slot.log"
  OS_VERIFY_LOCK_SLOT=lost-slot OS_VERIFY_LOCK_WAIT=3 bash "$SELF" -c true > "$ls_log" 2>&1 &
  local lswaiter=$!
  sleep 1.2
  rm -f "$sq"/*-slost-slot
  wait "$lswaiter" 2> /dev/null
  st_case 'a slot whose ticket vanished mid-wait is NOT told its place was kept' \
    "$(grep -c 'Your place is KEPT' "$ls_log")" 0
  st_case 'it is told the place was LOST, and that the next call starts at the back' \
    "$(grep -c "slot 'lost-slot' was LOST" "$ls_log")" 1
  kill "$lsholder" 2> /dev/null
  wait "$lsholder" 2> /dev/null
  rm -rf "$sq"

  # ⭐ THE ONE MEASURED EXCEPTION TO HEADSHIP (#15581) — pinned from both sides,
  # because only the pair is the claim the ordering block at the top of this
  # file now makes. That block used to say the tickets ahead of you "can only
  # disappear"; a resuming slot makes one APPEAR. What keeps that from being a
  # starvation mechanism is the second half: the ticket that appears cannot take
  # the place of a caller ALREADY BLOCKED INSIDE `flock`, because that caller
  # left the queue loop and never re-reads its position. So the slip is exactly
  # one position, and it is spent only against callers that are merely polling.
  #
  # Three parties behind one holder. Everything here runs on the PRIVATE lock
  # this suite exports (OS_VERIFY_LOCK_FILE="$L"), from which the queue, holder,
  # ledger and boots paths are all derived — the shared /tmp lock is never named
  # in this file's tests and is not touched by this case.
  local ord3="${tmp}/order3" qsnap="${tmp}/qsnap" ord3s
  : > "$ord3"
  bash "$SELF" -c 'sleep 8' > /dev/null 2>&1 &
  local h3=$!
  sleep 1.2
  # The polite caller: obeys a small budget, times out, and PARKS its place.
  OS_VERIFY_LOCK_SLOT=polite OS_VERIFY_LOCK_WAIT=2 bash "$SELF" -c true > /dev/null 2>&1
  # Newcomer A: the only live ticket, so it takes the head and blocks in `flock`.
  bash "$SELF" -c "printf '%s' A >> '$ord3'" > /dev/null 2>&1 &
  sleep 0.5
  # Newcomer B: position 2, polling — it never reaches `flock` while A is there.
  bash "$SELF" -c "printf '%s' B >> '$ord3'" > /dev/null 2>&1 &
  sleep 0.5
  # The returner: resumes the parked place, whose stamp is older than either
  # newcomer's, so it re-enters the live queue AHEAD of both.
  OS_VERIFY_LOCK_SLOT=polite bash "$SELF" -c "printf '%s' R >> '$ord3'" > /dev/null 2>&1 &
  sleep 0.5
  # Read the live queue while A is still inside `flock` and the holder still holds.
  ls "$sq" 2> /dev/null | sort | head -1 > "$qsnap"
  wait "$h3" 2> /dev/null
  wait
  ord3s="$(< "$ord3")"
  st_case 'a resumed slot re-enters AHEAD of newcomers that arrived while it was parked' \
    "$([[ "$(< "$qsnap")" == *-spolite ]] && echo yes || echo no)" yes
  st_case 'so the resumed place is delivered against a caller that is merely polling' \
    "$([[ "$ord3s" == *R*B* ]] && echo yes || echo no)" yes
  st_case 'but a resuming slot does NOT displace the incumbent head inside flock' \
    "${ord3s:0:1}" A
  st_case 'so the slip is exactly one position — three parties, one overtake' \
    "$ord3s" ARB
  rm -rf "$sq"

  QUEUE_DIR="${tmp}/q"
  HOLDER_FILE="${tmp}/holder"
  mkdir -p "$QUEUE_DIR"
  local mystart
  mystart="$(proc_starttime "$$")"
  printf '%s %s %s live\n' "$$" "$mystart" "$(now_s)" > "${QUEUE_DIR}/00000000000000000001-$$"
  printf '%s %s %s dead-pid\n' 999999 12345 "$(now_s)" > "${QUEUE_DIR}/00000000000000000002-999999"
  printf '%s %s %s reused-pid\n' "$$" $((mystart + 7)) "$(now_s)" > "${QUEUE_DIR}/00000000000000000003-$$"
  printf '%s %s %s ancient\n' "$$" "$mystart" $(($(now_s) - TICKET_MAX_AGE_S - 60)) > "${QUEUE_DIR}/00000000000000000004-$$"
  local -a live
  live=()
  local lf
  while IFS= read -r lf; do
    [[ -n "$lf" ]] && live+=("$lf")
  done < <(queue_live)
  st_case 'only the live ticket survives pruning' "${#live[@]}" 1
  st_case 'and it is the FIFO head' "$(basename "${live[0]}")" "00000000000000000001-$$"
  st_case 'a dead-pid ticket is removed from disk' \
    "$([[ -e "${QUEUE_DIR}/00000000000000000002-999999" ]] && echo yes || echo no)" no
  st_case 'a reused-pid ticket is removed (start time, not pid alone)' \
    "$([[ -e "${QUEUE_DIR}/00000000000000000003-$$" ]] && echo yes || echo no)" no
  st_case 'an over-age ticket is removed' \
    "$([[ -e "${QUEUE_DIR}/00000000000000000004-$$" ]] && echo yes || echo no)" no
  rm -rf "$QUEUE_DIR" "$HOLDER_FILE"
  QUEUE_DIR="${L}.q"
  HOLDER_FILE="${L}.holder"

  # ⭐ THE LIVENESS READING (#17966) — the reading a seat could not take in one
  # command on the day a dev that had ended its turn while waiting was still
  # being waited on. Driven as a CHILD `--status` against a private lock of its
  # own, because what is owed is the SURFACE a seat runs: cases that called the
  # helpers in-process would pin the predicates and leave the output unpinned,
  # which is the state this whole card is about.
  local lvl lvq lvout lvrc lvstart
  lvl="${tmp}/liveness-lock"
  lvq="${lvl}.q"
  mkdir -p "$lvq"
  lvstart="$(proc_starttime "$$")"
  # A waiter that really is there: this very process, with the start time it
  # really has.
  printf '%s %s %s live-waiter\n' "$$" "$lvstart" "$(now_s)" > "${lvq}/00000000000000000001-$$"
  # A holder that is not there at all — the verdict the card asks for by name.
  printf '%s %s %s dead-holder\n' 999999 12345 "$(now_s)" > "${lvl}.holder"
  # And a pid that IS alive without being the recorded process, so the reading
  # is pinned to the identity the grant logic already keys on and not to
  # presence alone.
  printf '%s %s %s reused-waiter\n' "$$" $((lvstart + 7)) "$(now_s)" > "${lvq}/00000000000000000002-r$$"
  lvout="$(OS_VERIFY_LOCK_FILE="$lvl" bash "$SELF" --status 2>&1)"
  lvrc=$?
  st_case 'a lit liveness reading exits 0' "$lvrc" 0
  st_case 'and says it is lit, on its own line, before any verdict' \
    "$(printf '%s\n' "$lvout" | grep -c '^instrument: lit')" 1
  st_case 'a waiter whose process is really there reads ALIVE' \
    "$(printf '%s\n' "$lvout" | grep -c '^liveness waiter ticket .* ALIVE')" 1
  st_case 'a holder whose process is gone reads DOES NOT EXIST — the one-line reading that was owed' \
    "$(printf '%s\n' "$lvout" | grep -c '^liveness holder: pid 999999 DOES NOT EXIST')" 1
  st_case 'and a live pid that is NOT the recorded process is neither alive nor gone' \
    "$(printf '%s\n' "$lvout" | grep -c 'EXISTS BUT IS NOT THE RECORDED PROCESS')" 1
  # ⚠ The readers of this output count `queue N:` lines and read `state:`
  # (pm-dispatch SKILL.md, arrival depth). Lines may be ADDED here; those two
  # may not be reshaped, and this case is what says so mechanically.
  st_case 'and the lines existing readers count are untouched' \
    "$(printf '%s\n' "$lvout" | grep -cE '^(queue 1: pid |state: )')" 2

  # THE CONTROL FAILING. Simulated, because the failure it exists for — a prober
  # that reports every corpse as running — cannot be produced by arranging real
  # processes. Both directions, because a control that only works one way round
  # is half an instrument.
  lvout="$(OS_VERIFY_LOCK_FILE="$lvl" OS_VERIFY_LOCK_SIM_LIVENESS=alive bash "$SELF" --status 2>&1)"
  lvrc=$?
  st_case 'a prober that reads every pid ALIVE refuses instead of reporting' "$lvrc" 3
  st_case 'and names its instrument as not lit' \
    "$(printf '%s\n' "$lvout" | grep -c '^instrument: NOT LIT')" 1
  st_case 'and prints no verdict at all — not one carrying a caveat' \
    "$(printf '%s\n' "$lvout" | grep -c '^liveness ')" 0
  st_case 'and withholds the holder, queue and parked lines that same probe decides' \
    "$(printf '%s\n' "$lvout" | grep -cE '^(queue |state: |parked )')" 0
  lvrc=0
  OS_VERIFY_LOCK_FILE="$lvl" OS_VERIFY_LOCK_SIM_LIVENESS=dead bash "$SELF" --status > /dev/null 2>&1 || lvrc=$?
  st_case 'and the other direction — every pid reading DEAD — refuses too' "$lvrc" 3

  # THE ABSENCE, which is the reading most easily over-read: it is what the
  # measured instance looked like, and it is not an all-clear.
  rm -f "${lvl}.holder"
  rm -rf "$lvq"
  mkdir -p "$lvq"
  lvout="$(OS_VERIFY_LOCK_FILE="$lvl" bash "$SELF" --status 2>&1)"
  st_case 'with nothing recorded it says there is nothing to judge' \
    "$(printf '%s\n' "$lvout" | grep -c 'no records to judge')" 1
  st_case 'and refuses to let that absence read as an all-clear' \
    "$(printf '%s\n' "$lvout" | grep -c 'NOT evidence that whatever you are waiting on is alive')" 1
  st_case 'and prints no verdict line, because there is nothing to judge' \
    "$(printf '%s\n' "$lvout" | grep -cE '^liveness (holder|waiter|parked)')" 0
  rm -rf "$lvq" "${lvl}"*

  # `--depth` — the arrival depth a dispatching seat counted by eye off
  # `--status`. Driven as a CHILD against a private lock, like the liveness
  # cases above, because the surface a seat runs is what is owed.
  local dl dq dout drc dstart
  dl="${tmp}/depth-lock"
  dq="${dl}.q"
  mkdir -p "$dq"
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth on an empty queue reads depth 1 (the dev about to be dispatched) and goes' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c '^depth 1 (queue 0 + 1) · hold at 2 → go')" '0|1'
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth on a host with no usable flock still reads, and discloses DECLARED UNLOCKED MODE as --status does' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c 'DECLARED UNLOCKED MODE')" '0|1'
  dstart="$(proc_starttime "$$")"
  printf '%s %s %s depth-holder\n' "$$" "$dstart" "$(now_s)" > "${dl}.holder"
  printf '0 %s %s depth-parked\n' "$(now_s)" "$(now_s)" > "${dq}/00000000000000000001-sdepthslot"
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth counts neither the holder nor a parked slot' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c '^depth 1 (queue 0 + 1) .* 1 parked slot')" '0|1'
  printf '%s %s %s depth-waiter\n' "$$" "$dstart" "$(now_s)" > "${dq}/00000000000000000002-$$"
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth counts a live waiter: depth 2 reaches the hold and exits 1 (wait)' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c '^depth 2 (queue 1 + 1) · hold at 2 → wait')" '1|1'
  # ⭐ A dead ticket is the evidence a dev whose turn ended while waiting
  # leaves behind. `--depth` runs before every dispatch, so it must neither
  # count that ticket nor delete it: it names it and leaves it for `--status`.
  local ddead="${dq}/00000000000000000003-999999"
  printf '%s %s %s depth-dead-waiter\n' 999999 12345 "$(now_s)" > "$ddead"
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth does not count a dead ticket, names it, and leaves it in place' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c '^depth 2 (queue 1 + 1) .* 1 dead ticket')|$(printf '%s\n' "$dout" | grep -c '^dead 1: ticket 00000000000000000003-999999, pid 999999')|$([[ -f "$ddead" ]] && printf kept)" \
    '1|1|1|kept'
  st_case '…so the next --status still prints that dead ticket'"'"'s liveness verdict' \
    "$(OS_VERIFY_LOCK_FILE="$dl" bash "$SELF" --status 2>&1 | grep -c '^liveness waiter ticket 00000000000000000003-999999: pid 999999 DOES NOT EXIST')" 1
  drc=0
  dout="$(OS_VERIFY_LOCK_FILE="$dl" OS_VERIFY_LOCK_SIM_LIVENESS=alive bash "$SELF" --depth 2>&1)" || drc=$?
  st_case '--depth with an unlit probe exits 3 and is never read as depth 1' \
    "${drc}|$(printf '%s\n' "$dout" | grep -c '^depth: CANNOT READ')|$(printf '%s\n' "$dout" | grep -c '^depth [0-9]')" '3|1|0'
  local duties
  duties="$(dirname "$SELF")/../../.claude/skills/pm-dispatch/references/execution-duties.md"
  st_case 'LOCK_DEPTH_HOLD equals the value the dispatch rule names, and the rule points at --depth' \
    "$(grep -c "os-verify-lock.sh --depth\`.*LOCK_DEPTH_HOLD\`(= ${LOCK_DEPTH_HOLD})" "$duties" 2> /dev/null)" 1
  rm -rf "$dq" "${dl}"*

  # arrival stamps sort lexically in arrival order — the FIFO claim rests on it.
  # A host with only whole-second stamps (no EPOCHREALTIME, no GNU `date +%N`,
  # no perl) cannot promise STRICTLY increasing, and says so via --status rather
  # than being asserted into a green it does not have.
  local s1 s2 res
  res="$(stamp_resolution)"
  s1="$(now_stamp)"
  sleep 0.01
  s2="$(now_stamp)"
  st_case 'arrival stamps are fixed-width (20 digits)' \
    "$([[ ${#s1} -eq 20 && ${#s2} -eq 20 ]] && echo yes || echo no)" yes
  if [[ "$res" == s ]]; then
    st_case 'arrival stamps are non-decreasing (whole-second host)' \
      "$([[ ! "$s2" < "$s1" ]] && echo yes || echo no)" yes
  else
    st_case "arrival stamps increase (${res} resolution)" \
      "$([[ "$s1" < "$s2" ]] && echo yes || echo no)" yes
  fi

  # exit-code passthrough and fd hygiene, one uncontended acquisition each.
  bash "$SELF" -c 'exit 7' > /dev/null 2>&1
  st_case "the command's own exit code passes through" "$?" 7
  st_case 'a run that acquires prints a command-exit verdict' \
    "$(bash "$SELF" -c true 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'the wrapped command does NOT inherit the lock fd' \
    "$(bash "$SELF" -c 'ls -l /proc/$$/fd 2>/dev/null | grep -c "$OS_VERIFY_LOCK_FILE\$" || true' 2> /dev/null)" 0
  st_case 'the holder record is cleared on release' \
    "$([[ -e "$HOLDER_FILE" ]] && echo yes || echo no)" no

  # (n) NESTED: a call made from inside a hold runs in it (#23470). The inner
  # call is given a 1s budget, so without recognition it queues behind its own
  # ancestor and exits 99 — the measured defect — rather than 5.
  local nout nrc nrows
  nout="$(bash "$SELF" -c 'printf "%s|%s" "$OS_VERIFY_LOCK_HELD_BY" "$PPID"' 2> /dev/null)"
  st_case 'the wrapped command is told whose hold it runs in: <holder pid>:<lock file>' \
    "$([[ "$nout" == "${nout##*|}:${L}|${nout##*|}" ]] && echo yes || echo "no: ${nout}")" yes
  nrows="$(wc -l < "$LEDGER_FILE" | tr -d ' ')"
  nout="$(bash "$SELF" -- env OS_VERIFY_LOCK_WAIT=1 bash "$SELF" -- sh -c 'exit 5' 2>&1)"
  nrc=$?
  st_case 'a call from inside a hold runs at once and passes its exit code out' "$nrc" 5
  st_case 'and its verdict says NESTED, with the certified word' \
    "$(printf '%s\n' "$nout" | grep -c 'VERDICT command-exit 5 · NESTED inside the hold of pid')" 1
  st_case 'and only the outer call writes a ledger row' \
    "$(($(wc -l < "$LEDGER_FILE" | tr -d ' ') - nrows))" 1
  nout="$(bash "$SELF" -- env OS_VERIFY_LOCK_FILE="${L}.other" bash "$SELF" -- true 2>&1)"
  st_case 'a hold on ANOTHER lock file is not nesting: the inner call acquires its own' \
    "$(printf '%s\n' "$nout" | grep -c 'NESTED')" 0
  rm -rf "${L}.other"*

  # --- real contention, on this test's private lock only --------------------

  # queue timeout: a holder we started, a waiter with a 2s budget.
  bash "$SELF" -c 'sleep 7' > /dev/null 2>&1 &
  local holder_pid=$!
  sleep 1.5
  local out rc
  out="$(OS_VERIFY_LOCK_WAIT=2 bash "$SELF" -c true 2>&1)"
  rc=$?
  st_case 'a waiter that never acquires exits 99' "$rc" 99
  st_case 'and says queue-timeout, not command-exit' \
    "$([[ "$out" == *'VERDICT queue-timeout'* ]] && echo yes || echo no)" yes
  st_case 'and names the holder it waited on, with a duration' \
    "$([[ "$out" == *'holder pid'*'held '* ]] && echo yes || echo no)" yes

  # (n) the NESTED marker is an inherited STRING. One naming this live holder
  # from OUTSIDE its process tree -- what a process the wrapped command left
  # behind carries -- must queue like any other call, never run unlocked.
  # Everything else about it is genuine: this lock file, the registered pid.
  OS_VERIFY_LOCK_HELD_BY="${holder_pid}:${L}" OS_VERIFY_LOCK_WAIT=1 bash "$SELF" -c true > /dev/null 2>&1
  st_case 'a marker naming the live holder from OUTSIDE its tree does not nest: it queues, exit 99' "$?" 99

  # --status sees the same holder while it is still running.
  out="$(bash "$SELF" --status 2>&1)"
  st_case '--status reports a live holder with its duration' \
    "$([[ "$out" == *'holder pid'*'held '* ]] && echo yes || echo no)" yes

  # legacy coexistence: a free-hand flock cannot run concurrently with us.
  flock -n -E 99 "$L" -c true > /dev/null 2>&1
  st_case 'a free-hand flock is excluded by an entry-point holder' "$?" 99
  wait "$holder_pid" 2> /dev/null
  st_case '--status reports free once the holder is gone' \
    "$(bash "$SELF" --status 2>&1 | grep -c 'lock is free')" 1

  # the reverse direction: a legacy holder blocks the entry point.
  # ⚠ The holder is let go by THIS SUITE, not by a timer (#41130). It used to
  # be `sleep 3`, and the two cases below raced it: a blocked 1s attempt plus a
  # `--status` run are two full starts of this script, and on a loaded runner
  # they outlasted the 3s, so `--status` read 'lock is free' and the second
  # case went red beside a green first. Measured on a 4-core box with 8 busy
  # loops pinned to the suite's core: 1 run in 4 read 'free' after 3.3s.
  # The suite also waits until the holder really holds before the first case,
  # rather than sampling after a fixed 0.7s. The holder's own loop is bounded
  # (60s) so a killed suite cannot leave it holding the lock for long.
  local legacy_release="${tmp}/legacy.release" legacy_i=0
  flock "$L" -c "i=0; while [ ! -e '${legacy_release}' ] && [ \$i -lt 600 ]; do sleep 0.1; i=\$((i + 1)); done" > /dev/null 2>&1 &
  local legacy_pid=$!
  until lock_is_held || ((legacy_i >= 100)); do
    sleep 0.1
    legacy_i=$((legacy_i + 1))
  done
  OS_VERIFY_LOCK_WAIT=1 bash "$SELF" -c true > /dev/null 2>&1
  st_case 'a legacy free-hand holder blocks the entry point too' "$?" 99
  out="$(bash "$SELF" --status 2>&1)"
  st_case '--status names an unregistered legacy holder as such' \
    "$([[ "$out" == *'did NOT come through this entry point'* ]] && echo yes || echo no)" yes
  : > "$legacy_release"
  wait "$legacy_pid" 2> /dev/null

  # FIFO: three waiters entering in a known order behind one holder.
  # Predicted: acquisition order == arrival order, which free-hand flock does
  # not promise (it grants to whoever is blocked when the lock frees).
  local order="${tmp}/order"
  : > "$order"
  bash "$SELF" -c 'sleep 3' > /dev/null 2>&1 &
  holder_pid=$!
  sleep 0.8
  local w
  for w in A B C; do
    bash "$SELF" -c "printf '%s' $w >> '$order'" > /dev/null 2>&1 &
    sleep 0.4
  done
  wait "$holder_pid" 2> /dev/null
  wait
  st_case 'three staggered waiters acquire in arrival order' "$(< "$order")" ABC

  # (g2) the verdict WORD: what an exit code may and may not claim (#12288).
  #
  # The defect these pin: a batch whose MIDDLE command failed printed
  # `VERDICT command-exit 0` — a pass, on the one line every dispatch brief
  # tells a dev to quote. It failed in the GREEN direction, which is why it
  # survived: nothing anywhere was red.
  #
  # Pinned from BOTH directions on purpose, because only the pair is a pin. The
  # batch must not print the certified word, AND an ordinary command must still
  # print it — a "fix" that labelled every run a batch would pass the first
  # case alone while destroying the meaning of the line for everyone.
  local batchout batchrc bled
  bled="${tmp}/batch.ledger"
  rm -f "$bled"
  batchout="$(OS_VERIFY_LOCK_LEDGER="$bled" bash "$SELF" -c 'echo one; sh -c "exit 1"; echo three' 2>&1)"
  batchrc=$?
  st_case 'a mid-batch failure does NOT print the certified verdict word' \
    "$(printf '%s' "$batchout" | grep -c 'VERDICT command-exit 0')" 0
  st_case 'it prints batch-last-exit instead, so the number names what it is' \
    "$(printf '%s' "$batchout" | grep -c 'VERDICT batch-last-exit 0')" 1
  st_case 'and the verdict LINE ITSELF says it is not a verdict on the whole command' \
    "$([[ "$batchout" == *'NOT A VERDICT ON THE WHOLE COMMAND'* ]] && echo yes || echo no)" yes
  st_case 'and names the repair, so the caller can get a certified verdict instead' \
    "$([[ "$batchout" == *"join the parts with '&&'"* ]] && echo yes || echo no)" yes
  st_case 'and warns BEFORE the lock is spent, not only after the run' \
    "$([[ "$batchout" == *'CANNOT CERTIFY IT'* ]] && echo yes || echo no)" yes
  # The three invariants that keep this a LABEL and not a behaviour change.
  st_case 'the batch still ran in full — nothing is refused or truncated' \
    "$([[ "$batchout" == *one* && "$batchout" == *three* ]] && echo yes || echo no)" yes
  st_case "and the command's own exit code still passes through untouched" "$batchrc" 0
  st_case 'and the ledger records the uncertified run as such, so it is findable later' \
    "$(grep -c 'outcome=batch-last-exit' "$bled" 2> /dev/null || true)" 1

  # The other direction, and the forms in between. Each one is a claim about
  # what the exit status can prove, not about how the string looks.
  st_case 'an ordinary single command still gets the certified word' \
    "$(bash "$SELF" -c true 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'an && chain is certified — short-circuit means a 0 proves every link passed' \
    "$(bash "$SELF" -c 'true && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'an && chain that fails is certified too, and reports the failing exit' \
    "$(bash "$SELF" -c 'sh -c "exit 3" && true' 2>&1 | grep -c 'VERDICT command-exit 3')" 1
  st_case 'a pipeline is NOT certified — a red left-hand side exits 0 through it' \
    "$(bash "$SELF" -c 'sh -c "exit 1" | cat' 2>&1 | grep -c 'VERDICT batch-last-exit 0')" 1
  st_case 'nor is a || fallback, whose 0 can be the fallback speaking' \
    "$(bash "$SELF" -c 'sh -c "exit 1" || true' 2>&1 | grep -c 'VERDICT batch-last-exit 0')" 1
  st_case 'nor a newline-separated sequence, which is a `;` by another spelling' \
    "$(bash "$SELF" -c 'sh -c "exit 1"
true' 2>&1 | grep -c 'VERDICT batch-last-exit 0')" 1
  # Quoting decides whether an operator belongs to the CHAIN or to one element
  # of it, and a scanner that got this wrong would refuse to certify ordinary
  # commands — the over-labelling that would make the word meaningless.
  st_case 'a ; inside quotes is an ARGUMENT, not a sequence, and stays certified' \
    "$(bash "$SELF" -c 'printf "%s" "a; b" > /dev/null' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  local subcmd='printf "%s" "$(echo x; echo y)" > /dev/null'
  st_case 'a ; inside a substitution is one element, not a chain, and stays certified' \
    "$(bash "$SELF" -c "$subcmd" 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'argv mode never reaches a shell, so it is certified by construction' \
    "$(bash "$SELF" -- true 2>&1 | grep -c 'VERDICT command-exit 0')" 1

  # (g3) a REDIRECTION is not an operator (#12518).
  #
  # The defect these pin: the `&` in a `2>&1` redirection was read as a
  # backgrounding `&`, so a correctly `&&`-joined command was downgraded to
  # `batch-last-exit` — and the banner told the caller to "join the parts with
  # '&&'", a repair that command had ALREADY made. A warning whose remedy is
  # already satisfied cannot be acted on, and that is how a banner stops being
  # read at all — including on the `;` / `|` / `&` cases where it is right. It
  # also misfired on exactly the shape this repo's gate docs prescribe
  # (`cmd > out.log 2>&1 && next`, the redirect-then-capture that keeps `$?`
  # from being `tail`'s), and it spent a true label on a false positive.
  #
  # Pinned from BOTH directions, and the second direction is the load-bearing
  # one: a "fix" that merely stopped flagging `&` would pass every certified
  # case here while deleting the check these sit next to.
  st_case 'a 2>&1 redirection is not a background operator — the reported case' \
    "$(bash "$SELF" -c 'true > /dev/null 2>&1 && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'nor is the >&2 form, where the fd number is on the left' \
    "$(bash "$SELF" -c 'true >&2 && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'nor >&word, which redirects both streams with the & on the RIGHT of >' \
    "$(bash "$SELF" -c 'true >& /dev/null && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'nor &>word, the same redirection with the & on the LEFT' \
    "$(bash "$SELF" -c 'true &> /dev/null && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  # The append-both form has NO case here on purpose — it stays uncertified
  # because its meaning depends on the host's bash version, and the token itself
  # is a `check:bash32-floor` violation in this repo's shell, quoted or not. The
  # block above `exit_certifiable` carries the whole reading.
  st_case 'nor a >&- fd close' \
    "$(bash "$SELF" -c 'true 2>&- && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'nor a <& input duplication, which the > alone would have missed' \
    "$(bash "$SELF" -c 'true <&0 && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'nor several redirections in one command' \
    "$(bash "$SELF" -c 'true 3>&1 4>&2 && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'and >| is the noclobber REDIRECTION, not a pipeline' \
    "$(bash "$SELF" -c 'true >| /dev/null && true' 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'the redirect-then-capture shape the gate docs prescribe is certified' \
    "$(bash "$SELF" -c "true > '${tmp}/rtc.log' 2>&1 && true" 2>&1 | grep -c 'VERDICT command-exit 0')" 1
  st_case 'and a redirected chain that FAILS still reports the failing exit' \
    "$(bash "$SELF" -c 'sh -c "exit 3" 2>&1 && true' 2>&1 | grep -c 'VERDICT command-exit 3')" 1

  # The other direction. Every case below contains a `>` or a `<` somewhere near
  # an `&`, and in every one bash backgrounds — verified against bash's own
  # parser (`declare -f` re-prints from the AST), not assumed. If any of these
  # goes green the scanner has been widened into a hole, which is the failure
  # direction that cannot be seen from a passing run.
  st_case 'a REAL background & is still uncertified' \
    "$(bash "$SELF" -c 'sleep 1 &' 2>&1 | grep -c 'VERDICT batch-last-exit')" 1
  st_case 'and still says so in the banner, with backgrounding named' \
    "$([[ "$(bash "$SELF" -c 'sleep 1 &' 2>&1)" == *"backgrounded with '&'"* ]] && echo yes || echo no)" yes
  st_case 'a redirection FOLLOWED by a background & still flags the background one' \
    "$(bash "$SELF" -c 'true 2>&1 & true' 2>&1 | grep -c 'VERDICT batch-last-exit')" 1
  st_case 'a spaced `& >` is backgrounding, not the adjacent &> redirection' \
    "$(bash "$SELF" -c 'true & true > /dev/null' 2>&1 | grep -c 'VERDICT batch-last-exit')" 1
  st_case 'an ESCAPED > before the & does not arm the redirection reading' \
    "$(bash "$SELF" -c 'echo \>&true' 2>&1 | grep -c 'VERDICT batch-last-exit')" 1
  st_case 'nor does a QUOTED > before it' \
    "$(bash "$SELF" -c 'printf "a>"&true' 2>&1 | grep -c 'VERDICT batch-last-exit')" 1
  st_case 'and a pipeline whose LEFT side is red still exits 0 through it, uncertified' \
    "$(bash "$SELF" -c 'sh -c "exit 1" 2>&1 | cat' 2>&1 | grep -c 'VERDICT batch-last-exit 0')" 1

  # (h) the filter preflight (#10853). BOTH directions, because a guard shown
  # only to red could be a guard that reds on everything -- which here would
  # block the fleet's verification. The commands are `echo`, so what is measured
  # is the REFUSAL, not pnpm.
  #
  # Run from the repo root on purpose: the resolver answers about the workspace
  # the command would run in, so the case has to put the child in one.
  local repo_root fp_ran
  repo_root="$(cd "$(dirname "$SELF")/../.." 2> /dev/null && pwd)"
  fp_ran="${tmp}/fp-ran"

  : > "$fp_ran"
  (cd "$repo_root" && bash "$SELF" -c "echo pnpm --filter @objectstack/adapter-hono test; : > '${fp_ran}.dead'") > /dev/null 2>&1
  st_case 'a filter naming no package is REFUSED (exit 2, not 99 -- retrying cannot help)' "$?" 2
  st_case 'and the refused command never ran' \
    "$([[ -e "${fp_ran}.dead" ]] && echo ran || echo 'did not run')" 'did not run'
  out="$(cd "$repo_root" && bash "$SELF" -c 'echo pnpm --filter @objectstack/adapter-hono test' 2>&1)"
  st_case 'and the refusal names the selector' \
    "$([[ "$out" == *'@objectstack/adapter-hono'* ]] && echo yes || echo no)" yes
  st_case 'and suggests the real package' \
    "$([[ "$out" == *'@objectstack/hono'* ]] && echo yes || echo no)" yes
  st_case 'and prints a VERDICT line, like every other refusal here' \
    "$(printf '%s' "$out" | grep -c 'VERDICT filter-matches-nothing (exit 2)')" 1
  st_case 'and says nothing was built or tested' \
    "$([[ "$out" == *'nothing was built or tested'* ]] && echo yes || echo no)" yes

  # The other direction: a REAL package name must sail straight through, run,
  # and report an ordinary command-exit verdict.
  : > "${fp_ran}.live"
  # `&&`, not `;`: this case asserts the CERTIFIED verdict word, and a `;` would
  # make the fixture itself a batch (#12288). `echo` cannot fail, so the marker
  # is written either way and what the case tests is unchanged.
  out="$(cd "$repo_root" && bash "$SELF" -c "echo pnpm --filter @objectstack/hono test && : > '${fp_ran}.liveran'" 2>&1)"
  st_case 'a filter naming a REAL package is not refused' "$?" 0
  st_case 'and its command actually ran' \
    "$([[ -e "${fp_ran}.liveran" ]] && echo ran || echo 'did not run')" ran
  st_case 'and it reports an ordinary command-exit verdict' \
    "$(printf '%s' "$out" | grep -c 'VERDICT command-exit 0')" 1

  # A selector the resolver refuses to decide must never be refused HERE.
  (cd "$repo_root" && bash "$SELF" -c 'echo pnpm --filter ./packages/* build') > /dev/null 2>&1
  st_case 'an undecidable selector (a path glob) proceeds -- fail-open' "$?" 0
  (cd "$repo_root" && bash "$SELF" -c 'echo pnpm --filter "${PKG}" build') > /dev/null 2>&1
  st_case 'an interpolated selector proceeds -- the spelling is not the value' "$?" 0
  (cd "$repo_root" && bash "$SELF" -c 'echo cd elsewhere && echo pnpm --filter @objectstack/adapter-hono build') > /dev/null 2>&1
  st_case 'a command that changes directory proceeds -- unknown workspace, no verdict' "$?" 0
  (cd "$repo_root" && bash "$SELF" -c 'echo git fetch --unshallow --filter=blob:none') > /dev/null 2>&1
  st_case "git's partial-clone --filter is not pnpm's, and proceeds" "$?" 0

  # The escape hatch, and the proof that it is the ONLY thing that changed the
  # answer: same command, same tree, refused without it.
  : > "${fp_ran}.hatch"
  (cd "$repo_root" && OS_VERIFY_LOCK_NO_FILTER_CHECK=1 bash "$SELF" \
    -c "echo pnpm --filter @objectstack/adapter-hono test; : > '${fp_ran}.hatchran'") > /dev/null 2>&1
  st_case 'OS_VERIFY_LOCK_NO_FILTER_CHECK=1 lets a deliberate call through' "$?" 0
  st_case 'and that command really ran' \
    "$([[ -e "${fp_ran}.hatchran" ]] && echo ran || echo 'did not run')" ran

  # A command with no --filter at all must be untouched by any of this.
  (cd "$repo_root" && bash "$SELF" -c true) > /dev/null 2>&1
  st_case 'a command with no --filter is unaffected' "$?" 0

  # The filter preflight is independent of the lock, so the declared unlocked
  # mode must not smuggle a would-measure-nothing command past it: there is no
  # lock to save, but there is still a fictitious green to prevent.
  : > "${fp_ran}.unlocked"
  rm -f "${fp_ran}.unlockedran"
  (cd "$repo_root" && OS_VERIFY_LOCK_FILE="${tmp}/unlocked-lock" \
    OS_VERIFY_LOCK_FLOCK="${tmp}/no-such-flock" bash "$SELF" \
    -c "echo pnpm --filter @objectstack/adapter-hono test; : > '${fp_ran}.unlockedran'") > /dev/null 2>&1
  st_case 'a filter naming no package is refused in unlocked mode too (exit 2)' "$?" 2
  st_case 'and that command did not run either' \
    "$([[ -e "${fp_ran}.unlockedran" ]] && echo ran || echo 'did not run')" 'did not run'

  printf '\n'
  if ((st_fail > 0)); then
    printf '✗ os-verify-lock self-test: %d case(s) failed.\n' "$st_fail"
    return 1
  fi
  printf '✓ os-verify-lock self-test: all cases pass.\n'
  return 0
}

# --- dispatch ---------------------------------------------------------------

main() {
  # ⛔ The test-only liveness simulation (see `pid_alive`) announces itself on
  # every invocation: a knob that makes this script lie about whether processes
  # exist must never be settable quietly.
  [[ -n "$SIM_LIVENESS" ]] && log "⚠ OS_VERIFY_LOCK_SIM_LIVENESS=${SIM_LIVENESS} is set — every pid reads ${SIM_LIVENESS}. TEST-ONLY: the ordering layer is wrong while it is set."
  # ⭐ THE PASSIVE MEASUREMENT, AND WHY IT IS HERE RATHER THAN IN A MODE. It
  # runs on EVERY invocation -- a run, a refusal, a `--status`, even a usage
  # error -- because the measurement has to happen as a side effect of what the
  # fleet already types. A mechanism anyone has to remember to invoke measures
  # only the days somebody remembered. See the boot-marker block above for what
  # it records and what it costs; on all but the first invocation of a boot it
  # forks nothing and writes nothing, and it can fail no run.
  #
  # ⛔ `--self-test` is the ONE exemption, and not for cost. That mode is run by
  # CI, whose step declares that it touches no real `/tmp` path -- it drives
  # this mechanism deliberately, through child invocations pointed at its own
  # private lock, which is the only way the cases below can assert anything
  # about a marker file's contents.
  case "${1:-}" in
    --self-test) ;;
    *) boot_marker_observe ;;
  esac
  case "${1:-}" in
    --self-test)
      mode_self_test
      exit $?
      ;;
    --status)
      mode_status
      exit $?
      ;;
    --depth)
      mode_depth
      exit $?
      ;;
    --show-budget)
      mode_show_budget
      exit 0
      ;;
    --report)
      mode_report
      exit 0
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    -c)
      [[ $# -eq 2 ]] || {
        log "✗ -c takes exactly one command string."
        usage
        log "VERDICT usage-error (exit 2) · never acquired · nothing was built or tested"
        exit 2
      }
      mode_run shell "$2" "$2"
      ;;
    --)
      shift
      [[ $# -ge 1 ]] || {
        log "✗ -- needs a command."
        usage
        log "VERDICT usage-error (exit 2) · never acquired · nothing was built or tested"
        exit 2
      }
      mode_run argv "$*" "$@"
      ;;
    '')
      usage
      log "VERDICT usage-error (exit 2) · never acquired · nothing was built or tested"
      exit 2
      ;;
    *)
      log "✗ unknown argument '${1}'. There is no -w here on purpose: the acquisition budget is capped at the call site."
      usage
      log "VERDICT usage-error (exit 2) · never acquired · nothing was built or tested"
      exit 2
      ;;
  esac
}

main "$@"
