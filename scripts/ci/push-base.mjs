#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// push-base -- the commit a push run of `CI` on `main` compares with (#43748).
//
//   node scripts/ci/push-base.mjs --after SHA --run-number N    # ci.yml's `filter` job
//   node scripts/ci/push-base.mjs --self-test
//
// WHY. Push runs on `main` share one concurrency group: while one runs, only the
// newest waiting one is kept, and GitHub cancels the others before they start.
// The run that does start is then the only test of every merge since the last run
// that finished, so `github.event.before` (this push's own previous commit) would
// leave the dropped merges with no test at all.
//
// THE BASE is the head of the newest push run of ci.yml on `main` that
//
//   1. is older than this one (`run_number`; a person may re-run an old run);
//   2. is completed as `success`, `failure` or `timed_out`. A dropped run
//      concludes `cancelled` and a broken file `startup_failure`: neither tested
//      anything;
//   3. gave a verdict in both `Test Core` and `Test UI`, green or red. A red one
//      counts: the card of ./main-push-red.mjs carries it, and it names the pull
//      requests of that run's own range;
//   4. is an ancestor of the pushed commit (the compare reads `ahead`).
//
// By induction every merge is inside the range of one run that finished.
//
// ⛔ ANYTHING ELSE IS "NONE", AND NONE MEANS RUN EVERYTHING: no such run, a
// refused read, a force-push, a crash. The output is then empty, the paths
// filter is skipped (every job runs), the package set is the full list and
// nothing is borrowed from the queue. Never fall back to `github.event.before`:
// it looks right and silently leaves the dropped merges out. A listing that lags
// only finds an older run, which widens the range.
//
// The printed `push-base:` line is read back by ./main-push-red.mjs, which names
// the pull requests of a red run's range from it. Change both together.
//
// Node builtins and sibling modules only: the job runs it with no install step.

import { appendFileSync, readFileSync } from 'node:fs';
import process from 'node:process';

import { boardReadBudget, readBoard, readFailure } from '../check-issue-citations.mjs';
import { isEntrypoint } from '../invoked-as.mjs';
import { readRunJobs, readRuns } from './scheduled-full-run.mjs';

export const TESTED_CONCLUSIONS = Object.freeze(['success', 'failure', 'timed_out']);
/** The two aggregates that must have answered, by check-run name. */
export const VERDICT_JOBS = Object.freeze(['Test Core', 'Test UI']);
/** Listing pages of 100 runs, and the finished runs whose jobs are read before giving up. */
export const RUN_PAGES = 2;
export const MAX_CANDIDATES = 10;
/** The ci.yml job that prints the line, and the line. */
export const PUSH_BASE_JOB = 'filter';
const SHA_RE = /^[0-9a-f]{40}$/;

/** Rules 1 and 2: the finished push runs before `runNumber`, newest first. */
export function finishedPushRuns({ runs, runNumber }) {
  return (runs ?? [])
    .filter(
      (run) =>
        run?.event === 'push' &&
        run.head_branch === 'main' &&
        run.status === 'completed' &&
        TESTED_CONCLUSIONS.includes(run.conclusion) &&
        run.run_number < runNumber &&
        SHA_RE.test(String(run.head_sha))
    )
    .sort((a, b) => b.run_number - a.run_number);
}

/** Rule 3: why the jobs of a finished run are not a verdict of both suites, or null. */
export function missingVerdict(jobs) {
  for (const name of VERDICT_JOBS) {
    const job = (jobs ?? []).find((j) => j?.name === name);
    if (!job) return `it has no \`${name}\` job`;
    if (!['success', 'failure'].includes(job.conclusion)) return `its \`${name}\` concluded ${job.conclusion}`;
  }
  return null;
}

