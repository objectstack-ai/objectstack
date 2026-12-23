#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * touched-tests-under-load -- run the test files a pull request adds or edits
 * five times each on a slowed processor, and report the ones that do not pass
 * every time (#43499).
 *
 *   node scripts/ci/touched-tests-under-load.mjs plan   --base REV --out DIR
 *   node scripts/ci/touched-tests-under-load.mjs build  --out DIR
 *   node scripts/ci/touched-tests-under-load.mjs run    --out DIR [--runs 5] [--budget-minutes 12]
 *   node scripts/ci/touched-tests-under-load.mjs report --out DIR [--outcome STEP=OUTCOME]...
 *   node scripts/ci/touched-tests-under-load.mjs --self-test
 *
 * `.github/workflows/touched-tests-under-load.yml` drives the first four, one
 * step each. The whole thing REPORTS: no test result changes an exit code. A
 * non-zero exit means this script itself could not do its step, and `report`
 * then says so at the top of the job summary instead of "nothing to report".
 *
 * ## The list
 *
 * The test files the diff itself adds or edits (`git diff --diff-filter=AM`),
 * and nothing the change merely affects. `ui/scripts/select-affected-tests.mjs`
 * answers that other question, what a change can break, and Test UI already
 * runs its answer once. A moved file counts as added: its relative imports
 * moved too.
 *
 * ## Each file runs the way its own package runs it
 *
 * From the package's directory, with the package's own vitest config and no
 * `--project`, so the config's own globs place the file (`local` or `repo`,
 * `unit` or `dom` or `dom-heavy`, dogfood's shared or isolated project). A file
 * under `ui/` runs from `ui/`, as Test UI runs it. `OS_TEST_TIERS=queue`, as
 * Test Core sets it; a file that selects nothing there is a nightly-tier file
 * and runs with `nightly`, as `test-nightly-tiers.yml` runs it.
 *
 * NOT RUN, and named in the summary with the reason:
 *   - Playwright files: they need a browser and a running server, which the
 *     e2e jobs start and this one does not. The nightly-tier files of an
 *     `OWN_SHARD_PACKAGES` package (the showcase) are among them: vitest files
 *     that start Playwright, on a shard that first installs Chromium;
 *   - a file in no workspace package, or that its vitest config leaves out;
 *   - a file whose every test skipped itself, which is what a test that needs a
 *     live Postgres, MySQL or Redis does without its URL. One run shows it, and
 *     it is not repeated.
 *
 * ## How a run is slowed
 *
 * `taskset` pins the run, with every process it starts, to one processor, and
 * `COMPETITORS` (2) busy loops are pinned to the same one. The run keeps about
 * a third of a processor, the share a worker has on a full Test Core shard:
 * four turbo tasks of up to three vitest workers each, on four processors. It
 * needs no privilege and is a ratio, so it does not depend on how fast the
 * runner is. Nothing here trusts that arithmetic: before the first file, `run`
 * times the same busy loop alone and slowed, and the summary prints the factor.
 *
 * One lane per processor. The files of one package stay in one lane, one after
 * another: two runs of one package's tests could trip over each other's
 * leftovers, and that red would be this script's, not the test's. Two packages
 * under `ui/` do run side by side from `ui/`, as they do inside one Test UI run.
 *
 * ## The cost limit
 *
 * `--budget-minutes` of wall clock for all runs together. A run is not started
 * when the previous run of that file took longer than what is left, and a run
 * the limit stops is not counted. Every file with fewer than five runs is named
 * in the summary. One run is stopped after `RUN_LIMIT_MS` and that one IS a
 * failed run: a hang is a result.
 *
 * ## What it trusts
 *
 * No file name and no test output. They reach the summary only through
 * `cell()`, never a shell (`spawn` takes an argv), and never stdout, where a
 * line can be a workflow command. The runner's command files (`GITHUB_ENV` and
 * the rest) are taken out of every test's environment. The install and the
 * build are not fenced like that, and need not be: the pull request supplies
 * this script and its workflow too. What bounds all of it is the workflow: the
 * `pull_request` trigger, a read-only token, no secret and no cache write.
 */

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { OWN_SHARD_PACKAGES, isNightlyTierFile } from '../nightly-tiers.mjs';
import { workspacePackages } from '../workspace-enumerator.mjs';

// dispatch-gates: no-path-population -- the --self-test drives in-memory plans, reports and temp files and reads no tracked file; the other modes read whatever test files one pull request touches, in a workflow that is report-only and no named local check

const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(SELF), '../..');

export const RUNS = 5;
export const BUDGET_MINUTES = 12;
/** One run of one file is stopped after this, and counts as failed. */
export const RUN_LIMIT_MS = 5 * 60_000;
/** Busy loops beside each run on its processor: 2 leaves it a third. */
export const COMPETITORS = 2;

/** The one tree whose tests run from its root, not from their package. */
const UI = 'ui';
const under = (path, dir) => path.startsWith(`${dir}/`);

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const OUT_ENV = 'OS_TEST_TOUCHED_RESULT';
/** The runner's command files: a test has no business writing them. */
const RUNNER_COMMAND_FILES = ['GITHUB_ENV', 'GITHUB_OUTPUT', 'GITHUB_PATH', 'GITHUB_STATE', 'GITHUB_STEP_SUMMARY'];

export const REASON = Object.freeze({
  browser: 'Playwright: it needs a browser and a running server, which the e2e jobs start and this job does not',
  unowned: 'it sits in no workspace package, so no package test script runs it',
  noVitest: 'its package has no vitest',
  unselected: 'its vitest config selects no test in it, in the queue tier or the nightly tier',
  selfSkipped: 'no test in it ran: every one skipped itself, as a test does that needs a service this job does not start',
});

