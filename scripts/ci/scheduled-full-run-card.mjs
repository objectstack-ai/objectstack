#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// scheduled-full-run-card -- the API plumbing of `scheduled-full-run-card.yml`'s
// "File or refresh the card" step (#26086).
//
//   node scripts/ci/scheduled-full-run-card.mjs --self-test
//
// The step used to carry this body inline, as an `actions/github-script`
// `script:` block. It now imports this module and calls `fileCardStep` with the
// same `github` / `context` / `core` the action hands any script, so the token,
// the step's `retries:` policy and its `permissions:` are exactly what they
// were. The decision half (identity, de-dup, body, stale-block swap) was
// already in `./scheduled-full-run.mjs` and is untouched; what moved is the
// half the workflow header calls "the API paging and the event guard": the
// previous-green lookup, the compare range, and the callbacks wired into
// `fileOrRefreshCard`.
//
// Moved byte-for-byte except two spellings: the module is a static import
// instead of an `import()` off `$GITHUB_WORKSPACE`, and `sweptAt` reads an
// injectable clock (`now`, default `new Date()`) so the self-test can pin the
// body. The self-test's expected values were captured by running the INLINE
// body (main at 6390fe52) under the same doubles before the move.
//
// Dependency-free on purpose, like `./scheduled-full-run.mjs`: the job runs off
// a bare checkout with no install step.
//
// `snapshotCardStep` is the second step body here (ADR-0125, amendment of
// 2026-11-06): release.yml's `snapshot-next-card` job hands it the same
// `github` / `context` / `core`, plus the two upstream jobs' results and the
// preflight's `refusal`, `reason` and `commit` outputs in its environment, and
// it files or refreshes the `next` snapshot lane's one card through the SAME
// `fileOrRefreshCard` and the same callbacks -- no second filer. The case
// (`snapshotCardCase`), the identity and the body are the decision module's;
// what is here is the plumbing, driven offline by the self-test below.
//
// `CI` and `Lint & Type Check` reach `fileCardStep` through
// `./main-push-red.mjs`, which has their failed jobs run once more first
// (#47244). The workflow's `file` job hands it the nightly workflows alone.

import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';
import * as mod from './scheduled-full-run.mjs';

/** The thin callbacks over the API that `fileOrRefreshCard` is wired with, for every card (`./main-push-red.mjs` too). */
export function cardCallbacks({ github, owner, repo }) {
  return {
    listPage: async (page) => {
      const res = await github.rest.issues.listForRepo({
        owner, repo, state: 'open', sort: 'created', direction: 'asc', per_page: 100, page,
      });
      return res.data;
    },
    updateIssue: async ({ number, body: b }) => {
      await github.rest.issues.update({ owner, repo, issue_number: number, body: b });
    },
    createIssue: async ({ title, body: b, labels }) => {
      // Additive on create; ⛔ nothing here ever replaces a whole
      // label set (`check:whole-set-label-write` refuses that verb).
      const res = await github.rest.issues.create({ owner, repo, title, body: b, labels });
      return { number: res.data.number };
    },
    // Read only for a card carrying `pm:blocked`.
    listComments: async ({ number, page, perPage }) => {
      const res = await github.rest.issues.listComments({
        owner, repo, issue_number: number, per_page: perPage, page,
      });
      return res.data;
    },
    getIssue: async ({ repo: target, number }) => {
      const [targetOwner, targetRepo] = target.split('/');
      const res = await github.rest.issues.get({ owner: targetOwner, repo: targetRepo, issue_number: number });
      // A PR number answers `closed` merged or not; `merged_at` tells them apart.
      const pr = res.data.pull_request ? { pull_request: { merged_at: res.data.pull_request.merged_at ?? null } } : {};
      return { state: res.data.state, closed_at: res.data.closed_at, ...pr };
    },
    // The swap: an additive POST and ONE remove by name.
    addLabels: async ({ number, labels }) => {
      await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels });
    },
    removeLabel: async ({ number, name }) => {
      await github.rest.issues.removeLabel({ owner, repo, issue_number: number, name });
    },
  };
}

/**
 * The `next` snapshot card step (release.yml `snapshot-next-card`). The case is
 * judged HERE as well as in the job's `if:` -- belt and braces -- from the
 * environment the job hands it: `SNAPSHOT_CARD_PREFLIGHT_RESULT`,
 * `SNAPSHOT_CARD_PREFLIGHT_REFUSAL`, `SNAPSHOT_CARD_SNAPSHOT_RESULT`,
 * `SNAPSHOT_CARD_SNAPSHOT_REFUSAL`, `SNAPSHOT_CARD_REASON`,
 * `SNAPSHOT_CARD_COMMIT`, `SNAPSHOT_CARD_VERSION`, `SNAPSHOT_CARD_PUBLISH_MODE`.
 * A run that is no case (a success, a quiet skip, an expected refusal refused
 * loudly on a dispatch, a snapshot nobody approved, an automatic re-run the
 * guard step withheld) reads nothing and writes nothing.
 */
export async function snapshotCardStep({ github, context, core, env = process.env, now = () => new Date() }) {
  const { owner, repo } = context.repo;
  const kind = mod.snapshotCardCase({
    preflightResult: env.SNAPSHOT_CARD_PREFLIGHT_RESULT,
    preflightRefusal: env.SNAPSHOT_CARD_PREFLIGHT_REFUSAL ?? '',
    snapshotResult: env.SNAPSHOT_CARD_SNAPSHOT_RESULT,
    snapshotRefusal: env.SNAPSHOT_CARD_SNAPSHOT_REFUSAL ?? '',
    version: env.SNAPSHOT_CARD_VERSION ?? '',
  });
  if (kind === null) {
    core.info(
      `nothing to file: preflight ${env.SNAPSHOT_CARD_PREFLIGHT_RESULT ?? 'unset'} (refusal '${env.SNAPSHOT_CARD_PREFLIGHT_REFUSAL ?? ''}'), ` +
        `snapshot ${env.SNAPSHOT_CARD_SNAPSHOT_RESULT ?? 'unset'} -- a success, a quiet skip, an expected refusal or a withheld automatic run files no card`,
    );
    core.setOutput('action', 'none');
    return;
  }
  const identity = mod.snapshotCardIdentity();
  const runUrl = `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;
  const body = mod.renderSnapshotCardBody({
    identity,
    kind,
    reason: env.SNAPSHOT_CARD_REASON ?? '',
    runUrl,
    commit: env.SNAPSHOT_CARD_COMMIT ?? '',
    event: context.eventName,
    sweptAt: now().toISOString(),
    version: env.SNAPSHOT_CARD_VERSION ?? '',
    publishMode: env.SNAPSHOT_CARD_PUBLISH_MODE ?? '',
  });
  const outcome = await mod.fileOrRefreshCard({
    identity,
    body,
    ownerRepo: `${owner}/${repo}`,
    perPage: 100,
    maxPages: 10,
    ...cardCallbacks({ github, owner, repo }),
  });
  core.info(`${outcome.action} ${identity.marker} card #${outcome.number} (${body.length} chars)`);
  if (outcome.block) core.info(`block: ${outcome.blockSummary}`);
  core.notice(`the next snapshot lane reports a ${kind} — card #${outcome.number} ${outcome.action}.`);
  core.setOutput('action', outcome.action);
  core.setOutput('number', String(outcome.number));
  core.setOutput('case', kind);
}