/** The base as `{ base, runId, reason, passed }`; `base` is '' when nothing qualifies. It never throws. */
export async function findPushBase({ after, runNumber, repo, token, fetchImpl = fetch, sleep } = {}) {
  const passed = [];
  const none = (reason) => ({ base: '', runId: null, reason, passed });
  try {
    if (!repo || !token) return none('GITHUB_REPOSITORY and GITHUB_TOKEN are both required');
    if (!SHA_RE.test(String(after ?? ''))) return none(`the pushed head '${after ?? ''}' is not a 40-hex sha`);
    if (!Number.isInteger(runNumber) || runNumber < 1) return none(`the run number '${runNumber}' is not a positive integer`);
    const budget = boardReadBudget({ sleep });
    const runs = await readRuns({ repo, token, file: 'ci.yml', event: 'push', pages: RUN_PAGES, fetchImpl, budget });
    const candidates = finishedPushRuns({ runs, runNumber });
    for (const run of candidates.slice(0, MAX_CANDIDATES)) {
      const why = missingVerdict(await readRunJobs({ repo, token, runId: run.id, fetchImpl, budget }));
      if (why) {
        passed.push(`run ${run.id} is not read as a test of main: ${why}`);
        continue;
      }
      const url = `https://api.github.com/repos/${repo}/compare/${run.head_sha}...${after}?per_page=1`;
      const compare = await readBoard(fetchImpl, url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } }, budget);
      if (!compare.ok) throw readFailure(`GET ${url}`, compare, budget.policy);
      // Not walked past: main was rewritten, and no older run is a safer guess.
      if (compare.body?.status !== 'ahead') return none(`run ${run.id}'s commit ${run.head_sha} is not an ancestor of the pushed one (the compare reads '${compare.body?.status}')`);
      return { base: run.head_sha, runId: run.id, reason: null, passed };
    }
    return none(`no finished push run before number ${runNumber} gave a verdict (${runs.length} read, ${candidates.length} finished)`);
  } catch (error) {
    return none(`the push runs could not be read (${error.message})`);
  }
}

/** The line `parsePushBase` reads back out of the job log. */
export function renderPushBase({ base, runId, reason }) {
  return base
    ? `push-base: BASE ${base} -- run ${runId} is the last push run that finished; this run tests everything after it.`
    : `push-base: NONE -- ${String(reason).replace(/\s+/g, ' ')}. This run tests everything.`;
}

/** What a run compared with, from its `filter` job's log: `{ base }`, `{ none }`, or null when the log does not say. */
export function parsePushBase(log) {
  for (const raw of String(log).split('\n')) {
    const m = /^(?:\S+Z )?push-base: (?:BASE ([0-9a-f]{40})|NONE -- (.*?))(?: -- |\r?$)/.exec(raw);
    if (m) return m[1] ? { base: m[1] } : { none: m[2] };
  }
  return null;
}

/**
 * ci.yml, read as text: every reader of a push's base takes the one the `filter`
 * job found, and nothing reads `github.event.before`. Shared push runs without
 * this wiring leave merges untested, so the two belong together.
 */
export function pushBaseWiring(yamlText) {
  const code = String(yamlText).split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  const flat = code.replace(/\s+/g, ' ');
  const findings = [];
  if (code.includes('github.event.before')) findings.push('ci.yml reads `github.event.before`, which leaves out the merges whose push run was dropped');
  const count = (text) => flat.split(text).length - 1;
  for (const [text, times, what] of [
    ['push_base: ${{ steps.push-base.outputs.base }}', 1, 'the `filter` job publishes the base'],
    ["if: github.event_name == 'pull_request' || (github.event_name == 'push' && steps.push-base.outputs.base != '') || github.event_name == 'merge_group'", 1, 'the paths filter is skipped on a push with no base, so every job runs'],
    [' base: ${{ steps.push-base.outputs.base }}', 1, 'the paths filter compares with the base'],
    ['OS_SHARD_PUSH_BASE_SHA: ${{ needs.filter.outputs.push_base }}', 2, "Test Core's plan and its shards compare with the base"],
    ['OS_PUSH_BASE: ${{ needs.filter.outputs.push_base }}', 1, 'the queue verdict covers the whole range'],
  ]) {
    if (count(text) !== times) findings.push(`ci.yml holds \`${text}\` ${count(text)} time(s), not ${times}: ${what}`);
  }
  return findings;
}

