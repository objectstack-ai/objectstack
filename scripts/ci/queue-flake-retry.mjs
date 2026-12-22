#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// queue-flake-retry -- one more run, in the merge queue only, for the test file that just failed (#43323).
//
//   node scripts/ci/queue-flake-retry.mjs judge --runner vitest|playwright --event EVENT --job NAME \
//        --first-exit N --report FIRST.json --record OUT.json -- COMMAND...
//   node scripts/ci/queue-flake-retry.mjs --self-test
//
// ## Why
//
// A test that fails now and then throws out a pull request it has nothing to do with, and every group behind it is
// built again. In the 7 days to 2026-12-22 the queue had 143 red groups; in 53 of them every red job was ONE test
// file failing on timing (the pull request's table has the reading and its command). So the queue runs that file once
// more, alone, in the same job. ⛔ Not a second chance for a change: a real defect fails twice and is red as before.
//
// ## Who calls what
//
//   ci.yml, `Test UI (k/16)` and `Live E2E UI`   run their tests, keep the exit code, and exit with `judge`'s.
//   ci.yml, `Test UI`                             runs this file's --self-test before it counts credentials.
//   merge-queue-triage.yml, `retried-pass`        hands the records to `fileRetriedPasses`, which files the card.
//
// The steps hold no rule of their own. Everything that decides is `decide`, `judgeRetry` and `anchorFor` below.
//
// ## When there is a retry: ALL of these, else the first exit code stands
//
//   * the event is `merge_group`. On a pull request, a push and a schedule a flake must stay visible;
//   * the first run exited exactly 1. A signal (137, 143), a stall (75) or a usage error is not a failed test;
//   * the runner wrote a report of a COMPLETE run: no error outside a test (a worker that died, an unhandled
//     rejection), no interruption, no file that never ran. Such a red cannot be pinned on a file, and re-running a
//     file would drop it;
//   * 1 to MAX_FILES files failed. More is a real red, and the queue must hear it fast.
//
// ## When the retry is a pass: ALL of these, else red with the FIRST exit code
//
//   * the command exits 0 within RETRY_SECONDS (it is killed at that wall, so a red is never more than that late);
//   * its report is a complete run in which no test failed;
//   * every case that failed the first time is there again and PASSED. Skipped, missing or renamed is not a pass;
//   * the record was written. A pass nobody can read is a silent green, which is the one thing this must not be.
//
// ## Where a retried pass can be read
//
//   the job       a `::warning::` annotation per file, a table in the job summary, and the record as an artifact
//                 `queue-retry-record-…`. The upload step has no `continue-on-error`: a lost record reds the job;
//   the tracker   the file's queue-flake anchor issue, filed at the FIRST sighting (labels `finding` and
//                 `queue-flake-anchor`), and one comment per sighting with the case and the reason line. The comment
//                 carries merge-queue-triage's own sighting marker, so a later ejection counts it when that job can
//                 read the file's name from the log. It reads vitest's FAIL lines; Playwright prints none, so after a
//                 second failure `judge` prints one per file (`failLines`), with the record's own key. The sighting
//                 is a hit of its own, never the root of a later victim's speculative stack.
//
// ## What the turbo cache holds
//
// Nothing of this. Both jobs start vitest and playwright directly; turbo only builds in them, and neither job saves a
// turbo cache. ⛔ A job whose tests run as turbo tasks (Test Core, Dogfood) must answer that question before it calls
// this file: a green re-run of a turbo task IS stored, and `main` would replay it.
//
// ## Trust
//
// `judge` runs in a job that runs the pull request's code, with `contents: read` and nothing more. The record it
// uploads is therefore DATA: `fileRetriedPasses` runs from the default branch, takes the run and the pull request from
// the event and never from the record, and checks every key against a path grammar. It reads at most MAX_RECORDS
// records and says so in what it writes when a run holds more. Outside text is written as plain text (`plain`).
//
// The default export is a vitest reporter. vitest's own `json` report does not carry the errors that belong to no
// test, and without those a retry could hide one. It writes only when OS_TEST_RETRY_REPORT names a file.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';

/** The one event that retries. */
export const RETRY_EVENT = 'merge_group';
/** More failed files than this in one job is a real red. All 124 red test jobs of the measured week had exactly one. */
export const MAX_FILES = 2;
/** The retry's whole wall. The card's bound: a red group is reported at most about 3 minutes later. */
export const RETRY_SECONDS = 180;
export const RECORD_SCHEMA = 'objectstack.queue-retry.v1';
/** merge-queue-triage.yml limb 2's own identity for a flake anchor. The self-test reads them back out of that file. */
export const ANCHOR_IDENTITY_LABEL = 'queue-flake-anchor';
export const ANCHOR_LABEL = 'finding';
export const anchorTitle = (key) => `Queue-flake anchor: ${key}`;
export const anchorMarker = (key) => `<!-- queue-signature-anchor:${key} -->`;
export const sightingMarker = (key, pr, run) => `<!-- queue-signature:${key}|pr=${pr}|run=${run}|retried -->`;

const MAX_CASES = 20;
const MAX_LINE = 300;
const MAX_RECORD_BYTES = 256 * 1024;
/** One record per job that retries: the 16 `Test UI` shards and `Live E2E UI`, so 34 test files at MAX_FILES each. */
export const MAX_RECORDS = 17;
const KEY = /^(?!.*\.\.)[\w@+-][\w.@+/-]{0,250}\.(?:test|spec)\.[cm]?[jt]sx?$/;

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]+', 'g');
/** One printable line, capped. */
const oneLine = (text) => String(text ?? '').replace(ANSI, '').replace(CONTROL, ' ').trim().slice(0, MAX_LINE);
/** The line that says WHY: the first non-empty line of an error's message, with the error's name in front of it. */
const reasonOf = (error) => {
  const first = String(error?.message ?? '').replace(ANSI, '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  const name = String(error?.name ?? '');
  return oneLine(name && !first.startsWith(name) ? `${name}: ${first}` : first) || '(the runner gave no message)';
};
const posix = (p) => p.split(sep).join('/');

// ── The first-party report: { complete, why, files: [{ file, ok, error, tests: [{ name, state, reason }] }] } ──────

/** A vitest reporter (vitest 4's `onInit` and `onTestRunEnd`). Paths are relative to the vitest root, as vitest prints them. */
export default class QueueRetryReporter {
  root = process.cwd();
  onInit(vitest) {
    this.root = vitest.config.root;
  }
  onTestRunEnd(modules, unhandled = [], reason = '') {
    const out = process.env.OS_TEST_RETRY_REPORT;
    if (!out) return;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(vitestReport(this.root, modules, unhandled, reason)));
  }
}