/**
 * The step body. `github` / `context` / `core` are the ones
 * `actions/github-script` passes; `now` exists for the self-test.
 *
 * `judged` is `./main-push-red.mjs`'s, for a workflow whose failed jobs are run
 * once more first (#47244): the attempt that is red, its jobs over their limit,
 * and the lines that say how often it was tried. Without it (the nightly
 * workflows) the run is the event's, and one red is enough.
 */
export async function fileCardStep({ github, context, core, now = () => new Date(), judged = null }) {
  const { owner, repo } = context.repo;
  const run = judged?.run ?? context.payload.workflow_run;

  // A run without a job never started, whatever GitHub calls its end. A red run
  // whose jobs cannot be read is still red, and its card is filed.
  const cancelled = run.conclusion === 'cancelled';
  const jobs = judged || run.conclusion === 'startup_failure' ? [] : await mod.attemptJobs({ github, owner, repo, run }).catch((error) => {
    if (cancelled) throw error;
    core.info(`the jobs of ${run.name} run ${run.id} could not be read (${error.message}); the run ended ${run.conclusion}, and the card is written without them`);
    return null;
  });
  const neverStarted = !judged && jobs?.length === 0;
  const overLimit = judged?.overLimit ?? (cancelled && !neverStarted ? await mod.jobsOverTheirLimit({ github, owner, repo, run, jobs }) : []);
  if (cancelled && !neverStarted && overLimit.length === 0) {
    core.info(`nothing to file: ${run.name} was cancelled by a person or a newer run -- no job reached its own time limit`);
    core.setOutput('action', 'none');
    return;
  }

  const identity = mod.cardIdentity(run.name);
  const runUrl = run.html_url;

  // The previous GREEN scheduled run of THIS workflow. `status:
  // 'success'` is the filter that matters: a cancelled or a red
  // earlier run is not a point the tree was known good at, so a range
  // measured from one would name commits that were already suspect.
  let previousGreen = null;
  let commits = [];
  let compareUrl = null;
  let commitsTruncated = false;
  let rangeNote = null;
  try {
    const previous = await github.rest.actions.listWorkflowRuns({
      owner, repo,
      workflow_id: run.workflow_id,
      event: 'schedule',
      branch: 'main',
      status: 'success',
      per_page: 1,
    });
    const hit = previous.data.workflow_runs?.[0];
    if (hit) previousGreen = { run_id: hit.id, head_sha: hit.head_sha };
    else rangeNote = 'No previous GREEN `schedule` run of this workflow is in the API window — either this is the first one, or every scheduled run in the window was red.';
  } catch (error) {
    rangeNote = `The previous-green lookup failed (${error.message}).`;
  }

  if (previousGreen) {
    try {
      const cmp = await github.rest.repos.compareCommitsWithBasehead({
        owner, repo,
        basehead: `${previousGreen.head_sha}...${run.head_sha}`,
      });
      commits = (cmp.data.commits ?? []).map((c) => ({
        sha: c.sha,
        title: String(c.commit?.message ?? '').split('\n')[0],
      }));
      compareUrl = cmp.data.html_url ?? null;
      // The compare endpoint caps at 250 commits. Saying so beats
      // presenting a truncated list as the whole hour.
      commitsTruncated = (cmp.data.total_commits ?? commits.length) > commits.length;
    } catch (error) {
      // ⛔ Do NOT fall through to "nothing landed": that string is the
      // FLAKE reading, and a failed lookup is not evidence of an
      // empty range. Drop the range entirely and say why.
      previousGreen = null;
      rangeNote = `The commit range could not be read (${error.message}).`;
    }
  }

  const body = mod.renderBody({
    identity,
    runUrl,
    headSha: run.head_sha,
    conclusion: run.conclusion,
    sweptAt: now().toISOString(),
    previousGreen,
    commits,
    compareUrl,
    commitsTruncated,
    rangeNote,
    overLimit,
    neverStarted,
    tries: judged?.tries,
  });

  // The DECISION is the module's, driven offline by its self-test
  // against a mutable board (one red run files one card; the next
  // refreshes it and files no second; a refresh of a card whose
  // every blocker is a closed LOCAL card, a PR one merged, moves
  // `pm:blocked` to `pm:queue`). What is left here is thin callbacks
  // over the API.
  const outcome = await mod.fileOrRefreshCard({
    identity,
    body,
    ownerRepo: `${owner}/${repo}`,
    perPage: 100,
    maxPages: 10,
    ...cardCallbacks({ github, owner, repo }),
  });

  core.info(`${outcome.action} ${identity.marker} card #${outcome.number} (${body.length} chars)`);
  if (outcome.block) core.info(`block: ${outcome.blockSummary}`);
  const moved = outcome.block === 'expired' ? ' (every blocker closed: pm:blocked moved to pm:queue)' : '';
  core.notice(`${run.name} ${neverStarted ? 'never started' : 'is red'} on the scheduled full run — card #${outcome.number} ${outcome.action}${moved}.`);
  core.setOutput('action', outcome.action);
  core.setOutput('number', String(outcome.number));
}