async function main(argv) {
  const value = (flag) => (argv.includes(flag) ? String(argv[argv.indexOf(flag) + 1] ?? '') : '');
  const found = await findPushBase({
    after: value('--after'),
    runNumber: Number(value('--run-number')),
    repo: process.env.GITHUB_REPOSITORY ?? '',
    token: process.env.GITHUB_TOKEN ?? '',
  });
  const line = renderPushBase(found);
  for (const note of found.passed) console.log(note);
  console.log(line);
  if (!found.base) console.log(`::warning::${line}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `base=${found.base}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### What this push run compares with\n\n${line}\n`);
}

// ── Self-test ───────────────────────────────────────────────────────────────
//
// No pull request can exercise a push run, so each case drives `findPushBase`
// against one stub of the three reads: the run listing, a run's jobs, a compare.

const sha = (n) => n.toString(16).padStart(2, '0').repeat(20);
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const push = (n, conclusion, extra = {}) => ({ id: 1000 + n, run_number: n, event: 'push', head_branch: 'main', status: 'completed', conclusion, head_sha: sha(n), ...extra });
const verdicts = (core = 'success', ui = 'success') => [{ name: 'Test Core (1/14)', conclusion: 'skipped' }, { name: 'Test Core', conclusion: core }, { name: 'Test UI', conclusion: ui }];

function stub({ runs, jobs = {}, compare = 'ahead', status = 200 }) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const answer = (body, code = 200) => ({ ok: code < 400, status: code, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) });
    if (String(url).includes('/actions/workflows/ci.yml/runs?')) return answer({ workflow_runs: String(url).endsWith('page=1') ? runs : [] }, status);
    const run = /\/actions\/runs\/(\d+)\/jobs/.exec(url);
    if (run) return answer({ jobs: jobs[run[1]] ?? verdicts() });
    return answer({ status: compare });
  };
  return { calls, fetchImpl };
}

async function find(board, runNumber = 9, extra = {}) {
  const { calls, fetchImpl } = stub(board);
  const found = await findPushBase({ after: sha(runNumber), runNumber, repo: 'o/r', token: 't', fetchImpl, sleep: async () => {}, ...extra });
  return { ...found, calls };
}

const CI_YML = new URL('../../.github/workflows/ci.yml', import.meta.url);

