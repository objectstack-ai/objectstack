#!/usr/bin/env node
// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// run-with-stall-guard -- a stalled test run must SAY it stalled, not sit
// in_progress until someone reads log timestamps.
//
// Test Core has hung mid-suite with frozen output -- three times in one day
// (#4250). The signature is mechanical: a healthy run prints continuously and
// finishes in ~9-12 minutes; a stalled one stops emitting bytes entirely (two
// log fetches 9 minutes apart returned byte-identical content) while the job
// stays in_progress until the job-level timeout or a human cancels. A job
// timeout cannot tell "slow" from "stopped" -- only output progress can. So
// this wrapper watches exactly that: if the wrapped command emits nothing for
// --stall-minutes, it declares a stall, prints the last line seen and how long
// ago it was seen, ends every process of the command, and exits 75
// (EX_TEMPFAIL: the sanctioned response is a rerun -- every #4250 occurrence
// passed on rerun of the same commit).
//
//   node scripts/run-with-stall-guard.mjs --log <file> [--stall-minutes N] \
//     [--report-dir <dir>] [--reading-seconds N] -- <command...>
//
// It also owns the log tee: combined stdout+stderr is forwarded to this
// process's stdout AND appended to --log (which check-test-completeness.mjs
// reads afterwards). The old `cmd 2>&1 | tee $log` pattern needed
// `set -o pipefail` or tee's exit status would mask a red suite; here the
// child's real exit status is propagated by construction, so there is no pipe
// to guard. Do not reintroduce `| tee`.
//
// ## The instrument's one precondition: the wrapped command must STREAM
//
// The guard measures output FLUSHES, so it is only a liveness instrument when
// the wrapped pipeline flushes while work is running. Turbo's default log
// order in CI is GROUPED — a task's output is buffered and flushed only when
// the task ENDS — which turns "one task still running" into "zero bytes", and
// a shard whose tail is a single task longer than --stall-minutes into a
// guaranteed kill of a HEALTHY suite (measured twice in one day: exit 75 with
// `Test Files 173 passed (173)` arriving in the very flush the kill forced,
// stamped ~40ms after it). That red reproduces on rerun, so it reads as "not
// a flake, therefore the diff" — the exact false trail #4250's triage line
// warns against. So the precondition is ENFORCED, not documented: a wrapped
// command that invokes turbo without `--log-order=stream` is refused at
// startup (exit 1, before anything runs). pnpm's recursive runner streams
// with per-package prefixes (measured), so non-turbo callers are untouched.
//
// ## Which processes belong to the wrapped command
//
// turbo gives every task a process group of its own, so the group this guard
// starts holds pnpm and turbo and not one test process. Everything below that
// looks at processes, or signals them, therefore asks one selector
// (`readProcesses`), which takes a process when either holds:
//
//   * a chain of living parents leads from it to the wrapped command. This covers
//     a child with its own group and one with its own session (`detached: true`);
//   * it is in the session that the wrapped command was started in. This covers a
//     child whose parent died, whatever its group.
//
// Neither can take in this guard or anything beside it: a process gets into that
// session, and under that parent, only by being started from there. Out of reach
// is a process that left BOTH, with a session of its own and a dead parent: a
// daemon. The exception is the teardown, which remembers whom it has signalled, so
// a parent that dies first does not hide its child.
//
// ## The second signal: source-side write progress (the liveness probe)
//
// Output flushes are the primary instrument and they are measured at the WRONG
// END of the pipeline: what the guard sees is whatever the last buffering layer
// chose to release. `--log-order=stream` closes one spelling of that; any future
// layer -- a reporter change, a new runner, a pnpm output-mode change --
// re-opens it, and the result is a healthy suite killed deterministically on an
// innocent diff.
//
// So there is a second, independent signal: the bytes every process of the
// wrapped command has passed to write(), read from /proc/<pid>/io (wchar). That is
// the SAME quantity the guard already trusts, sampled at the SOURCE -- before
// any buffering layer can hide it.
//
// ### Which bytes count
//
// Not those of a wakeup. To wake a thread, node writes 8 bytes to an eventfd, and
// wchar counts them. A hung test is not still by that measure: with a showcase
// stack booted in a dogfood test that then never settles, the test process wrote
// 8 to 32 bytes every 30 seconds without end, a memory clean-up of the idle
// process wrote 193,112 more, and all of it was in calls of 8 bytes. Counted as
// progress, that defers EVERY hang of a booted stack to the cap. So each write
// call has 8 bytes taken off, which leaves nothing of a wakeup and nearly all of
// a line, a page or a message between test processes: a silent vitest file of
// small tests still shows about 1 KB a second. There is no rate below which real
// data is ignored; a hang that keeps writing some is what the cap is for.
//
// ### What a genuinely frozen suite looks like to this probe
//
// Zero such bytes written by ANY process for the whole stall window.
// Not "no CPU" -- CPU is precisely the signal that does not work here. Measured
// on this repo (node 22, 2.5s sample, one process per shape):
//
//     shape                        state  dCPU(ticks)  dwchar(bytes)
//     idle hang (self-test #4)     S                0              0
//     sync-spinning hang (#5)      R              251              0
//     GC-thrash hang               R              272              0
//     HEALTHY silent-but-working   S                1         25,542
//
// Read the CPU column before designing anything on it: the two genuine hangs peg
// a core, while the healthy suite the probe exists to protect is nearly IDLE --
// it is I/O-bound, it is busy WRITING. A naive "burning CPU therefore alive,
// therefore do not kill" probe would have protected the hangs and killed the
// healthy suite. CPU does not merely fail to separate these shapes, it separates
// them BACKWARDS. wchar separates all four correctly.
//
// ### The probe may only ever DELAY a kill, and only to a hard cap
//
// A hang that writes while wedged (a retry loop, a poller, a log spin) would
// look alive to this probe forever, so it is a CONFIRMING signal in exactly one
// direction:
//
//   * no output AND no source-side bytes -> stall, killed at --stall-minutes,
//     exactly as before. Idle and spinning hangs take this path with no added
//     latency, because they write nothing.
//   * no output BUT source-side bytes still moving -> the kill is DEFERRED, and
//     the deferral is announced loudly: either one test file runs that long
//     without printing, or a buffering layer is hiding a live suite from this
//     guard, and that layer should be FIXED, not tolerated.
//   * ...until --stall-cap-minutes, when the command is killed anyway under a
//     DISTINCT verdict (STALL-CAP). That cap is what stops the probe from
//     converting "kills healthy suites" into "never fires on spin hangs", which
//     is strictly worse: a job sitting in_progress until the job timeout is the
//     state this guard exists to abolish, and no green run can distinguish that
//     regression from success.
//
// The cap's ceiling is not a matter of taste. Every guard-wrapped job in ci.yml
// runs `timeout-minutes: 30` against `--stall-minutes 10`, so a cap set "far
// above" the window would just hand the verdict back to the job timeout. Default
// is 2x the window; a cap <= the window is REFUSED, because it would disable the
// probe silently.
//
// ## What this guard does NOT see (#12846)
//
// Two limits, both worth knowing before trusting a green run:
//
//   1. THE DEFERRED PATH CAN STILL LOSE TO THE JOB TIMEOUT. The verdict lands at
//      `p + s + C` -- job prep, plus how far into the step the output froze, plus
//      the cap -- and on the ci.yml family that can exceed `timeout-minutes`, in
//      which case the job dies unlabelled and the STALL-CAP banner above is never
//      printed. The undeferred path (kill at the window) still clears it, so this
//      is the deferred path only. The term that decides it is the healthy run
//      length, which no static check can read; the full statement of the boundary,
//      and how to re-take the measurement rather than trust a number, is in the
//      header of `scripts/check-stall-guard-budget.mjs`.
//
//   2. THIS GUARD ONLY EVER FIRES ON SILENCE. `silentMs` is reset by every chunk
//      of output, and there is no absolute deadline anywhere in this file. So a
//      wedge that KEEPS WRITING -- a retry loop, a poller, a log spin -- never
//      reaches the cap logic at all and is bounded only by the job timeout. The
//      note above about such a hang concerns one that has ALREADY gone quiet at
//      this guard while writing at the source; one that never goes quiet here is
//      invisible to the instrument. Likewise a wedge in a step this guard does not
//      wrap is not watched at all -- on the `test` job that is 16 of its 17 steps.
//      Raising a job timeout does not extend this guard's reach over either shape.
//
//   3. A DEFERRED KILL SPENDS THE JOB'S TIME. The probe sees the test processes
//      under turbo only since #43377, so a hang that keeps writing real data is
//      now ended at the cap where it used to be ended at the window. Limit 1
//      applies to it.
//
// If /proc/<pid>/io cannot be read (not Linux, hardened permissions), the probe
// reports itself UNAVAILABLE and the guard behaves exactly as it did before this
// signal existed. An unreadable probe must never read as liveness.
//
// ## Stall forensics (before the kill)
//
// A declared stall triages itself instead of leaving a mystery for a human:
//
//   1. Every process of the wrapped command is sampled twice via
//      /proc (state + CPU time, ~2s apart) and classified: a process that is
//      BURNING CPU is sync-spinning or GC-thrashing; one that is idle is
//      waiting on something that never settles.
//   2. With --report-dir set AND the processes launched with
//      NODE_OPTIONS="--report-on-signal --report-signal=SIGUSR2
//      --report-directory=<dir>", each node process that can answer gets a
//      SIGUSR2: a live event loop responds with a diagnostic report (exact JS
//      stack + open libuv handles), which is digested into the output. A node
//      process that produces NO report has a BLOCKED event loop -- the
//      no-report fact plus its CPU classification is itself the diagnosis.
//      (Verified: report-on-signal is served BY the event loop, so a
//      sync-blocked process stays silent -- that is signal, not failure.)
//
//      SIGUSR2 KILLS a process that does not handle it. So it goes only to a
//      process whose executable is node, which was started with
//      --report-on-signal, and whose handler is in place at that moment
//      (/proc/<pid>/status, SigCgt). A shell, turbo, a compiler and a node process
//      that was started without the flag are never signalled. pnpm and its like
//      could answer, and are left out because their stacks say nothing about a
//      hung test.
//
// Forensics are best-effort (Linux /proc; every step try/caught) and never
// delay the kill by more than ~6s.
//
// ## Teardown: SIGTERM, then SIGKILL for real
//
// A stall verdict must leave nothing behind. SIGTERM goes to every process of the
// wrapped command; the guard then WAITS until none is left (polling /proc) and
// SIGKILLs whatever is still standing before it exits.
//
// To every process, and not to turbo alone: turbo does pass a SIGTERM on to its
// tasks, but only while it runs. With turbo itself stopped, the group kill of an
// earlier version ended turbo and left the whole task running (measured: pnpm, sh,
// the test and its worker, all still there after the guard had exited).
//
// The wait is the point. The previous shape armed an unref'd
// `setTimeout(SIGKILL, 10s)` and exited from the direct child's 'exit' handler
// -- but the direct child (pnpm -> turbo, or sh) dies on SIGTERM immediately, so
// the guard exited first and the SIGKILL timer never fired. Any DESCENDANT that
// traps SIGTERM outlived the guard. That is not hypothetical here:
// `ObjectKernelConfig.gracefulShutdown` defaults on and registers exactly such a
// handler in every kernel a test boots (#4250's own root-cause pass counted 47
// kernels and 48 SIGTERM interceptions in a single objectql suite run), so the
// stall most likely to leak workers is the one this guard exists for.
//
// ## The machine readings (`[machine]` lines)
//
// When a hosted runner loses contact with GitHub (#43306), its files and
// artifacts are lost with it. What can survive is the part of the step's output
// that was already uploaded. So while the wrapped command runs, the guard prints
// one line about the machine to its own stdout: at the start, every
// --reading-seconds (default 10), and at the end.
//
//   [machine] TIME start|run|end +SECONDS  key=value ...
//
//   mem_avail, swap_used     megabytes, then the total (no swap: no swap key)
//   load                     1 and 5 minute load average
//   psi_mem, psi_cpu, psi_io /proc/pressure avg10, in percent: `some/full`
//                            (cpu: `some` only)
//   disk_free, tmp_free      free space of the workspace and of the temp dir
//   procs                    processes on the machine
//   tree                     processes started by the wrapped command, and their
//                            resident memory (shared pages count more than once)
//   top                      the largest of those: name@directory:memory
//
// A key that cannot be read here is left out. The interval is 10 seconds because
// a machine can die within seconds, and because avg10 covers 10 seconds, so
// consecutive readings leave no gap in the pressure figures.
//
// To read them after a loss, ask for the job's log and compare it with a job of
// the same slice that passed:
//
//   gh api repos/OWNER/REPO/actions/jobs/JOB_ID/logs | grep -F '[machine]'
//
// A 404 means that GitHub holds no log for that job. It says nothing about the
// machine. The last line is the last one that was UPLOADED, so the machine may
// have run on after it, and a missing stall verdict proves nothing either: it
// would have needed the same connection.
//
// The readings are not output of the wrapped command. They never pass through
// `onChunk`, so they do not reset the silence clock, do not become the "last
// line seen" and are not in --log. A reading that falls due while the wrapped
// command is in the middle of a line waits for the end of that line.
//
// ## Verifying the guard (--self-test)
//
//   node scripts/run-with-stall-guard.mjs --self-test
//
// A guard that has never fired is indistinguishable from a guard that does not
// work, and this one only fires on an event that is rare and not reproducible on
// demand. So its firing is exercised on every CI run against SYNTHETIC stalls:
// an idle hang, a sync-spinning hang, a hang that never emits a first line, and
// descendants that trap SIGTERM in process groups of their own. The self-test
// asserts the verdict (exit 75), the classification (idle vs ON-CPU), the SIGUSR2
// harvest including the "no report = blocked event loop" inference, full teardown,
// and -- in the other direction -- that a healthy run still propagates its own exit
// status, that steady output is never mistaken for a stall, and that no signal
// reaches a process it could only harm.
//
// Exit status: the child's own code when it finishes; 75 on a declared stall;
// 1 when the child dies on a signal this guard did not send.

