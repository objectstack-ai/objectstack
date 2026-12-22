#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// cancel-stale-queue-runs -- cancel the unfinished `CI` and `Lint & Type Check`
// runs of merge groups that no longer exist.
//
//   node scripts/ci/cancel-stale-queue-runs.mjs [--repo OWNER/NAME] [--dry-run]
//   node scripts/ci/cancel-stale-queue-runs.mjs --self-test
//
// `.github/workflows/merge-queue-stale-cancel.yml` runs it when a new group
// starts; that file's header says why then. `--dry-run` reads everything and
// cancels nothing. Behind an HTTPS proxy run it as `node --use-env-proxy …`.
//
// ## Dead means one thing
//
// The run's own `gh-readonly-queue/…` branch no longer exists. ⛔ Never the
// pull request number, the run's age or its place in the queue.
//
// ## The read order is the safety
//
//   1. the unfinished merge_group runs,
//   2. the queue branches,
//   3. per run whose branch is not listed: its jobs, then its own branch again,
//   4. the cancel.
//
// GitHub creates a group's branch before it starts the group's runs, so for a
// run already listed in step 1, a branch missing in step 2 was deleted. ⛔ Never
// swap 1 and 2: a group born between the two reads would look dead.
//
// Step 3 decides: only a 404 for that exact ref is "gone". Every other answer
// (another status, a network error, a body that is not the ref asked for)
// leaves the run alone.
//
// ## A run that already holds a red is left alone
//
// `merge-queue-triage.yml` comments only on a run that concludes `failure`, and
// a cancelled run concludes `cancelled`. Cancelling a run after its red would
// lose the comment that tells the author why the PR left the queue. "Red" is
// that workflow's own reading: a job concluded as anything but `success`,
// `skipped` or `neutral`. A job still running with a failed step counts too.
//
// ## Exit codes
//
//   0  the look was taken, whatever it found; a refused cancel is a warning
//   1  the self-test failed
//   2  NOT MEASURED: no run listing or no branch listing could be read
//
// Dependency-free: the workflow runs no `pnpm install`.

import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';

const QUEUE_PREFIX = 'gh-readonly-queue/';
/** Workflow file → the name the log prints. The path is the identity. */
export const WORKFLOWS = Object.freeze({
  '.github/workflows/ci.yml': 'CI',
  '.github/workflows/lint.yml': 'Lint & Type Check',
});
/** Every status of a run that has not finished; `status=` takes one value. */
export const UNFINISHED = Object.freeze(['requested', 'queued', 'pending', 'waiting', 'in_progress']);
/** The conclusions merge-queue-triage.yml does not read as red. */
const NOT_RED = new Set(['success', 'skipped', 'neutral']);
/** A branch that always exists: proof that a 404 from the refs API means absence. */
const CONTROL_BRANCH = 'main';
const PER_PAGE = 100;
const MAX_PAGES = 10;

const errorText = (error) => String(error?.message ?? error).split('\n')[0];

/** One request, never a throw: `{ status: 0 }` is a network failure. */
async function ask(api, method, path) {
  try {
    const res = await api(method, path);
    return { status: res?.status ?? 0, body: res?.body, error: res?.error };
  } catch (error) {
    return { status: 0, body: undefined, error: errorText(error) };
  }
}

const describe = (res) => (res.status === 0 ? `no answer (${res.error ?? 'unknown'})` : `HTTP ${res.status}`);

/**
 * Every row of a paged listing whose body is `{ total_count, [key]: [...] }`.
 * `whole` only when as many distinct rows as `total_count` names were read.
 */