export function vitestReport(base, modules, unhandled, reason) {
  const files = [...modules].map((m) => {
    const tests = [...m.children.allTests()].map((t) => {
      const r = t.result();
      return { name: t.fullName, state: r.state, reason: r.state === 'failed' ? reasonOf(r.errors?.[0]) : null };
    });
    // A suite's own hook can fail (`beforeAll`) while its tests read skipped, so the module's state is asked too.
    const errors = [...(m.errors?.() ?? []), ...[...(m.children.allSuites?.() ?? [])].flatMap((s) => s.errors?.() ?? [])];
    return { file: posix(relative(base, m.moduleId)), state: m.state(), error: errors.length > 0 ? reasonOf(errors[0]) : null, tests };
  });
  const open = files.filter((f) => !['passed', 'failed', 'skipped'].includes(f.state) || f.tests.some((t) => t.state === 'pending'));
  const why = unhandled.length > 0 ? `an error outside any test: ${reasonOf(unhandled[0])}`
    : !['passed', 'failed'].includes(reason) ? `the run ended \`${oneLine(reason)}\``
      : open.length > 0 ? `${open.length} file(s) never finished, ${open[0].file} first` : null;
  return { complete: why === null, why, files: files.map(({ state, ...f }) => ({ ...f, ok: state !== 'failed' && f.tests.every((t) => t.state !== 'failed') })) };
}

/** Playwright's own `json` report, brought to the same shape. Paths are relative to its config file's directory. */
export function playwrightReport(json) {
  const root = String(json?.config?.rootDir ?? '');
  const base = dirname(String(json?.config?.configFile ?? ''));
  if (!isAbsolute(root) || !isAbsolute(base) || !Array.isArray(json?.suites)) throw new Error('not a Playwright json report');
  const byFile = new Map();
  const walk = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      const file = posix(relative(base, resolve(root, spec.file ?? suite.file)));
      if (!byFile.has(file)) byFile.set(file, []);
      for (const t of spec.tests ?? []) {
        const last = (t.results ?? []).at(-1);
        const declared = (t.annotations ?? []).some((a) => a.type === 'skip' || a.type === 'fixme');
        const state = t.status === 'expected' ? 'passed'
          : t.status === 'skipped' ? (declared ? 'skipped' : 'did-not-run')
            : last?.status === 'interrupted' ? 'interrupted' : 'failed';
        const name = [...titles, spec.title].join(' > ');
        byFile.get(file).push({ name, state, reason: state === 'failed' ? `${reasonOf(last?.error ?? last?.errors?.[0])} (${file}:${last?.error?.location?.line ?? spec.line})` : null });
      }
    }
    for (const s of suite.suites ?? []) walk(s, [...titles, s.title]);
  };
  for (const s of json.suites) walk(s, []);
  const files = [...byFile].map(([file, tests]) => ({ file, error: null, tests, ok: tests.every((t) => t.state !== 'failed') }));
  // A serial group stops at its first failure, so a test may be unrun in a file that FAILED: the retry runs it all.
  // Unrun in any other file means the run was cut short.
  const cut = files.find((f) => f.tests.some((t) => t.state === 'interrupted') || (f.ok && f.tests.some((t) => t.state === 'did-not-run')));
  const why = (json.errors ?? []).length > 0 ? `an error outside any test: ${reasonOf(json.errors[0])}`
    : cut ? `the run was cut short: ${cut.file} holds a test that never ran` : null;
  return { complete: why === null, why, files };
}

export function readReport(runner, path) {
  const json = JSON.parse(readFileSync(path, 'utf8'));
  const report = runner === 'playwright' ? playwrightReport(json) : json;
  if (typeof report?.complete !== 'boolean' || !Array.isArray(report.files) || report.files.length === 0) throw new Error('the report names no test file');
  return report;
}

// ── The two decisions ───────────────────────────────────────────────────────────────────────────────────────────

/** Retry, or not and why. `report` is null when it could not be read. */
export function decide({ event, firstExit, report, reportProblem = null }) {
  const no = (why) => ({ retry: false, why, files: [] });
  if (firstExit === 0) return no('the first run passed');
  if (event !== RETRY_EVENT) return no(`event \`${event}\` never retries: a flake stays visible there`);
  if (firstExit !== 1) return no(`exit ${firstExit} is a killed or broken run, not a failed test`);
  if (!report) return no(`the first run left no readable report (${reportProblem ?? 'absent'})`);
  if (!report.complete) return no(report.why);
  const failed = report.files.filter((f) => !f.ok);
  if (failed.length === 0) return no('no test file failed, so the red is something else');
  if (failed.length > MAX_FILES) return no(`${failed.length} test files failed; more than ${MAX_FILES} is read as a real red`);
  const odd = failed.find((f) => !KEY.test(f.file));
  if (odd) return no(`the failed file's path is not one this step hands to a command: ${oneLine(odd.file)}`);
  return { retry: true, why: null, files: failed };
}

/** Did the second run clear every failure of the first? `null` is a pass; a string is why it is not. */
export function judgeRetry({ first, exit, timedOut, report, reportProblem = null }) {
  if (timedOut) return `the retry was still running after ${RETRY_SECONDS} s and was stopped`;
  if (exit !== 0) return `it failed again (exit ${exit})`;
  if (!report) return `the retry left no readable report (${reportProblem ?? 'absent'})`;
  if (!report.complete) return `the retry was not a complete run: ${report.why}`;
  for (const f of first) {
    const again = report.files.filter((g) => g.file === f.file);
    if (again.length === 0) return `the retry did not run ${f.file}`;
    const tests = again.flatMap((g) => g.tests);
    if (again.some((g) => !g.ok) || !tests.some((t) => t.state === 'passed')) return `${f.file} did not pass`;
    for (const t of f.tests.filter((x) => x.state === 'failed' || x.state === 'did-not-run')) {
      const same = tests.filter((x) => x.name === t.name);
      if (same.length === 0 || same.some((x) => x.state !== 'passed')) return `the case that failed did not pass: ${oneLine(t.name)}`;
    }
  }
  return null;
}