// ## The dispatch-gates population
//
// This is a RUNNER, not a scanner. Its reads are `/proc` (process state for the
// stall verdict) and, when CI passes `--report-dir`, a runner temp directory of
// diagnostic reports -- neither is in the repository, and no card can contain
// either. The family CI schedules on a pull request is `check:stall-guard`,
// which is this file's `--self-test`. So there is no path population to declare,
// and the marker says so rather than leaving the family in the unexamined pile.
// A card that edits THIS file is already led to `check:stall-guard-budget`,
// which declares this path as part of its own population.
//
// dispatch-gates: no-path-population -- this is a process runner: it reads /proc and, when given --report-dir, a runner temp dir, never a file in the repository; check:stall-guard is its --self-test

import { spawn } from 'node:child_process';
import {
  createWriteStream,
  readFileSync,
  readdirSync,
  readlinkSync,
  statfsSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { constants, loadavg, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const STALL_EXIT_CODE = 75; // EX_TEMPFAIL
const CHECK_INTERVAL_MS = 5_000;
const SIGKILL_GRACE_MS = 10_000;
// How far above --stall-minutes the liveness probe may defer a kill, when it is
// not given an explicit --stall-cap-minutes. Deliberately small: the guard-wrapped
// jobs run `timeout-minutes: 30` against a 10-minute window, so a larger multiple
// would return the verdict to the job timeout -- the outcome the guard abolishes.
const DEFAULT_CAP_MULTIPLE = 2;
// Announce a deferral every N watchdog ticks (the first one always prints). A
// deferral is a bug report about the pipeline, not routine noise -- but repeating
// it every 5s would bury the suite's own output.
const DEFER_NOTE_EVERY = 12;
// What one write call may carry and still be no data -- see "Which bytes count" in
// the header.
const WAKEUP_BYTES = 8;
// Node processes that only start other processes, by `processLabel`. Their stacks
// say nothing about a hung test, so they are not asked for a report.
const PACKAGE_RUNNER = /^(?:pnpm|npm|npx|yarn|corepack|turbo)(?:-cli)?(?:\.[cm]?js)?(?:@|$)/;
// The machine readings -- see the header section of that name.
const READING_TAG = '[machine]';
const READING_TOP_PROCESSES = 3;
// Readings kept while the wrapped command is in the middle of a line. The newest
// ones win: at the default interval this is the last minute.
const HELD_READINGS_MAX = 6;

const argv = process.argv.slice(2);

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` used to be this self-test's ONLY success
// condition, so "every case held" and "the cases never ran" printed the
// same line. Closed the way PR #13487 validated on check-doc-authoring:
// what is pinned is the registered NAMES, not a number. The floor requires
// the OPENED set to equal the DECLARED set with each battery at or above
// its own count.
//
// This file declares ONE battery, opened at the top of the self-test body. It
// carries fewer than the two named section banners the sectioning criterion
// needs, and ⛔ a comment is NOT promoted to a section head — that is a
// judgement per comment this transplant does not make. The hoisted single
// battery is the shape PR #14896, PR #15003 and PR #15217 landed for exactly
// this case.
//
// ⚠️ What the floor deliberately does NOT count (#15317): the cases behind the
// `const linux = existsSync('/proc')` guard — process classification, the
// SIGTERM-trapping descendant, the source-side liveness probe and its cap. They
// still assert exactly as they always did; they go through `checkConditional`,
// which reports into the same `failures`/`results` sinks and registers nothing.
// A floor over an ENVIRONMENT-CONDITIONAL battery counts what the host happens
// to provide, so off Linux it would red for the ENVIRONMENT rather than for a
// case that stopped running — and the remedy an author reaches for is editing
// the floor down, the one habit these floors exist to prevent (#13797's ruling,
// carried forward from the ALLOWLIST loops in check-whole-set-label-write.mjs).
// The skipped block names ITSELF instead, on the `cases skipped` line printed
// with the verdict. The floor pins the part that does not move with the host.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows.
//
// The count is a FLOOR, not an equality — adding cases is ordinary work and must
// not red. A battery BELOW its floor means cases stopped running; the remedy is
// to find what stopped registering.
//
// 38 = the cases that run on EVERY host, measured off a run (#15317), never
// derived by subtracting the conditional block by hand.
const SELF_TEST_BATTERIES = Object.freeze({
  'run-with-stall-guard self-test': 38,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 1;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

// Set by `selfTest()` only after its verdict is printed, and read at the
// dispatch: a `return` that leaves the function above that line prints nothing
// and still exits 0 — a self-test that never finished, reported as one that
// passed (#13798). The self-test's own exit code stays load-bearing, so the
// handshake is a flag rather than a returned sentinel.
let selfTestReachedVerdict = false;

// Handled before the option loop below: --self-test takes no --log and must not
// spawn a wrapped command. selfTest() never returns -- unless it left early, which
// is exactly what the handshake below refuses.
if (argv.includes('--self-test')) {
  await selfTest();
  if (!selfTestReachedVerdict) {
    console.error(
      '\n✗ run-with-stall-guard self-test: selfTest() returned without reaching its verdict,\n'
        + 'so no success line was printed. Exiting 0 here would report a self-test\n'
        + 'that never finished as a self-test that passed.\n',
    );
    process.exit(1);
  }
}

let logPath = '';
let stallMinutes = 10;
let stallCapMinutes = 0; // 0 = derive from stallMinutes
let livenessProbe = true;
let reportDir = '';
let readingSeconds = 10;
let command = [];

for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--log') logPath = argv[++i] ?? '';
  else if (argv[i] === '--stall-minutes') stallMinutes = Number(argv[++i]);
  else if (argv[i] === '--stall-cap-minutes') stallCapMinutes = Number(argv[++i]);
  else if (argv[i] === '--no-liveness-probe') livenessProbe = false;
  else if (argv[i] === '--report-dir') reportDir = argv[++i] ?? '';
  else if (argv[i] === '--reading-seconds') readingSeconds = Number(argv[++i]);
  else if (argv[i] === '--') {
    command = argv.slice(i + 1);
    break;
  } else {
    console.error(`run-with-stall-guard: unknown option ${argv[i]}`);
    process.exit(1);
  }
}

if (
  !logPath || command.length === 0 ||
  !Number.isFinite(stallMinutes) || stallMinutes <= 0 ||
  !Number.isFinite(readingSeconds) || readingSeconds <= 0
) {
  console.error(
    'run-with-stall-guard: usage: run-with-stall-guard.mjs --log <file> [--stall-minutes N]\n' +
      '  [--stall-cap-minutes N] [--no-liveness-probe] [--report-dir <dir>]\n' +
      '  [--reading-seconds N] -- <command...>',
  );
  process.exit(1);
}

if (stallCapMinutes === 0) stallCapMinutes = stallMinutes * DEFAULT_CAP_MULTIPLE;
if (!Number.isFinite(stallCapMinutes) || stallCapMinutes <= stallMinutes) {
  console.error(
    `run-with-stall-guard: --stall-cap-minutes (${stallCapMinutes}) must be GREATER than ` +
      `--stall-minutes (${stallMinutes}).\n` +
      '  The cap bounds how long the liveness probe may defer a kill while the wrapped command\n' +
      '  is still writing bytes at the source. A cap at or below the stall window disables\n' +
      '  the probe silently, and a probe that is silently off is indistinguishable from one\n' +
      '  that works -- so this is refused instead.',
  );
  process.exit(1);
}

// The precondition check from the header: a turbo invocation under this guard
// must pin `--log-order=stream`, or the guard's instrument (output flushes)
// measures buffering artifacts instead of liveness and kills healthy suites by
// construction. Deliberately NOT exported — importing this file would execute
// it (it is an entrypoint, not a library); the self-test pins both directions
// through real subprocess invocations instead.
function turboLogOrderViolation(argv) {
  const runsTurbo = argv.some(
    (tok) => !tok.startsWith('-') && (tok === 'turbo' || tok.endsWith('/turbo')),
  );
  if (!runsTurbo) return false;
  const streams = argv.some(
    (tok, i) =>
      tok === '--log-order=stream' || (tok === '--log-order' && argv[i + 1] === 'stream'),
  );
  return !streams;
}

if (turboLogOrderViolation(command)) {
  console.error(
    'run-with-stall-guard: REFUSING to wrap a turbo invocation without --log-order=stream.\n' +
      "  This guard measures output flushes. Turbo's default log order in CI is grouped —\n" +
      '  a task flushes only when it ENDS — so a task running longer than --stall-minutes\n' +
      '  emits zero bytes and is killed as a stall while perfectly healthy (a deterministic\n' +
      '  red on an innocent diff; it happened, twice in one day, with every test passing).\n' +
      '  Add --log-order=stream to the turbo command so the guard observes real liveness.',
  );
  process.exit(1);
}

const stallMs = stallMinutes * 60_000;
const capMs = stallCapMinutes * 60_000;
const log = createWriteStream(logPath, { flags: 'w' });

// detached: a session of its own, which is what tells its processes from every other
// one on the machine -- see `readProcesses`.
const child = spawn(command[0], command.slice(1), {
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let lastOutputAt = Date.now();
let lastLine = '(no output yet)';
let carry = '';
let stalled = false;

function onChunk(chunk) {
  lastOutputAt = Date.now();
  forward(chunk);
  log.write(chunk);

  // Remember the last complete non-blank line for the stall verdict. ANSI is
  // stripped so the verdict quotes text, not colour codes.
  carry = (carry + chunk.toString('utf8')).slice(-8192);
  const nl = carry.lastIndexOf('\n');
  if (nl === -1) return;
  for (const line of carry.slice(0, nl).split('\n').reverse()) {
    const clean = line.replace(/\x1B\[[0-9;]*m/g, '').trim();
    if (clean) {
      lastLine = clean;
      break;
    }
  }
  carry = carry.slice(nl + 1);
}

child.stdout.on('data', onChunk);
child.stderr.on('data', onChunk);

// ---------------------------------------------------------------------------
// The machine readings
// ---------------------------------------------------------------------------

const readingsFrom = Date.now();
/** Whether the last byte on this process's stdout ended a line. */
let stdoutAtLineStart = true;
/** Readings waiting for the wrapped command to finish its line. */
let heldReadings = [];

/** The wrapped command's bytes to stdout, unchanged. A held reading goes in right
 *  after the newline it was waiting for. */
function forward(chunk) {
  const nl = heldReadings.length ? chunk.lastIndexOf(0x0a) : -1;
  if (nl !== -1) {
    process.stdout.write(chunk.subarray(0, nl + 1));
    flushReadings();
    chunk = chunk.subarray(nl + 1);
    stdoutAtLineStart = true;
    if (chunk.length === 0) return;
  }
  process.stdout.write(chunk);
  stdoutAtLineStart = chunk[chunk.length - 1] === 0x0a;
}

/** The guard's own text (a banner, a note) to stdout. */
function announce(text) {
  process.stdout.write(text);
  stdoutAtLineStart = text.endsWith('\n');
}

function flushReadings() {
  for (const line of heldReadings) process.stdout.write(line);
  heldReadings = [];
}

/** Print one reading. Best-effort by contract: it may print less or nothing, and
 *  it touches neither the clock, nor `lastLine`, nor the log. */
function printReading(phase) {
  try {
    const line = machineReading({ phase, sinceMs: Date.now() - readingsFrom, rootPid: child.pid });
    heldReadings = [...heldReadings, `${line}\n`].slice(-HELD_READINGS_MAX);
    // At the end nothing more can complete an open line, so it is closed here.
    if (phase === 'end' && !stdoutAtLineStart) announce('\n');
    if (stdoutAtLineStart) flushReadings();
  } catch { /* a reading is never worth the run */ }
}

// A command that could not be started has no pid, and 'error' reports it below.
const readings = child.pid === undefined
  ? undefined
  : setInterval(() => printReading('run'), readingSeconds * 1_000);
if (readings) {
  readings.unref();
  printReading('start');
}

/** `read()`, or undefined when it throws or finds nothing. */
function attempt(read) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** One reading as a single line. Every key is read on its own, and a key that
 *  cannot be read is left out. Small synchronous reads only, no child process. */
function machineReading({ phase, sinceMs, rootPid, procRoot = '/proc' }) {
  const read = (path) => readFileSync(join(procRoot, path), 'utf8');
  const mb = (kb) => `${Math.round(kb / 1024)}M`;
  const freeGb = (dir) => {
    const fs = statfsSync(dir);
    return `${((fs.bavail * fs.bsize) / 1024 ** 3).toFixed(1)}G`;
  };
  const pressure = (what, kinds) => {
    const text = read(`pressure/${what}`);
    return kinds.map((kind) => new RegExp(`^${kind} avg10=([\\d.]+)`, 'm').exec(text)[1]).join('/');
  };
  const mem = attempt(() => Object.fromEntries(
    [...read('meminfo').matchAll(/^(\w+):\s+(\d+) kB/gm)].map((m) => [m[1], Number(m[2])]),
  )) ?? {};
  const procs = attempt(() => readProcesses(procRoot, rootPid));

  const fields = {
    mem_avail: mem.MemAvailable !== undefined && mem.MemTotal
      ? `${mb(mem.MemAvailable)}/${mb(mem.MemTotal)}` : undefined,
    swap_used: mem.SwapTotal && mem.SwapFree !== undefined
      ? `${mb(mem.SwapTotal - mem.SwapFree)}/${mb(mem.SwapTotal)}` : undefined,
    load: attempt(() => loadavg().slice(0, 2).map((n) => n.toFixed(2)).join('/')),
    psi_mem: attempt(() => pressure('memory', ['some', 'full'])),
    psi_cpu: attempt(() => pressure('cpu', ['some'])),
    psi_io: attempt(() => pressure('io', ['some', 'full'])),
    disk_free: attempt(() => freeGb(process.cwd())),
    tmp_free: attempt(() => freeGb(tmpdir())),
    procs: procs?.count,
    tree: procs && `${procs.tree.length}/${mb(procs.tree.reduce((sum, p) => sum + p.rssKb, 0))}`,
    top: procs?.tree
      .sort((a, b) => b.rssKb - a.rssKb)
      .slice(0, READING_TOP_PROCESSES)
      .map((p) => `${processLabel(procRoot, p)}:${mb(p.rssKb)}`)
      .join(',') || undefined,
  };
  return [
    READING_TAG, new Date().toISOString(), phase, `+${Math.round(sinceMs / 1000)}s`,
    ...Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`),
  ].join(' ');
}