// ── Self-test ────────────────────────────────────────────────────────────────
//
// The job only runs on a RED scheduled run of a watched workflow, from the
// default branch, so nothing on a pull request can exercise it. Each case below
// drives `fileCardStep` under doubles of `github` / `context` / `core` and pins
// three things: the API calls it makes (in order, with their parameters), the
// body it hands `issues.create` / `issues.update` -- as the exact
// `renderBody(...)` arguments, so a wording change in `./scheduled-full-run.mjs`
// does not red this file but a change to what the plumbing passes it does -- and
// what it reports through `core`. An API the doubles do not model throws AND is
// recorded, and every case fails on that record: the step's own `catch` blocks
// would otherwise absorb it into a degradation path and the case would pass
// over a branch it never meant to take.

const SHA = (c) => c.repeat(40);
const OWNER_REPO = { owner: 'objectstack-ai', repo: 'objectstack' };
const FIXED_NOW = new Date('2026-10-27T01:00:00.000Z');
const httpError = (status, message) => Object.assign(new Error(message), { status });

const watchedRun = (over = {}) => ({
  name: 'CI',
  workflow_id: 77,
  id: 900,
  run_attempt: 1,
  html_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/900',
  head_sha: SHA('b'),
  conclusion: 'failure',
  ...over,
});
const previousGreenRun = { data: { workflow_runs: [{ id: 800, head_sha: SHA('a') }] } };
const compareOf = (n, total = n) => ({
  data: {
    commits: Array.from({ length: n }, (_, i) => ({
      sha: SHA(String(i + 1)),
      commit: { message: `feat: change ${i + 1}\n\nbody` },
    })),
    html_url: 'https://github.com/objectstack-ai/objectstack/compare/x...y',
    total_commits: total,
  },
});
const commitsOf = (n) => Array.from({ length: n }, (_, i) => ({ sha: SHA(String(i + 1)), title: `feat: change ${i + 1}` }));
const COMPARE_URL = 'https://github.com/objectstack-ai/objectstack/compare/x...y';
const LOOKUP = {
  api: 'actions.listWorkflowRuns',
  params: { ...OWNER_REPO, workflow_id: 77, event: 'schedule', branch: 'main', status: 'success', per_page: 1 },
};
const COMPARE = { api: 'repos.compareCommitsWithBasehead', params: { ...OWNER_REPO, basehead: `${SHA('a')}...${SHA('b')}` } };
const SCAN = {
  api: 'issues.listForRepo',
  params: { ...OWNER_REPO, state: 'open', sort: 'created', direction: 'asc', per_page: 100, page: 1 },
};
const created = (number, name = 'CI', what = 'is red') => [
  { info: `filed ${mod.cardIdentity(name).marker} card #${number}` },
  { notice: `${name} ${what} on the scheduled full run — card #${number} filed.` },
  { output: ['action', 'filed'] },
  { output: ['number', String(number)] },
];
const createCall = (name = 'CI') => ({
  api: 'issues.create',
  params: { ...OWNER_REPO, title: mod.cardIdentity(name).title, labels: ['bug', 'domain:devx', 'priority:p0'] },
});

/** The `renderBody` arguments the step must compute for a case. */
const renderArgs = (over = {}) => ({
  identity: mod.cardIdentity(over.name ?? 'CI'),
  runUrl: watchedRun().html_url,
  headSha: SHA('b'),
  conclusion: 'failure',
  sweptAt: FIXED_NOW.toISOString(),
  previousGreen: { run_id: 800, head_sha: SHA('a') },
  commits: [],
  compareUrl: null,
  commitsTruncated: false,
  rangeNote: null,
  overLimit: [],
  neverStarted: false,
  ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'name')),
});

// CANCELLED runs. The jobs and the annotation texts are recorded readings:
// the `UI Coverage` night of 2026-12-26 (run 51908730089, six shards at their
// limit) and a `CI` run a newer one replaced (run 39991574823, attempt 2).
const LIMIT = (minutes) => `The job has exceeded the maximum execution time of ${minutes}m0s`;
const CANCELED = { annotation_level: 'failure', message: 'The operation was canceled.' };
const REPLACED = 'Canceling since a higher priority waiting request for ci-CI-schedule-refs/heads/main exists';
const STOPPED = 'The run was canceled by @octocat.';
// Job 111979038621: GitHub gave up looking for a machine.
const NO_RUNNER = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const cutRun = (over = {}) => watchedRun({ id: 51908730089, run_attempt: 1, conclusion: 'cancelled', ...over });
const jobOf = (id, name, conclusion) => ({ id, name, conclusion });
const jobsPage = (jobs) => async () => ({ data: { total_count: jobs.length, jobs } });
/** Annotations per check run id; an id the case does not list is an unmodelled read. */
const annotationsOf = (byId) => async ({ check_run_id: id }) => {
  if (!Object.hasOwn(byId, id)) throw new Error(`self-test: no annotations recorded for check run ${id}`);
  return { data: [{ annotation_level: 'failure', message: byId[id] }, CANCELED] };
};
const jobsCall = (page = 1, run = cutRun()) => ({
  api: 'actions.listJobsForWorkflowRunAttempt',
  params: { ...OWNER_REPO, run_id: run.id, attempt_number: run.run_attempt, per_page: 100, page },
});
/** A red run that ran: the step asks whether it has a job at all. */
const ONE_RED_JOB = jobsPage([jobOf(301, 'Test Core (1/6)', 'failure')]);
const annotationsCall = (id) => ({ api: 'checks.listAnnotations', params: { ...OWNER_REPO, check_run_id: id, per_page: 100 } });
const cancelledByChoice = (name) => [
  { info: `nothing to file: ${name} was cancelled by a person or a newer run -- no job reached its own time limit` },
  { output: ['action', 'none'] },
];
const shardJob = (n, conclusion) => jobOf(100 + n, `Test UI (coverage shard ${n}/8)`, conclusion);
const CUT_SHARDS = [1, 2, 3, 6, 7, 8];