// ---------------------------------------------------------------------------
// The vitest reporter: this module's default export. `run` hands vitest this
// very file as `--reporter`, so what a run writes and what the report reads
// have one spelling. vitest's own `json` reporter carries neither a test's
// timeout nor an error thrown outside a test.
// ---------------------------------------------------------------------------

const message = (e) => String(e?.message ?? e?.stack ?? e ?? 'unknown error').slice(0, 4000);
const named = (e) => (e?.name && e.name !== 'Error' && !message(e).startsWith(e.name) ? `${e.name}: ${message(e)}` : message(e));

/** One vitest `TestModule` as plain data. */
export function moduleRecord(mod) {
  const fallback = mod.project?.config?.testTimeout;
  const errors = [...mod.errors()].map((e) => ({ test: null, message: named(e) }));
  for (const suite of mod.children.allSuites()) {
    for (const e of suite.errors()) errors.push({ test: suite.fullName, message: named(e) });
  }
  const tests = [];
  for (const test of mod.children.allTests()) {
    const result = test.result();
    const limit = test.task?.timeout ?? fallback;
    tests.push({
      name: test.fullName,
      state: result.state,
      ms: Math.round(test.diagnostic()?.duration ?? 0),
      limit: Number.isFinite(limit) && limit > 0 ? limit : null,
    });
    for (const e of result.errors ?? []) errors.push({ test: test.fullName, message: named(e) });
  }
  return { file: mod.moduleId, state: mod.state(), errors, tests };
}

export default class TouchedTestsReporter {
  onTestRunEnd(modules, unhandledErrors) {
    writeFileSync(
      process.env[OUT_ENV],
      JSON.stringify({ modules: modules.map(moduleRecord), unhandled: unhandledErrors.map(named) }),
    );
  }
}

// ---------------------------------------------------------------------------
// plan
// ---------------------------------------------------------------------------

/** An import statement of Playwright's test runner, not a mention of its name. */
const IMPORTS_PLAYWRIGHT = /^import\s(?!type\s)[^'"`;]*['"]@playwright\/test['"]/m;

/** Does running this file start a browser? */
function needsBrowser(path, owner, text) {
  return /(?:^|\/)e2e\//.test(path)
    || IMPORTS_PLAYWRIGHT.test(text)
    || (OWN_SHARD_PACKAGES.includes(owner?.name) && isNightlyTierFile(path));
}

/** The added and edited paths of the diff from the merge base of `base` to HEAD. */
function changedPaths(root, base) {
  const out = execFileSync(
    'git',
    ['-C', root, 'diff', '--merge-base', '--name-only', '-z', '--no-renames', '--diff-filter=AM', '--end-of-options', base, 'HEAD'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return out.split('\0').filter(Boolean);
}

/**
 * Sort the diff's test files into the ones to run and the ones to name.
 *
 * @param {string[]} paths  repository-relative
 * @param {Array<{ name: string, dir: string }>} packages
 * @param {(path: string) => string} read
 */
export function planFiles(paths, packages, read) {
  const files = [];
  const skipped = [];
  for (const path of paths.filter((p) => TEST_FILE.test(p))) {
    const owner = packages
      .filter((p) => under(path, p.dir))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
    if (needsBrowser(path, owner, read(path))) {
      skipped.push({ path, reason: REASON.browser });
    } else if (!owner) {
      skipped.push({ path, reason: REASON.unowned });
    } else {
      const cwd = under(path, UI) ? UI : owner.dir;
      files.push({ path, cwd, rel: path.slice(cwd.length + 1), pkg: owner.name });
    }
  }
  return { files, skipped };
}

/**
 * What must be built first. A package's own closure and itself (the CLI's
 * tests run its built bin); for `ui/`, every `@objectstack/*` package the tree
 * depends on, which is what Test UI builds: its own packages resolve to source.
 */
export function buildTargets(files, manifests) {
  const names = new Set(manifests.map((m) => m.name));
  const targets = new Set();
  for (const file of files) {
    if (file.cwd !== UI) {
      targets.add(file.pkg);
      continue;
    }
    for (const m of manifests) {
      if (m.dir !== UI && !under(m.dir, UI)) continue;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const dep of Object.keys(m.manifest[field] ?? {})) {
          if (dep.startsWith('@objectstack/') && names.has(dep)) targets.add(dep);
        }
      }
    }
  }
  return [...targets].sort();
}

const DECLARATION_READERS = ['@objectstack/cli', '@objectstack/metadata', '@objectstack/dogfood'];

/**
 * Whether the build must write `.d.ts` files. They are most of a cold build
 * (ci.yml measured 5m59s with them and 1m24s without), so the build skips them
 * as Test Core does, and keeps them for the same two packages, whose tests read
 * them (`DTS_READERS` in ci.yml). The Dogfood job and Test UI always have them,
 * so a dogfood file keeps them, and so does a ui file that names the TypeScript
 * compiler or a declaration file.
 */