/** How many processes the machine runs, and which of them belong to the wrapped
 *  command `rootPid` -- see "Which processes belong to the wrapped command" in the
 *  header. `known` (pid -> start time) adds processes that were seen to belong
 *  earlier, for a caller that is about to break the parent chain by killing. */
function readProcesses(procRoot, rootPid, known = new Map()) {
  const all = new Map();
  let count = 0;
  for (const entry of readdirSync(procRoot)) {
    if (!/^\d+$/.test(entry)) continue;
    count++;
    const p = readStat(procRoot, Number(entry));
    if (!p) continue; // gone between the two reads
    p.inTree = known.has(p.pid) ? known.get(p.pid) === p.start
      : p.pid === rootPid || p.session === rootPid || undefined;
    all.set(p.pid, p);
  }
  const inTree = (p) => {
    if (p === undefined) return false;
    if (p.inTree === undefined) {
      p.inTree = false; // ends the walk if the snapshot holds a loop
      p.inTree = inTree(all.get(p.ppid));
    }
    return p.inTree;
  };
  return { count, tree: [...all.values()].filter(inTree) };
}

/** The fields of /proc/<pid>/stat that this file uses, or undefined. */
function readStat(procRoot, pid) {
  const stat = attempt(() => readFileSync(join(procRoot, String(pid), 'stat'), 'utf8'));
  if (!stat) return undefined;
  // comm may contain spaces and parens, so split at the LAST ')'.
  const rp = stat.lastIndexOf(')');
  const f = stat.slice(rp + 2).split(' ');
  return {
    pid,
    comm: stat.slice(stat.indexOf('(') + 1, rp),
    state: f[0],
    ppid: Number(f[1]),
    session: Number(f[3]),
    cpuTicks: Number(f[11]) + Number(f[12]), // utime + stime
    start: f[19], // with the pid, names one process: a reused pid has another start
    rssKb: Number(f[21]) * 4,
  };
}