const SELF_TEST_CASES = [
  {
    label: 'cancelled: shards cut off by their own time limit file one card that names each of them',
    run: cutRun({ name: 'UI Coverage' }),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => shardJob(n, CUT_SHARDS.includes(n) ? 'cancelled' : 'success')),
        jobOf(109, 'Test UI (coverage)', 'failure'),
      ]),
      'checks.listAnnotations': annotationsOf(Object.fromEntries(CUT_SHARDS.map((n) => [100 + n, LIMIT(40)]))),
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(2),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 511 } }),
    },
    calls: [jobsCall(), ...CUT_SHARDS.map((n) => annotationsCall(100 + n)), LOOKUP, COMPARE, SCAN, createCall('UI Coverage')],
    body: renderArgs({
      name: 'UI Coverage',
      conclusion: 'cancelled',
      commits: commitsOf(2),
      compareUrl: COMPARE_URL,
      overLimit: CUT_SHARDS.map((n) => ({ name: `Test UI (coverage shard ${n}/8)`, detail: LIMIT(40) })),
    }),
    reports: created(511, 'UI Coverage'),
  },
  {
    label: 'cancelled: a run that a newer run replaced files nothing and reads no board',
    run: cutRun({ id: 39991574823, run_attempt: 2 }),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([jobOf(201, 'Test Core (3/6)', 'success'), jobOf(202, 'Test Core (4/6)', 'cancelled')]),
      'checks.listAnnotations': annotationsOf({ 202: REPLACED }),
    },
    calls: [jobsCall(1, cutRun({ id: 39991574823, run_attempt: 2 })), annotationsCall(202)],
    body: null,
    reports: cancelledByChoice('CI'),
  },
  {
    label: 'cancelled: a run that a person stopped files nothing',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'cancelled')]),
      'checks.listAnnotations': annotationsOf({ 101: STOPPED }),
    },
    calls: [jobsCall(), annotationsCall(101)],
    body: null,
    reports: cancelledByChoice('CI'),
  },
  {
    label: 'cancelled: one job over its limit on the second page of jobs is found beside one a newer run replaced',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': async ({ page }) => ({
        data: {
          jobs: page === 1
            ? [jobOf(202, 'Test Core (4/6)', 'cancelled'), ...Array.from({ length: 99 }, (_, i) => jobOf(300 + i, `job ${i}`, 'success'))]
            : [jobOf(401, 'Test UI', 'cancelled')],
        },
      }),
      'checks.listAnnotations': annotationsOf({ 202: REPLACED, 401: LIMIT(10) }),
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 512 } }),
    },
    calls: [jobsCall(1), jobsCall(2), annotationsCall(202), annotationsCall(401), LOOKUP, COMPARE, SCAN, createCall()],
    body: renderArgs({ conclusion: 'cancelled', commits: commitsOf(1), compareUrl: COMPARE_URL, overLimit: [{ name: 'Test UI', detail: LIMIT(10) }] }),
    reports: created(512),
  },
  {
    label: 'cancelled: annotations that cannot be read stop the step, with no card and no "nothing to file"',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'cancelled')]),
      'checks.listAnnotations': async () => { throw httpError(403, 'Resource not accessible by integration'); },
    },
    calls: [jobsCall(), annotationsCall(101)],
    throws: 'Resource not accessible by integration',
    body: null,
    reports: [],
  },
  {
    label: 'cancelled: a job that no runner picked up is nobody\'s choice: the step is red and prints what the job said',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'cancelled')]),
      'checks.listAnnotations': async () => ({ data: [{ annotation_level: 'failure', message: NO_RUNNER }] }),
    },
    calls: [jobsCall(), annotationsCall(101)],
    throws: `Test UI (coverage shard 1/8): ${NO_RUNNER}`,
    body: null,
    reports: [],
  },
  {
    label: 'cancelled: jobs with no annotation at all are not read as a choice: the step is red',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'cancelled')]),
      'checks.listAnnotations': async () => ({ data: [] }),
    },
    calls: [jobsCall(), annotationsCall(101)],
    throws: 'Test UI (coverage shard 1/8): the check run carries no annotation at all',
    body: null,
    reports: [],
  },
  {
    label: 'cancelled: a run that lists no cancelled job is red too',
    run: cutRun(),
    api: { 'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'success')]) },
    calls: [jobsCall()],
    throws: 'The run lists no cancelled job.',
    body: null,
    reports: [],
  },
  {
    label: 'cancelled: one job that names who stopped the run answers for the jobs that say nothing',
    run: cutRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([shardJob(1, 'cancelled'), shardJob(2, 'cancelled')]),
      'checks.listAnnotations': async ({ check_run_id: id }) => ({ data: id === 102 ? [{ annotation_level: 'failure', message: STOPPED }] : [] }),
    },
    calls: [jobsCall(), annotationsCall(101), annotationsCall(102)],
    body: null,
    reports: cancelledByChoice('CI'),
  },
  {
    label: 'a red run with a green predecessor and no open card files one card over the compare range',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(2),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 501 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, createCall()],
    body: renderArgs({ commits: commitsOf(2), compareUrl: COMPARE_URL }),
    reports: created(501),
  },
  {
    label: 'no green predecessor in the API window: no compare call, and the body says why there is no range',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => ({ data: { workflow_runs: [] } }),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 502 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, SCAN, createCall()],
    body: renderArgs({
      previousGreen: null,
      rangeNote: 'No previous GREEN `schedule` run of this workflow is in the API window — either this is the first one, or every scheduled run in the window was red.',
    }),
    reports: created(502),
  },
  {
    label: 'a refused previous-green lookup files anyway and names the refusal, never an empty range',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => { throw httpError(503, 'No server is currently available'); },
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 503 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, SCAN, createCall()],
    body: renderArgs({ previousGreen: null, rangeNote: 'The previous-green lookup failed (No server is currently available).' }),
    reports: created(503),
  },
  {
    label: 'a refused compare drops the range entirely rather than reading as "nothing landed"',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => { throw httpError(404, 'Not Found'); },
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 504 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, createCall()],
    body: renderArgs({ previousGreen: null, rangeNote: 'The commit range could not be read (Not Found).' }),
    reports: created(504),
  },
  {
    label: 'a compare past the endpoint cap is marked truncated, and the watched workflow names the card',
    run: watchedRun({ name: 'Lint & Type Check' }),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(3, 300),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 505 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, createCall('Lint & Type Check')],
    body: renderArgs({ name: 'Lint & Type Check', commits: commitsOf(3), compareUrl: COMPARE_URL, commitsTruncated: true }),
    reports: created(505, 'Lint & Type Check'),
  },
  {
    label: 'an open card is refreshed in place: one issues.update, no create, no label write',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({
        data: [{ number: 420, title: mod.cardIdentity('CI').title, body: 'x', state: 'open', labels: [{ name: 'bug' }] }],
      }),
      'issues.update': async () => ({ data: {} }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, { api: 'issues.update', params: { ...OWNER_REPO, issue_number: 420 } }],
    body: renderArgs({ commits: commitsOf(1), compareUrl: COMPARE_URL }),
    reports: [
      { info: `refreshed ${mod.cardIdentity('CI').marker} card #420` },
      { info: 'block: not-blocked' },
      { notice: 'CI is red on the scheduled full run — card #420 refreshed.' },
      { output: ['action', 'refreshed'] },
      { output: ['number', '420'] },
    ],
  },
  {
    label: 'a pm:blocked card whose only blocker closed reaches every callback: comments, issue read, add then remove',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(0),
      'issues.listForRepo': async () => ({
        data: [{
          number: 430,
          title: mod.cardIdentity('CI').title,
          body: 'old\n\nBlocked-by: #600\n',
          state: 'open',
          labels: [{ name: 'bug' }, { name: 'pm:blocked' }],
          assignees: [],
        }],
      }),
      'issues.listComments': async () => ({ data: [{ body: 'a comment' }] }),
      'issues.get': async () => ({ data: { state: 'closed', closed_at: '2026-10-26T20:00:00Z' } }),
      'issues.addLabels': async () => ({ data: [] }),
      'issues.removeLabel': async () => ({ data: [] }),
      'issues.update': async () => ({ data: {} }),
    },
    calls: [
      jobsCall(1, watchedRun()),
      LOOKUP, COMPARE, SCAN,
      { api: 'issues.listComments', params: { ...OWNER_REPO, issue_number: 430, per_page: 100, page: 1 } },
      { api: 'issues.get', params: { ...OWNER_REPO, issue_number: 600 } },
      { api: 'issues.addLabels', params: { ...OWNER_REPO, issue_number: 430, labels: ['pm:queue'] } },
      { api: 'issues.removeLabel', params: { ...OWNER_REPO, issue_number: 430, name: 'pm:blocked' } },
      { api: 'issues.update', params: { ...OWNER_REPO, issue_number: 430 } },
    ],
    // The refreshed body carries the block note `fileOrRefreshCard` puts above
    // the footer; the rendered half is what this step computed.
    body: renderArgs({ compareUrl: COMPARE_URL }),
    blockNote: { verdict: 'expired', resolutions: [{ local: true, number: 600, closedAt: '2026-10-26T20:00:00Z' }] },
    reports: [
      { info: `refreshed ${mod.cardIdentity('CI').marker} card #430` },
      { info: 'block: expired -- #600 closed' },
      { notice: 'CI is red on the scheduled full run — card #430 refreshed (every blocker closed: pm:blocked moved to pm:queue).' },
      { output: ['action', 'refreshed'] },
      { output: ['number', '430'] },
    ],
  },
  {
    label: 'a pm:blocked card whose blocker is a PR closed unmerged is held: the PR shape reaches the judgement, no label write',
    run: watchedRun(),
    api: {
      'actions.listJobsForWorkflowRunAttempt': ONE_RED_JOB,
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(0),
      'issues.listForRepo': async () => ({
        data: [{
          number: 440,
          title: mod.cardIdentity('CI').title,
          body: 'old\n\nBlocked-by: #601\n',
          state: 'open',
          labels: [{ name: 'bug' }, { name: 'pm:blocked' }],
          assignees: [],
        }],
      }),
      'issues.listComments': async () => ({ data: [] }),
      'issues.get': async () => ({
        data: { state: 'closed', closed_at: '2026-10-26T20:00:00Z', pull_request: { merged_at: null } },
      }),
      'issues.update': async () => ({ data: {} }),
    },
    calls: [
      jobsCall(1, watchedRun()),
      LOOKUP, COMPARE, SCAN,
      { api: 'issues.listComments', params: { ...OWNER_REPO, issue_number: 440, per_page: 100, page: 1 } },
      { api: 'issues.get', params: { ...OWNER_REPO, issue_number: 601 } },
      { api: 'issues.update', params: { ...OWNER_REPO, issue_number: 440 } },
    ],
    body: renderArgs({ compareUrl: COMPARE_URL }),
    reports: [
      { info: `refreshed ${mod.cardIdentity('CI').marker} card #440` },
      { info: 'block: held -- #601 closed unmerged (a PR that never landed)' },
      { notice: 'CI is red on the scheduled full run — card #440 refreshed.' },
      { output: ['action', 'refreshed'] },
      { output: ['number', '440'] },
    ],
  },
  {
    label: 'never started: a nightly run that ended startup_failure files a card that says so, and no jobs are asked for',
    run: watchedRun({ name: 'UI Coverage', conclusion: 'startup_failure' }),
    api: {
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 521 } }),
    },
    calls: [LOOKUP, COMPARE, SCAN, createCall('UI Coverage')],
    body: renderArgs({ name: 'UI Coverage', conclusion: 'startup_failure', commits: commitsOf(1), compareUrl: COMPARE_URL, neverStarted: true }),
    reports: created(521, 'UI Coverage', 'never started'),
  },
  ...['failure', 'cancelled'].map((conclusion) => ({
    label: `never started: a run without a job that ended ${conclusion} refreshes the open card with the same words`,
    run: watchedRun({ name: 'Node 22 Floor', conclusion }),
    api: {
      'actions.listJobsForWorkflowRunAttempt': jobsPage([]),
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({ data: [{ number: 522, title: mod.cardIdentity('Node 22 Floor').title, body: 'x', state: 'open', labels: [] }] }),
      'issues.update': async () => ({ data: {} }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, { api: 'issues.update', params: { ...OWNER_REPO, issue_number: 522 } }],
    body: renderArgs({ name: 'Node 22 Floor', conclusion, commits: commitsOf(1), compareUrl: COMPARE_URL, neverStarted: true }),
    reports: [
      { info: `refreshed ${mod.cardIdentity('Node 22 Floor').marker} card #522` },
      { info: 'block: not-blocked' },
      { notice: 'Node 22 Floor never started on the scheduled full run — card #522 refreshed.' },
      { output: ['action', 'refreshed'] },
      { output: ['number', '522'] },
    ],
  })),
  {
    label: 'a red run whose jobs cannot be read files its card all the same, and does not say that it never started',
    run: watchedRun({ name: 'UI Coverage' }),
    api: {
      'actions.listJobsForWorkflowRunAttempt': async () => { throw httpError(503, 'No server is currently available'); },
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 523 } }),
    },
    calls: [jobsCall(1, watchedRun()), LOOKUP, COMPARE, SCAN, createCall('UI Coverage')],
    body: renderArgs({ name: 'UI Coverage', commits: commitsOf(1), compareUrl: COMPARE_URL }),
    reports: [
      { info: 'the jobs of UI Coverage run 900 could not be read (No server is currently available); the run ended failure, and the card is written without them' },
      ...created(523, 'UI Coverage'),
    ],
  },
  {
    label: 'judged already: a red run of a workflow that is tried twice asks for no jobs, and its card does not say that it never started',
    run: watchedRun(),
    judged: { run: watchedRun({ run_attempt: 2 }), overLimit: [], tries: ['Red on both tries.'] },
    api: {
      'actions.listWorkflowRuns': async () => previousGreenRun,
      'repos.compareCommitsWithBasehead': async () => compareOf(1),
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 524 } }),
    },
    calls: [LOOKUP, COMPARE, SCAN, createCall('CI')],
    body: renderArgs({ commits: commitsOf(1), compareUrl: COMPARE_URL, tries: ['Red on both tries.'] }),
    reports: created(524, 'CI'),
  },
  {
    label: 'cancelled: jobs that cannot be read stop the step',
    run: cutRun(),
    api: { 'actions.listJobsForWorkflowRunAttempt': async () => { throw httpError(503, 'No server is currently available'); } },
    calls: [jobsCall()],
    throws: 'No server is currently available',
    body: null,
    reports: [],
  },
];