// ── `judge`: the step's verdict ─────────────────────────────────────────────────────────────────────────────────

/** Run a command to its end or to the wall, whichever is first; the wall takes the whole process group. */
function run(argv, { env, seconds }) {
  return new Promise((done) => {
    const child = spawn(argv[0], argv.slice(1), { stdio: 'inherit', env, detached: true });
    let timedOut = false;
    const kill = (signal) => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } };
    let hard;
    const wall = setTimeout(() => { timedOut = true; kill('SIGTERM'); hard = setTimeout(() => kill('SIGKILL'), 5000); }, seconds * 1000);
    const end = (exit) => { clearTimeout(wall); clearTimeout(hard); done({ exit, timedOut }); };
    child.on('error', () => end(127));
    child.on('exit', (code) => end(code ?? 128));
  });
}

const tryReport = (runner, path) => {
  try { return { report: readReport(runner, path), problem: null }; } catch (error) { return { report: null, problem: oneLine(error?.message) }; }
};
/** GitHub's own escapes for a workflow command's message and for its properties. */
const commandText = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
/** Outside text as plain text: one line, one code span. */
export const plain = (s) => `\`${oneLine(s).replace(/</g, '\u2039').replace(/>/g, '\u203a').replace(/`/g, "'").replace(/\|/g, '\u00a6') || '(none)'}\``;
/**
 * The two lines merge-queue-triage reads a failed file from: vitest's `FAIL file > case` and the reason under it. Every
 * reason opens with a word that job knows, so a `TimeoutError` is not read as a failure without a reason.
 */
export const failLines = (files) => files.flatMap((f) => {
  const failed = f.tests.find((t) => t.state === 'failed') ?? { name: '(the file itself)', reason: f.error };
  const reason = oneLine(failed.reason ?? f.error);
  return [` FAIL  ${f.file} > ${oneLine(failed.name)}`, /^(?:AssertionError|Error): /.test(reason) ? reason : `Error: ${reason}`];
});

export async function judge({ runner, event, job, firstExit, reportPath, recordPath, command, env = process.env, seconds = RETRY_SECONDS, say = console.log }) {
  const first = firstExit === 1 ? tryReport(runner, reportPath) : { report: null, problem: null };
  const plan = decide({ event, firstExit, report: first.report, reportProblem: first.problem });
  if (!plan.retry) {
    if (firstExit !== 0) say(`queue-flake-retry: no retry, exit ${firstExit} stands -- ${plan.why}.`);
    return firstExit;
  }
  const names = plan.files.map((f) => f.file);
  say(`\nqueue-flake-retry: ${names.length} test file(s) failed. Running them once more, alone, for at most ${seconds} s:\n${names.map((n) => `  ${n}`).join('\n')}\n`);
  const again = `${reportPath}.retry.json`;
  rmSync(again, { force: true });
  const started = Date.now();
  const { exit, timedOut } = await run([...command, ...names], { seconds, env: { ...env, OS_TEST_RETRY_REPORT: again, PLAYWRIGHT_JSON_OUTPUT_FILE: again } });
  const second = tryReport(runner, again);
  const why = judgeRetry({ first: plan.files, exit, timedOut, report: second.report, reportProblem: second.problem });
  if (why !== null) {
    say(`::error title=Failed twice in the merge queue::${commandText(`${job}: ${why}. The first run's exit ${firstExit} stands.`)}`);
    say(`The first failure of each file:\n${failLines(plan.files).join('\n')}`);
    return firstExit;
  }
  const record = {
    schema: RECORD_SCHEMA, job, seconds: Math.round((Date.now() - started) / 1000),
    files: plan.files.map((f) => {
      const failed = f.tests.filter((t) => t.state === 'failed');
      return { file: f.file, failed: failed.length, cases: (failed.length > 0 ? failed : [{ name: '(the file itself)', reason: f.error }]).slice(0, MAX_CASES).map((t) => ({ name: oneLine(t.name), reason: oneLine(t.reason ?? f.error) })) };
    }),
  };
  try {
    mkdirSync(dirname(recordPath), { recursive: true });
    writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'retried=true\n');
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryOf(record));
  } catch (error) {
    say(`::error title=Passed on retry, not recorded::${commandText(`${job}: the retry passed but its record could not be written (${oneLine(error?.message)}), so this stays red.`)}`);
    return firstExit;
  }
  for (const f of record.files) {
    say(`::warning title=Passed on retry in the merge queue::${commandText(`${f.file}: ${f.cases[0].name} -- first failure: ${f.cases[0].reason}`)}`);
  }
  say(`queue-flake-retry: PASSED ON RETRY in ${record.seconds} s. This job goes on, and the pass is recorded in ${recordPath}.`);
  return 0;
}

const rowsOf = (files) => files.flatMap((f) => f.cases.map((c) => `| \`${f.file}\` | ${plain(c.name)} | ${plain(c.reason)} |`));
const summaryOf = (record) => [
  '### ⚠️ Passed on retry', '',
  `${plain(record.job)}: these test files failed, and passed when the merge queue ran them once more. A flaky test, or a defect that shows only sometimes.`,
  '', '| File | Case | First failure |', '|---|---|---|', ...rowsOf(record.files), '', '',
].join('\n');

// ── `fileRetriedPasses`: the card, from the default branch ──────────────────────────────────────────────────────

/** The first MAX_RECORDS records under `dir`, checked as data. One that does not parse, or is not read, is a problem, never a skip. */
export function readRecords(dir) {
  const records = [];
  const problems = [];
  const all = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter((p) => p.endsWith('.json')).sort() : [];
  const paths = all.slice(0, MAX_RECORDS);
  const cut = all.length > paths.length ? `Only ${paths.length} of this run's ${all.length} records were read.` : null;
  if (cut) problems.push(cut);
  for (const p of paths) {
    try {
      if (statSync(join(dir, p)).size > MAX_RECORD_BYTES) throw new Error('larger than a record can be');
      const r = JSON.parse(readFileSync(join(dir, p), 'utf8'));
      if (r?.schema !== RECORD_SCHEMA || !Array.isArray(r.files) || r.files.length < 1 || r.files.length > MAX_FILES) throw new Error('not a retry record');
      const files = r.files.map((f) => {
        if (!KEY.test(String(f?.file)) || !Array.isArray(f.cases) || f.cases.length < 1) throw new Error('a file entry is not in the record grammar');
        return { file: String(f.file), cases: f.cases.slice(0, MAX_CASES).map((c) => ({ name: oneLine(c?.name), reason: oneLine(c?.reason) })) };
      });
      records.push({ job: oneLine(r.job), files });
    } catch (error) {
      problems.push(`${oneLine(p)}: ${oneLine(error?.message)}`);
    }
  }
  return { records, problems, cut };
}

