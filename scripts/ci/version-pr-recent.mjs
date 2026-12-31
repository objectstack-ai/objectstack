#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// version-pr-recent -- should this 6-hourly tick leave the Version Packages PR
// alone because it was refreshed a moment ago?
//
//   node scripts/ci/version-pr-recent.mjs        # release.yml, `version-pr`, on the schedule
//   node scripts/ci/version-pr-recent.mjs --self-test
//
// ## Why
//
// Every refresh force-pushes `changeset-release/main`, and a force-push throws
// away the PR's finished checks. Somebody who refreshes by hand just before a cut
// is waiting for exactly those checks, and the clock knew nothing about it: the
// next tick replaced the branch and the checks started over.
//
// ## The rule
//
// A tick is skipped when the open Version Packages PR was last refreshed less
// than RECENT_HOURS before the tick was DUE, or after it. Everything else
// refreshes. A dispatch with `refresh_version_pr` never asks: the workflow runs
// this step on the schedule alone.
//
//   - The refresh time is the committer date of the PR's head commit. Each refresh
//     makes a new commit, even over an unchanged main, and a refresh that failed
//     pushes nothing, so this one date is the record of the last one that landed.
//   - It counts only on an OPEN PR. After the PR merges, the branch can still hold
//     a recent commit, and the next tick is what opens the next PR.
//   - It counts only when the workflow's bot made the commit. A person's push or
//     "Update branch" is not a refresh.
//   - It is measured against the time the tick was DUE, not the time it runs.
//     GitHub starts a schedule minutes late (9 and 13 minutes on 2026-12-31), and
//     the job waits behind a refresh already running; neither may decide this.
//
// The cost: a skipped tick leaves the PR for the next one, so a changeset can wait
// about nine hours instead of six: RECENT_HOURS more, and the half hour a refresh
// takes at each end. A dispatch is the cure, as before.
//
// ## When GitHub cannot be read
//
// The tick refreshes, with a warning. That costs one round of checks; a wrong skip
// would leave the PR stale with nothing red. Exit 0 either way.
//
// Dependency-free: the step runs before the workspace is installed.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';

const RECENT_HOURS = 2;
const TICK_HOURS = 6; // release.yml's bookkeeping cron; the self-test holds the two together.
const HOUR_MS = 3_600_000;
const BRANCH = 'changeset-release/main';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';
const TIMEOUT_MS = 30_000;

/** When the tick running at `now` was due: the last multiple of TICK_HOURS, UTC. */
export const dueAt = (now) => Math.floor(now / (TICK_HOURS * HOUR_MS)) * TICK_HOURS * HOUR_MS;

/** The decision. `commit` is the open PR's head commit, `null` when no PR is open. */
export function decide({ commit, now }) {
  if (commit === null) return { skip: false, reason: 'no Version Packages PR is open' };
  if (commit.committer?.email !== BOT_EMAIL) return { skip: false, reason: `the head of ${BRANCH} was not made by a refresh` };
  const at = Date.parse(commit.committer.date);
  if (!Number.isFinite(at)) throw new Error(`the head commit has no readable date (${JSON.stringify(commit.committer.date)})`);
  const due = dueAt(now);
  const when = `last refreshed ${new Date(at).toISOString()}, this tick was due ${new Date(due).toISOString()}`;
  return at > due - RECENT_HOURS * HOUR_MS
    ? { skip: true, reason: `${when}: that is after the tick was due or less than ${RECENT_HOURS} hours before, so the PR's checks are left to finish` }
    : { skip: false, reason: when };
}