// ── The `next` snapshot card step, under the same doubles ───────────────────
//
// Each case hands `snapshotCardStep` the environment release.yml's
// `snapshot-next-card` job passes and pins the API calls, the body (as the exact
// `renderSnapshotCardBody(...)` arguments) and the `core` reports. The
// "file nothing" cases pin that NO API call is made at all: a success, a quiet
// skip (the preflight green with an expected refusal recorded) and an expected
// refusal refused loudly on a dispatch.
const SNAPSHOT_CONTEXT = { repo: OWNER_REPO, serverUrl: 'https://github.com', runId: 777, eventName: 'schedule' };
const SNAPSHOT_RUN_URL = 'https://github.com/objectstack-ai/objectstack/actions/runs/777';
const SNAPSHOT_ID = () => mod.snapshotCardIdentity();
const snapshotEnv = (over = {}) => ({
  SNAPSHOT_CARD_PREFLIGHT_RESULT: 'success',
  SNAPSHOT_CARD_PREFLIGHT_REFUSAL: '',
  SNAPSHOT_CARD_SNAPSHOT_RESULT: 'skipped',
  SNAPSHOT_CARD_REASON: '',
  SNAPSHOT_CARD_COMMIT: SHA('c'),
  ...over,
});
const snapshotBody = (over = {}) => ({
  identity: SNAPSHOT_ID(),
  kind: 'refusal',
  reason: '',
  runUrl: SNAPSHOT_RUN_URL,
  commit: SHA('c'),
  event: 'schedule',
  sweptAt: FIXED_NOW.toISOString(),
  ...over,
});
const snapshotCreateCall = () => ({
  api: 'issues.create',
  params: { ...OWNER_REPO, title: SNAPSHOT_ID().title, labels: ['bug', 'domain:devx', 'priority:p1'] },
});
const snapshotFiled = (number, kind) => [
  { info: `filed ${SNAPSHOT_ID().marker} card #${number}` },
  { notice: `the next snapshot lane reports a ${kind} — card #${number} filed.` },
  { output: ['action', 'filed'] },
  { output: ['number', String(number)] },
  { output: ['case', kind] },
];
const nothingToFile = (preflight, refusal, snapshot) => [
  { info: `nothing to file: preflight ${preflight} (refusal '${refusal}'), snapshot ${snapshot} -- a success, a quiet skip, an expected refusal or a withheld automatic run files no card` },
  { output: ['action', 'none'] },
];