/** The live processes of the wrapped command. A zombie runs no code, writes
 *  nothing and cannot be killed, so it is not one of them. */
function wrappedProcesses(known) {
  const { tree } = attempt(() => readProcesses('/proc', child.pid, known)) ?? { tree: [] };
  return tree.filter((p) => p.state !== 'Z');
}

/** Signal the process that was sampled, never another one that got its pid since. */
function signalProcess({ pid, start }, signal) {
  if (readStat('/proc', pid)?.start !== start) return;
  try { process.kill(pid, signal); } catch { /* gone, or not ours to signal */ }
}

/** `name@directory` of one process, in characters that no reader of the job log
 *  can take for a test result. For a node process the name is its script. */
function processLabel(procRoot, { pid, comm }) {
  const clean = (text) => text.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  let name = comm;
  if (/^(?:node|node-MainThread|MainThread)$/.test(comm)) {
    const args = attempt(() => readFileSync(join(procRoot, String(pid), 'cmdline'), 'utf8').split('\0')) ?? [];
    for (let i = 1; i < args.length; i++) {
      if (/^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions)$/.test(args[i])) i++;
      else if (/^(?:-e|-p|-pe|--eval|--print)$/.test(args[i])) break; // the next argument is code, not a name
      else if (args[i] && !args[i].startsWith('-')) {
        name = basename(args[i]);
        break;
      }
    }
  }
  const cwd = attempt(() => readlinkSync(join(procRoot, String(pid), 'cwd')));
  const dir = cwd && cwd !== process.cwd() ? clean(basename(cwd)) : '';
  return `${clean(name) || pid}${dir && `@${dir}`}`;
}

/** Only where /proc cannot list the processes (not Linux). */
function killGroup(signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Group already gone -- the 'exit' handler finishes up.
  }
}

// A declaration, not a `const`: --self-test runs before the module body
// finishes initializing, and an arrow-const would be in its temporal dead zone.
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Close the log and exit. Hoisted out of the child's 'exit' handler because on
 *  a stall it is the teardown sequence, not the child's death, that decides when
 *  the guard may leave. */
const finish = (status) => {
  clearInterval(readings);
  log.end(() => {
    printReading('end');
    process.exit(status);
  });
};

// ---------------------------------------------------------------------------
// The liveness probe: source-side write progress
// ---------------------------------------------------------------------------

/** What each process had written at the previous poll, by pid and start time. */
let probeSeen = new Map();
/** True once /proc/<pid>/io of ANY wrapped process was read. While
 *  this is false the probe is UNAVAILABLE and can never postpone a kill: an
 *  unreadable counter must not be mistaken for liveness. */
let probeEverRead = false;
/** The first poll only records counters. Without this, every pid's whole
 *  lifetime total would be booked as "progress just now" on the first tick,
 *  which is a stall's worth of free credit handed to a suite that is already
 *  frozen. */
let probeBaselined = false;
/** Bytes the wrapped command has written since the baseline -- quoted in the verdict. */
let probeBytes = 0;
let lastProgressAt = Date.now();

/** One poll of /proc/<pid>/io across the wrapped command's processes.
 *
 *  Only POSITIVE per-process deltas count, and a process seen for the first time
 *  contributes its whole counter (new work starting IS progress), so a process
 *  exiting can never move the accumulator backwards -- an exit must read as
 *  neither a stall nor liveness. A counter that cannot be read counts for
 *  nothing: the probe is best-effort and fails CLOSED. */
function pollWriteProgress() {
  let grew = 0;
  const next = new Map();
  for (const { pid, start } of wrappedProcesses()) {
    const io = attempt(() => readFileSync(`/proc/${pid}/io`, 'utf8'));
    const written = dataWritten(io ?? '');
    if (written === undefined) continue; // vanished mid-read, or not readable for this uid
    probeEverRead = true;
    const key = `${pid}:${start}`;
    next.set(key, written);
    grew += Math.max(0, written - (probeSeen.get(key) ?? 0));
  }
  probeSeen = next;
  if (!probeBaselined) {
    probeBaselined = true;
    return;
  }
  if (grew > 0) {
    probeBytes += grew;
    lastProgressAt = Date.now();
  }
}

/** The bytes a process has written beyond WAKEUP_BYTES per write call, from the
 *  text of its /proc/<pid>/io. See "Which bytes count" in the header. */
function dataWritten(io) {
  const [, wchar] = /^wchar:\s*(\d+)/m.exec(io) ?? [];
  const [, syscw] = /^syscw:\s*(\d+)/m.exec(io) ?? [];
  if (wchar === undefined || syscw === undefined) return undefined;
  return Number(wchar) - WAKEUP_BYTES * Number(syscw);
}

/** One line for the verdict banner: what the second signal saw. */
function probeVerdictLine(now) {
  if (!livenessProbe) return 'disabled (--no-liveness-probe) -- output flushes were the only signal';
  if (!probeEverRead) {
    return 'UNAVAILABLE (/proc/<pid>/io unreadable here) -- output flushes were the only signal';
  }
  const quietM = ((now - lastProgressAt) / 60_000).toFixed(1);
  return `no data written by ANY process of the wrapped command for ${quietM}m -- FROZEN at the source, not merely buffered`;
}

/** Classify every process of the wrapped command from two /proc samples and, when
 *  report-dir plumbing is armed, harvest SIGUSR2 diagnostic reports from the node
 *  processes that can answer. Returns the text block (empty string off-Linux). */
async function collectForensics() {
  if (!existsSync('/proc')) return '';
  const lines = [];
  try {
    const before = wrappedProcesses().map((p) => ({
      ...p, label: processLabel('/proc', p), cmdline: procText(p.pid, 'cmdline') || `[${p.comm}]`,
    }));
    await sleep(2_000);
    const after = new Map(wrappedProcesses().map((p) => [`${p.pid}:${p.start}`, p]));

    lines.push('Processes of the wrapped command at stall time (2s CPU sample):');
    for (const b of before) {
      const a = after.get(`${b.pid}:${b.start}`);
      const cpuDelta = a ? a.cpuTicks - b.cpuTicks : 0;
      // 2s sample at 100Hz ticks: >20 ticks ~= >10% of a core.
      const verdict =
        a === undefined ? 'exited during sampling'
        : cpuDelta > 20 || a.state === 'R' ? 'ON-CPU -- sync-spinning or GC-thrashing'
        : 'idle -- waiting on something that never settles';
      const rssMb = Math.round((a ?? b).rssKb / 1024);
      const cmd = b.cmdline.length > 120 ? `${b.cmdline.slice(0, 117)}...` : b.cmdline;
      lines.push(`  pid ${b.pid} ${b.label} [${b.state}${a ? `->${a.state}` : ''}] ppid=${b.ppid} cpuΔ=${cpuDelta} ticks rss=${rssMb}MB  ${cmd}`);
      lines.push(`       -> ${verdict}`);
    }

    if (reportDir && existsSync(reportDir)) {
      const already = new Set(readdirSync(reportDir));
      const tests = before.filter((p) =>
        after.has(`${p.pid}:${p.start}`) && isNode(p) && !PACKAGE_RUNNER.test(p.label));
      const asked = tests.filter(answersReportSignal);
      for (const p of asked) signalProcess(p, 'SIGUSR2');
      await sleep(3_000);
      const fresh = readdirSync(reportDir).filter(
        (f) => f.startsWith('report.') && f.endsWith('.json') && !already.has(f),
      );
      const reportedPids = new Set();
      lines.push('');
      lines.push(`Diagnostic reports (SIGUSR2 -> ${asked.length} node process(es), ${fresh.length} responded):`);
      for (const file of fresh) {
        try {
          const report = JSON.parse(readFileSync(join(reportDir, file), 'utf8'));
          const pid = report.header?.processId;
          reportedPids.add(pid);
          const js = report.javascriptStack ?? {};
          lines.push(
            `  -- pid ${pid} ${asked.find((p) => p.pid === pid)?.label ?? ''} (${file}): ${js.message || 'event loop responsive, no active JS frame -- awaiting something that never settles; check the report\'s libuv handles'}`,
          );
          for (const frame of (js.stack ?? []).slice(0, 10)) lines.push(`       ${frame.trim()}`);
        } catch (e) {
          lines.push(`  -- ${file}: unreadable (${e.message})`);
        }
      }
      for (const { pid, label } of asked) {
        if (reportedPids.has(pid)) continue;
        lines.push(
          `  -- pid ${pid} ${label}: NO report -- its event loop is BLOCKED (the report is served ` +
          'by the loop). Cross-check its CPU verdict above: on-CPU = sync spin / GC; ' +
          'idle = wedged outside JS.',
        );
      }
      const unarmed = tests.filter((p) => !asked.includes(p));
      if (unarmed.length) {
        lines.push(`  Not asked, because SIGUSR2 would kill a process without a report handler: ${
          unarmed.map((p) => `pid ${p.pid} ${p.label}`).join(', ')}`);
      }
      lines.push('  Full reports kept in the report dir -- upload/inspect for handles and heap.');
    } else if (reportDir) {
      lines.push(`Report dir ${reportDir} does not exist -- SIGUSR2 harvest skipped.`);
    } else {
      lines.push('No --report-dir -- SIGUSR2 stack harvest not armed for this run.');
    }
  } catch (e) {
    lines.push(`(forensics incomplete: ${e.message})`);
  }
  return lines.length ? `\n${lines.join('\n')}\n` : '';
}