const SELF_TEST_CASES = {
  '⭐ three pushes in a row: the second is dropped, and the third compares with the first': async () => {
    const f = await find({ runs: [push(8, 'cancelled'), push(7, 'success')] });
    expect(f.base === sha(7) && f.runId === 1007, JSON.stringify(f));
    expect(f.calls.at(-1).includes(`/compare/${sha(7)}...${sha(9)}`), f.calls.at(-1));
  },
  'many dropped in a row, the listing out of order: the newest finished one is the base': async () => {
    const f = await find({ runs: [push(3, 'success'), push(8, 'cancelled'), push(5, 'success'), push(7, 'cancelled'), push(6, 'cancelled'), push(4, 'success')] });
    expect(f.base === sha(5), JSON.stringify(f));
  },
  'a red run is a base: its own card carries it': async () => {
    const f = await find({ runs: [push(8, 'failure'), push(7, 'success')], jobs: { 1008: verdicts('failure') } });
    expect(f.base === sha(8), JSON.stringify(f));
  },
  'a red run that never got to a suite is passed over, by name': async () => {
    for (const jobs of [verdicts('cancelled'), verdicts('success', 'skipped'), [{ name: 'filter', conclusion: 'failure' }]]) {
      const f = await find({ runs: [push(8, 'failure'), push(7, 'success')], jobs: { 1008: jobs } });
      expect(f.base === sha(7) && f.passed.length === 1 && f.passed[0].includes('run 1008'), JSON.stringify(f));
    }
  },
  'a run in progress, a broken file, another event or branch, and a newer run are no base': async () => {
    const f = await find({
      runs: [
        push(10, 'success'), push(9, 'success'), push(8, null, { status: 'in_progress' }), push(7, 'startup_failure'),
        push(6, 'success', { event: 'schedule' }), push(5, 'success', { head_branch: 'next' }), push(4, 'success'),
      ],
    });
    expect(f.base === sha(4), JSON.stringify(f));
  },
  '⛔ nothing qualifies, a refused read, a rewritten main, no token, a bad argument: NONE': async () => {
    const all = [push(8, 'success')];
    for (const [why, f] of Object.entries({
      'no finished push run': await find({ runs: [push(8, 'cancelled')] }),
      'HTTP 403': await find({ runs: all, status: 403 }),
      'HTTP 500': await find({ runs: all, status: 500 }),
      "'diverged'": await find({ runs: all, compare: 'diverged' }),
      GITHUB_TOKEN: await find({ runs: all }, 9, { token: '' }),
      'not a 40-hex sha': await find({ runs: all }, 9, { after: '' }),
      'not a positive integer': await find({ runs: all }, 9, { runNumber: Number.NaN }),
      boom: await find({ runs: all }, 9, { fetchImpl: async () => { throw new Error('boom'); } }),
    })) {
      expect(f.base === '' && f.reason.includes(why), `${why}: ${JSON.stringify(f)}`);
    }
  },
  'the walk ends at its cap': async () => {
    const runs = Array.from({ length: MAX_CANDIDATES + 3 }, (_, i) => push(i + 1, 'failure'));
    const jobs = Object.fromEntries(runs.map((r) => [r.id, []]));
    const f = await find({ runs, jobs }, 90);
    expect(f.base === '' && f.passed.length === MAX_CANDIDATES, JSON.stringify(f));
  },
  'the printed line reads back out of a job log, both ways': async () => {
    const log = (line) => `2026-12-23T07:00:00.0000000Z ##[group]Run node scripts/ci/push-base.mjs\n2026-12-23T07:00:01.1234567Z ${line}\r\n2026-12-23T07:00:02.0000000Z done`;
    expect(parsePushBase(log(renderPushBase({ base: sha(7), runId: 1007 })))?.base === sha(7), 'a base was not read back');
    const none = parsePushBase(log(renderPushBase({ base: '', reason: 'a\nb' })));
    expect(none?.none?.startsWith('a b'), JSON.stringify(none));
    expect(parsePushBase('no such line') === null, 'a log without the line answered');
  },
  'ci.yml hands this base to every reader': async () => {
    const findings = pushBaseWiring(readFileSync(CI_YML, 'utf8'));
    expect(findings.length === 0, findings.join(' | '));
  },
  '... and each reader put back on its own previous commit is named': async () => {
    const yml = readFileSync(CI_YML, 'utf8');
    for (const from of ['OS_SHARD_PUSH_BASE_SHA: ${{ needs.filter.outputs.push_base }}', 'OS_PUSH_BASE: ${{ needs.filter.outputs.push_base }}', 'base: ${{ steps.push-base.outputs.base }}']) {
      const cut = yml.replace(from, `${from.split(':')[0]}: \${{ github.event.before }}`);
      expect(cut !== yml && pushBaseWiring(cut).length === 2, `${from}: ${pushBaseWiring(cut).join(' | ')}`);
    }
    const always = yml.replace("(github.event_name == 'push' && steps.push-base.outputs.base != '')", "github.event_name == 'push'");
    expect(always !== yml && pushBaseWiring(always).length === 1, 'a paths filter that runs without a base passed');
  },
};

// A LITERAL floor, so a deleted case is a red and not a shorter pass.
const SELF_TEST_FLOOR = 10;

async function selfTest() {
  const failures = [];
  const cases = Object.entries(SELF_TEST_CASES);
  for (const [label, run] of cases) {
    try {
      await run();
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    }
  }
  if (cases.length < SELF_TEST_FLOOR) failures.push(`${cases.length} case(s) ran, below the pinned ${SELF_TEST_FLOOR}`);
  if (failures.length > 0) {
    console.error(`✗ push-base --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    return false;
  }
  console.log(`✓ push-base --self-test: ${cases.length} cases over the choice of the base and its wiring.`);
  return true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    // `=== true`: a self-test that returned without a verdict is a failure.
    process.exit((await selfTest()) === true ? 0 : 1);
  }
  await main(process.argv.slice(2));
}