const SNAPSHOT_CASES = [
  {
    label: 'snapshot card: an UNEXPECTED preflight refusal on the schedule, no open card, files one card with the reason and the candidate commit',
    env: snapshotEnv({ SNAPSHOT_CARD_PREFLIGHT_RESULT: 'failure', SNAPSHOT_CARD_REASON: 'snapshot preflight NOT MEASURED -- npm could not be read for @objectstack/cli' }),
    context: SNAPSHOT_CONTEXT,
    api: {
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 601 } }),
    },
    calls: [SCAN, snapshotCreateCall()],
    body: snapshotBody({ kind: 'refusal', reason: 'snapshot preflight NOT MEASURED -- npm could not be read for @objectstack/cli' }),
    reports: snapshotFiled(601, 'refusal'),
  },
  {
    label: 'snapshot card: a publish failure after the approval, on a dispatch, refreshes the open card in place (one update, no create, no label write)',
    env: snapshotEnv({ SNAPSHOT_CARD_SNAPSHOT_RESULT: 'failure', SNAPSHOT_CARD_REASON: 'the snapshot job failed after the approval; read its log' }),
    context: { ...SNAPSHOT_CONTEXT, eventName: 'workflow_dispatch' },
    api: {
      'issues.listForRepo': async () => ({
        data: [{ number: 602, title: SNAPSHOT_ID().title, body: 'x', state: 'open', labels: [{ name: 'bug' }] }],
      }),
      'issues.update': async () => ({ data: {} }),
    },
    calls: [SCAN, { api: 'issues.update', params: { ...OWNER_REPO, issue_number: 602 } }],
    body: snapshotBody({ kind: 'publish-failure', event: 'workflow_dispatch', reason: 'the snapshot job failed after the approval; read its log' }),
    reports: [
      { info: `refreshed ${SNAPSHOT_ID().marker} card #602` },
      { info: 'block: not-blocked' },
      { notice: 'the next snapshot lane reports a publish-failure — card #602 refreshed.' },
      { output: ['action', 'refreshed'] },
      { output: ['number', '602'] },
      { output: ['case', 'publish-failure'] },
    ],
  },
  {
    label: 'snapshot card: a success (preflight green, snapshot published) reads nothing and files nothing',
    env: snapshotEnv({ SNAPSHOT_CARD_SNAPSHOT_RESULT: 'success' }),
    context: SNAPSHOT_CONTEXT,
    api: {},
    calls: [],
    body: null,
    reports: nothingToFile('success', '', 'success'),
  },
  {
    label: 'snapshot card: an automatic run the guard step withheld (a re-run) touches no card',
    env: snapshotEnv({ SNAPSHOT_CARD_SNAPSHOT_RESULT: 'failure', SNAPSHOT_CARD_SNAPSHOT_REFUSAL: 'automatic-withheld', SNAPSHOT_CARD_PUBLISH_MODE: 'automatic' }),
    context: SNAPSHOT_CONTEXT,
    api: {},
    calls: [],
    body: null,
    reports: nothingToFile('success', '', 'failure'),
  },
  {
    label: 'snapshot card: a job cancelled after its version step (its time limit, or a person) files the card and names the version',
    env: snapshotEnv({ SNAPSHOT_CARD_SNAPSHOT_RESULT: 'cancelled', SNAPSHOT_CARD_VERSION: '19.1.0-next.20261228.1', SNAPSHOT_CARD_PUBLISH_MODE: 'automatic' }),
    context: SNAPSHOT_CONTEXT,
    api: {
      'issues.listForRepo': async () => ({ data: [] }),
      'issues.create': async () => ({ data: { number: 603 } }),
    },
    calls: [SCAN, snapshotCreateCall()],
    body: snapshotBody({ kind: 'publish-cancelled', version: '19.1.0-next.20261228.1', publishMode: 'automatic' }),
    reports: snapshotFiled(603, 'publish-cancelled'),
  },
  {
    label: 'snapshot card: a job cancelled before its version step (nobody approved, or replaced in the queue) files nothing',
    env: snapshotEnv({ SNAPSHOT_CARD_SNAPSHOT_RESULT: 'cancelled' }),
    context: SNAPSHOT_CONTEXT,
    api: {},
    calls: [],
    body: null,
    reports: nothingToFile('success', '', 'cancelled'),
  },
  {
    label: 'snapshot card: a quiet skip on the schedule (preflight green with an expected refusal recorded) files nothing',
    env: snapshotEnv({ SNAPSHOT_CARD_PREFLIGHT_REFUSAL: 'debut', SNAPSHOT_CARD_REASON: '@objectstack/service-push has no version on npm' }),
    context: SNAPSHOT_CONTEXT,
    api: {},
    calls: [],
    body: null,
    reports: nothingToFile('success', 'debut', 'skipped'),
  },
  {
    label: 'snapshot card: an EXPECTED refusal refused loudly on a dispatch (preflight red, refusal recorded) files nothing',
    env: snapshotEnv({ SNAPSHOT_CARD_PREFLIGHT_RESULT: 'failure', SNAPSHOT_CARD_PREFLIGHT_REFUSAL: 'stable-lane', SNAPSHOT_CARD_REASON: 'a stable publish prompt is waiting at approval' }),
    context: { ...SNAPSHOT_CONTEXT, eventName: 'workflow_dispatch' },
    api: {},
    calls: [],
    body: null,
    reports: nothingToFile('failure', 'stable-lane', 'skipped'),
  },
];