/**
 * Which issue a sighting goes to, in merge-queue-triage limb 2's own order: the oldest OPEN anchor; else, when the
 * newest closed one was closed as a duplicate, that one (a new anchor would only be closed as a duplicate again); else
 * a new anchor, naming the closed one it regressed from. `issues` is every issue with the identity label and every open
 * one with `finding`, both read to the end.
 */
export function anchorFor(key, issues) {
  const mine = issues.filter((i) => !i.pull_request && (String(i.body ?? '').includes(anchorMarker(key)) || i.title === anchorTitle(key)));
  const open = mine.filter((i) => i.state !== 'closed').sort((a, b) => a.number - b.number);
  if (open.length > 0) return { number: open[0].number, regressedFrom: null, closed: false };
  const closed = mine.filter((i) => i.state === 'closed').sort((a, b) => b.number - a.number);
  if (closed[0]?.state_reason === 'duplicate') return { number: closed[0].number, regressedFrom: null, closed: true };
  return { number: null, regressedFrom: closed[0]?.number ?? null, closed: false };
}

const anchorBody = ({ key, regressedFrom }) => [
  `\`${key}\` failed in a merge-queue build and passed when the queue ran the file once more (#43323), so the pull`,
  'request was not ejected. This issue is where that file is repaired. Every sighting is a comment below, with the case',
  "and the first failure's reason line.", '',
  ...(regressedFrom ? [`⚠️ The earlier anchor for this file, #${regressedFrom}, is closed and not as a duplicate, so this is a regression.`, ''] : []),
  '**A pass on retry does not lower the grade.** Grade it as if the pull request had been ejected: without the retry it',
  'would have been. A timing failure is a flaky test. An assertion about product behaviour that passes the second time may',
  'be a real defect that shows only sometimes, so read the reason line before you call it a flake.', '',
  'If a card for this file is already open, close this one as its duplicate. If the same file later ejects pull requests,',
  'merge-queue-triage rewrites this body with its table of victims; the comments stay.', '',
  '---', '_Filed by the merge-queue-triage workflow, job `retried-pass` (#43323)._', '',
  anchorMarker(key),
].join('\n');

const sightingBody = ({ key, pr, run, entries, cut }) => [
  `Passed on retry in queue build [${run.id}](${run.html_url}) of #${pr}. The pull request was not ejected by this file.`, '',
  '| Job | Case | First failure |', '|---|---|---|',
  ...entries.flatMap((e) => e.cases.map((c) => `| ${plain(e.job)} | ${plain(c.name)} | ${plain(c.reason)} |`)), '',
  ...(cut ? [`⚠️ ${cut}`, ''] : []),
  sightingMarker(key, pr, run.id),
].join('\n');

/** The body of merge-queue-triage.yml's `retried-pass` step: octokit, context and core as actions/github-script gives them. */
export async function fileRetriedPasses({ github, context, core, dir }) {
  const { owner, repo } = context.repo;
  const run = context.payload.workflow_run;
  const pr = Number(/^gh-readonly-queue\/.+\/pr-(\d+)-[0-9a-f]{40}$/.exec(run.head_branch ?? '')?.[1]);
  const { records, problems, cut } = readRecords(dir);
  if (records.length === 0 && problems.length === 0) { core.info('No test file passed on retry in this run.'); return; }
  if (!pr) throw new Error(`run ${run.id} is not on a merge-queue branch, so its records have no pull request.`);

  const byKey = new Map();
  for (const r of records) for (const f of r.files) byKey.set(f.file, [...(byKey.get(f.file) ?? []), { job: r.job, cases: f.cases }]);
  // Read to the end, once for the run: an anchor this read missed would get a second one. An unread list files nothing.
  const issues = [];
  try {
    if (byKey.size > 0) {
      for (const query of [{ state: 'all', labels: ANCHOR_IDENTITY_LABEL }, { state: 'open', labels: ANCHOR_LABEL }]) {
        issues.push(...await github.paginate(github.rest.issues.listForRepo, { owner, repo, ...query, sort: 'created', direction: 'desc', per_page: 100 }));
      }
    }
  } catch (error) {
    problems.push(`${[...byKey.keys()].join(', ')}: the anchor list could not be read (${oneLine(error?.message)})`);
    byKey.clear();
  }
  for (const [key, entries] of byKey) {
    try {
      const found = anchorFor(key, issues);
      let number = found.number;
      if (!number) {
        const created = await github.rest.issues.create({ owner, repo, title: anchorTitle(key), body: anchorBody({ key, regressedFrom: found.regressedFrom }), labels: [ANCHOR_LABEL, ANCHOR_IDENTITY_LABEL] });
        number = created.data.number;
      }
      const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 });
      if (comments.some((c) => String(c.body ?? '').includes(sightingMarker(key, pr, run.id)))) { core.info(`${key}: already recorded on #${number}.`); continue; }
      await github.rest.issues.createComment({ owner, repo, issue_number: number, body: sightingBody({ key, pr, run, entries, cut }) });
      core.info(`${key}: recorded on #${number}${found.number ? '' : ' (new)'}.`);
      if (found.closed) core.warning(`#${number}, the newest anchor for ${key}, is closed as a duplicate. The sighting is recorded there; take it to the issue that one points to.`, { title: 'Retried pass recorded on a closed anchor' });
    } catch (error) {
      problems.push(`${key}: ${oneLine(error?.message)}`);
    }
  }
  // Red on anything not written down. This job gates nothing; its red says a retried pass has no card.
  if (problems.length > 0) core.setFailed(`A test file passed on retry in run ${run.id} and is NOT on the tracker: ${problems.join('; ')}`);
}

// ── Self-test ───────────────────────────────────────────────────────────────────────────────────────────────────
//
// The four cases of #43323 are driven END TO END: `judge` spawns a real child that writes a real report, and the
// exit code, the record, the job output and the summary are read back. Offline: no network, no vitest, no browser.