async function readPaged(api, path, key) {
  const rows = new Map();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await ask(api, 'GET', `${path}&per_page=${PER_PAGE}&page=${page}`);
    const batch = res.body?.[key];
    const total = res.body?.total_count;
    if (res.status !== 200) return { rows: [...rows.values()], read: page > 1, whole: false, why: describe(res) };
    if (!Array.isArray(batch) || !Number.isInteger(total) || batch.some((r) => !Number.isInteger(r?.id))) {
      return { rows: [...rows.values()], read: page > 1, whole: false, why: 'malformed answer' };
    }
    for (const row of batch) rows.set(row.id, row);
    if (rows.size >= total) return { rows: [...rows.values()], read: true, whole: true };
    if (batch.length < PER_PAGE) return { rows: [...rows.values()], read: true, whole: false, why: `${rows.size} of ${total} listed` };
  }
  return { rows: [...rows.values()], read: true, whole: false, why: `stopped after ${MAX_PAGES} pages` };
}

/** Is this a run the sweep may cancel at all? */
export function inScope(run) {
  return Object.hasOwn(WORKFLOWS, run?.path ?? '')
    && run.event === 'merge_group'
    && typeof run.head_branch === 'string' && run.head_branch.startsWith(QUEUE_PREFIX)
    && UNFINISHED.includes(run.status);
}

/** The unfinished in-scope runs. A listing that failed or fell short is named in `gaps`. */
async function listRuns(api, repo) {
  const runs = new Map();
  const gaps = [];
  let anyRead = false;
  for (const status of UNFINISHED) {
    const got = await readPaged(api, `repos/${repo}/actions/runs?event=merge_group&status=${status}`, 'workflow_runs');
    anyRead ||= got.read;
    if (!got.whole) gaps.push(`${status}: ${got.why}`);
    for (const run of got.rows) if (inScope(run)) runs.set(run.id, run);
  }
  return { runs: [...runs.values()].sort((a, b) => a.id - b.id), gaps, anyRead };
}

/** `live`, `gone` or `unreadable`, for exactly this branch. */
export function classifyRef(res, branch) {
  if (res.status === 200 && res.body?.ref === `refs/heads/${branch}`) return 'live';
  if (res.status === 404 && res.body?.message === 'Not Found') return 'gone';
  return 'unreadable';
}

async function readBranch(api, repo, branch) {
  const ref = branch.split('/').map(encodeURIComponent).join('/');
  const res = await ask(api, 'GET', `repos/${repo}/git/ref/heads/${ref}`);
  return { state: classifyRef(res, branch), why: describe(res) };
}

/** The full names of every queue ref, or null when the list cannot be trusted. */
async function listQueueRefs(api, repo) {
  // `matching-refs` matches by prefix and is not paged; callers compare whole names.
  const res = await ask(api, 'GET', `repos/${repo}/git/matching-refs/heads/${QUEUE_PREFIX.slice(0, -1)}`);
  if (res.status !== 200) return { refs: null, why: describe(res) };
  if (!Array.isArray(res.body) || res.body.some((r) => typeof r?.ref !== 'string')) return { refs: null, why: 'malformed answer' };
  return { refs: new Set(res.body.map((r) => r.ref)) };
}

/** The first red of a job list, or null. */
export function findRed(jobs) {
  for (const job of jobs) {
    if (job.conclusion != null && !NOT_RED.has(job.conclusion)) return `${job.name}: ${job.conclusion}`;
    if (job.conclusion == null && (job.steps ?? []).some((s) => s?.conclusion === 'failure')) return `${job.name}: a failed step`;
  }
  return null;
}