// The roster is a LITERAL the table is checked against (see
// scripts/check-agent-model-declared.mjs): each row label is a battery with a
// floor of 1, so a deleted or renamed row names itself at the floor.
const SELF_TEST_BATTERIES = Object.freeze({
  'never started: a nightly run that ended startup_failure files a card that says so, and no jobs are asked for': 1,
  'never started: a run without a job that ended failure refreshes the open card with the same words': 1,
  'never started: a run without a job that ended cancelled refreshes the open card with the same words': 1,
  'a red run whose jobs cannot be read files its card all the same, and does not say that it never started': 1,
  'judged already: a red run of a workflow that is tried twice asks for no jobs, and its card does not say that it never started': 1,
  'cancelled: jobs that cannot be read stop the step': 1,
  'cancelled: shards cut off by their own time limit file one card that names each of them': 1,
  'cancelled: a run that a newer run replaced files nothing and reads no board': 1,
  'cancelled: a run that a person stopped files nothing': 1,
  'cancelled: one job over its limit on the second page of jobs is found beside one a newer run replaced': 1,
  'cancelled: annotations that cannot be read stop the step, with no card and no "nothing to file"': 1,
  'cancelled: a job that no runner picked up is nobody\'s choice: the step is red and prints what the job said': 1,
  'cancelled: jobs with no annotation at all are not read as a choice: the step is red': 1,
  'cancelled: a run that lists no cancelled job is red too': 1,
  'cancelled: one job that names who stopped the run answers for the jobs that say nothing': 1,
  'snapshot card: an UNEXPECTED preflight refusal on the schedule, no open card, files one card with the reason and the candidate commit': 1,
  'snapshot card: a publish failure after the approval, on a dispatch, refreshes the open card in place (one update, no create, no label write)': 1,
  'snapshot card: a success (preflight green, snapshot published) reads nothing and files nothing': 1,
  'snapshot card: an automatic run the guard step withheld (a re-run) touches no card': 1,
  'snapshot card: a job cancelled after its version step (its time limit, or a person) files the card and names the version': 1,
  'snapshot card: a job cancelled before its version step (nobody approved, or replaced in the queue) files nothing': 1,
  'snapshot card: a quiet skip on the schedule (preflight green with an expected refusal recorded) files nothing': 1,
  'snapshot card: an EXPECTED refusal refused loudly on a dispatch (preflight red, refusal recorded) files nothing': 1,
  'a red run with a green predecessor and no open card files one card over the compare range': 1,
  'no green predecessor in the API window: no compare call, and the body says why there is no range': 1,
  'a refused previous-green lookup files anyway and names the refusal, never an empty range': 1,
  'a refused compare drops the range entirely rather than reading as "nothing landed"': 1,
  'a compare past the endpoint cap is marked truncated, and the watched workflow names the card': 1,
  'an open card is refreshed in place: one issues.update, no create, no label write': 1,
  'a pm:blocked card whose only blocker closed reaches every callback: comments, issue read, add then remove': 1,
  'a pm:blocked card whose blocker is a PR closed unmerged is held: the PR shape reaches the judgement, no label write': 1,
});
// Deleting a roster entry silences its floor as surely as zeroing it.
const SELF_TEST_BATTERY_FLOOR = 31;