/** One of the NUL-separated texts of /proc/<pid>, with spaces; '' if unreadable. */
function procText(pid, name) {
  return (attempt(() => readFileSync(`/proc/${pid}/${name}`, 'utf8')) ?? '').replace(/\0/g, ' ').trim();
}

/** By the executable: a process may rewrite its name and its command line. */
function isNode({ pid }) {
  return basename(attempt(() => readlinkSync(`/proc/${pid}/exe`)) ?? '') === 'node';
}

/** Whether SIGUSR2 gets a report out of this node process. Its default action is to
 *  KILL, so the report flag alone is not enough: the handler must be in place. */
function answersReportSignal({ pid }) {
  const flagged = ['cmdline', 'environ'].some((f) => procText(pid, f).includes('--report-on-signal'));
  const caught = /^SigCgt:\s*([\da-f]+)/m.exec(attempt(() => readFileSync(`/proc/${pid}/status`, 'utf8')) ?? '')?.[1];
  const bit = 1n << BigInt(constants.signals.SIGUSR2 - 1);
  return flagged && caught !== undefined && (BigInt(`0x${caught}`) & bit) !== 0n;
}

/** End every process of the wrapped command: SIGTERM, then SIGKILL for what is left
 *  after `graceMs`. Returns the pids that had to be killed (empty = clean shutdown),
 *  so the log can name them: a process that ignored SIGTERM during a stall is
 *  evidence about the stall, not noise. */
async function endWrappedCommand(graceMs) {
  const deadline = Date.now() + graceMs;
  if (!existsSync('/proc')) {
    // Off-Linux we cannot observe the processes; wait out the grace, then escalate.
    killGroup('SIGTERM');
    await sleep(graceMs);
    killGroup('SIGKILL');
    return [];
  }
  // Every process asked to end stays known: the death of its parent must not hide it.
  const known = new Map();
  const signalAll = (procs, signal) => {
    for (const p of procs) {
      known.set(p.pid, p.start);
      signalProcess(p, signal);
    }
  };
  let left = wrappedProcesses();
  while (left.length && Date.now() < deadline) {
    signalAll(left.filter((p) => !known.has(p.pid)), 'SIGTERM');
    await sleep(250);
    left = wrappedProcesses(known);
  }
  const survivors = left.map((p) => p.pid);
  // More than one round, because a process can start a child as it is being killed.
  for (let round = 0; left.length && round < 20; round++) {
    signalAll(left, 'SIGKILL');
    await sleep(50);
    left = wrappedProcesses(known);
  }
  return survivors;
}

let probeDeferrals = 0;

const watchdog = setInterval(() => {
  if (livenessProbe) pollWriteProgress();
  const silentMs = Date.now() - lastOutputAt;
  if (silentMs < stallMs) return;

  // The second signal, in the ONE direction it is safe in. It may postpone a
  // kill while the wrapped command is demonstrably still producing bytes -- never
  // past the cap, and never at all when the counters could not be read. An idle or
  // a sync-spinning hang writes nothing, so neither is ever postponed by this.
  const sourceAlive =
    livenessProbe && probeEverRead && Date.now() - lastProgressAt < stallMs;
  const capped = silentMs >= capMs;

  if (sourceAlive && !capped) {
    if (probeDeferrals % DEFER_NOTE_EVERY === 0) {
      const note =
        `\n⚠ stall guard: no output reached this guard for ${(silentMs / 60_000).toFixed(1)}m, but the wrapped\n` +
        `  command is still writing (${probeBytes} bytes so far) -- deferring the kill\n` +
        `  until the cap (${stallCapMinutes}m). Either one test file runs this long without printing, or a\n` +
        '  buffering layer hides a live suite from this guard: then FIX THE LAYER (every turbo\n' +
        '  under this guard must pin --log-order=stream). Do not rely on this deferral.\n';
      announce(note);
      log.write(note);
    }
    probeDeferrals++;
    return;
  }

  stalled = true;
  clearInterval(watchdog);
  const now = Date.now();
  const banner = sourceAlive
    ? `
${'═'.repeat(72)}
⛔ STALL-CAP: nothing reached this guard for ${(silentMs / 60_000).toFixed(1)} minutes (cap: ${stallCapMinutes}m),
   but the wrapped command kept WRITING.

   frozen since : ${new Date(lastOutputAt).toISOString()}  (as this guard sees it)
   last written : ${new Date(lastProgressAt).toISOString()}  (as /proc/<pid>/io sees it)
   bytes written: ${probeBytes} since the probe's baseline
   last line    : ${lastLine}

   It is NOT frozen -- it is producing output that never arrives here.
   Two things look exactly like this, and both are bugs to fix rather than
   wait out:

     1. A BUFFERING LAYER between the suite and this guard -- the class turbo's
        grouped log order was one spelling of. Check that every turbo under this
        guard pins --log-order=stream and that no reporter or runner in the
        pipeline groups its output.
     2. A hang that WRITES while wedged -- a retry loop, a poller, a log spin.
        The forensics below name which processes were burning the bytes.

   Killing at the cap instead of deferring forever: a guard that never fires
   leaves the job in_progress until the job timeout, which is the state this
   guard exists to abolish.

   Collecting forensics before the kill (process states + JS stacks)...
${'═'.repeat(72)}
`
    : `
${'═'.repeat(72)}
⛔ STALL: no test output for ${(silentMs / 60_000).toFixed(1)} minutes (limit: ${stallMinutes}m).

   frozen since : ${new Date(lastOutputAt).toISOString()}
   last line    : ${lastLine}
   liveness probe: ${probeVerdictLine(now)}

   This is the #4250 failure mode -- the suite is STOPPED, not slow. A
   healthy run prints continuously; only a hang goes silent this long.
   Killing the test processes and failing the step now, instead of
   sitting in_progress until the job timeout.

   Triage: every #4250 stall so far passed on a plain rerun of the same
   commit -- rerun this job before suspecting the diff. If it stalls twice
   at the same test file, add that occurrence to #4250.

   Collecting forensics before the kill (process states + JS stacks)...
${'═'.repeat(72)}
`;
  announce(banner);
  log.write(banner);
  void collectForensics().then(async (forensics) => {
    if (forensics) {
      announce(forensics);
      log.write(forensics);
    }
    // Own the teardown AND the exit: waiting for every process to end is the only
    // way SIGKILL escalation can ever run (the direct child dies on SIGTERM at
    // once, and exiting on its death is what used to strand every descendant
    // that traps SIGTERM). The child's 'exit' handler defers to this path.
    const survivors = await endWrappedCommand(SIGKILL_GRACE_MS);
    if (survivors.length) {
      const note =
        `\n   ${survivors.length} process(es) ignored SIGTERM for ${SIGKILL_GRACE_MS / 1000}s ` +
        `and were SIGKILLed: ${survivors.join(', ')}\n` +
        '   (a stalled process that also refuses SIGTERM is itself a clue — check\n' +
        '    the forensics above for what those pids were doing.)\n';
      announce(note);
      log.write(note);
    }
    finish(STALL_EXIT_CODE);
  });
}, Math.min(CHECK_INTERVAL_MS, Math.max(250, stallMs / 2)));

child.on('error', (err) => {
  clearInterval(watchdog);
  console.error(`run-with-stall-guard: failed to start ${command[0]} -- ${err.message}`);
  log.end(() => process.exit(1));
});

child.on('exit', (code, signal) => {
  clearInterval(watchdog);
  if (stalled) {
    // The stall path owns the exit — it is still ending the processes. Returning
    // here is what gives SIGKILL escalation a chance to run at all.
    return;
  }
  if (signal) {
    console.error(`run-with-stall-guard: command killed by ${signal}`);
    finish(1);
  } else {
    finish(code ?? 1);
  }
});

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

/** SIGKILL every process whose command line mentions `marker`.
 *
 *  The marker is this run's mkdtemp path, which is threaded through the argv of
 *  every synthetic child — so this matches ONLY processes this self-test
 *  started. Matching on a program name instead (`node`, `vitest`) would reach
 *  into whatever else shares the machine, including a parallel agent's test run.
 */
function killByMarker(marker) {
  if (!existsSync('/proc')) return 0;
  let killed = 0;
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    try {
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (!cmdline.includes(marker)) continue;
      process.kill(pid, 'SIGKILL');
      killed++;
    } catch { /* vanished, or not ours to read */ }
  }
  return killed;
}

/** Run this script as a subprocess and capture its verdict.
 *
 *  'close' (not 'exit') so the captured output is complete.
 *
 *  The case timeout is not boilerplate. Every stall case here wraps a child that
 *  hangs FOREVER by construction, so a guard that fails to detect the stall
 *  never exits — and an unbounded self-test would then hang exactly the way
 *  #4250 hangs, needing a job timeout and a human to interpret it. That is the
 *  failure mode this whole script exists to abolish; the verifier must not
 *  reproduce it. On timeout the case is a labeled red, and the orphaned
 *  synthetic children are reaped by marker.
 */