/** The open Version Packages PR's head commit, or `null` when none is open. Throws on any failed read. */
async function readHead(env, fetchImpl) {
  const repo = env.GITHUB_REPOSITORY;
  const get = async (path) => {
    const res = await fetchImpl(`${env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}/${path}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${env.GITHUB_TOKEN}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
    return res.json();
  };
  const head = encodeURIComponent(`${repo.split('/')[0]}:${BRANCH}`);
  const pulls = await get(`pulls?state=open&base=main&head=${head}`);
  if (!Array.isArray(pulls)) throw new Error('the pull request list is not a list');
  return pulls.length === 0 ? null : get(`git/commits/${pulls[0].head.sha}`);
}

export async function run({ env = process.env, now = Date.now(), fetchImpl = fetch, out = console.log } = {}) {
  let verdict;
  try {
    verdict = decide({ commit: await readHead(env, fetchImpl), now });
    out(`${verdict.skip ? '::notice::Refresh skipped' : 'Refreshing'} -- ${verdict.reason}.`);
  } catch (error) {
    verdict = { skip: false, reason: `the last refresh could not be read (${error.message})` };
    out(`::warning::Refreshing -- ${verdict.reason}.`);
  }
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `skip=${verdict.skip}\n`);
  if (env.GITHUB_STEP_SUMMARY && verdict.skip) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `### Refresh skipped\n\n${verdict.reason}. To refresh now, dispatch this workflow with \`refresh_version_pr\`.\n`);
  }
  return verdict;
}

// ---------------------------------------------------------------------------
// release.yml's wiring
// ---------------------------------------------------------------------------

const RELEASE_WORKFLOW = '.github/workflows/release.yml';
const CALL = 'node scripts/ci/version-pr-recent.mjs';
const GUARD = "steps.recent.outputs.skip != 'true'";
// The only two conditions a guarded step may carry, whole: a part of a longer one could be undone by an `||`.
const GUARDED = [GUARD, `${GUARD} && steps.post_version.outputs.pending_before != '0'`];
// Runs under always() and does nothing when no tree was rendered, so it needs no guard.
const UNGUARDED = 'Restore the pre-version tree';

/** What is wrong with the `version-pr` job, as a parsed workflow; empty means it holds. */
export function wiring(workflow) {
  const findings = [];
  const job = workflow?.jobs?.['version-pr'];
  const steps = job?.steps ?? [];
  const at = steps.findIndex((step) => String(step.run ?? '').trim() === CALL);
  if (at === -1) return [`version-pr never runs \`${CALL}\``];
  if (at !== 1 || !String(steps[0].uses).startsWith('actions/checkout@')) findings.push('the step must come right after the checkout: a step before it runs on a skipped tick');
  if (steps[at].id !== 'recent') findings.push('the step is not `id: recent`, so nothing reads its answer');
  if (steps[at].if !== "github.event_name == 'schedule'") findings.push('the step must run on the schedule alone: a dispatch always refreshes');
  if (!steps[at].env?.GITHUB_TOKEN) findings.push('the step has no GITHUB_TOKEN');
  for (const step of steps.slice(at + 1)) {
    if (step.name === UNGUARDED) continue;
    if (!GUARDED.includes(step.if)) findings.push(`step "${step.name}" would run on a skipped tick`);
  }
  if (!String(job.if).includes(`github.event.schedule == '0 */${TICK_HOURS} * * *'`)) findings.push(`version-pr's cron is not every ${TICK_HOURS} hours, so TICK_HOURS is wrong`);
  return findings;
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({ decision: 9, reading: 5, wiring: 8 });
const SELF_TEST_BATTERY_FLOOR = 3;
let selfTestReachedVerdict = false;

async function selfTest() {
  const failures = [];
  const seen = {};
  const t = (battery, label, ok) => {
    seen[battery] = (seen[battery] ?? 0) + 1;
    if (!ok) failures.push(`${battery}: ${label}`);
  };

  const commit = (date, email = BOT_EMAIL) => ({ committer: { email, date } });
  const skips = (date, now, email) => decide({ commit: commit(date, email), now: Date.parse(now) }).skip;
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  const D = 'decision';
  t(D, 'one hour before the tick skips', skips('2026-12-31T11:00:00Z', '2026-12-31T12:09:00Z') === true);
  t(D, 'three hours before the tick refreshes', skips('2026-12-31T09:00:00Z', '2026-12-31T12:09:00Z') === false);
  t(D, 'exactly two hours before the tick refreshes', skips('2026-12-31T10:00:00Z', '2026-12-31T12:00:00Z') === false);
  t(D, 'a tick that starts late is still measured from when it was due', skips('2026-12-31T10:00:01Z', '2026-12-31T12:13:00Z') === true);
  t(D, 'a refresh the tick waited behind skips it', skips('2026-12-31T12:29:00Z', '2026-12-31T12:31:00Z') === true);
  t(D, 'the previous tick\'s own refresh never skips the next', skips('2026-12-31T06:38:06Z', '2026-12-31T12:09:00Z') === false);
  t(D, 'no open PR refreshes', decide({ commit: null, now: 0 }).skip === false);
  t(D, 'a recent commit by a person refreshes', skips('2026-12-31T11:00:00Z', '2026-12-31T12:09:00Z', 'noreply@github.com') === false);
  t(D, 'an unreadable date throws instead of deciding', throws(() => skips('soon', '2026-12-31T12:09:00Z')));

  // A fake GitHub: each request takes the next answer.
  const drive = async (answers) => {
    const asked = [];
    const printed = [];
    const queue = [...answers];
    const verdict = await run({
      env: { GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 'x' },
      now: Date.parse('2026-12-31T12:09:00Z'),
      out: (line) => printed.push(line),
      fetchImpl: async (url) => {
        asked.push(url);
        const next = queue.shift();
        if (next instanceof Error) throw next;
        return { ok: next.status === undefined, status: next.status ?? 200, json: async () => next.body };
      },
    });
    return { skip: verdict.skip, asked, warned: printed.some((line) => line.startsWith('::warning::')) };
  };
  const R = 'reading';
  const open = { body: [{ head: { sha: 'abc' } }] };
  const recent = await drive([open, { body: commit('2026-12-31T11:00:00Z') }]);
  t(R, 'the open PR\'s head commit is read and skips', recent.skip && !recent.warned && recent.asked[1] === 'https://api.github.com/repos/o/r/git/commits/abc');
  t(R, 'only the open PR from this repository\'s branch is asked for', recent.asked[0].endsWith('/pulls?state=open&base=main&head=o%3Achangeset-release%2Fmain'));
  const none = await drive([{ body: [] }]);
  t(R, 'no open PR refreshes after one read', !none.skip && !none.warned && none.asked.length === 1);
  const refused = await drive([{ status: 502 }]);
  t(R, 'a refused read refreshes and warns', !refused.skip && refused.warned);
  const dropped = await drive([open, new Error('socket hang up')]);
  t(R, 'a dropped read refreshes and warns', !dropped.skip && dropped.warned);

  const W = 'wiring';
  const { default: YAML } = await import('yaml');
  const text = fs.readFileSync(path.join(import.meta.dirname, '../..', RELEASE_WORKFLOW), 'utf8');
  const held = wiring(YAML.parse(text));
  t(W, `the checked-in release.yml holds${held.length ? `: ${held.join('; ')}` : ''}`, held.length === 0);
  const refuses = (edit, needle) => {
    const workflow = YAML.parse(text);
    edit(workflow.jobs['version-pr']);
    return wiring(workflow).some((finding) => finding.includes(needle));
  };
  const gate = (job) => job.steps.find((step) => step.id === 'recent');
  t(W, 'a job without the step is refused', refuses((job) => { job.steps = job.steps.filter((step) => step.id !== 'recent'); }, 'never runs'));
  t(W, 'a step that also runs on a dispatch is refused', refuses((job) => { delete gate(job).if; }, 'schedule alone'));
  t(W, 'the PR step without the guard is refused', refuses((job) => { delete job.steps.at(-1).if; }, 'skipped tick'));
  t(W, 'a new step without the guard is refused', refuses((job) => { job.steps.push({ name: 'new', run: 'true' }); }, '"new"'));
  t(W, 'another cron is refused', refuses((job) => { job.if = job.if.replace('*/6', '*/4'); }, 'TICK_HOURS'));
  t(W, 'a guard undone by an || is refused', refuses((job) => { job.steps.at(-1).if += ' || always()'; }, 'skipped tick'));
  t(W, 'a step between the checkout and the decision is refused', refuses((job) => { job.steps.splice(1, 0, { name: 'new', run: 'true' }); }, 'right after the checkout'));

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`${declared.length} batteries declared, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of Object.keys(seen)) if (!declared.includes(name)) failures.push(`battery "${name}" is not declared`);
  for (const name of declared) if ((seen[name] ?? 0) < SELF_TEST_BATTERIES[name]) failures.push(`battery "${name}" ran ${seen[name] ?? 0} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}`);
  if (failures.length > 0) {
    console.error(`✗ version-pr-recent --self-test: ${failures.length} failure(s)\n${failures.map((f) => `  • ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`✓ version-pr-recent --self-test: ${Object.values(seen).reduce((a, b) => a + b, 0)} cases.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ version-pr-recent self-test: selfTest() returned without reaching its verdict.');
      process.exit(1);
    }
  } else {
    await run();
  }
}