export function needsDeclarations(files, read) {
  return files.some((f) => DECLARATION_READERS.includes(f.pkg)
    || (f.cwd === UI && /['"]typescript['"]|\.d\.ts/.test(read(f.path))));
}

function plan({ base, out }) {
  const manifests = workspacePackages(REPO_ROOT).map((p) => ({ ...p, name: p.manifest.name }));
  const read = (p) => readFileSync(join(REPO_ROOT, p), 'utf8');
  const planned = planFiles(changedPaths(REPO_ROOT, base), manifests, read);
  writeJson(join(out, 'plan.json'), {
    ...planned,
    build: buildTargets(planned.files, manifests),
    declarations: needsDeclarations(planned.files, read),
  });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `files=${planned.files.length}\n`);
  console.log(`${planned.files.length} touched test file(s) to run, ${planned.skipped.length} not run by rule`);
}

function build({ out }) {
  const { build: targets, declarations } = readJson(join(out, 'plan.json'));
  const args = ['turbo', 'run', 'build', ...targets.map((t) => `--filter=${t}`), '--concurrency=4', '--log-order=stream'];
  const env = declarations ? process.env : { ...process.env, OS_SKIP_DTS: '1' };
  const { status, error } = spawnSync('pnpm', args, { cwd: REPO_ROOT, stdio: 'inherit', env });
  if (error) throw error;
  if (status !== 0) throw new Error(`the build of what the touched tests need exited ${status}`);
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------

/** `0-2,5` -> [0, 1, 2, 5] */
export function parseCpuList(text) {
  return text.trim().split(',').flatMap((part) => {
    const [from, to = from] = part.split('-').map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

function processors() {
  const status = readFileSync('/proc/self/status', 'utf8');
  return parseCpuList(/^Cpus_allowed_list:\s*(\S+)/m.exec(status)[1]);
}

/** Group files into lanes: one package, one lane; the longest package first onto the emptiest lane. */
export function laneOut(files, count) {
  const byPackage = new Map();
  for (const file of files) byPackage.set(file.pkg, [...(byPackage.get(file.pkg) ?? []), file]);
  const lanes = Array.from({ length: Math.max(1, Math.min(count, byPackage.size)) }, () => []);
  for (const group of [...byPackage.values()].sort((a, b) => b.length - a.length)) {
    lanes.reduce((least, lane) => (lane.length < least.length ? lane : least)).push(...group);
  }
  return lanes;
}

// Checks its parent so a cancelled step leaves no loop behind.
const BUSY = 'const p = process.ppid; for (;;) { const t = Date.now() + 50; while (Date.now() < t); if (process.ppid !== p) process.exit(); }';
const COUNT = 'let n = 0; const t = Date.now() + 1500; while (Date.now() < t) n += 1; console.log(n)';

const pinned = (cpu, argv) => ['taskset', ['-c', String(cpu), ...argv]];

function competitors(cpu) {
  // `detached` gives each its own session, so a kernel that shares by session
  // (sched_autogroup) gives the same thirds as one that shares by thread.
  const children = Array.from({ length: COMPETITORS }, () =>
    spawn(...pinned(cpu, [process.execPath, '-e', BUSY]), { stdio: 'ignore', detached: true }));
  return () => children.forEach((c) => c.kill('SIGKILL'));
}

/** How much slower a busy loop runs beside the competitors than alone. */
function measureSlowdown(cpu) {
  const count = () => {
    const [cmd, args] = pinned(cpu, [process.execPath, '-e', COUNT]);
    const n = Number(execFileSync(cmd, args, { encoding: 'utf8' }));
    if (!(n > 0)) throw new Error('the slowdown probe counted nothing');
    return n;
  };
  const alone = count();
  const stop = competitors(cpu);
  try {
    return alone / count();
  } finally {
    stop();
  }
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * One finished vitest process as one run.
 *
 * @param {{ target: string, code: number | null, report: any, log: string, ms: number, timedOut: boolean }} run
 *   `target` is the absolute path of the file; vitest matches a filter by
 *   substring, so `a.test.ts` also starts `a.test.tsx`, whose result is not ours.
 */
export function readRun({ target, code, report, log, ms, timedOut }) {
  const own = (report?.modules ?? []).filter((m) => m.file === target);
  const tests = own.flatMap((m) => m.tests);
  const text = log.replace(ANSI, '');
  const base = { ms, tests: tests.length, skipped: tests.filter((t) => t.state === 'skipped' || t.state === 'pending').length };
  if (timedOut) {
    return { ...base, state: 'failed', error: { test: null, message: `the run did not finish within ${RUN_LIMIT_MS / 60_000} minutes` } };
  }
  if (own.length === 0 && (/No test files found/i.test(text) || (report && code === 0))) return { ...base, state: 'unselected' };

  const errors = own.flatMap((m) => m.errors);
  // Tests that did not pass carry their own error; a file that failed without
  // one (a throw while it was being collected) carries it on the module.
  const othersFailed = (report?.modules ?? []).some((m) => m.file !== target && m.state === 'failed');
  const failed = errors.length > 0
    || own.some((m) => m.state === 'failed')
    || (report?.unhandled ?? []).length > 0
    || own.length === 0
    || (code !== 0 && !othersFailed);
  if (failed) {
    const error = errors[0]
      ?? (report?.unhandled?.length ? { test: null, message: `outside a test: ${report.unhandled[0]}` } : null)
      ?? { test: null, message: `vitest exited ${code} without a result: ${lastLine(text)}` };
    return { ...base, state: 'failed', error, slowest: slowest(tests) };
  }
  // A file with no test at all is no pass either: nothing in it ran.
  if (base.skipped === tests.length) return { ...base, state: 'self-skipped' };
  return { ...base, state: 'passed', slowest: slowest(tests) };
}

function lastLine(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.findLast((l) => /error/i.test(l)) ?? lines.at(-1) ?? 'no output';
}

/** The test that came closest to its own limit; without a limit, the longest one. */
export function slowest(tests) {
  const share = (t) => (t.limit ? t.ms / t.limit : 0);
  return tests.reduce(
    (top, t) => (!top || share(t) > share(top) || (share(t) === share(top) && t.ms > top.ms) ? t : top),
    null,
  );
}

const binDir = (cwd) => join(REPO_ROOT, cwd, 'node_modules', '.bin');
const vitestOf = (file) => join(binDir(file.cwd), 'vitest');

function runOnce({ file, cpu, tier, dir, id, timeoutMs }) {
  const cwd = join(REPO_ROOT, file.cwd);
  const vitest = vitestOf(file);
  const result = join(dir, `${id}.json`);
  const logFile = join(dir, `${id}.log`);
  rmSync(result, { force: true });
  const env = { ...process.env, OS_TEST_TIERS: tier, [OUT_ENV]: result };
  for (const name of RUNNER_COMMAND_FILES) delete env[name];
  env.PATH = [binDir(file.cwd), binDir('.'), env.PATH].join(delimiter);

  return new Promise((done, fail) => {
    const log = openSync(logFile, 'w');
    const started = Date.now();
    let timedOut = false;
    const child = spawn(...pinned(cpu, [vitest, 'run', file.rel, '--reporter=default', `--reporter=${SELF}`]), {
      cwd,
      env,
      stdio: ['ignore', log, log],
      detached: true,
    });
    const killGroup = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // the group is already gone
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutMs);
    child.on('error', fail);
    child.on('close', (code) => {
      clearTimeout(timer);
      killGroup(); // whatever the run left behind would slow the next one
      closeSync(log);
      let report = null;
      try {
        report = JSON.parse(readFileSync(result, 'utf8'));
      } catch {
        // no report: readRun says what the log ended with
      }
      const ms = Date.now() - started;
      done(readRun({ target: join(REPO_ROOT, file.path), code, report, log: readFileSync(logFile, 'utf8'), ms, timedOut }));
    });
  });
}

/**
 * All runs of one file. `once(tier, timeoutMs)` is one run; `clock` is
 * `Date.now`. The self-test passes both, so no case sleeps.
 */
export async function runFile({ file, runs, deadline, once, clock }) {
  const entry = { path: file.path, runs: [] };
  let tier = 'queue';
  while (entry.runs.length < runs) {
    const left = deadline - clock();
    if (left <= 0 || (entry.runs.at(-1)?.ms ?? 0) > left) return { ...entry, cut: true };
    const run = await once(tier, Math.min(left, RUN_LIMIT_MS));
    if (run.state === 'unselected') {
      if (tier === 'nightly') return { ...entry, notRun: REASON.unselected };
      tier = 'nightly';
      continue;
    }
    // Stopped by the limit of the whole job, not by its own: no result.
    if (run.state === 'failed' && clock() >= deadline) return { ...entry, cut: true };
    if (run.state === 'self-skipped') return { ...entry, notRun: REASON.selfSkipped };
    entry.runs.push(run);
  }
  return entry;
}

async function run({ out, runs, budgetMinutes }) {
  const { files } = readJson(join(out, 'plan.json'));
  const started = Date.now();
  const deadline = started + budgetMinutes * 60_000;
  const cpus = processors();
  const logs = join(out, 'logs');
  mkdirSync(logs, { recursive: true });
  const results = { runs, budgetMinutes, slowdown: measureSlowdown(cpus[0]), finished: false, wallMs: 0, files: [] };
  // Written after every file, so a step that is stopped still leaves what it had.
  const save = () => writeJson(join(out, 'results.json'), { ...results, wallMs: Date.now() - started });
  save();

  const position = new Map(files.map((f, i) => [f.path, i + 1]));
  await Promise.all(laneOut(files, cpus.length).map(async (lane, i) => {
    const stop = competitors(cpus[i]);
    try {
      for (const file of lane) {
        const n = position.get(file.path);
        let entry;
        if (existsSync(vitestOf(file))) {
          let k = 0;
          const once = async (tier, timeoutMs) => {
            k += 1;
            const r = await runOnce({ file, cpu: cpus[i], tier, dir: logs, id: `${n}-${k}`, timeoutMs });
            console.log(`file ${n} of ${files.length}, run ${k}: ${r.state} in ${(r.ms / 1000).toFixed(1)} s`);
            return r;
          };
          entry = await runFile({ file, runs, deadline, once, clock: Date.now });
        } else {
          entry = { path: file.path, runs: [], notRun: REASON.noVitest };
        }
        results.files.push(entry);
        save();
      }
    } finally {
      stop();
    }
  }));
  results.finished = true;
  save();
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

/**
 * Untrusted text as one line of a summary table. Everything outside a small
 * safe set becomes a numeric character reference, so nothing in it can be
 * markup, a table cell or a mention. GitHub links a bare `http:` or `www.` as
 * it reads the source, so the colon and the dot of those are references too.
 */
export function cell(text, max = 300) {
  const line = String(text).replace(ANSI, '').replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  const chars = [...line];
  const cut = chars.length > max ? [...chars.slice(0, max), '…'] : chars;
  return cut.map((c) => (/[A-Za-z0-9 /,.()-]/.test(c) ? c : `&#${c.codePointAt(0)};`)).join('').replace(/www\./gi, (w) => `${w.slice(0, 3)}&#46;`);
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** What the results say, counted. The one line the log carries. */
export function tally(planned, results) {
  const files = results?.files ?? [];
  const failedRuns = (f) => f.runs.filter((r) => r.state === 'failed').length;
  const seen = new Set(files.map((f) => f.path));
  return {
    touched: planned.files.length + planned.skipped.length,
    ran: files.filter((f) => f.runs.length > 0),
    reported: files.filter((f) => failedRuns(f) > 0),
    notRun: [...planned.skipped, ...files.filter((f) => f.notRun).map((f) => ({ path: f.path, reason: f.notRun }))],
    cut: [
      ...files.filter((f) => f.cut).map((f) => ({ path: f.path, runs: f.runs.length })),
      ...planned.files.filter((f) => !seen.has(f.path)).map((f) => ({ path: f.path, runs: 0 })),
    ],
    failedRuns,
  };
}

/**
 * The job summary.
 *
 * @param {{ planned: any, results: any, outcomes: Record<string, string> }} input
 *   `outcomes` are the workflow steps' outcomes, by name
 */
export function renderSummary({ planned, results, outcomes }) {
  const lines = ['## Touched tests under load', ''];
  const broken = Object.entries(outcomes).filter(([, o]) => o !== 'success' && o !== 'skipped');
  if (!planned) {
    lines.push(`**The reporter did not work: it has no list of touched test files.** ${stepsText(broken)}This is not a result: nothing is known about the tests of this pull request.`);
    return `${lines.join('\n')}\n`;
  }
  const t = tally(planned, results);
  if (t.touched === 0 && broken.length === 0) {
    lines.push('This pull request adds or edits no test file.');
    return `${lines.join('\n')}\n`;
  }
  if (broken.length > 0 || (planned.files.length > 0 && !results?.finished)) {
    lines.push(`**The reporter did not finish.** ${stepsText(broken)}What is below is what it had by then; a file it did not reach is named.`, '');
  }
  if (t.ran.length > 0) {
    lines.push(
      t.reported.length > 0
        ? `**${t.reported.length} of ${t.ran.length} test file(s) this pull request adds or edits failed at least once** on a slowed processor. A file that fails some of its runs is flaky; one that fails all of them is broken, or too slow for a busy runner.`
        : `All ${t.ran.length} test file(s) that ran passed every run on a slowed processor.`,
      '',
      '| Test file | Failed runs | First error | Slowest test against its limit |',
      '| --- | --- | --- | --- |',
    );
    for (const f of [...t.ran].sort((a, b) => t.failedRuns(b) - t.failedRuns(a))) {
      const error = f.runs.find((r) => r.state === 'failed')?.error;
      const top = slowest(f.runs.map((r) => r.slowest).filter(Boolean));
      const skipped = Math.max(...f.runs.map((r) => r.skipped));
      const notes = skipped > 0 ? ` (${skipped} of its tests skipped themselves)` : '';
      lines.push(`| ${cell(f.path)}${notes} | ${t.failedRuns(f)} of ${f.runs.length} | ${
        error ? `${error.test ? `${cell(error.test, 120)}: ` : ''}${cell(error.message)}` : ''
      } | ${top ? `${seconds(top.ms)} of ${top.limit ? seconds(top.limit) : 'no limit'} (${cell(top.name, 120)})` : ''} |`);
    }
    lines.push('');
  }
  if (t.cut.length > 0) {
    const why = results?.finished
      ? `The runs of one pull request share ${results.budgetMinutes} minutes, and that limit cut these.`
      : 'The job ended before it reached them.';
    lines.push(`**Fewer than ${results?.runs ?? RUNS} runs: ${t.cut.length} file(s).** ${why}`, '');
    for (const c of t.cut) lines.push(`- ${cell(c.path)}: ${c.runs === 0 ? 'not run' : `${c.runs} run(s)`}`);
    lines.push('');
  }
  if (t.notRun.length > 0) {
    lines.push('**Not run:**', '');
    for (const s of t.notRun) lines.push(`- ${cell(s.path)}: ${s.reason}`);
    lines.push('');
  }
  lines.push('This job only reports. It never blocks a pull request.');
  if (results) {
    lines.push(`Each run shared one processor with ${COMPETITORS} busy loops; measured here, that made a busy loop ${results.slowdown.toFixed(1)} times slower. The runs took ${(results.wallMs / 60_000).toFixed(1)} minutes.`);
  }
  return `${lines.join('\n')}\n`;
}

const stepsText = (broken) => (broken.length > 0 ? `${broken.map(([s, o]) => `Step ${cell(s)}: ${cell(o)}.`).join(' ')} ` : '');

function report({ out, outcomes }) {
  const maybe = (name) => (existsSync(join(out, name)) ? readJson(join(out, name)) : null);
  const planned = maybe('plan.json');
  const results = maybe('results.json');
  const summary = renderSummary({ planned, results, outcomes });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else console.log(summary);
  // Counts only: this line is what a week of runs is added up from.
  const t = planned && tally(planned, results);
  console.log(`touched-tests-under-load ${JSON.stringify({
    outcomes,
    finished: results?.finished ?? null,
    ...(t && { touched: t.touched, ran: t.ran.length, reported: t.reported.length, notRun: t.notRun.length, cut: t.cut.length }),
    runMinutes: results ? Number((results.wallMs / 60_000).toFixed(2)) : 0,
    slowdown: results ? Number(results.slowdown.toFixed(2)) : null,
  })}`);
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value)}\n`);
}

export function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const opts = { mode, base: null, out: null, runs: RUNS, budgetMinutes: BUDGET_MINUTES, outcomes: {} };
  for (let i = 0; i < rest.length; i += 2) {
    const [flag, value] = [rest[i], rest[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--base') opts.base = value;
    else if (flag === '--out') opts.out = resolve(value);
    else if (flag === '--runs') opts.runs = Number(value);
    else if (flag === '--budget-minutes') opts.budgetMinutes = Number(value);
    else if (flag === '--outcome') opts.outcomes[value.split('=')[0]] = value.split('=')[1] || 'did not run';
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!['plan', 'build', 'run', 'report'].includes(mode)) throw new Error(`unknown mode ${mode}`);
  if (!opts.out) throw new Error('--out is required');
  if (mode === 'plan' && !opts.base) throw new Error('plan needs --base');
  if (!(opts.runs > 0) || !(opts.budgetMinutes > 0)) throw new Error('--runs and --budget-minutes must be positive numbers');
  return opts;
}

// ---------------------------------------------------------------------------
// Self-test: no vitest, no busy loop, no sleep.
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  '1. The list: which touched files run, and where': 12,
  '2. One run: what vitest reported, read as one result': 13,
  '3. Five runs: tiers, skips and the cost limit': 7,
  '4. The report: a flaky file is named and a steady one is not': 12,
  '5. The report: untrusted text stays text': 5,
  '6. The reporter: a vitest module as plain data': 4,
});
const SELF_TEST_BATTERY_FLOOR = 6;
let selfTestReachedVerdict = false;

async function selfTest() {
  const failures = [];
  const seen = new Map();
  let battery = '(no battery open)';
  const open = (name) => { battery = name; };
  const check = (label, ok) => {
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    if (!ok) failures.push(`${battery} -- ${label}`);
  };
  const same = (label, actual, expected) => {
    const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
    check(a === e ? label : `${label}: got ${a}, expected ${e}`, a === e);
  };

  open('1. The list: which touched files run, and where');
  const packages = [
    { name: '@objectstack/core', dir: 'packages/core', manifest: {} },
    { name: '@objectstack/spec', dir: 'packages/spec', manifest: {} },
    { name: 'ui-root', dir: 'ui', manifest: { devDependencies: { '@objectstack/spec': 'workspace:*', '@objectstack/gone': '1' } } },
    { name: '@object-ui/app-shell', dir: 'ui/packages/app-shell', manifest: {} },
  ];
  const planned = planFiles(
    [
      'packages/core/src/a.test.ts',
      'packages/core/src/a.ts',
      'packages/core/src/browser.spec.ts',
      'ui/packages/app-shell/src/B.test.tsx',
      'ui/e2e/live/c.spec.ts',
      'tools/d.test.mjs',
      'packages/core/README.md',
    ],
    packages,
    (p) => (p.endsWith('browser.spec.ts') ? "import { test } from '@playwright/test';" : ''),
  );
  same('a package file runs from its package', planned.files[0], { path: 'packages/core/src/a.test.ts', cwd: 'packages/core', rel: 'src/a.test.ts', pkg: '@objectstack/core' });
  same('a ui file runs from ui/', planned.files[1], { path: 'ui/packages/app-shell/src/B.test.tsx', cwd: 'ui', rel: 'packages/app-shell/src/B.test.tsx', pkg: '@object-ui/app-shell' });
  same('only test files are listed', planned.files.length + planned.skipped.length, 5);
  same('the rest are named with a reason', planned.skipped.map((s) => s.reason), [REASON.browser, REASON.browser, REASON.unowned]);
  same('a package builds itself, ui builds what it depends on here', buildTargets(planned.files, packages), ['@objectstack/core', '@objectstack/spec']);
  same('a package file alone builds nothing of ui', buildTargets([planned.files[0]], packages), ['@objectstack/core']);
  const showcase = [{ name: '@objectstack/example-showcase', dir: 'examples/app-showcase', manifest: {} }];
  const tier = planFiles(['examples/app-showcase/test/smoke.live.test.ts', 'examples/app-showcase/test/plain.test.ts'], showcase, () => '');
  same('a showcase tier file starts a browser and is named, its other tests run', [tier.skipped, tier.files.map((x) => x.rel)], [
    [{ path: 'examples/app-showcase/test/smoke.live.test.ts', reason: REASON.browser }],
    ['test/plain.test.ts'],
  ]);
  // The shape of ui/scripts/__tests__/check-skill-examples.test.ts.
  const mention = "import { it } from 'vitest';\n      [refusal('x.md', 7, ['@playwright/test', 'vitest'])],\n";
  same('a file that only names Playwright runs', planFiles(['ui/scripts/a.test.ts'], packages, () => mention).files.length, 1);
  same('an import over several lines is an import', planFiles(['ui/scripts/a.test.ts'], packages, () => "import {\n  expect,\n  test,\n} from '@playwright/test';").skipped.length, 1);
  const declares = (pkg, cwd, text) => needsDeclarations([{ path: 'x', pkg, cwd }], () => text);
  same('declarations are built only for a test that reads them', [
    declares('@objectstack/core', 'packages/core', "import ts from 'typescript'"),
    declares('@objectstack/cli', 'packages/cli', ''),
    declares('@objectstack/dogfood', 'packages/qa/dogfood', ''),
    declares('@object-ui/types', UI, "import ts from 'typescript'"),
    declares('@object-ui/types', UI, "import { it } from 'vitest'"),
  ], [false, true, true, true, false]);
  const f = (pkg, path) => ({ pkg, path });
  same('one package keeps to one lane', laneOut([f('x', 1), f('y', 2), f('x', 3), f('z', 4)], 2).map((l) => l.map((e) => e.path)), [[1, 3], [2, 4]]);
  same('a processor list is read', parseCpuList('0-2,5\n'), [0, 1, 2, 5]);

  open('2. One run: what vitest reported, read as one result');
  const target = '/r/a.test.ts';
  const test = (name, state, ms, limit = 5000) => ({ name, state, ms, limit });
  const mod = (over = {}) => ({ file: target, state: 'passed', errors: [], tests: [test('ok', 'passed', 10)], ...over });
  const read = (over) => readRun({ target, code: 0, report: { modules: [mod()], unhandled: [] }, log: '', ms: 7, timedOut: false, ...over });
  same('a pass', read({}), { ms: 7, tests: 1, skipped: 0, state: 'passed', slowest: test('ok', 'passed', 10) });
  const bad = read({ code: 1, report: { modules: [mod({ state: 'failed', errors: [{ test: 'late', message: 'timed out' }, { test: 'x', message: 'second' }] })], unhandled: [] } });
  same('a failure carries the first error', [bad.state, bad.error], ['failed', { test: 'late', message: 'timed out' }]);
  same('an error outside every test fails a run whose tests passed', read({ code: 1, report: { modules: [mod()], unhandled: ['boom'] } }).error.message, 'outside a test: boom');
  same('a red exit nothing explains fails the run', read({ code: 1 }).state, 'failed');
  const sibling = { modules: [mod(), mod({ file: '/r/a.test.tsx', state: 'failed', errors: [{ test: 's', message: 'not ours' }] })], unhandled: [] };
  same('a sibling the filter also matched is not ours', read({ code: 1, report: sibling }).state, 'passed');
  const crash = read({ code: 1, report: null, log: '\u001b[31mTypeError: bad config\u001b[0m\nat x\n' });
  same('no report at all fails with what the log says', [crash.state, crash.error.message], ['failed', 'vitest exited 1 without a result: TypeError: bad config']);
  same('a hang fails', read({ timedOut: true, code: null, report: null }).error.message, 'the run did not finish within 5 minutes');
  same('no file selected is not a failure', read({ code: 1, report: null, log: 'No test files found, exiting with code 1' }).state, 'unselected');
  same('nor is a green run without the file', read({ report: { modules: [], unhandled: [] } }).state, 'unselected');
  same('a file with no test in it is not a pass', read({ report: { modules: [mod({ state: 'skipped', tests: [] })], unhandled: [] } }).state, 'self-skipped');
  same('every test skipped', read({ report: { modules: [mod({ tests: [test('pg', 'skipped', 0)] })], unhandled: [] } }).state, 'self-skipped');
  same('the slowest test is the one closest to its own limit', slowest([test('long', 'passed', 9000, 60_000), test('near', 'passed', 4000)]).name, 'near');
  same('without limits it is the longest', slowest([test('s', 'passed', 1, null), test('l', 'passed', 2, null)]).name, 'l');

  open('3. Five runs: tiers, skips and the cost limit');
  const drive = async (script, { deadline = 1000 } = {}) => {
    let now = 0;
    const tiers = [];
    const once = async (tier, timeoutMs) => {
      const r = script[tiers.length];
      tiers.push(tier);
      now += Math.min(r.ms, timeoutMs);
      return r;
    };
    const entry = await runFile({ file: { path: 'p' }, runs: RUNS, deadline, once, clock: () => now });
    return { ...entry, n: entry.runs.length, tiers };
  };
  const pass = { state: 'passed', ms: 100 };
  const red = { state: 'failed', ms: 100 };
  const five = await drive([pass, red, pass, pass, pass]);
  same('a failure does not stop the five', [five.n, five.cut, five.tiers], [5, undefined, Array(5).fill('queue')]);
  const none = { state: 'unselected', ms: 10 };
  same('a nightly-tier file runs in its tier', (await drive([none, pass, pass, pass, pass, pass])).tiers, ['queue', ...Array(5).fill('nightly')]);
  const nowhere = await drive([none, none]);
  same('a file no tier selects is named', [nowhere.n, nowhere.notRun], [0, REASON.unselected]);
  const service = await drive([{ state: 'self-skipped', ms: 10 }]);
  same('a file whose tests all skip runs once', [service.tiers.length, service.notRun], [1, REASON.selfSkipped]);
  const short = await drive([pass, pass, pass], { deadline: 250 });
  same('no run starts that the time left cannot hold', [short.n, short.cut], [2, true]);
  const stopped = await drive([{ state: 'failed', ms: 9000 }], { deadline: 50 });
  same('a run the job limit stops is no result', [stopped.n, stopped.cut], [0, true]);
  const late = await drive([], { deadline: 0 });
  same('a file reached too late is cut, not dropped', [late.n, late.cut], [0, true]);

  open('4. The report: a flaky file is named and a steady one is not');
  const ran = (path, failed, over = {}) => ({
    path,
    runs: Array.from({ length: RUNS }, (_, i) => ({
      state: i < failed ? 'failed' : 'passed', ms: 1000, tests: 2, skipped: 0,
      slowest: test('slow one', 'passed', 4100 + i),
      ...(i < failed && { error: { test: 'opens', message: 'Test timed out in 5000ms.' } }),
    })),
    ...over,
  });
  const list = (...paths) => ({ files: paths.map((path) => ({ path })), skipped: [] });
  const results = (files, over = {}) => ({ runs: RUNS, budgetMinutes: 12, slowdown: 3.04, finished: true, wallMs: 90_000, files, ...over });
  const fine = { plan: 'success', run: 'success' };
  const both = renderSummary({ planned: list('steady.test.ts', 'flaky.test.ts'), results: results([ran('steady.test.ts', 0), ran('flaky.test.ts', 2)]), outcomes: fine });
  check('the headline counts one of two', both.includes('**1 of 2 test file(s) this pull request adds or edits failed at least once**'));
  check('the flaky row has its count, first error and slowest time against the limit', both.includes('| flaky.test.ts | 2 of 5 | opens: Test timed out in 5000ms. | 4.1 s of 5.0 s (slow one) |'));
  check('the steady row reports no failure', both.includes('| steady.test.ts | 0 of 5 |  | 4.1 s'));
  check('the flaky row comes first', both.indexOf('| flaky') < both.indexOf('| steady'));
  check('the measured slowdown is printed', both.includes('3.0 times slower'));
  const steady = renderSummary({ planned: list('steady.test.ts'), results: results([ran('steady.test.ts', 0)]), outcomes: fine });
  check('a steady file alone is reported clean', steady.includes('All 1 test file(s) that ran passed every run') && !steady.includes('failed at least once'));
  const partial = [{ ...ran('a.test.ts', 0), runs: ran('a.test.ts', 0).runs.slice(0, 2), cut: true }];
  const cut = renderSummary({ planned: list('a.test.ts', 'b.test.ts'), results: results([...partial, { path: 'b.test.ts', runs: [], cut: true }]), outcomes: fine });
  check('the cost limit names every file it cut', cut.includes('share 12 minutes, and that limit cut these') && cut.includes('- a.test.ts: 2 run(s)') && cut.includes('- b.test.ts: not run'));
  const died = renderSummary({ planned: list('a.test.ts', 'b.test.ts'), results: results(partial, { finished: false }), outcomes: { run: 'failure' } });
  check('a run step that died says so, and names the file it never reached', died.includes('**The reporter did not finish.** Step run: failure.') && died.includes('- b.test.ts: not run') && !died.includes('that limit cut'));
  const dead = renderSummary({ planned: null, results: null, outcomes: { plan: 'failure' } });
  check('no list is a failure of the reporter, never an empty result', dead.includes('**The reporter did not work') && !dead.includes('no test file'));
  const unbuilt = renderSummary({ planned: list('a.test.ts'), results: null, outcomes: { build: 'failure', run: 'skipped' } });
  check('a failed build is named and the file is not dropped', unbuilt.includes('Step build: failure.') && unbuilt.includes('- a.test.ts: not run'));
  check('no test file is its own answer', renderSummary({ planned: list(), results: null, outcomes: fine }).includes('adds or edits no test file'));
  const notRun = renderSummary({ planned: { files: [], skipped: [{ path: 'e2e/x.spec.ts', reason: REASON.browser }] }, results: null, outcomes: fine });
  check('a file not run is named with its reason', notRun.includes(`- e2e/x.spec.ts: ${REASON.browser}`));

  open('5. The report: untrusted text stays text');
  const hostile = cell('</td>|<script>*x*`y`[l](http://h)@me __t__\n::error::n');
  check('no markup, table, link, mention or command character survives', !/[<>|*`[\]@_:]/.test(hostile));
  same('a bare address is not a link', cell('www.example.com/x http://example.com'), 'www&#46;example.com/x http&#58;//example.com');
  check('one line', !hostile.includes('\n'));
  same('control characters and colours are dropped', cell('\u001b[31mred\u001b[0m\u0007 x'), 'red x');
  same('long text is cut', cell('a'.repeat(400), 5), 'aaaaa&#8230;');

  open('6. The reporter: a vitest module as plain data');
  const fake = {
    moduleId: target,
    project: { config: { testTimeout: 5000 } },
    state: () => 'failed',
    errors: () => [],
    children: {
      allSuites: () => [{ fullName: 's', errors: () => [{ name: 'Error', message: 'beforeAll broke' }] }],
      allTests: () => [
        { fullName: 's > own limit', task: { timeout: 20_000 }, result: () => ({ state: 'failed', errors: [{ name: 'AssertionError', message: 'expected 1' }] }), diagnostic: () => ({ duration: 12.6 }) },
        { fullName: 's > default limit', result: () => ({ state: 'skipped' }), diagnostic: () => undefined },
      ],
    },
  };
  const record = moduleRecord(fake);
  same('time and own limit', record.tests[0], { name: 's > own limit', state: 'failed', ms: 13, limit: 20_000 });
  same('the config limit when the test has none', record.tests[1], { name: 's > default limit', state: 'skipped', ms: 0, limit: 5000 });
  same('a broken hook is an error too', record.errors, [{ test: 's', message: 'beforeAll broke' }, { test: 's > own limit', message: 'AssertionError: expected 1' }]);
  const dir = mkdtempSync(join(tmpdir(), 'touched-tests-'));
  const before = process.env[OUT_ENV];
  try {
    process.env[OUT_ENV] = join(dir, 'r.json');
    new TouchedTestsReporter().onTestRunEnd([fake], [new TypeError('late')]);
    same('what it writes is what a run reads', readRun({ target, code: 1, report: readJson(join(dir, 'r.json')), log: '', ms: 1, timedOut: false }).error.message, 'beforeAll broke');
  } finally {
    if (before === undefined) delete process.env[OUT_ENV];
    else process.env[OUT_ENV] = before;
    rmSync(dir, { recursive: true, force: true });
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`floor: ${declared.length} batteries declared, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of seen.keys()) if (!declared.includes(name)) failures.push(`floor: battery "${name}" is not declared`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) failures.push(`floor: battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}`);
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(`  x ${failure}`);
    console.error(`touched-tests-under-load self-test: ${failures.length} failure(s)`);
    return 1;
  }
  console.log(`touched-tests-under-load self-test: ${[...seen.values()].reduce((n, c) => n + c, 0)} cases in ${declared.length} batteries passed`);
  selfTestReachedVerdict = true;
  return 0;
}

async function main(argv) {
  if (argv[0] === '--self-test') {
    const code = await selfTest();
    if (code === 0 && !selfTestReachedVerdict) {
      console.error('touched-tests-under-load: the self-test never reached its verdict -- refusing to report a pass.');
      return 1;
    }
    return code;
  }
  const opts = parseArgs(argv);
  await { plan, build, run, report }[opts.mode](opts);
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(`touched-tests-under-load: ${error?.stack ?? error}`);
      process.exitCode = 1;
    },
  );
}