function runGuard(args, env = {}, { timeoutMs = 90_000, marker = '' } = {}) {
  const selfPath = fileURLToPath(import.meta.url);
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [selfPath, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { p.kill('SIGKILL'); } catch { /* already gone */ }
      if (marker) killByMarker(marker);
    }, timeoutMs);
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (out += c));
    p.on('close', (code) => {
      clearTimeout(timer);
      // Deliberately NO marker sweep here. The teardown case asserts that a
      // descendant did NOT survive the guard, and reaping on the way out would
      // erase the very leak it looks for — a mutation restoring the pre-fix
      // teardown went green while this sweep was in place. Survivors are swept
      // once, after every case has been judged.
      resolve({ code, out, timedOut, pid: p.pid });
    });
  });
}

/** Exercise the guard against synthetic stalls. Exits 0 / 1; never returns. */
async function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
  };
  battery('run-with-stall-guard self-test');
  const dir = mkdtempSync(join(tmpdir(), 'stall-guard-selftest-'));
  // ⚠️ THE GUARD, and why the cases behind it are OUTSIDE the roster (#15317).
  // Every case below that needs `/proc` — process classification, the
  // SIGTERM-trapping descendant, the source-side liveness probe and its cap —
  // runs only where this is true, so on a host without `/proc` they do not run
  // and a floor that counted them would red for the ENVIRONMENT rather than for
  // a case that stopped running. That is a floor lying about what it measured,
  // and the remedy an author would reach for is editing the floor down — the
  // one habit these floors exist to prevent. So they go through
  // `checkConditional` below: they assert exactly as before, and they register
  // nothing. The floor pins the part that does not move with the environment.
  // The skipped block still NAMES ITSELF — the `cases skipped` line printed with
  // the verdict — so "did not run here" never reads as "ran and held".
  // Precedent: the ALLOWLIST loops in check-whole-set-label-write.mjs (#13797).
  const linux = existsSync('/proc');
  const failures = [];
  const results = [];

  // 3s stall window. The watchdog's poll interval tracks the window
  // (min(5s, window/2)), so detection lands ~3-4.5s in rather than waiting out
  // a fixed 5s tick — the production 10-minute window still polls every 5s.
  const WINDOW = ['--stall-minutes', '0.05'];

  const record = (label, cond, detail) => {
    if (cond) {
      results.push(`  ✓ ${label}`);
    } else {
      failures.push(label);
      results.push(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
    }
  };
  const check = (label, cond, detail) => {
    registerCase();
    record(label, cond, detail);
  };
  // The sink for the `if (linux)` cases: it asserts and reports EXACTLY as
  // `check` does — same condition, same message, same `failures` entry — and
  // registers nothing. See the `const linux` guard above for why those cases are
  // outside the roster.
  const checkConditional = (label, cond, detail) => {
    record(label, cond, detail);
  };

  // Arms the SIGUSR2 stack harvest in the synthetic children, exactly as the
  // CI steps do. Without this the "no report = blocked loop" inference cannot
  // be distinguished from "reports were never enabled".
  const reportEnv = (d) => ({
    NODE_OPTIONS: `--report-on-signal --report-signal=SIGUSR2 --report-directory=${d}`,
  });

  try {
    // -- 1. A healthy run is untouched: real exit status, both streams tee'd. --
    {
      const log = join(dir, 'healthy.log');
      const { code, out } = await runGuard([
        '--log', log, ...WINDOW, '--',
        process.execPath, '-e',
        "console.log('suite passed'); console.error('a warning on stderr');", dir,
      ], {}, { marker: dir });
      const logged = readFileSync(log, 'utf8');
      check('healthy run exits 0', code === 0, `got ${code}`);
      check('healthy run is not called a stall', !out.includes('STALL'));
      check('stdout and stderr both reach the log',
        logged.includes('suite passed') && logged.includes('a warning on stderr'), logged);
    }

    // -- 2. A red suite stays red: the child's status, not the wrapper's. --
    //    This is the invariant that replaced `| tee` + `set -o pipefail`; if it
    //    regresses, every failing suite in CI reports green.
    {
      const { code } = await runGuard([
        '--log', join(dir, 'failing.log'), ...WINDOW, '--',
        process.execPath, '-e', "console.log('3 tests failed'); process.exitCode = 3;", dir,
      ], {}, { marker: dir });
      check('failing suite propagates its exit code', code === 3, `got ${code}`);
    }

    // -- 3. Slow but alive is NOT a stall. Output resets the clock. --
    {
      const { code, out } = await runGuard([
        '--log', join(dir, 'slow.log'), ...WINDOW, '--',
        process.execPath, '-e',
        "let n = 0; const t = setInterval(() => { console.log('still running ' + n); " +
          'if (++n > 12) { clearInterval(t); } }, 400);', dir,
      ], {}, { marker: dir });
      check('steady output past the stall window is not a stall',
        code === 0 && !out.includes('STALL'), `exit ${code}`);
    }

    // -- 3b. The turbo log-order precondition, both directions. --
    //    Grouped log order flushes a task's output only when the task ends, so
    //    a guard-wrapped turbo without --log-order=stream kills a healthy solo
    //    tail task BY CONSTRUCTION (the 2026-08-24 healthy-kill pair: exit 75
    //    with 173/173 files passing in the flush the kill forced). The wrap is
    //    refused before anything spawns. Refusal shapes use a bare `turbo`
    //    that never runs; accepted turbo-shapes use a nonexistent path so the
    //    verdict is "failed to start", never a real turbo against this repo.
    {
      const refused = await runGuard(
        ['--log', join(dir, 'lo1.log'), ...WINDOW, '--', 'turbo', 'run', 'test'],
        {}, { marker: dir },
      );
      check('a guard-wrapped turbo without --log-order=stream is refused',
        refused.code === 1 && refused.out.includes('REFUSING'), `exit ${refused.code}`);
      check('the refusal happens before anything runs (no stall verdict, no spawn)',
        !refused.out.includes('STALL') && !refused.out.includes('failed to start'));

      const viaPnpm = await runGuard(
        ['--log', join(dir, 'lo2.log'), ...WINDOW, '--',
          'pnpm', 'turbo', 'run', 'test', '--concurrency=4', '--log-order=grouped'],
        {}, { marker: dir },
      );
      check('an explicit --log-order=grouped is refused too',
        viaPnpm.code === 1 && viaPnpm.out.includes('REFUSING'), `exit ${viaPnpm.code}`);

      const streamed = await runGuard(
        ['--log', join(dir, 'lo3.log'), ...WINDOW, '--',
          '/nonexistent/turbo', 'run', 'test', '--log-order=stream'],
        {}, { marker: dir },
      );
      check('--log-order=stream lifts the refusal (reaches spawn)',
        !streamed.out.includes('REFUSING') && streamed.out.includes('failed to start'),
        streamed.out.trim().split('\n')[0]);

      const spaced = await runGuard(
        ['--log', join(dir, 'lo4.log'), ...WINDOW, '--',
          '/nonexistent/turbo', 'run', 'test', '--log-order', 'stream'],
        {}, { marker: dir },
      );
      check('the split `--log-order stream` spelling is accepted as well',
        !spaced.out.includes('REFUSING') && spaced.out.includes('failed to start'));

      const flagValue = await runGuard(
        ['--log', join(dir, 'lo5.log'), ...WINDOW, '--',
          'sh', '-c', 'echo turbo-adjacent ok', 'sh', '--tag=turbo'],
        {}, { marker: dir },
      );
      check('`turbo` inside a flag value does not trip the refusal',
        flagValue.code === 0 && !flagValue.out.includes('REFUSING'), `exit ${flagValue.code}`);
    }

    // -- 4. Idle hang: event loop alive, nothing will ever settle. --
    //    The "await-type" stall — a promise that never resolves. Its process is not
    //    still: like a hung test with a booted stack it keeps waking its own
    //    threads, 8 bytes at a time, and that must not pass for progress.
    {
      const reports = join(dir, 'reports-idle');
      mkdirSync(reports, { recursive: true });
      const res = await runGuard(
        ['--log', join(dir, 'idle.log'), ...WINDOW, '--report-dir', reports, '--',
          process.execPath, '-e',
          "console.log('RUN alpha.test.ts'); console.log('RUN beta.test.ts'); " +
            "setInterval(() => require('fs').stat('/', () => {}), 100);", dir],
        reportEnv(reports), { marker: dir },
      );
      const { code, out } = res;
      check('idle hang: the guard exits on its own', !res.timedOut,
        'the guard never exited — detection is broken');
      check('idle hang is declared a stall', code === STALL_EXIT_CODE, `exit ${code}`);
      check('the verdict quotes the last line seen',
        out.includes('last line    : RUN beta.test.ts'));
      check('idle hang is not rescued by the liveness probe (plain verdict, no deferral)',
        !out.includes('STALL-CAP') && !out.includes('deferring the kill'));
      if (linux) {
        checkConditional('idle hang is classified idle, not on-CPU',
          out.includes('idle -- waiting on something that never settles'));
        checkConditional('a live event loop answers SIGUSR2 with a report',
          /SIGUSR2 -> \d+ node process\(es\), [1-9]\d* responded/.test(out));
      }
    }

    // -- 5. Sync-spinning hang: event loop BLOCKED. --
    //    The inverse inference, and the subtlest claim the script makes: the
    //    ABSENCE of a diagnostic report is the diagnosis. If report-on-signal
    //    ever starts answering from off-loop, this is what notices.
    if (linux) {
      const spinDir = join(dir, 'reports-spin');
      mkdirSync(spinDir, { recursive: true });
      const res = await runGuard(
        ['--log', join(dir, 'spin.log'), ...WINDOW, '--report-dir', spinDir, '--',
          process.execPath, '-e',
          "console.log('RUN gamma.test.ts'); const t = Date.now(); let x = 0; " +
            'while (Date.now() - t < 600000) { x += Math.sqrt(x + 1); }', dir],
        reportEnv(spinDir), { marker: dir },
      );
      const { code, out } = res;
      checkConditional('sync-spinning hang: the guard exits on its own', !res.timedOut,
        'the guard never exited — detection is broken');
      checkConditional('sync-spinning hang is declared a stall', code === STALL_EXIT_CODE, `exit ${code}`);
      checkConditional('sync-spinning hang is classified ON-CPU',
        out.includes('ON-CPU -- sync-spinning or GC-thrashing'));
      checkConditional('a blocked event loop is diagnosed by its SILENCE',
        out.includes('NO report -- its event loop is BLOCKED'));
      // The inversion this card exists to design out. A spinning hang pegs a
      // core, so any probe that reads CPU as liveness stops firing here -- and
      // "never fires on spin hangs" is strictly worse than the defect it would
      // be fixing, because no green run can tell it apart from success.
      checkConditional('sync-spinning hang is NOT rescued by the probe — burning CPU is not liveness',
        !out.includes('STALL-CAP') && !out.includes('deferring the kill'));
      checkConditional('the verdict names the source-side probe as the reason it fired',
        out.includes('FROZEN at the source'));
    }

    // -- 6. A hang that never prints a first line. --
    //    The #4322 shape: a suite wedged during module load emits nothing at
    //    all, so there is no "last line" to anchor on and nothing for a human
    //    to notice. The clock must start at spawn, not at first output.
    {
      const res = await runGuard([
        '--log', join(dir, 'silent.log'), ...WINDOW, '--',
        process.execPath, '-e', 'setTimeout(() => {}, 1e9);', dir,
      ], {}, { marker: dir });
      const { code, out } = res;
      check('no-output hang: the guard exits on its own', !res.timedOut,
        'the guard never exited — detection is broken');
      check('a hang with no output at all is still caught', code === STALL_EXIT_CODE, `exit ${code}`);
      check('the no-output case says so instead of quoting a stale line',
        out.includes('last line    : (no output yet)'));
    }

    // -- 7. Descendants outside the process group, as under turbo. --
    //    `set -m` gives every background job a group of its own in the same session,
    //    which is what turbo does with a task. All but the first process trap
    //    SIGTERM: ObjectKernelConfig.gracefulShutdown installs exactly this handler
    //    in every kernel a test boots, so "dies on SIGTERM" cannot be assumed.
    if (linux) {
      const box = join(dir, 'outside-the-group');
      mkdirSync(box);
      const stuck = join(box, 'stuck.cjs');
      writeFileSync(stuck, `
        const [name, box] = process.argv.slice(2);
        const { writeFileSync } = require('node:fs');
        if (name !== 'own-group') process.on('SIGTERM', () => {});
        if (name === 'no-flag') process.on('SIGUSR2', () => writeFileSync(box + '/usr2-no-flag', ''));
        if (name === 'own-group') {
          require('node:child_process').spawn(
            process.execPath, [__filename, 'own-session', box], { detached: true, stdio: 'inherit' });
        }
        setTimeout(() => {}, 1e9);
        writeFileSync(box + '/' + name + '.pid', String(process.pid));
      `);
      const launcher = join(box, 'launcher.sh');
      writeFileSync(launcher, `
        trap 'touch "$3/usr2-shell"' USR2
        set -m
        "$1" "$2" own-group "$3" &
        ( "$1" "$2" orphan "$3" & )
        NODE_OPTIONS= "$1" "$2" no-flag "$3" &
        NODE_OPTIONS='--report-on-signal --report-signal=SIGHUP' "$1" "$2" no-handler "$3" &
        echo "turbo: running 2 packages"
        wait
      `);
      // Not started by the guard, and otherwise the same: nothing may reach it.
      const bystander = spawn(process.execPath, ['-e',
        "for (const s of ['SIGTERM', 'SIGUSR2']) process.on(s, () => require('fs').writeFileSync(process.argv[1] + '/hit-bystander', s));" +
          'setTimeout(() => {}, 1e9);', box], { env: { ...process.env, ...reportEnv(box) }, stdio: 'ignore' });
      const { code, out, timedOut, pid: guardPid } = await runGuard(
        ['--log', join(dir, 'group.log'), ...WINDOW, '--report-dir', box, '--',
          'bash', launcher, process.execPath, stuck, box],
        reportEnv(box), { marker: dir },
      );
      const bystanderAlive = bystander.exitCode === null && bystander.signalCode === null;
      bystander.kill('SIGKILL');
      const pids = Object.fromEntries(['own-group', 'own-session', 'orphan', 'no-flag', 'no-handler'].map(
        (name) => [name, attempt(() => Number(readFileSync(join(box, `${name}.pid`), 'utf8')))]));
      const outlived = (/were SIGKILLed: ([\d, ]+)/.exec(out)?.[1] ?? '').split(', ').map(Number);

      checkConditional('descendants outside the group: a stall is declared and the guard exits on its own',
        !timedOut && code === STALL_EXIT_CODE, `exit ${code}${timedOut ? ' (timed out)' : ''}`);
      const groups = { 'own-group': 'in its own group', orphan: 'whose parent died', 'own-session': 'in its own session' };
      for (const [name, what] of Object.entries(groups)) {
        checkConditional(`the forensics name a process ${what}`, out.includes(`  pid ${pids[name]} stuck.cjs`), out);
        checkConditional(`...and collect its stack report`, out.includes(`  -- pid ${pids[name]} stuck.cjs (report.`), out);
      }
      // Each of these traps SIGTERM, so it is in this list unless SIGUSR2 killed it.
      checkConditional('SIGUSR2 is kept from a node process that has no handler for it',
        outlived.includes(pids['no-handler']), outlived.join(' '));
      checkConditional('...from one that was started without the report flag, and from the shell',
        !existsSync(join(box, 'usr2-no-flag')) && !existsSync(join(box, 'usr2-shell')));
      checkConditional('the SIGKILL escalation is reported, not silent, and names who needed it',
        ['orphan', 'own-session', 'no-flag'].every((name) => outlived.includes(pids[name])) &&
          !outlived.includes(pids['own-group']), out.slice(-600));
      // "Dead" means gone OR a zombie: SIGKILL leaves the entry in /proc until the
      // (now reparented) process is reaped, and in a container PID 1 may be slow to
      // do it. A zombie runs no code and holds no handles.
      const alive = Object.entries(pids).filter(([, pid]) => !['Z', undefined].includes(readStat('/proc', pid)?.state));
      checkConditional('no descendant outlives the guard, in whatever group, session or parentage',
        Object.values(pids).every(Boolean) && alive.length === 0, `still running: ${JSON.stringify(alive)}`);
      checkConditional('neither the guard nor a process beside it is signalled',
        bystanderAlive && !existsSync(join(box, 'hit-bystander')) &&
          !readdirSync(box).some((f) => f.startsWith('report.') && f.split('.')[3] === String(guardPid)));
    }
    // -- 8. HEALTHY silent-but-working: the shape the probe exists to protect. --
    //    The child writes real bytes the entire time, but none of them reach the
    //    guard -- which is what ANY buffering layer between the suite and this
    //    wrapper looks like from here (turbo's grouped log order was one
    //    spelling of it). Output flushes alone call this a stall and kill a
    //    healthy suite; the source-side probe is what tells them apart.
    if (linux) {
      const sink = join(dir, 'buffered-output.txt');
      // In a process group of its own (`set -m`), where turbo puts every task.
      const shape = [
        'bash', '-c', 'set -m; "$@" & wait $!', 'bash', process.execPath, '-e',
        "const fs = require('fs'); const fd = fs.openSync(process.argv[1], 'a'); let n = 0;" +
          "const t = setInterval(() => { fs.writeSync(fd, 'work '.repeat(80) + '\\n');" +
          "if (++n > 45) { clearInterval(t); fs.closeSync(fd); console.log('suite passed'); } }, 100);",
        sink, dir,
      ];
      const saved = await runGuard(
        ['--log', join(dir, 'buffered.log'), ...WINDOW, '--stall-cap-minutes', '0.5', '--', ...shape],
        {}, { marker: dir },
      );
      checkConditional('a healthy silent-but-working run is NOT killed', saved.code === 0, `exit ${saved.code}`);
      checkConditional('...and is never called a stall', !saved.out.includes('STALL'));
      checkConditional('...and the deferral is announced, not silent',
        saved.out.includes('deferring the kill'), saved.out.trim().split('\n')[0]);

      // Positive control, and the reason case 8 is evidence rather than a
      // coincidence: the SAME child, probe off, must die. Without this a probe
      // that did nothing at all would score exactly like one that works.
      const killed = await runGuard(
        ['--log', join(dir, 'buffered-noprobe.log'), ...WINDOW, '--no-liveness-probe', '--', ...shape],
        {}, { marker: dir },
      );
      checkConditional('positive control: the same run IS killed with --no-liveness-probe',
        killed.code === STALL_EXIT_CODE, `exit ${killed.code}`);
      checkConditional('positive control: and the verdict says the probe was off',
        killed.out.includes('disabled (--no-liveness-probe)'));
    }

    // -- 9. A hang that WRITES while wedged is still killed -- at the cap. --
    //    The probe's own residual failure mode: a retry loop or a log spin looks
    //    alive to it forever. The cap is what keeps that from becoming "never
    //    fires", and the distinct verdict word is what keeps it diagnosable.
    if (linux) {
      const res = await runGuard(
        ['--log', join(dir, 'writing-hang.log'), ...WINDOW, '--stall-cap-minutes', '0.15', '--',
          process.execPath, '-e',
          "const fs = require('fs'); const fd = fs.openSync(process.argv[1], 'a');" +
            "console.log('RUN delta.test.ts');" +
            "setInterval(() => { fs.writeSync(fd, 'still retrying\\n'); }, 50);",
          join(dir, 'retry-loop.txt'), dir],
        {}, { marker: dir },
      );
      const { code, out } = res;
      checkConditional('a writing hang: the guard still exits on its own', !res.timedOut,
        'the guard never exited — the probe inverted the defect');
      checkConditional('a hang that keeps writing is still killed', code === STALL_EXIT_CODE, `exit ${code}`);
      checkConditional('...at the cap, under its own distinct STALL-CAP verdict',
        out.includes('STALL-CAP'), out.trim().split('\n').slice(-2).join(' | '));
      checkConditional('...having first announced the deferral it was granted',
        out.includes('deferring the kill'));
    }

    // -- 10. A cap that would silently disable the probe is refused. --
    {
      const bad = await runGuard(
        ['--log', join(dir, 'badcap.log'), ...WINDOW, '--stall-cap-minutes', '0.05', '--',
          process.execPath, '-e', "console.log('this child must never run');", dir],
        {}, { marker: dir },
      );
      check('a --stall-cap-minutes at or below --stall-minutes is refused',
        bad.code === 1 && bad.out.includes('must be GREATER than'), `exit ${bad.code}`);
      check('the cap refusal happens before anything spawns',
        !bad.out.includes('this child must never run'));
    }

    // -- 11. The machine readings: start, during and end, and nothing else moves. --
    const readingsIn = (text) => text.split('\n').filter((l) => l.startsWith(`${READING_TAG} `));
    const phasesIn = (text) => readingsIn(text).map((l) => l.split(' ')[2]);
    {
      const log = join(dir, 'readings.log');
      const { code, out } = await runGuard([
        '--log', log, ...WINDOW, '--reading-seconds', '0.3', '--',
        process.execPath, '-e',
        "console.log('line one'); setTimeout(() => { console.log('line two'); process.exitCode = 3; }, 1800);", dir,
      ], {}, { marker: dir });
      const phases = phasesIn(out);
      check('readings are printed at the start, during the run and at the end',
        phases[0] === 'start' && phases.at(-1) === 'end' && phases.length >= 4 &&
          phases.slice(1, -1).every((p) => p === 'run'), phases.join(' '));
      check('the exit code is carried through with readings printing', code === 3, `got ${code}`);
      check('--log holds the wrapped output and no reading',
        readFileSync(log, 'utf8') === 'line one\nline two\n', JSON.stringify(readFileSync(log, 'utf8')));

      const short = await runGuard([
        '--log', join(dir, 'readings-short.log'), ...WINDOW, '--', process.execPath, '-e', '', dir,
      ], {}, { marker: dir, timeoutMs: 20_000 });
      check('a command shorter than the interval has two readings and is not held open',
        !short.timedOut && short.code === 0 && phasesIn(short.out).join(' ') === 'start end',
        `exit ${short.code}: ${phasesIn(short.out).join(' ')}`);
    }

    // -- 12. Readings are not liveness: a silent child is still a stall, on time. --
    {
      const res = await runGuard([
        '--log', join(dir, 'readings-silent.log'), ...WINDOW, '--reading-seconds', '0.4', '--',
        process.execPath, '-e', "console.log('RUN epsilon.test.ts'); setTimeout(() => {}, 1e9);", dir,
      ], {}, { marker: dir, timeoutMs: 30_000 });
      const { code, out } = res;
      check('readings do not reset the stall clock', !res.timedOut && code === STALL_EXIT_CODE,
        `exit ${code}${res.timedOut ? ' (never declared)' : ''}`);
      const beforeVerdict = readingsIn(out.split('STALL:')[0]);
      const silentFor = Date.parse(beforeVerdict.at(-1)?.split(' ')[1]) -
        Date.parse(/frozen since : (\S+)/.exec(out)?.[1]);
      // The 3s window plus one 1.5s watchdog tick, with room for a busy machine.
      check('...and the stall is declared on time, with readings printed in the silence',
        beforeVerdict.length >= 4 && silentFor > 2_000 && silentFor < 10_000,
        `${beforeVerdict.length} reading(s), the last one ${silentFor}ms into the silence`);
      check('a reading does not become the last line seen',
        out.includes('last line    : RUN epsilon.test.ts'));
      check('--log of a stalled run holds no reading',
        !readFileSync(join(dir, 'readings-silent.log'), 'utf8').includes(READING_TAG));
    }

    // -- 13. A reading never lands inside a line of the wrapped command. --
    {
      const { code, out } = await runGuard([
        '--log', join(dir, 'readings-partial.log'), ...WINDOW, '--reading-seconds', '0.2', '--',
        process.execPath, '-e',
        "process.stdout.write('first half, '); setTimeout(() => { process.stdout.write('second half\\nopen end'); }, 1500);", dir,
      ], {}, { marker: dir });
      const lines = out.split('\n');
      const whole = lines.indexOf('first half, second half');
      check('a line written in two parts stays one line', code === 0 && whole !== -1, JSON.stringify(out.slice(0, 200)));
      check('the readings that waited for it follow it', phasesIn(lines[whole + 1] ?? '')[0] === 'run', lines[whole + 1]);
      check('an unfinished last line is closed before the end reading',
        lines.includes('open end') && phasesIn(out).at(-1) === 'end', JSON.stringify(lines.slice(-3)));
    }

    // -- 14. What a reading says, and what it leaves out, against a made-up /proc. --
    {
      const proc = join(dir, 'proc');
      const stat = (pid, comm, ppid, session, rssPages) =>
        `${pid} (${comm}) S ${ppid} ${pid} ${session} ${'0 '.repeat(17)}${rssPages} 0\n`;
      const put = (path, text) => {
        mkdirSync(join(proc, path, '..'), { recursive: true });
        writeFileSync(join(proc, path), text);
      };
      put('meminfo', 'MemTotal:       16384000 kB\nMemFree: 1 kB\nMemAvailable:    2048000 kB\n' +
        'SwapTotal:       4096000 kB\nSwapFree:        3072000 kB\n');
      put('pressure/memory', 'some avg10=12.50 avg60=0.00 avg300=0.00 total=9\nfull avg10=3.25 avg60=0.00 avg300=0.00 total=9\n');
      put('pressure/cpu', 'some avg10=88.00 avg60=0.00 avg300=0.00 total=9\n');
      put('1/stat', stat(1, 'systemd', 0, 1, 5_000));
      put('100/stat', stat(100, 'sh', 1, 100, 256));
      put('200/stat', stat(200, 'node', 100, 100, 25_600)); // own group, as under turbo
      put('200/cmdline', 'node\0--require\0/x/hook.cjs\0/x/vitest.mjs\0run\0');
      put('201/stat', stat(201, '| STALL FAIL a.test.ts', 200, 201, 51_200));
      put('202/stat', stat(202, 'node', 1, 100, 12_800));
      put('202/cmdline', 'node\0-e\0secret()\0');
      put('400/stat', stat(400, 'node', 1, 400, 99_999)); // not started by the wrapped command
      mkdirSync(join(proc, '300')); // a process that went away between the two reads
      const line = machineReading({ phase: 'run', sinceMs: 61_000, rootPid: 100, procRoot: proc });
      const has = (field) => ` ${line} `.includes(` ${field} `);
      check('memory, swap and pressure are read from /proc',
        has('mem_avail=2000M/16000M') && has('swap_used=1000M/4000M') &&
          has('psi_mem=12.50/3.25') && has('psi_cpu=88.00'), line);
      check('a missing pressure file leaves out its own key only', !line.includes('psi_io'), line);
      check('the process tree follows a parent out of the session and the session past a dead parent',
        has('procs=7') && has('tree=4/351M'), line);
      check('the largest processes are named by script, never by inline code',
        has('top=STALL-FAIL-a.test.ts:200M,vitest.mjs:100M,node:50M'), line);
      check('a reading stays one line in characters no log reader takes for a result',
        /^\[machine\] \S+Z run \+61s( [a-z_]+=[\w.\/:,@-]+)+$/.test(line), line);

      check('the bytes of a wakeup are not data, those of a line are',
        dataWritten('wchar: 193112\nsyscw: 24139\n') === 0 && dataWritten('wchar: 900\nsyscw: 20\n') === 740);

      const bare = machineReading({ phase: 'run', sinceMs: 0, rootPid: 100, procRoot: join(dir, 'no-such-proc') });
      check('without /proc a reading still has its time and disk, and nothing invented',
        bare.startsWith(`${READING_TAG} `) && bare.includes('disk_free=') &&
          !/mem_avail|swap_used|psi_|procs|tree|top/.test(bare), bare);
    }
  } finally {
    // Every synthetic child hangs by construction, so the sweep is not optional
    // housekeeping — without it a failed run leaves spinning processes on a
    // machine that other agents' suites share. Marker-scoped: only ours.
    const swept = killByMarker(dir);
    if (swept) results.push(`  · swept ${swept} leftover synthetic process(es)`);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ────
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  // The floor's refusal joins the SAME sink the cases use — a `✗` line in the
  // report and the `failures` list the verdict reads — so a breached floor
  // cannot be printed over by the success line.
  const floorFailure = (message) => {
    failures.push(message);
    results.push(`  ✗ ${message}`);
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned `
        + `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in `
        + 'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. `
          + 'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of `
          + `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the '
        + 'number. Find what stopped registering (an early return, a deleted block, a guard that now '
        + 'skips) and restore it.',
    );
  }

  console.log('run-with-stall-guard --self-test');
  for (const line of results) console.log(line);
  if (!linux) {
    console.log('  (process-classification cases skipped: /proc not available)');
  }
  if (failures.length) {
    console.error(`\n✗ ${failures.length} failure(s) (cases and floor) — the stall guard does not do what its callers assume.`);
    process.exit(1);
  }
  console.log(`\n✓ ${results.length} case(s) passed — the guard fires, classifies and tears down.`);
  selfTestReachedVerdict = true;
  process.exit(0);
}