/** Doubles of what github-script hands the step, recording every call. */
function doubles(caseDef) {
  const calls = [];
  const reports = [];
  const unmodelled = [];
  const endpoint = (ns, method) => async (params) => {
    const api = `${ns}.${method}`;
    const { body, ...rest } = params ?? {};
    calls.push({ api, params: rest, body });
    const answer = caseDef.api[api];
    if (!answer) {
      unmodelled.push(api);
      throw new Error(`self-test: \`github.rest.${api}\` is not modelled by this case`);
    }
    return answer(params);
  };
  const rest = new Proxy({}, {
    get: (_t, ns) => new Proxy({}, { get: (_u, method) => endpoint(String(ns), String(method)) }),
  });
  const core = {
    info: (m) => reports.push({ info: String(m) }),
    notice: (m) => reports.push({ notice: String(m) }),
    setOutput: (k, v) => reports.push({ output: [k, v] }),
  };
  const context = caseDef.context ?? { repo: OWNER_REPO, payload: { workflow_run: caseDef.run } };
  return { github: { rest }, context, core, calls, reports, unmodelled };
}

let selfTestReachedVerdict = false;

async function selfTest() {
  const failures = [];
  const seen = new Map();
  const fail = (label, message) => failures.push(`${label}: ${message}`);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  for (const c of SELF_TEST_CASES) {
    // Registered FIRST, before anything that can `continue`, so the floor
    // measures reach (see check-agent-model-declared.mjs).
    seen.set(c.label, (seen.get(c.label) ?? 0) + 1);
    const d = doubles(c);
    try {
      await fileCardStep({ github: d.github, context: d.context, core: d.core, now: () => FIXED_NOW, judged: c.judged ?? null });
      if (c.throws) fail(c.label, 'the step was expected to throw and returned');
    } catch (error) {
      if (!c.throws || !error.message.includes(c.throws)) {
        fail(c.label, `the step threw: ${error.message}`);
        continue;
      }
    }
    if (d.unmodelled.length > 0) fail(c.label, `called unmodelled API(s) ${d.unmodelled.join(', ')}`);
    const gotCalls = d.calls.map(({ api, params }) => ({ api, params }));
    if (!same(gotCalls, c.calls)) {
      fail(c.label, `API calls\n    expected ${JSON.stringify(c.calls)}\n    actual   ${JSON.stringify(gotCalls)}`);
    }
    const written = d.calls.filter((x) => x.api === 'issues.create' || x.api === 'issues.update');
    const renderedOf = () => (c.blockNote
      ? mod.withBlockNote(mod.renderBody(c.body), mod.renderBlockNote(c.blockNote))
      : mod.renderBody(c.body));
    if (c.body === null) {
      if (written.length !== 0) fail(c.label, `expected no card write, got ${written.length}`);
    } else if (written.length !== 1) fail(c.label, `expected exactly one card write, got ${written.length}`);
    else if (written[0].body !== renderedOf()) {
      fail(c.label, 'the card body is not renderBody() of the arguments this case pins');
    }
    // The size in the info line is the body's length, so it is matched by prefix.
    const gotReports = d.reports.map((r) => (r.info?.includes(' card #') ? { info: r.info.replace(/ \(\d+ chars\)$/, '') } : r));
    if (!same(gotReports, c.reports)) {
      fail(c.label, `core reports\n    expected ${JSON.stringify(c.reports)}\n    actual   ${JSON.stringify(gotReports)}`);
    }
  }

  for (const c of SNAPSHOT_CASES) {
    seen.set(c.label, (seen.get(c.label) ?? 0) + 1);
    const d = doubles(c);
    try {
      await snapshotCardStep({ github: d.github, context: d.context, core: d.core, env: c.env, now: () => FIXED_NOW });
    } catch (error) {
      fail(c.label, `the step threw: ${error.message}`);
      continue;
    }
    if (d.unmodelled.length > 0) fail(c.label, `called unmodelled API(s) ${d.unmodelled.join(', ')}`);
    const gotCalls = d.calls.map(({ api, params }) => ({ api, params }));
    if (!same(gotCalls, c.calls)) {
      fail(c.label, `API calls\n    expected ${JSON.stringify(c.calls)}\n    actual   ${JSON.stringify(gotCalls)}`);
    }
    const written = d.calls.filter((x) => x.api === 'issues.create' || x.api === 'issues.update');
    if (c.body === null) {
      if (written.length !== 0) fail(c.label, `expected no card write, got ${written.length}`);
    } else if (written.length !== 1) {
      fail(c.label, `expected exactly one card write, got ${written.length}`);
    } else if (written[0].body !== mod.renderSnapshotCardBody(c.body)) {
      fail(c.label, 'the card body is not renderSnapshotCardBody() of the arguments this case pins');
    }
    const gotReports = d.reports.map((r) => (r.info?.includes(' card #') ? { info: r.info.replace(/ \(\d+ chars\)$/, '') } : r));
    if (!same(gotReports, c.reports)) {
      fail(c.label, `core reports\n    expected ${JSON.stringify(c.reports)}\n    actual   ${JSON.stringify(gotReports)}`);
    }
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    failures.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  }
  for (const [name, count] of seen) {
    if (!declared.includes(name)) failures.push(`case "${name}" (${count}) is not declared in SELF_TEST_BATTERIES`);
  }
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      failures.push(`self-test battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]} -- it DID NOT RUN`);
    }
  }

  if (failures.length > 0) {
    console.error(`✗ scheduled-full-run-card --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ scheduled-full-run-card --self-test: ${SELF_TEST_CASES.length + SNAPSHOT_CASES.length} cases over the two card steps' API plumbing.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error(
        '\n✗ scheduled-full-run-card self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
  } else {
    console.error('usage: node scripts/ci/scheduled-full-run-card.mjs --self-test\n'
      + '(the step itself runs through `fileCardStep`, imported by scheduled-full-run-card.yml)');
    process.exit(2);
  }
}