/** The two tracked files the self-test reads: what this file and its callers must agree on. */
const WORKFLOW_FILES = ['.github/workflows/ci.yml', '.github/workflows/merge-queue-triage.yml'];
const SELF_TEST_BATTERIES = Object.freeze({ cases: 4, 'first run': 9, 'second run': 12, reports: 9, tracker: 16, wiring: 6 });
const SELF_TEST_BATTERY_FLOOR = 6;
let selfTestReachedVerdict = false;

async function selfTest() {
  const ran = new Map();
  const failures = [];
  const check = (battery, name, got, want) => {
    ran.set(battery, (ran.get(battery) ?? 0) + 1);
    if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${battery}: ${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
  };
  const scratch = mkdtempSync(join(tmpdir(), 'queue-flake-retry-'));
  const A = 'packages/a/src/A.test.tsx';
  const B = 'packages/b/src/B.test.tsx';
  const file = (name, state, reason = null) => ({ file: name, ok: state !== 'failed', error: null, tests: [{ name: 'suite > case', state, reason }, { name: 'suite > other', state: 'passed', reason: null }] });
  const report = (...files) => ({ complete: true, why: null, files });
  const red = file(A, 'failed', 'AssertionError: expected null to be truthy');

  try {
    // One whole step: the first run's report on disk, and a child that writes `second` and exits `exit`.
    let n = 0;
    const step = async ({ first, second = null, exit = 0, event = 'merge_group', firstExit = 1, hang = false, seconds = 30, blockRecord = false }) => {
      const dir = join(scratch, `step-${n++}`);
      mkdirSync(dir);
      const at = (p) => join(dir, p);
      writeFileSync(at('first.json'), JSON.stringify(first));
      for (const f of ['out', 'summary']) writeFileSync(at(f), '');
      if (blockRecord) writeFileSync(at('record'), 'a file where the directory would go');
      const child = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(at('argv'))},JSON.stringify(process.argv.slice(1)));`
        + `if(${second !== null})fs.writeFileSync(process.env.OS_TEST_RETRY_REPORT,${JSON.stringify(JSON.stringify(second))});`
        + (hang ? 'setInterval(()=>{},1000);' : `process.exit(${exit});`);
      const said = [];
      const code = await judge({
        runner: 'vitest', event, job: 'Test UI (3/16)', firstExit, reportPath: at('first.json'), recordPath: at('record/record.json'),
        command: [process.execPath, '-e', child], seconds, say: (l) => said.push(l),
        env: { ...process.env, GITHUB_OUTPUT: at('out'), GITHUB_STEP_SUMMARY: at('summary') },
      });
      const read = (p) => (existsSync(at(p)) ? readFileSync(at(p), 'utf8') : null);
      return { code, retried: read('argv') && JSON.parse(read('argv')), record: blockRecord ? null : read('record/record.json') && JSON.parse(read('record/record.json')), out: read('out'), summary: read('summary'), said: said.join('\n') };
    };

    const pass = await step({ first: report(red, file(B, 'passed')), second: report(file(A, 'passed')) });
    check('cases', '1. fails then passes: green, only the failed file ran, and it is recorded in all four places', [
      pass.code, pass.retried, pass.record?.files, pass.out, pass.summary.includes(`| \`${A}\` | \`suite › case\` | \`AssertionError: expected null to be truthy\` |`), /::warning title=Passed on retry[^\n]*A\.test\.tsx: suite > case -- first failure: AssertionError/.test(pass.said),
    ], [0, [A], [{ file: A, failed: 1, cases: [{ name: 'suite > case', reason: 'AssertionError: expected null to be truthy' }] }], 'retried=true\n', true, true]);
    const twice = await step({ first: report(red), second: report(red), exit: 1 });
    check('cases', '2. fails twice: red, nothing recorded', [twice.code, twice.retried, twice.record, twice.out, /::error title=Failed twice/.test(twice.said)], [1, [A], null, '', true]);
    const many = await step({ first: report(...Array.from({ length: MAX_FILES + 1 }, (_, i) => file(`packages/p${i}/x.test.ts`, 'failed', 'Error: x'))), second: report(file(A, 'passed')) });
    check('cases', '3. too many failures: red at once, no second run', [many.code, many.retried, many.record], [1, null, null]);
    const events = [];
    for (const event of ['pull_request', 'push', 'schedule', 'workflow_dispatch', '']) {
      const r = await step({ first: report(red), second: report(file(A, 'passed')), event });
      events.push([r.code, r.retried, r.record]);
    }
    check('cases', '4. no other event retries', events, Array.from({ length: 5 }, () => [1, null, null]));

    const why = (o) => decide({ event: 'merge_group', firstExit: 1, report: report(red), ...o });
    check('first run', 'the control: this red is retried', why({}).retry, true);
    check('first run', `exactly ${MAX_FILES} failed files are still retried`, why({ report: report(red, file(B, 'failed')) }).files.map((f) => f.file), [A, B]);
    check('first run', 'a green run has nothing to retry', why({ firstExit: 0 }).retry, false);
    for (const firstExit of [75, 137, 143, 2]) check('first run', `exit ${firstExit} is not a failed test`, why({ firstExit }).retry, false);
    check('first run', 'a run with an error outside any test is not retried', why({ report: { ...report(red), complete: false, why: 'an error outside any test' } }).retry, false);
    check('first run', 'no report, no failed file, and a path outside the grammar: none is retried',
      [why({ report: null }), why({ report: report(file(A, 'passed')) }), why({ report: report(file('--config=x.test.ts', 'failed')) }), why({ report: report(file('a/../../b.test.ts', 'failed')) })].map((d) => d.retry), [false, false, false, false]);

    const again = (o) => judgeRetry({ first: [red], exit: 0, timedOut: false, report: report(file(A, 'passed')), ...o });
    check('second run', 'the control: this one passes', again({}), null);
    check('second run', 'a red exit is red whatever the report says', again({ exit: 1 }) === null, false);
    check('second run', 'exit 0 with a failed case in the report is red', again({ report: report(red) }) === null, false);
    check('second run', 'the failed case skipped the second time is red', again({ report: report(file(A, 'skipped')) }) === null, false);
    check('second run', 'the failed case absent the second time is red', again({ report: report({ ...file(A, 'passed'), tests: [{ name: 'suite > other', state: 'passed' }] }) }) === null, false);
    check('second run', 'another file ran instead: red', again({ report: report(file(B, 'passed')) }) === null, false);
    check('second run', 'no report, or an incomplete run: red', [again({ report: null }) === null, again({ report: { ...report(file(A, 'passed')), complete: false, why: 'x' } }) === null], [false, false]);
    // What merge-queue-triage makes of a job log, with its own three patterns read out of it.
    const triage = readFileSync(new URL(`../../${WORKFLOW_FILES[1]}`, import.meta.url), 'utf8');
    const pattern = (name) => new RegExp(new RegExp(`const ${name} = /(.+)/;`).exec(triage)?.[1] ?? '(?!)');
    const [FAIL_LINE, REASON_LINE, TEST_FILE] = ['FAIL_LINE', 'REASON_LINE', 'TEST_FILE'].map(pattern);
    const keyed = (log) => log.split('\n').flatMap((l, i, all) => (FAIL_LINE.test(l) && TEST_FILE.test(l) ? [[TEST_FILE.exec(l)[1], REASON_LINE.test(all[i + 1] ?? '')]] : []));
    const LIVE = 'e2e/live/studio-editor.spec.ts';
    const live = (state) => file(LIVE, state, 'TimeoutError: locator.click: Timeout 30000ms exceeded.');
    const liveTwice = await step({ first: report(live('failed'), red), second: report(live('failed')), exit: 1 });
    check('second run', "failed twice: merge-queue-triage reads each file from the output, under the record's own key, with its reason", keyed(liveTwice.said), [[LIVE, true], [A, true]]);
    check('second run', 'and a pass on retry prints no line it would read as a failure', keyed(pass.said), []);
    const slow = await step({ first: report(red), second: report(file(A, 'passed')), hang: true, seconds: 1 });
    check('second run', 'a retry still running at the wall is stopped and red', [slow.code, slow.record, /was stopped/.test(slow.said)], [1, null, true]);
    const lost = await step({ first: report(red), second: report(file(A, 'passed')), blockRecord: true });
    check('second run', 'a pass whose record cannot be written stays red', [lost.code, lost.out, /not recorded/.test(lost.said)], [1, '', true]);
    check('second run', 'the wall is within the bound the card sets', RETRY_SECONDS <= 180, true);

    // The reporters' shapes: vitest 4's module tree and Playwright's json, reduced to what is read.
    const ROOT = join(scratch, 'root');
    const vt = (fullName, state, message) => ({ fullName, result: () => ({ state, errors: message ? [{ name: 'AssertionError', message }] : [] }) });
    const vm = (state, tests, errors = [], suites = []) => ({ moduleId: join(ROOT, A), state: () => state, errors: () => errors, children: { allTests: () => tests, allSuites: () => suites } });
    const v = vitestReport(ROOT, [vm('failed', [vt('s > c', 'failed', `${String.fromCharCode(27)}[31mexpected 1 to be 2\u001b[39m\nmore`), vt('s > d', 'passed')])], [], 'failed');
    check('reports', 'vitest: a failed case, its reason line, a complete run', v, { complete: true, why: null, files: [{ file: A, error: null, tests: [{ name: 's > c', state: 'failed', reason: 'AssertionError: expected 1 to be 2' }, { name: 's > d', state: 'passed', reason: null }], ok: false }] });
    check('reports', 'vitest: an unhandled error makes the run incomplete', vitestReport(ROOT, [vm('failed', [vt('c', 'failed', 'x')])], [{ name: 'Error', message: 'Worker exited unexpectedly' }], 'failed').why, 'an error outside any test: Error: Worker exited unexpectedly');
    check('reports', 'vitest: an interrupted run, and one with a file still queued, are incomplete', [vitestReport(ROOT, [vm('passed', [])], [], 'interrupted').complete, vitestReport(ROOT, [vm('queued', [])], [], 'failed').complete], [false, false]);
    check('reports', 'vitest: a failed import and a failed suite hook carry their reason', [vitestReport(ROOT, [vm('failed', [], [{ name: 'Error', message: 'no such module' }])], [], 'failed').files[0].error, vitestReport(ROOT, [vm('failed', [vt('c', 'skipped')], [], [{ errors: () => [{ name: 'Error', message: 'Hook timed out in 10000ms.' }] }])], [], 'failed').files[0].error], ['Error: no such module', 'Error: Hook timed out in 10000ms.']);
    const pt = (title, status, message, extra = {}) => ({ title, file: 'x.spec.ts', line: 91, tests: [{ status, annotations: [], results: [{ status: 'x', ...(message ? { error: { message, location: { line: 97 } } } : {}) }], ...extra }] });
    const pw = (specs, errors = [], other = []) => ({ config: { configFile: join(ROOT, 'live.config.ts'), rootDir: join(ROOT, 'e2e/live') }, errors, suites: [{ title: 'x.spec.ts', file: 'x.spec.ts', specs: [], suites: [{ title: 'studio', specs }] }, ...other] });
    const p = playwrightReport(pw([pt('publishes', 'unexpected', 'Error: expect(locator).toBeVisible() failed\n\nLocator: x'), pt('next in the serial group', 'skipped')]));
    check('reports', 'playwright: the failed case with its line, and the unrun rest of its own file', [p.complete, p.files], [true, [{ file: 'e2e/live/x.spec.ts', error: null, tests: [{ name: 'studio > publishes', state: 'failed', reason: 'Error: expect(locator).toBeVisible() failed (e2e/live/x.spec.ts:97)' }, { name: 'studio > next in the serial group', state: 'did-not-run', reason: null }], ok: false }]]);
    check('reports', 'playwright: a declared skip is not an unrun test', playwrightReport(pw([pt('a', 'expected'), pt('b', 'skipped', null, { annotations: [{ type: 'skip' }] })])).files[0].tests.map((t) => t.state), ['passed', 'skipped']);
    check('reports', 'playwright: a global error, and a test unrun in a file that did not fail, are incomplete runs', [
      playwrightReport(pw([pt('a', 'unexpected', 'x')], [{ message: 'global setup failed' }])).complete,
      playwrightReport(pw([pt('a', 'unexpected', 'x')], [], [{ title: 'y.spec.ts', file: 'y.spec.ts', specs: [{ ...pt('z', 'skipped'), file: 'y.spec.ts' }] }])).complete], [false, false]);
    check('reports', 'playwright: an unrun test must pass in the second run too', judgeRetry({ first: p.files, exit: 0, timedOut: false, report: playwrightReport(pw([pt('publishes', 'expected')])) }) === null, false);
    check('reports', 'a file that is not a report is a problem, not a pass', tryReport('playwright', join(scratch, 'none.json')).report, null);

    // The tracker half, against doubles that keep state.
    const KEYED = 'e2e/live/studio-editor.spec.ts';
    const HEAD = `gh-readonly-queue/main/pr-43213-${'a'.repeat(40)}`;
    const world = (issues = [], { refuse = false } = {}) => {
      const comments = new Map();
      const log = { created: [], failed: null, warned: 0 };
      const core = { info() {}, warning() { log.warned++; }, setFailed(m) { log.failed = m; } };
      const listComments = async ({ issue_number }) => ({ data: comments.get(issue_number) ?? [] });
      const github = {
        paginate: async (fn, params) => {
          for (let page = 1, all = []; ; page++) {
            const { data } = await fn({ ...params, page });
            all = [...all, ...data];
            if (data.length < params.per_page) return all;
          }
        },
        rest: { issues: {
          listComments,
          // As the endpoint serves it: newest first, one page at a time.
          listForRepo: async ({ state, labels, per_page: size, page }) => {
            if (refuse) throw new Error('HTTP 503');
            const found = issues.filter((i) => (state === 'all' || i.state === state) && i.labels.includes(labels)).sort((a, b) => b.number - a.number);
            return { data: found.slice((page - 1) * size, page * size) };
          },
          create: async ({ title, body, labels }) => { const i = { number: 900 + issues.length, title, body, labels, state: 'open' }; issues.push(i); log.created.push(i); return { data: i }; },
          createComment: async ({ issue_number, body }) => { comments.set(issue_number, [...(comments.get(issue_number) ?? []), { body }]); },
        } },
      };
      return { github, core, log, comments, context: { repo: { owner: 'o', repo: 'r' }, payload: { workflow_run: { id: 77, html_url: 'https://x/77', head_branch: HEAD } } } };
    };
    const put = (name, value) => { const dir = join(scratch, name); mkdirSync(join(dir, 'one'), { recursive: true }); writeFileSync(join(dir, 'one', 'record.json'), typeof value === 'string' ? value : JSON.stringify(value)); return dir; };
    const rec = (over = {}) => ({ schema: RECORD_SCHEMA, job: 'Live E2E UI', seconds: 9, files: [{ file: KEYED, failed: 1, cases: [{ name: 'studio > publishes', reason: 'Error: not visible' }] }], ...over });
    const good = put('good', rec());
    const issue = (number, over = {}) => ({ number, title: anchorTitle(KEYED), body: 'x', labels: [ANCHOR_IDENTITY_LABEL], state: 'open', ...over });

    let w = world();
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'the FIRST sighting files the anchor, with both labels and its identity marker', [w.log.created.map((i) => [i.title, i.labels, i.body.includes(anchorMarker(KEYED))]), w.log.failed], [[[anchorTitle(KEYED), [ANCHOR_LABEL, ANCHOR_IDENTITY_LABEL], true]], null]);
    const said = w.comments.get(900)?.[0]?.body ?? '';
    check('tracker', 'and one comment with the case, the reason line and the sighting marker', [said.includes('| `Live E2E UI` | `studio › publishes` | `Error: not visible` |'), said.endsWith(sightingMarker(KEYED, 43213, 77))], [true, true]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'the same run delivered twice is written once', [w.log.created.length, w.comments.get(900)?.length], [1, 1]);
    w = world([issue(5), issue(9)]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'an open anchor gets the comment, the oldest one first', [w.log.created.length, [...w.comments.keys()]], [0, [5]]);
    w = world([issue(5, { state: 'closed', state_reason: 'completed' })]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'a repaired file that flakes again gets a new anchor naming the old one', [w.log.created.length, w.log.created[0]?.body.includes('#5, is closed')], [1, true]);
    w = world([issue(5, { state: 'closed', state_reason: 'duplicate' })]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'closed as a duplicate: recorded there, with a warning, and no new anchor', [w.log.created.length, [...w.comments.keys()], w.log.warned], [0, [5], 1]);
    w = world([], { refuse: true });
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'a tracker that cannot be read is a red job, never silence', [w.log.created.length, /NOT on the tracker/.test(w.log.failed ?? '')], [0, true]);
    const newer = Array.from({ length: 450 }, (_, i) => issue(i + 10, { title: 'another file' }));
    w = world([issue(5), ...newer]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'the anchor is found behind 450 newer ones: the list is read to its end', [w.log.created.length, [...w.comments.keys()], w.log.failed], [0, [5], null]);
    w = world([...newer]);
    await fileRetriedPasses({ ...w, dir: good });
    check('tracker', 'and a file with no anchor among 450 still gets its card', [w.log.created.map((i) => i.title), w.log.failed], [[anchorTitle(KEYED)], null]);
    w = world();
    await fileRetriedPasses({ ...w, dir: join(scratch, 'nothing-here') });
    check('tracker', 'a run with no record writes nothing and is green', [w.log.created.length, w.comments.size, w.log.failed], [0, 0, null]);
    for (const [name, value] of [['a record that does not parse', '{'], ['a key that is not a test path', rec({ files: [{ file: 'x --> @all', cases: [{ name: 'a', reason: 'b' }] }] })]]) {
      w = world();
      await fileRetriedPasses({ ...w, dir: put(`bad-${name.length}`, value) });
      check('tracker', `${name} files nothing and is red`, [w.log.created.length, w.log.failed !== null], [0, true]);
    }
    const MARKUP = '<!-- x --> #1 GH-2 o/r#3 @someone [a](https://x.example) ![b](https://x.example/i.png) https://x.example www.x.example `c` | d\ne';
    w = world();
    await fileRetriedPasses({ ...w, dir: put('markup', rec({ job: MARKUP, files: [{ file: KEYED, cases: [{ name: MARKUP, reason: MARKUP }, { name: '', reason: null }] }] })) });
    const card = w.comments.get(900)?.[0]?.body ?? '';
    const cell = "`‹!-- x --› #1 GH-2 o/r#3 @someone [a](https://x.example) ![b](https://x.example/i.png) https://x.example www.x.example 'c' ¦ d e`";
    check('tracker', 'outside text reaches a card as plain text: every cell is one code span', card.split('\n').filter((l) => l.startsWith('| `')), [`| ${cell} | ${cell} | ${cell} |`, `| ${cell} | \`(none)\` | \`(none)\` |`]);
    check('tracker', 'and the comment holds no marker but its own', (card.match(/<!--/g) ?? []).length, 1);
    // One test file per record, so what was not read can be told from what was.
    const manyRecords = (count) => {
      const dir = join(scratch, `records-${count}`);
      for (let i = 0; i < count; i++) {
        mkdirSync(join(dir, `r-${String(i).padStart(3, '0')}`), { recursive: true });
        writeFileSync(join(dir, `r-${String(i).padStart(3, '0')}`, 'record.json'), JSON.stringify(rec({ files: [{ file: `e2e/live/f${i}.spec.ts`, cases: [{ name: 'a', reason: 'b' }] }] })));
      }
      return dir;
    };
    const after = async (count) => {
      const x = world();
      await fileRetriedPasses({ ...x, dir: manyRecords(count) });
      const bodies = [...x.comments.values()].flat().map((c) => c.body);
      return [x.log.created.length, bodies.filter((b) => b.includes(`Only ${MAX_RECORDS} of this run's ${count} records were read.`)).length, x.log.failed !== null];
    };
    check('tracker', `${MAX_RECORDS} records are all read, and nothing is said about a cap`, await after(MAX_RECORDS), [MAX_RECORDS, 0, false]);
    check('tracker', 'past the cap the list is cut, and every comment and the job say so', await after(MAX_RECORDS + 3), [MAX_RECORDS, MAX_RECORDS, true]);

    // What this file and the two workflows must agree on, read out of the workflows.
    const [ciPath] = WORKFLOW_FILES;
    const workflow = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    const literal = /const SIGHTING = \/(.+)\/g;/.exec(triage)?.[1];
    const hit = literal ? new RegExp(literal, 'g').exec(sightingMarker(KEYED, 43213, 77)) : null;
    check('wiring', 'merge-queue-triage reads this sighting marker as a retried sighting', hit && [...hit].slice(1), [KEYED, '43213', '77', '|retried']);
    check('wiring', 'and an ejection it wrote itself as not retried', literal && [...new RegExp(literal, 'g').exec(`<!-- queue-signature:${KEYED}|pr=1|run=2 -->`)].slice(1).map((x) => x ?? null), [KEYED, '1', '2', null]);
    check('wiring', 'the anchor identity is spelled the same there', [`const ANCHOR_LABEL = '${ANCHOR_LABEL}';`, `const ANCHOR_IDENTITY_LABEL = '${ANCHOR_IDENTITY_LABEL}';`, anchorMarker('${a.key}'), `\`${anchorTitle('${a.key}')}\``].map((s) => triage.includes(s)), [true, true, true, true]);
    const steps = workflow(ciPath).replace(/^ *#.*$/gm, '').split(/^ {6}- name: /m);
    const callers = steps.filter((s) => / judge --runner (?:vitest|playwright) /.test(s));
    check('wiring', 'every step that calls `judge` keeps the first exit code and hands it over', callers.map((s) => /\|\| status=\$\?/.test(s) && /--first-exit "\$status"/.test(s) && !/continue-on-error/.test(s)), callers.map(() => true));
    const uploads = steps.filter((s) => /name: queue-retry-record-/.test(s));
    check('wiring', 'and has its own record upload, which can red the job', [callers.length > 0, uploads.length, uploads.every((s) => /if-no-files-found: error/.test(s) && !/continue-on-error/.test(s))], [true, callers.length, true]);
    // The slots of `Test UI (k/16)`, read from its matrix, and one record for each other upload.
    const slots = /shard: \$\{\{ fromJSON\(needs\.test-ui-plan\.outputs\.shards \|\| '(\[[\d, ]+\])'\)/.exec(workflow(ciPath))?.[1];
    check('wiring', 'the cap holds one record for every job that can upload one', slots && JSON.parse(slots).length + uploads.length - 1, MAX_RECORDS);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const declared = Object.entries(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`the roster declares ${declared.length} batteries, under its floor of ${SELF_TEST_BATTERY_FLOOR}`);
  for (const [name, floor] of declared) if ((ran.get(name) ?? 0) < floor) failures.push(`battery \`${name}\` ran ${ran.get(name) ?? 0} cases, under its floor of ${floor}`);
  for (const name of ran.keys()) if (!(name in SELF_TEST_BATTERIES)) failures.push(`a case names the undeclared battery \`${name}\``);
  if (failures.length > 0) {
    console.error(`✗ queue-flake-retry --self-test: ${failures.length} failure(s)\n  - ${failures.join('\n  - ')}`);
    process.exitCode = 1;
  } else {
    console.log(`✓ queue-flake-retry --self-test: ${[...ran].map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  }
  selfTestReachedVerdict = true;
}

// ── CLI ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const USAGE = 'usage: queue-flake-retry.mjs judge --runner vitest|playwright --event EVENT --job NAME --first-exit N --report FIRST.json --record OUT.json -- COMMAND...';

async function main(argv) {
  if (argv[0] === '--self-test') {
    await selfTest();
    if (!selfTestReachedVerdict) { console.error('✗ queue-flake-retry --self-test never reached its verdict.'); process.exitCode = 1; }
    return;
  }
  const cut = argv.indexOf('--');
  const flags = {};
  for (let i = 1; i < cut; i += 2) flags[argv[i]] = argv[i + 1];
  const { '--runner': runner, '--event': event, '--job': job, '--first-exit': first, '--report': reportPath, '--record': recordPath, ...rest } = flags;
  const command = argv.slice(cut + 1);
  // A call this file cannot read must never turn a red green: 2 is red whatever the first run said.
  if (argv[0] !== 'judge' || cut < 0 || command.length === 0 || !['vitest', 'playwright'].includes(runner) || !event || !job || !/^\d+$/.test(first ?? '') || !reportPath || !recordPath || Object.keys(rest).length > 0) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  process.exitCode = await judge({ runner, event, job, firstExit: Number(first), reportPath, recordPath, command });
}

if (isEntrypoint(import.meta.url)) await main(process.argv.slice(2));