/** The verdict on one listed run; cancels it when it is dead and holds no red. */
async function considerRun(api, repo, run, refs, dryRun) {
  const branch = run.head_branch;
  if (refs.has(`refs/heads/${branch}`)) return { verdict: 'live' };

  const jobs = await readPaged(api, `repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, 'jobs');
  if (!jobs.whole) return { verdict: 'unreadable', detail: `jobs, ${jobs.why}` };
  const red = findRed(jobs.rows);
  if (red) return { verdict: 'holds a red', detail: red };

  // Last read before the cancel, and the one that decides.
  const again = await readBranch(api, repo, branch);
  if (again.state === 'live') return { verdict: 'live', detail: 'the branch is there on the second read' };
  if (again.state !== 'gone') return { verdict: 'unreadable', detail: `branch, ${again.why}` };

  if (dryRun) return { verdict: 'would cancel' };
  const res = await ask(api, 'POST', `repos/${repo}/actions/runs/${run.id}/cancel`);
  if (res.status === 202) return { verdict: 'cancelled' };
  if (res.status === 409) return { verdict: 'already finished' };
  return { verdict: 'cancel refused', detail: describe(res) };
}

/** One look at the queue. Returns the exit code and one row per run considered. */
export async function sweep({ api, repo, dryRun = false, log = console.log }) {
  // ⛔ Runs first, branches after. See the header.
  const { runs, gaps, anyRead } = await listRuns(api, repo);
  if (!anyRead) {
    log(`::error::NOT MEASURED: no run listing could be read (${gaps.join('; ')}). Nothing was cancelled.`);
    return { code: 2, rows: [] };
  }
  for (const gap of gaps) log(`::warning::the run listing is not complete (${gap}); a dead run may be left alone.`);

  const { refs, why } = await listQueueRefs(api, repo);
  const control = await readBranch(api, repo, CONTROL_BRANCH);
  if (!refs || control.state !== 'live') {
    log(`::error::NOT MEASURED: the branches could not be read (${refs ? `${CONTROL_BRANCH} reads ${control.state}, ${control.why}` : why}). Nothing was cancelled.`);
    return { code: 2, rows: [] };
  }

  const rows = [];
  for (const run of runs) {
    const row = { id: run.id, workflow: WORKFLOWS[run.path], branch: run.head_branch, ...await considerRun(api, repo, run, refs, dryRun) };
    rows.push(row);
    const line = `run ${row.id} · ${row.workflow} · ${row.branch} · ${row.verdict}${row.detail ? ` (${row.detail})` : ''}`;
    log(row.verdict === 'cancel refused' ? `::warning::${line}` : line);
  }
  const count = {};
  for (const r of rows) count[r.verdict] = (count[r.verdict] ?? 0) + 1;
  log(`${dryRun ? 'dry run, nothing cancelled: ' : ''}${rows.length} unfinished run(s), ${refs.size} queue branch(es): ${Object.entries(count).map(([v, n]) => `${n} ${v}`).join(', ') || 'nothing to consider'}.`);
  return { code: 0, rows };
}

// ── Transport ──────────────────────────────────────────────────────────────

/**
 * `api(method, path)` → `{ status, body }`; `body` is undefined when it is not
 * JSON. A GET is retried on 5xx, 429 and 403 (a secondary rate limit); a cancel
 * is sent once, straight after the read that allows it. ⛔ The token is never printed.
 */
export function makeApi({ env = process.env, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  const base = env.GITHUB_API_URL || 'https://api.github.com';
  return async (method, path) => {
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetchImpl(`${base}/${path}`, {
        method,
        signal: AbortSignal.timeout(20_000),
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'objectstack-cancel-stale-queue-runs',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      });
      if (method === 'GET' && attempt < 3 && (res.status >= 500 || res.status === 429 || res.status === 403)) {
        await sleep(1000 * attempt);
        continue;
      }
      let body;
      try { body = JSON.parse(await res.text()); } catch { body = undefined; }
      return { status: res.status, body };
    }
  };
}

// ── Self-test ──────────────────────────────────────────────────────────────
//
// Offline: one in-memory GitHub. Roster and floor per AGENTS.md "Writing a
// `--self-test`".

const SELF_TEST_BATTERIES = Object.freeze({
  'dead and live groups': 5,
  'read order: a group born during the look is not dead': 2,
  'an unreadable branch cancels nothing': 7,
  'the branch lists that prove nothing': 5,
  'a run that holds a red is left alone': 7,
  'a job list not read whole cancels nothing': 5,
  'scope: event, workflow, branch prefix, status': 6,
  'run listing: every page, and a gap is said': 5,
  'cancel: 409 and a refusal do not stop the rest': 5,
  'transport: encoding, retries, the token': 5,
});
const SELF_TEST_BATTERY_FLOOR = 10;

let selfTestReachedVerdict = false;

const CI = '.github/workflows/ci.yml';
const LINT = '.github/workflows/lint.yml';
const SHA = 'a'.repeat(40);
const group = (n) => `gh-readonly-queue/main/pr-${n}-${SHA}`;
const mkRun = (id, n, over = {}) => ({ id, path: CI, event: 'merge_group', status: 'in_progress', head_branch: group(n), ...over });
const mkJob = (id, conclusion, over = {}) => ({ id, name: `job ${id}`, conclusion, steps: [], ...over });
const NOT_FOUND = { status: 404, body: { message: 'Not Found' } };

/**
 * An in-memory GitHub. `runs`, `branches` (the live queue branches) and `jobs`
 * (by run id) are the state; `on(method, path, n)` overrides one answer.
 */
function fakeGitHub({ runs = [], branches = [], jobs = {}, on = () => undefined }) {
  const calls = [];
  const live = new Set(['main', ...branches]);
  const page = (rows, key, q) => {
    const at = (Number(q.get('page')) - 1) * Number(q.get('per_page'));
    return { status: 200, body: { total_count: rows.length, [key]: rows.slice(at, at + Number(q.get('per_page'))) } };
  };
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    const forced = on(method, path, live);
    if (forced) return forced;
    const url = new URL(path, 'https://api.test/');
    const p = url.pathname.replace('/repos/o/r/', '');
    let m;
    if (p === 'actions/runs') return page(runs.filter((r) => r.status === url.searchParams.get('status')), 'workflow_runs', url.searchParams);
    if ((m = /^actions\/runs\/(\d+)\/jobs$/.exec(p))) return page(jobs[m[1]] ?? [], 'jobs', url.searchParams);
    if ((m = /^git\/matching-refs\/(.+)$/.exec(p))) {
      return { status: 200, body: [...live].map((b) => ({ ref: `refs/heads/${b}` })).filter((r) => r.ref.startsWith(`refs/${m[1]}`)) };
    }
    if ((m = /^git\/ref\/heads\/(.+)$/.exec(p))) {
      const b = decodeURIComponent(m[1]);
      return live.has(b) ? { status: 200, body: { ref: `refs/heads/${b}` } } : NOT_FOUND;
    }
    if (method === 'POST' && /^actions\/runs\/\d+\/cancel$/.test(p)) return { status: 202, body: {} };
    throw new Error(`unmodelled call ${method} ${path}`);
  };
  return { api, calls };
}

async function look(state, opts = {}) {
  const gh = fakeGitHub(state);
  const lines = [];
  const { code, rows } = await sweep({ api: gh.api, repo: 'o/r', log: (l) => lines.push(l), ...opts });
  return {
    code,
    lines,
    calls: gh.calls,
    verdict: Object.fromEntries(rows.map((r) => [r.id, r.verdict])),
    cancelled: gh.calls.filter((c) => c.startsWith('POST')).map((c) => Number(/runs\/(\d+)\/cancel$/.exec(c)[1])),
  };
}

async function selfTest() {
  const failures = [];
  const seen = new Map();
  let checked = 0;
  const t = (battery, label, ok) => {
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    checked += 1;
    if (!ok) failures.push(`[${battery}] ${label}`);
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isRef = (path) => path.includes('/git/ref/heads/gh-readonly-queue/');

  {
    const B = 'dead and live groups';
    const state = { runs: [mkRun(1, 10), mkRun(2, 10, { path: LINT, status: 'queued' }), mkRun(3, 11)], branches: [group(11)] };
    const r = await look(state);
    t(B, 'both runs of the dead group are cancelled, the live group is not', same(r.cancelled, [1, 2]) && r.verdict[3] === 'live');
    t(B, 'the look exits 0', r.code === 0);
    t(B, 'every run gets one line with its id, workflow, branch and verdict',
      r.lines.includes(`run 2 · Lint & Type Check · ${group(10)} · cancelled`) && r.lines.includes(`run 3 · CI · ${group(11)} · live`));
    const dry = await look(state, { dryRun: true });
    t(B, 'a dry run sends no cancel and says what it would do', same(dry.cancelled, []) && dry.verdict[1] === 'would cancel');
    const other = await look({ runs: [mkRun(1, 10)], branches: [`${group(10)}-again`, `gh-readonly-queue/main/pr-100-${SHA}`] });
    t(B, 'a branch that only starts the same is not a match', same(other.cancelled, [1]));
  }

  {
    const B = 'read order: a group born during the look is not dead';
    // The group (its branch, then its run) is born right after the look's
    // first call. The fake answers from the state at the time of each call.
    const runs = [];
    let served = 0;
    const r = await look({
      runs,
      branches: [],
      on: (method, path, live) => {
        served += 1;
        if (served === 2) { live.add(group(20)); runs.push(mkRun(1, 20)); }
        // The per-branch read is blinded, so only the order of the two lists protects the group.
        return isRef(path) ? NOT_FOUND : undefined;
      },
    });
    t(B, 'the newborn group is not cancelled', same(r.cancelled, []) && r.verdict[1] === 'live');
    const first = r.calls.findIndex((c) => c.includes('/git/'));
    const last = r.calls.findLastIndex((c) => c.includes('actions/runs?'));
    t(B, 'the last run listing is read before the first branch', last >= 0 && first > last);
  }

  {
    const B = 'an unreadable branch cancels nothing';
    const answers = {
      'HTTP 500': { status: 500, body: { message: 'Server Error' } },
      'HTTP 403': { status: 403, body: { message: 'Forbidden' } },
      'a network error': () => { throw new Error('ECONNRESET'); },
      'a 200 that is not JSON': { status: 200, body: undefined },
      'a 200 that names another ref': { status: 200, body: { ref: `refs/heads/${group(30)}-again` } },
      'a 404 that is not the API\'s own': { status: 404, body: undefined },
    };
    for (const [label, answer] of Object.entries(answers)) {
      const r = await look({
        runs: [mkRun(1, 30)],
        on: (method, path) => (isRef(path) ? (typeof answer === 'function' ? answer() : answer) : undefined),
      });
      t(B, label, same(r.cancelled, []) && r.verdict[1] === 'unreadable' && r.code === 0);
    }
    const back = await look({
      runs: [mkRun(1, 30)],
      branches: [group(30)],
      on: (method, path) => (path.includes('matching-refs') ? { status: 200, body: [] } : undefined),
    });
    t(B, 'a branch that is there on the second read is live', same(back.cancelled, []) && back.verdict[1] === 'live');
  }

  {
    const B = 'the branch lists that prove nothing';
    const listAnswer = (answer) => ({ runs: [mkRun(1, 40)], on: (method, path) => (path.includes('matching-refs') ? answer : undefined) });
    for (const [label, answer] of Object.entries({
      'HTTP 502': { status: 502, body: undefined },
      'not a list': { status: 200, body: { message: 'ok' } },
      'a row without a ref': { status: 200, body: [{}] },
    })) {
      const r = await look(listAnswer(answer));
      t(B, `${label}: exit 2, nothing cancelled`, r.code === 2 && same(r.cancelled, []));
    }
    const blind = await look({ runs: [mkRun(1, 40)], on: (method, path) => (path.includes('/git/ref/') ? NOT_FOUND : undefined) });
    t(B, 'a refs API that answers 404 for `main` too: exit 2, nothing cancelled', blind.code === 2 && same(blind.cancelled, []));
    const empty = await look({ runs: [mkRun(1, 40)], branches: [] });
    t(B, 'an empty list alone does not cancel: the run\'s own branch is read first',
      same(empty.cancelled, [1]) && empty.calls.at(-1).startsWith('POST') && empty.calls.at(-2).includes(`/git/ref/heads/${group(40)}`));
  }

  {
    const B = 'a run that holds a red is left alone';
    for (const conclusion of ['failure', 'timed_out', 'startup_failure', 'action_required', 'cancelled']) {
      const r = await look({ runs: [mkRun(1, 50)], jobs: { 1: [mkJob(1, 'success'), mkJob(2, conclusion), mkJob(3, null)] } });
      t(B, conclusion, same(r.cancelled, []) && r.verdict[1] === 'holds a red');
    }
    const step = await look({ runs: [mkRun(1, 50)], jobs: { 1: [mkJob(1, null, { steps: [{ name: 'Test', conclusion: 'failure' }] })] } });
    t(B, 'a running job with a failed step', same(step.cancelled, []) && step.verdict[1] === 'holds a red');
    const clean = await look({ runs: [mkRun(1, 50)], jobs: { 1: ['success', 'skipped', 'neutral', null].map((c, i) => mkJob(i + 1, c)) } });
    t(B, 'success, skipped, neutral and unfinished are not red', same(clean.cancelled, [1]));
  }

  {
    const B = 'a job list not read whole cancels nothing';
    const isJobs = (path) => path.includes('/jobs?');
    for (const [label, answer] of Object.entries({
      'HTTP 500': { status: 500, body: undefined },
      'no job array': { status: 200, body: { total_count: 0 } },
      'fewer rows than its own total': { status: 200, body: { total_count: 2, jobs: [mkJob(1, 'success')] } },
      'no total': { status: 200, body: { jobs: [mkJob(1, 'success')] } },
    })) {
      const r = await look({ runs: [mkRun(1, 60)], on: (method, path) => (isJobs(path) ? answer : undefined) });
      t(B, label, same(r.cancelled, []) && r.verdict[1] === 'unreadable');
    }
    const many = Array.from({ length: 130 }, (_, i) => mkJob(i + 1, i === 129 ? 'failure' : 'success'));
    const paged = await look({ runs: [mkRun(1, 60)], jobs: { 1: many } });
    t(B, 'a red on the second page is seen', same(paged.cancelled, []) && paged.verdict[1] === 'holds a red');
  }

  {
    const B = 'scope: event, workflow, branch prefix, status';
    const outside = async (over) => {
      // Served on every status listing, so only the scope check can refuse it.
      const run = mkRun(1, 70, over);
      const r = await look({ on: (method, path) => (path.includes('actions/runs?') ? { status: 200, body: { total_count: 1, workflow_runs: [run] } } : undefined) });
      return same(r.cancelled, []) && r.code === 0 && same(r.verdict, {});
    };
    t(B, 'a pull_request run', await outside({ event: 'pull_request' }));
    t(B, 'another workflow', await outside({ path: '.github/workflows/governed-surface-guard.yml' }));
    t(B, 'a branch outside the queue', await outside({ head_branch: 'feature/gh-readonly-queue/x' }));
    t(B, 'a run without a branch', await outside({ head_branch: null }));
    t(B, 'a finished run', await outside({ status: 'completed' }));
    const every = await look({ runs: UNFINISHED.map((status, i) => mkRun(i + 1, 70, { status })) });
    t(B, 'every unfinished status is asked for', every.cancelled.length === UNFINISHED.length);
  }

  {
    const B = 'run listing: every page, and a gap is said';
    const lots = await look({ runs: Array.from({ length: 130 }, (_, i) => mkRun(i + 1, 80)) });
    t(B, 'the second page is read', lots.cancelled.length === 130 && !lots.lines.some((l) => l.includes('not complete')));
    const isQueued = (path) => path.includes('status=queued');
    const gap = await look({ runs: [mkRun(1, 80)], on: (method, path) => (isQueued(path) ? { status: 502, body: undefined } : undefined) });
    t(B, 'one unread status is said in the log and the rest still runs', gap.code === 0 && same(gap.cancelled, [1]) && gap.lines.some((l) => l.includes('not complete (queued: HTTP 502)')));
    const short = await look({ on: (method, path) => (isQueued(path) ? { status: 200, body: { total_count: 9, workflow_runs: [mkRun(1, 80, { status: 'queued' })] } } : undefined) });
    t(B, 'a short listing is said in the log', short.lines.some((l) => l.includes('1 of 9 listed')));
    const none = await look({ on: (method, path) => (path.includes('actions/runs?') ? { status: 500, body: undefined } : undefined) });
    t(B, 'no listing at all: exit 2', none.code === 2);
    const idle = await look({});
    t(B, 'an idle queue: exit 0', idle.code === 0 && same(idle.cancelled, []));
  }

  {
    const B = 'cancel: 409 and a refusal do not stop the rest';
    const answers = {
      1: () => ({ status: 409, body: { message: 'Cannot cancel a workflow run that is completed.' } }),
      2: () => ({ status: 500, body: undefined }),
      3: () => { throw new Error('ETIMEDOUT'); },
    };
    const r = await look({
      runs: [1, 2, 3, 4].map((id) => mkRun(id, 90)),
      on: (method, path) => (method === 'POST' ? answers[/runs\/(\d+)\//.exec(path)[1]]?.() : undefined),
    });
    t(B, '409 reads as already finished', r.verdict[1] === 'already finished');
    t(B, 'a 500 and a network error are refusals', r.verdict[2] === 'cancel refused' && r.verdict[3] === 'cancel refused');
    t(B, 'the run after them is still cancelled', r.verdict[4] === 'cancelled');
    t(B, 'the look still exits 0, with a warning per refusal', r.code === 0 && r.lines.filter((l) => l.startsWith('::warning::run ')).length === 2);
    t(B, 'the ordinary cancel endpoint, once per run', r.calls.filter((c) => c.startsWith('POST')).every((c, i) => c === `POST repos/o/r/actions/runs/${i + 1}/cancel`));
  }

  {
    const B = 'transport: encoding, retries, the token';
    const odd = await look({ runs: [mkRun(1, 1, { head_branch: 'gh-readonly-queue/a?b#c/pr-1' })] });
    t(B, 'a ref is encoded segment by segment', odd.calls.includes('GET repos/o/r/git/ref/heads/gh-readonly-queue/a%3Fb%23c/pr-1'));
    const wire = (statuses) => {
      const sent = [];
      const api = makeApi({
        env: { GITHUB_TOKEN: 'tok', GITHUB_API_URL: 'https://api.test' },
        sleep: async () => {},
        fetchImpl: async (url, init) => { sent.push([init.method, url, init.headers.authorization]); return { status: statuses.shift(), text: async () => '{"ok":true}' }; },
      });
      return { api, sent };
    };
    const get = wire([502, 200]);
    t(B, 'a GET is retried on a 502', (await get.api('GET', 'x')).status === 200 && get.sent.length === 2);
    const spent = wire([500, 500, 500]);
    t(B, 'and gives up as that status', (await spent.api('GET', 'x')).status === 500 && spent.sent.length === 3);
    const post = wire([500, 202]);
    t(B, 'a cancel is sent once', (await post.api('POST', 'x')).status === 500 && post.sent.length === 1);
    t(B, 'the token travels in the header only', get.sent.every(([, url, auth]) => url === 'https://api.test/x' && auth === 'Bearer tok'));
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    failures.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  }
  for (const [name, count] of seen) {
    if (!declared.includes(name)) failures.push(`battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES`);
  }
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      failures.push(`battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}; ⛔ never lower the number`);
    }
  }

  if (failures.length > 0) {
    console.error(`✗ cancel-stale-queue-runs --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ cancel-stale-queue-runs --self-test: ${checked} assertions across ${declared.length} floored batteries.`);
  selfTestReachedVerdict = true;
}

// ── CLI ────────────────────────────────────────────────────────────────────

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ cancel-stale-queue-runs self-test: selfTest() returned without reaching its verdict, so it proves nothing.');
      process.exit(1);
    }
  } else {
    const at = argv.indexOf('--repo');
    const repo = (at >= 0 ? argv[at + 1] : process.env.GITHUB_REPOSITORY) ?? '';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      console.error('cancel-stale-queue-runs: name the repository with --repo OWNER/NAME or GITHUB_REPOSITORY.');
      process.exit(2);
    }
    process.exitCode = (await sweep({ api: makeApi(), repo, dryRun: argv.includes('--dry-run') })).code;
  }
}
