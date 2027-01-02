#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// end-lost-machine-group -- when a job of a merge group stands still, as it does
// when its machine is lost, take that group's pull request out of the queue.
//
//   node scripts/ci/end-lost-machine-group.mjs look [--repo OWNER/NAME] [--out FILE]
//   node scripts/ci/end-lost-machine-group.mjs remove --in FILE [--repo OWNER/NAME]
//   node scripts/ci/end-lost-machine-group.mjs --self-test
//
// `.github/workflows/merge-queue-lost-machine.yml` runs both halves; that file's
// header says when. `look` only reads and may be run by anyone; behind an HTTPS
// proxy as `node --use-env-proxy …`. `remove` is the relay's own `dequeueAction`
// (`scripts/pm/fleet-write/execute.mjs`): its fences, its audit comment before the
// mutation, its read-back. ⛔ No second copy of any of them here.
//
// ## What a lost machine looks like
//
// GitHub shows the job `in_progress` on one step for 45 to 55 minutes and then ends
// it. The time limits of the job and of the step are kept by the machine, so they
// are lost with it. A living job reports a finished step within seconds, but it
// says nothing during a step. From outside, a lost machine and a command that hangs
// look the same: this script reads that the step stands still, never why.
//
// ## The rule: all of it, or nobody is removed
//
//   1. The job belongs to a live merge group and feeds a required check. GitHub
//      does not wait for any other job.
//   2. One step of it has been running for more than `USUAL_FACTOR` times the longest
//      time that step took in the last `HISTORY_RUNS` green merge-group runs, plus
//      `STOPPED_STEP_FLOOR_MS`. The shards of a job count together. A step seen in
//      fewer than `MIN_SEEN` of those runs is never judged, and neither is a job
//      that GitHub lists without steps.
//   3. A step that only fetches from GitHub, `Checkout …` or `Fetch …`, has no usual
//      time: a bad network makes it slow in every group at once. It is judged by the
//      limit at which a living machine ends it: its own `timeout-minutes`, else its
//      job's, read from the workflow files, and `REPORT_MS` more. Without a limit
//      there it is never judged.
//   4. All of this holds on the group's OWN workflow file too. A group runs the file
//      as it is in the group, so a queued change that raises a time limit, or takes a
//      job out of a required check, counts for that group. The files of the default
//      branch choose what to look at; the group's file decides. ⛔ When it cannot be
//      read, nothing is removed. A text that names no job this can judge leaves that
//      one group alone and never holds up the others: by its own file a group can at
//      most be judged later, or not at all.
//
// ⛔ A slow but living job must never end a group. The self-test keeps the jobs of
// 2026-12-23 to 12-30 that came nearest, and the pull request that brought this rule
// has the whole replay. Change a number here only with such a replay.
//
// A step may become slower for good, by a change that is right. Its pull request would
// then be taken out at every try, and the history would never learn the new time. So a
// pull request is removed ONCE: queued again, it is left alone, runs to its end, and a
// green end is the new longest time.
//
// To switch all this off in an emergency, disable the workflow `Merge Queue Lost
// Machine` in the Actions tab, or with `gh workflow disable`. It takes write access to
// the repository's Actions, and nothing else depends on it.
//
// ## Requests
//
// Most looks end after the job lists: the usual times are read only for a step older
// than the floor. They are read newest run first, `BATCH` at a time, and the reading
// stops at the first run that explains the age. Only a step that really stands still
// costs the whole history, and one request for the group's own file. Replayed over six of the seven days: 11 requests a look in
// the median and 117 at most, 243 an hour and 2,372 in the busiest, of 15,000.
//
// ## One at a time, nearest the front first
//
// Every removal rebuilds the groups behind it, so one run removes at most one entry.
// Skipped, and never holding up an entry behind them: the Version Packages pull
// request, and a pull request that already carries this actor's removal comment (also
// when the removal after that comment failed: the run is then red, and GitHub's own end
// applies). A pull request on a governed surface is removed like any other: GitHub would
// remove it too, half an hour later.
// ⛔ Nothing here queues it again or re-runs the job.
//
// ## Exit codes
//
//   0  the look was taken, or the removal landed, or nothing was written: a fence
//      refused it, or the judged group is gone or could not be read again (not a 2:
//      the look had decided, and the next look decides anew)
//   1  the self-test failed, or a write failed: the audit comment (the removal is
//      then not sent), or the removal, sent and not confirmed
//   2  NOT MEASURED: the look could not take a reading it needs, or the removal file is
//      not one this script wrote; nothing was written

import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleepFor } from 'node:timers/promises';

import { REQUIRED_CONTEXTS } from '../check-required-contexts.mjs';
import { isEntrypoint } from '../invoked-as.mjs';
import { DEQUEUE_POLL_MS, DEQUEUE_REQUEST_MS, DEQUEUE_WINDOW_MS, dequeueAction } from '../pm/fleet-write/execute.mjs';
import { dequeueAuditBody, MAX_DEQUEUE_REASON_BYTES, OPS, RELAY_COMMENT_AUTHOR, STOPPED_JOB_CAUSE, STOPPED_STEP_FLOOR_MS, VERSION_PACKAGES_HEAD_PREFIX, VERSION_PACKAGES_TITLE } from '../pm/fleet-write/ops.mjs';
import { makeApi } from './cancel-stale-queue-runs.mjs';
import { get, getAll, NotMeasured, plain, QUEUE_REF, QUEUE_REFS, readQueue, REQUESTS_KEPT, SHA, SHARD } from './eject-own-failure.mjs';

/** Named in the audit comment where a seat's session stands; the once-only check reads it back. */
export const ACTOR = 'merge-queue-lost-machine.yml';
const AUDIT_OPENING = `Relay \`pr_dequeue\` · ${ACTOR} · `;
/** The green runs a step's usual time is read from. With 20 instead of 100, one living job came within 151 s of a false call. */
export const HISTORY_RUNS = 100;
const MIN_SEEN = 20;
/** A long step also varies by more: a package set cut anew made a passing `Test Core` slice take 1,745 s, against 1,135 at the longest before. */
export const USUAL_FACTOR = 1.25;
const BATCH = 5;
const FETCH_STEP = /^(?:Checkout|Fetch) /;
/** From the limit to the moment GitHub shows the step ended. The longest of nine recorded was 28 s, but for one whose clean-up took five minutes, after its step had ended. */
const REPORT_MS = 2 * 60_000;

// ── Which jobs count ───────────────────────────────────────────────────────

const JOB_ID = /^ {2}([\w-]+):\s*(?:#.*)?$/;
const JOB_KEY = /^ {4}([\w-]+):(.*)$/;
const unquoted = (text) => text.trim().replace(/^(['"])(.*)\1$/, '$2');

/**
 * A workflow's jobs as `id → { name, needs, minutes, steps }`, read by indentation:
 * this runs without an install, so without a YAML parser. `minutes` is the job's
 * `timeout-minutes`, `steps` is `[{ name, minutes }]`; null where the file has no number.
 * Pure.
 */
function jobsOf(text) {
  const jobs = new Map();
  let job = null;
  let key = null;
  let step = null;
  for (const line of text.slice(text.search(/^jobs:/m)).split('\n').slice(1)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const id = JOB_ID.exec(line)?.[1];
    if (id) { job = { name: id, needs: [], minutes: null, steps: [] }; key = null; jobs.set(id, job); continue; }
    const at = JOB_KEY.exec(line);
    if (at) key = at[1];
    // `[^]`, never `.`: a line end that `.` stops at would make every ` #` of a long line scan the rest of it again.
    const rest = (at ? at[2] : line).replace(/\s#[^]*$/, '');
    if (key === 'name' && at) job.name = unquoted(rest);
    if (key === 'needs') job.needs.push(...(rest.match(/[\w][\w-]*/g) ?? []));
    if (key === 'timeout-minutes' && at) job.minutes = Number(rest) || null;
    if (key !== 'steps') continue;
    if (/^ {6}- /.test(rest)) job.steps.push(step = { name: null, minutes: null });
    const [, field, value] = /^ {6}(?:- | {2})(name|timeout-minutes): (.*)$/.exec(rest) ?? [];
    if (field === 'name') step.name = unquoted(value);
    if (field === 'timeout-minutes') step.minutes = Number(value) || null;
  }
  return jobs;
}

/**
 * The names GitHub gives a job: every `${{ }}` may read anything. The values a matrix
 * adds to a name without one are not read, so such a job is not judged: a shard of a
 * count that only the queued pull request knows would pass for its summary, which has a
 * far shorter limit. `test(name)`, in linear time and without a regular expression: a
 * group's own file may hold any text. Pure.
 */
function namePattern(name) {
  const parts = [];
  for (let at = 0; ;) {
    const open = name.indexOf('${{', at);
    const close = open < 0 ? -1 : name.indexOf('}}', open + 3);
    if (close < 0) { parts.push(name.slice(at)); break; }
    parts.push(name.slice(at, open));
    at = close + 2;
  }
  const [first, ...between] = parts;
  const last = between.pop();
  return {
    test(given) {
      if (last === undefined) return given === first;
      if (!given.startsWith(first) || !given.endsWith(last)) return false;
      let at = first.length;
      for (const part of between) {
        const found = given.indexOf(part, at + 1);
        if (found < 0) return false;
        at = found + part.length;
      }
      return at + 1 <= given.length - last.length;
    },
  };
}

/**
 * The jobs that feed a required check, through any number of `needs:`: workflow file
 * → `[{ pattern, minutes, steps }]`, `pattern` for the job's name. `texts` is workflow
 * file → its text. Pure.
 */
export function feeders(texts, required = REQUIRED_CONTEXTS) {
  const out = new Map();
  for (const [file, text] of texts) {
    const jobs = jobsOf(text);
    const found = new Map();
    const walk = (id) => {
      const job = jobs.get(id);
      if (!job) throw new NotMeasured(`${file}: no job "${id}" was read`);
      if (found.has(id)) return;
      found.set(id, job);
      job.needs.forEach(walk);
    };
    const rows = required.filter((r) => r.workflow === file);
    rows.forEach((r) => walk(r.job));
    // A required job may choose its name in an expression, which would read as "any name".
    rows.forEach((r) => found.set(r.job, { ...found.get(r.job), name: r.context }));
    out.set(file, [...found.values()].map(({ name, minutes, steps }) => ({ pattern: namePattern(name), minutes, steps })));
  }
  return out;
}

/**
 * The limit at which a living machine ends this step: its own, else its job's, which
 * counts from the job's start. `{ of, minutes, since }`, or null when the file has none.
 * Two steps of one name get the job's limit, and a name that fits two jobs the later
 * end. Pure.
 */
export function limitOf(fits, job, { step, startedAt }) {
  const ends = fits.map((f) => {
    const named = f.steps.filter((s) => s.name === step);
    if (named.length === 1 && named[0].minutes) return { of: 'step', minutes: named[0].minutes, since: startedAt };
    return f.minutes ? { of: 'job', minutes: f.minutes, since: job.started_at } : null;
  });
  const at = (l) => Date.parse(l.since) + l.minutes * 60_000;
  return ends.length === 0 || ends.includes(null) ? null : ends.reduce((a, b) => (at(b) > at(a) ? b : a));
}

// ── The rule ───────────────────────────────────────────────────────────────

const familyOf = (name) => SHARD.exec(name)?.[1] ?? name;
const seconds = (ms) => `${Math.floor(ms / 1000)} s`;

/** The steps older than the floor in one job's answer: `[{ step, startedAt, age }]`. Pure. */
export function oldSteps(job, now) {
  if (job?.status !== 'in_progress') return [];
  return (job.steps ?? [])
    .filter((s) => s?.status === 'in_progress')
    .map((s) => ({ step: s.name, startedAt: s.started_at, age: now - Date.parse(s.started_at) }))
    .filter((s) => s.age >= STOPPED_STEP_FLOOR_MS);
}

/** The longest usual time that explains an age, turned around: `usualOf` may stop reading at it. Pure. */
const explains = (age) => (age - STOPPED_STEP_FLOOR_MS) / USUAL_FACTOR;

/**
 * Does this step stand still? `usual` is `{ seen, longest }` over the green runs, and
 * `limit` is `limitOf`'s answer for a step that only fetches; each step needs one of the
 * two. `{ stopped, why }`; `why` is what the comment and the log quote. Pure.
 */
export function judge({ step, age, usual, limit, now }) {
  if (FETCH_STEP.test(step)) {
    if (!limit) return { stopped: false, why: 'the workflow gives neither this step nor its job a time limit' };
    return { stopped: now - Date.parse(limit.since) > limit.minutes * 60_000 + REPORT_MS, why: `a living machine ends this ${limit.of} after ${limit.minutes} min${limit.of === 'job' ? `, and it started at ${limit.since}` : ''}` };
  }
  if (usual.longest >= explains(age)) return { stopped: false, why: `it took ${seconds(usual.longest)} in a recent green queue run` };
  if (usual.seen < MIN_SEEN) return { stopped: false, why: `only ${usual.seen} of the last ${HISTORY_RUNS} green queue runs had this step, too few to know its usual time` };
  return { stopped: true, why: `the longest it took in the last ${HISTORY_RUNS} green queue runs is ${seconds(usual.longest)}` };
}

/** The longest time one step took in one green run, over the shards of its job; null when the run has no such step. Pure. */
export function timeIn(jobs, family, step) {
  const took = jobs.filter((j) => familyOf(j.name) === family).flatMap((j) => j.steps ?? [])
    .filter((s) => s.name === step && s.conclusion === 'success')
    .map((s) => Date.parse(s.completed_at) - Date.parse(s.started_at)).filter(Number.isFinite);
  return took.length ? Math.max(...took) : null;
}

/**
 * The audit comment's reason: the job, the step, since when, its usual time or its limit,
 * and what a person does next. A living machine would have ended a hung or a slow step at
 * that limit, so past it neither is offered. Pure.
 */
export function reasonText({ group, job, step, startedAt, age, why }) {
  const cause = FETCH_STEP.test(step) ? 'So the machine was lost, or it no longer keeps its own time limits.' : 'The machine was lost, or the command hung, or it is far slower than usual; from outside they look the same.';
  const text = `[\`${plain(job.name, 90)}\`](${job.html_url}) stands still in its step \`${plain(step, 120)}\`: running since ${startedAt}, ${seconds(age)} when it was read, and ${why}. ${cause} The pull request may be queued again as it is, and this workflow does not take it out a second time. If the change touches what that step runs, read the step first. Group: \`${group.head}\`.`;
  if (Buffer.byteLength(text) > MAX_DEQUEUE_REASON_BYTES) throw new Error(`the reason is ${Buffer.byteLength(text)} bytes, over the relay's ${MAX_DEQUEUE_REASON_BYTES}`);
  return text;
}

// ── The look ───────────────────────────────────────────────────────────────

/** `usualOf(run, family, step, enough)`: reads green runs of `run`'s workflow until one took `enough` or the history ends. Each run is read once per look. */
function historyReader(api, repo) {
  const lists = new Map();
  const jobs = new Map();
  const once = (map, key, read) => { if (!map.has(key)) map.set(key, read()); return map.get(key); };
  return async (run, family, step, enough) => {
    const id = run.workflow_id;
    const list = await once(lists, id, async () => (await get(api, `repos/${repo}/actions/workflows/${id}/runs?event=merge_group&status=success&per_page=${HISTORY_RUNS}`))?.workflow_runs);
    if (!Array.isArray(list)) throw new NotMeasured('the green runs: malformed answer');
    const usual = { seen: 0, longest: 0 };
    for (let at = 0; at < list.length && usual.longest < enough; at += BATCH) {
      const read = await Promise.all(list.slice(at, at + BATCH).map((r) => once(jobs, r.id, () => getAll(api, `repos/${repo}/actions/runs/${r.id}/jobs?filter=latest`, (b) => b?.jobs))));
      for (const took of read.map((of) => timeIn(of, family, step))) {
        if (took === null) continue;
        usual.seen += 1;
        usual.longest = Math.max(usual.longest, took);
      }
    }
    return usual;
  };
}

/**
 * `ownOf(group, path)`: the jobs of one group's own workflow file that feed a required check, as `feeders` gives them,
 * or null for a text that names none this can judge. The file is read as text and never run, once per look.
 */
function ownReader(api, repo) {
  const read = new Map();
  return async (group, path) => {
    const key = `${group.head} ${path}`;
    if (!read.has(key)) {
      const body = await get(api, `repos/${repo}/contents/${path}?ref=${group.head}`);
      const file = path.split('/').at(-1);
      let jobs = null;
      // The text is the group's: whatever is wrong with it stays with that group. Over 1 MB GitHub sends no content.
      try { if (body.encoding === 'base64') jobs = feeders(new Map([[file, Buffer.from(body.content, 'base64').toString('utf8')]])).get(file); } catch { /* null */ }
      read.set(key, jobs);
    }
    return read.get(key);
  };
}

/** Why this pull request is not this actor's to remove, or null with its head. */
async function readScope(api, repo, group) {
  const pull = await get(api, `repos/${repo}/pulls/${group.pr}`);
  if (pull?.state !== 'open' || !SHA.test(pull.head?.sha ?? '')) return { why: 'it is not an open pull request' };
  if (String(pull.head.ref).startsWith(VERSION_PACKAGES_HEAD_PREFIX) || VERSION_PACKAGES_TITLE.test(pull.title ?? '')) return { why: 'it is the Version Packages pull request' };
  const comments = await getAll(api, `repos/${repo}/issues/${group.pr}/comments`, (b) => b);
  // The relay writes every seat's comments too, so the opening of its audit comment is matched, never the bare name.
  if (comments.some((c) => c?.user?.login === RELAY_COMMENT_AUTHOR && String(c.body).startsWith(AUDIT_OPENING))) return { why: 'it already carries this workflow\'s removal comment, and it is taken out only once: GitHub ends the job itself' };
  return { why: null, headSha: pull.head.sha };
}

/** One look at the queue. Returns `{ code, removal }`; `removal` is what `remove` takes. */
export async function look({ api, repo, texts, now = () => Date.now(), log = console.log }) {
  let requests = 0;
  const counted = (method, path) => { requests += 1; return api(method, path); };
  try {
    // This one request is free of charge.
    const { limit, remaining } = (await get(api, 'rate_limit'))?.resources?.core ?? {};
    if (!(remaining >= limit * REQUESTS_KEPT)) {
      log(`::warning::${remaining} of ${limit} requests are left this hour, and they are left to the other workflows. The queue was not read.`);
      return { code: 0, removal: null };
    }
    const refs = await get(counted, `repos/${repo}/git/matching-refs/heads/${QUEUE_REFS}`);
    if (!Array.isArray(refs)) throw new NotMeasured('the queue branches: malformed answer');
    const groups = readQueue(refs);
    const counts = feeders(texts);
    const running = groups.length ? await getAll(counted, `repos/${repo}/actions/runs?event=merge_group&status=in_progress`, (b) => b?.workflow_runs) : [];
    // A run younger than the floor has no step older than it.
    const old = running.filter((r) => counts.has(String(r.path).split('/').at(-1)) && now() - Date.parse(r.run_started_at) >= STOPPED_STEP_FLOOR_MS);
    const usualOf = historyReader(counted, repo);
    const ownOf = ownReader(counted, repo);
    const done = (judged, removal) => {
      log(`${groups.length} group(s), ${judged} step(s) over ${STOPPED_STEP_FLOOR_MS / 60_000} min, ${requests} request(s) with ${remaining} of ${limit} left before them: ${removal ? `remove #${removal.pull}` : 'nothing to remove'}.`);
      return { code: 0, removal };
    };
    const jobsOfRun = new Map(await Promise.all(old.filter((r) => groups.some((g) => g.head === r.head_sha)).map(async (r) => [r, await getAll(counted, `repos/${repo}/actions/runs/${r.id}/jobs?filter=latest`, (b) => b?.jobs)])));
    let judged = 0;
    for (const group of groups) {
      let scope = null;
      for (const [run, jobs] of jobsOfRun) {
        if (run.head_sha !== group.head) continue;
        for (const job of jobs) {
          const fits = counts.get(run.path.split('/').at(-1)).filter((f) => f.pattern.test(job.name));
          if (fits.length === 0) continue;
          const read = now();
          for (const at of oldSteps(job, read)) {
            judged += 1;
            const say = (why) => log(`#${group.pr} · ${plain(job.name, 90)} · ${plain(at.step, 120)} · ${seconds(at.age)} · ${why}`);
            const usual = FETCH_STEP.test(at.step) ? null : await usualOf(run, familyOf(job.name), at.step, explains(at.age));
            const judgedBy = (of) => judge({ ...at, usual, limit: limitOf(of, job, at), now: read });
            const first = judgedBy(fits);
            if (!first.stopped) { say(`not stopped: ${first.why}`); continue; }
            if (groups.some((g) => g !== group && g.pr === group.pr)) { say('stopped, but the entry has two live groups'); continue; }
            scope ??= await readScope(counted, repo, group);
            if (scope.why) { say(`stopped, but ${scope.why}`); continue; }
            const own = (await ownOf(group, run.path))?.filter((f) => f.pattern.test(job.name));
            if (!own) { say('stopped, but this group\'s own workflow file could not be read as one with every required job'); continue; }
            if (own.length === 0) { say('stopped, but in this group\'s own workflow file no required check waits for this job'); continue; }
            const verdict = judgedBy(own);
            if (!verdict.stopped) { say(`not stopped by this group's own workflow file: ${verdict.why}`); continue; }
            say(`stopped: ${verdict.why}`);
            return done(judged, {
              repo, pull: group.pr, headSha: scope.headSha, branch: group.branch, groupHead: group.head,
              stopped: { job: job.id, step: at.step, startedAt: at.startedAt },
              reason: reasonText({ group, job, ...at, why: verdict.why }),
            });
          }
        }
      }
    }
    return done(judged, null);
  } catch (error) {
    if (!(error instanceof NotMeasured)) throw error;
    log(`::error::NOT MEASURED: ${error.message}. Nothing was removed.`);
    return { code: 2, removal: null };
  }
}

/**
 * The removal. The group that was judged must still be there; everything else is
 * `dequeueAction`'s, which reads the pull request, its queue entry and the job again
 * before it writes, and refuses when the step has moved on.
 */
export async function remove({ removal, repo, api, dequeue = dequeueAction, deps, apiBase, runId, now = () => Date.now(), pause = (ms) => sleepFor(ms), log = console.log }) {
  const { pull, headSha, branch, groupHead, stopped, reason } = removal ?? {};
  if (removal?.repo !== repo || !Number.isInteger(pull) || !SHA.test(headSha ?? '') || !SHA.test(groupHead ?? '') || !Number.isInteger(stopped?.job) || typeof reason !== 'string' || !QUEUE_REF.test(`refs/heads/${branch}`)) {
    log('::error::NOT MEASURED: the removal file is not one this script wrote for this repository.');
    return 2;
  }
  const ref = await api('GET', `repos/${repo}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`).catch(() => null);
  if (ref?.status !== 200 && ref?.status !== 404) {
    log(`::warning::#${pull}: the group that was judged could not be read again (${ref ? `HTTP ${ref.status}` : 'no answer'}). Nothing was written.`);
    return 0;
  }
  if (ref.status === 404 || ref.body?.object?.sha !== groupHead) {
    log(`#${pull}: the group that was judged is no longer in the queue (HTTP ${ref.status}). Nothing was written.`);
    return 0;
  }
  const [req] = OPS.pr_dequeue.requests({ pull, expected_head_sha: headSha, cause: STOPPED_JOB_CAUSE, reason });
  const out = await dequeue({ ...req, dequeue: { ...req.dequeue, stopped } }, { payload: { repo, session: ACTOR, request_id: `run-${runId}` }, api: apiBase, t: deps, sleep: pause, now });
  if (out.ok) { log(`Removed: ${out.result}`); return 0; }
  if (out.status === 'not sent') { log(`::warning::#${pull} was not removed: ${out.why}`); return 0; }
  log(`::error::#${pull}: ${out.call} answered ${out.status}: ${out.why}`);
  return 1;
}

// ── Self-test ──────────────────────────────────────────────────────────────
//
// Offline: recorded times and an in-memory GitHub. Roster and floor per AGENTS.md
// "Writing a `--self-test`".

const SELF_TEST_BATTERIES = Object.freeze({
  'which jobs feed a required check': 10,
  'the rule: a step past its usual time': 9,
  'the rule: a step that only fetches': 12,
  "the group's own workflow file": 24,
  'the usual time': 5,
  'recorded jobs': 15,
  'the look': 21,
  'the look: what a reading costs': 6,
  'the audit comment text': 7,
  'the removal': 20,
  'the workflow file': 13,
});
const SELF_TEST_BATTERY_FLOOR = 11;

let selfTestReachedVerdict = false;

const WORKFLOWS_DIR = new URL('../../.github/workflows/', import.meta.url);
const SCRIPTS_DIR = new URL('../', import.meta.url);
const REPO = 'objectstack-ai/objectstack';
/** What the workflow must leave the removal: `eject-own-failure.mjs` has the measured time of one. */
const REMOVAL_MINUTES = 4;
/** `makeApi`'s three attempts at the judged branch, 20 s each, and their two waits. */
const BRANCH_READ_MS = 63_000;
/** Then `dequeueAction`: the pull request, the queue, the job, the comment, the removal. */
const REMOVAL_REQUESTS = 5;
/** Then its read-back. The last round starts one interval after the window at most, and reads the queue, then the pull request twice, one interval apart. */
const READ_BACK_MS = DEQUEUE_WINDOW_MS + 2 * DEQUEUE_POLL_MS + 3 * DEQUEUE_REQUEST_MS;
const sha = (n) => String(n).padStart(40, '0');
const MIN = 60_000;
const NOW = Date.parse('2026-12-29T17:00:00Z');
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
/** A job in progress whose last listed step, `step`, has run for `age` ms. */
const runningJob = ({ name = 'Type Check · consumer gates', id = 2, step = 'Check docs', age = 11 * MIN, group = 2, status = 'in_progress' } = {}) => ({
  id, name, status, started_at: iso(NOW - age - MIN), html_url: `https://github.com/${REPO}/actions/runs/52566729755/job/${id}`,
  head_sha: sha(group), head_branch: `${QUEUE_REFS}/main/pr-${group}-${sha(group === 1 ? 999 : group - 1)}`,
  steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success', started_at: iso(NOW - age - MIN), completed_at: iso(NOW - age) }, { name: step, status: 'in_progress', conclusion: null, started_at: iso(NOW - age), completed_at: null }],
});

/**
 * An in-memory GitHub: the groups of #1 to #3, one lint run each. `running` is the jobs
 * of the group of #2; `green` the seconds the step took in each green run, newest first
 * (null: that run has no such step). `own` turns main's `lint.yml` into the groups' own. `on(path)` overrides one answer.
 */
function fakeHub({ running = [runningJob()], green = Array(HISTORY_RUNS).fill(7), refs, pull = {}, comments = [], runAge = 30 * MIN, own = (text) => text, on = () => undefined } = {}) {
  const calls = [];
  const ok = (body) => ({ status: 200, body });
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    const forced = on(path);
    if (forced) return forced;
    const p = path.replace(`repos/${REPO}/`, '').replace(/[?&](?:per_page|page|filter)=\w+/g, '');
    let m;
    if (p === 'rate_limit') return ok({ resources: { core: { limit: 1000, remaining: 900 } } });
    if (p.startsWith('git/matching-refs/')) return ok(refs ?? [1, 2, 3].map((n) => ({ ref: `refs/heads/${QUEUE_REFS}/main/pr-${n}-${sha(n === 1 ? 999 : n - 1)}`, object: { sha: sha(n) } })));
    if (p.startsWith('actions/runs?event=merge_group&status=in_progress')) return ok({ workflow_runs: [1, 2, 3].map((n) => ({ id: n, workflow_id: 7, path: '.github/workflows/lint.yml', head_sha: sha(n), run_started_at: iso(NOW - runAge) })) });
    if ((m = /^actions\/runs\/(\d+)\/jobs$/.exec(p))) {
      const n = Number(m[1]);
      if (n < 1000) return ok({ jobs: n === 2 ? running : [runningJob({ id: n, group: n, age: MIN })] });
      const took = green[n - 1000];
      return ok({ jobs: [{ name: running[0].name, steps: took === null ? [] : [{ name: 'Check docs', conclusion: 'success', started_at: iso(0), completed_at: iso(took * 1000) }] }] });
    }
    if (p.startsWith('actions/workflows/7/runs?event=merge_group&status=success')) return ok({ workflow_runs: green.map((_, i) => ({ id: 1000 + i })) });
    if ((m = /^contents\/\.github\/workflows\/(lint\.yml)\?ref=0*[123]$/.exec(p))) return ok({ encoding: 'base64', content: Buffer.from(own(readFileSync(new URL(m[1], WORKFLOWS_DIR), 'utf8'))).toString('base64').replace(/.{60}/g, '$&\n') });
    if (/^pulls\/\d$/.test(p)) return ok({ state: 'open', title: 'fix: a', head: { sha: sha(77), ref: 'claude/a' }, ...pull });
    if (/^issues\/\d\/comments$/.test(p)) return ok(comments);
    throw new Error(`unmodelled call ${method} ${path}`);
  };
  return { api, calls };
}

function readTexts() {
  return new Map([...new Set(REQUIRED_CONTEXTS.map((r) => r.workflow))].map((file) => [file, readFileSync(new URL(file, WORKFLOWS_DIR), 'utf8')]));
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
  const texts = readTexts();
  const takeLook = async (state) => {
    const hub = fakeHub(state);
    const lines = [];
    return { ...await look({ api: hub.api, repo: REPO, texts, now: () => NOW, log: (l) => lines.push(l) }), lines, calls: hub.calls };
  };

  {
    const B = 'which jobs feed a required check';
    const counts = feeders(texts);
    const feeds = (file, name) => counts.get(file).some((f) => f.pattern.test(name));
    t(B, 'the required jobs themselves, by the name the ruleset has', REQUIRED_CONTEXTS.every((r) => feeds(r.workflow, r.context)));
    t(B, 'a shard behind a required job', feeds('ci.yml', 'Test Core (3/14)') && feeds('ci.yml', 'Dogfood Regression Gate (6/6)') && feeds('ci.yml', 'Test UI (16/16)'));
    t(B, 'a lane listed under `needs:` line by line', feeds('lint.yml', 'Type Check · consumer gates') && feeds('lint.yml', 'Lint · PM dispatch-gates'));
    t(B, 'a job two steps away, and one with no name of its own', feeds('ci.yml', 'Plan Test Core shards') && feeds('ci.yml', 'filter'));
    for (const name of ['Build Docs', 'Live Database Tests (PostgreSQL + MySQL)', 'UI Published Artifacts', 'Borrowed queue verdict']) t(B, `"${name}" feeds none`, !feeds('ci.yml', name));
    const fits = (name, ...given) => { const p = feeders(new Map([['x.yml', `jobs:\n  a:\n    name: ${name}\n`]]), [{ workflow: 'x.yml', job: 'a', context: name }]).get('x.yml')[0].pattern; return given.map((g) => p.test(g)); };
    t(B, 'an expression stands for one character or more, wherever it is in the name', same(fits('T (${{ a }}/${{ b }})', 'T (3/14)', 'T (/14)', 'T (3/)', 'T (3)', 'xT (3/14)', 'T (3/14)x', 'T (3//4)'), [true, false, false, false, false, false, true]) && same(fits('${{ a }}${{ b }}', 'a', 'ab'), [false, true]) && same(fits('T.', 'T.', 'Tx'), [true, false]));
    let threw = false;
    try { feeders(new Map([['ci.yml', 'jobs:\n  a:\n    needs: b\n']]), [{ workflow: 'ci.yml', job: 'a', context: 'A' }]); } catch (error) { threw = error instanceof NotMeasured; }
    t(B, 'a job that cannot be found is a reading not taken', threw);
  }

  const usualIs = (longest, count = HISTORY_RUNS) => ({ seen: count, longest: longest * 1000 });
  {
    const B = 'the rule: a step past its usual time';
    const stops = (age, usual, step = 'Run tests') => judge({ step, age: age * 1000, usual }).stopped;
    t(B, 'over a quarter more than its longest time, and ten minutes', stops(609, usualIs(7)) && stops(1601, usualIs(800)));
    t(B, 'up to that it is left alone', !stops(608, usualIs(7)) && !stops(1600, usualIs(800)));
    t(B, 'a step that always takes long gets more on top, in proportion', !stops(2006, usualIs(1125)) && stops(2007, usualIs(1125)));
    t(B, 'a step seen in 20 runs is judged', stops(609, usualIs(7, 20)));
    t(B, 'one seen in 19 is not, and the log says so', !stops(9999, usualIs(7, 19)) && judge({ step: 'x', age: 9e6, usual: usualIs(7, 19) }).why.includes('too few'));
    const old = (over) => oldSteps(runningJob(over), NOW);
    t(B, 'a running step is read from ten minutes on, with its start', same(old({ age: 10 * MIN }), [{ step: 'Check docs', startedAt: iso(NOW - 10 * MIN), age: 10 * MIN }]));
    t(B, 'a younger one is not', old({ age: 10 * MIN - 1000 }).length === 0);
    t(B, 'nor anything of a job that waits or has ended', old({ status: 'queued' }).length === 0 && old({ status: 'completed' }).length === 0);
    t(B, 'a step that has not started, or has finished, is not running', oldSteps({ status: 'in_progress', steps: [{ name: 'a', status: 'pending', started_at: null }, { name: 'b', status: 'completed', started_at: iso(0) }] }, NOW).length === 0);
  }
  {
    const B = 'the rule: a step that only fetches';
    const at = (ms) => iso(NOW - ms);
    const fit = (minutes, ...steps) => ({ minutes, steps: steps.map(([name, limit]) => ({ name, minutes: limit })) });
    // The step has run for `age` minutes, in a job that began `before` minutes earlier.
    const stops = (fits, age, before = 3, step = 'Checkout repository') => {
      const old = { step, startedAt: at(age * MIN), age: age * MIN };
      return judge({ ...old, usual: null, limit: limitOf(fits, { started_at: at((age + before) * MIN) }, old), now: NOW });
    };
    const own = [fit(60, ['Checkout repository', 25])];
    t(B, 'its own limit and two minutes, counted from its own start', !stops(own, 27).stopped && stops(own, 27.1).stopped);
    const fetching = [fit(60, ["Fetch this commit's history", 20])];
    t(B, 'a `Fetch` step is judged the same way as a `Checkout` one', !stops(fetching, 22, 3, "Fetch this commit's history").stopped && stops(fetching, 22.1, 3, "Fetch this commit's history").stopped);
    t(B, 'and the comment states that limit', stops(own, 28).why === 'a living machine ends this step after 25 min');
    const jobs = [fit(30, ['Checkout repository', null])];
    t(B, 'without one, its job\'s limit and two minutes, counted from the job\'s start', !stops(jobs, 29).stopped && stops(jobs, 29.1).stopped && stops(jobs, 30).why === `a living machine ends this job after 30 min, and it started at ${at(33 * MIN)}`);
    t(B, 'without either it is never judged, and the log says so', !stops([fit(null, ['Checkout repository', null])], 9999).stopped && stops([fit(null)], 9999).why.includes('neither'));
    t(B, 'two steps of one name: the job\'s limit', !stops([fit(60, ['Checkout repository', 5], ['Checkout repository', 25])], 58, 1).stopped);
    t(B, 'a name that fits two jobs: the later limit, and none when one of them has none', !stops([fit(10), fit(60)], 50).stopped && !stops([fit(10), fit(null)], 9999).stopped);
    const real = (file, name, step) => { const { of, minutes } = limitOf(feeders(texts).get(file).filter((f) => f.pattern.test(name)), { started_at: at(0) }, { step, startedAt: at(0) }); return `${of} ${minutes}`; };
    t(B, 'read from the workflow files: a step limit of lint.yml and of ci.yml', real('lint.yml', 'Type Check · consumer gates', 'Checkout repository') === 'step 25' && real('ci.yml', 'Test Core (3/14)', "Fetch this commit's history and the base branch") === 'step 20');
    t(B, 'a shard of a count that the file does not know fits no job, its summary neither', !feeders(texts).get('ci.yml').some((f) => f.pattern.test('Dogfood Regression Gate (2/8)')));
    t(B, 'every `Checkout repository` of ci.yml that a required check waits for has its own, so its job\'s is not used', feeders(texts).get('ci.yml').flatMap((f) => f.steps).filter((s) => s.name === 'Checkout repository').every((s) => s.minutes === 8) && real('ci.yml', 'Test Core (3/14)', 'Checkout repository') === 'step 8');
    t(B, 'and the job\'s, where the step has none', real('ci.yml', 'Queue verdict', 'Checkout the scripts') === 'job 5');
    const fetches = (over) => takeLook({ running: [runningJob({ step: 'Checkout repository', ...over })] });
    const late = await fetches({ age: 28 * MIN });
    t(B, 'the look uses that limit, and does not ask for a usual time', late.removal?.reason.includes('after 25 min') && late.calls.every((c) => !c.includes('/actions/workflows/')) && (await fetches({ age: 27 * MIN })).removal === null);
  }
  {
    const B = "the group's own workflow file";
    // `Type Check · consumer gates` with its text changed by `edit`, the rest of the file as on main.
    const inJob = (edit) => (text) => { const all = text.split(/(?=^ {2}[\w-]+:\s*$)/m); const i = all.findIndex((j) => /^ {4}name: Type Check · consumer gates$/m.test(j)); all[i] = edit(all[i]); return all.join(''); };
    const checkoutLimit = (minutes) => inJob((job) => job.replace(/(- name: Checkout repository\n(?:.*\n)*?\s+timeout-minutes: )25\n/, `$1${minutes}\n`));
    const mainText = texts.get('lint.yml');
    t(B, 'the edits below do change the text', checkoutLimit(40)(mainText) !== mainText && /timeout-minutes: 40\n/.test(checkoutLimit(40)(mainText)));
    const checkout = (age, own, over = {}) => takeLook({ running: [runningJob({ step: 'Checkout repository', age: age * MIN })], own, ...over });
    const raised = await checkout(28, checkoutLimit(40));
    t(B, 'a group whose change raises the limit of a checkout is judged by the raised one: left alone past main\'s, and the log says whose file spoke', raised.code === 0 && raised.removal === null && raised.lines.some((l) => l.includes("own workflow file: a living machine ends this step after 40 min")));
    t(B, 'and taken out past its own, which the comment names', (await checkout(43, checkoutLimit(40))).removal?.reason.includes('after 40 min'));
    const noStepLimit = inJob((job) => job.replace(/(- name: Checkout repository\n(?:.*\n)*?)\s+timeout-minutes: 25\n/, '$1').replace(/^ {4}timeout-minutes: \d+$/m, '    timeout-minutes: 90'));
    t(B, 'the limit of the job counts the same way', (await checkout(60, noStepLimit)).removal === null && (await checkout(93, noStepLimit)).removal?.reason.includes('ends this job after 90 min'));
    t(B, 'a limit taken out altogether: never judged', (await checkout(9999, inJob((job) => job.replace(/^\s+timeout-minutes: \d+\n/gm, '')))).removal === null);
    t(B, 'a lowered limit is not used before main\'s has passed', (await checkout(20, checkoutLimit(5))).removal === null);
    const unfed = await takeLook({ own: inJob((job) => job.replace('consumer gates', 'renamed')) });
    t(B, 'a job that no required check waits for in the group\'s file removes nobody', unfed.code === 0 && unfed.removal === null && unfed.lines.some((l) => l.includes('no required check waits for this job')));
    const contents = (answer) => ({ on: (path) => (path.includes('/contents/') ? answer : undefined) });
    for (const [label, answer] of Object.entries({ 'the file is not there': { status: 404, body: {} }, 'the answer is a 502': { status: 502, body: undefined } })) {
      for (const [step, r] of [['a checkout', await checkout(28, undefined, contents(answer))], ['a step with a usual time', await takeLook(contents(answer))]]) t(B, `${label}, ${step}: exit 2, nobody, and it says so`, r.code === 2 && r.removal === null && r.lines.some((l) => l.includes('NOT MEASURED')));
    }
    // What a group's own text holds is that group's: it is left alone, and the group behind it is still judged.
    const encoded = (text) => ({ status: 200, body: { encoding: 'base64', content: Buffer.from(text).toString('base64') } });
    const long = Array.from({ length: 30_000 }, (_, i) => `  j${i}:\n    needs: [j${i + 1}]\n`).join('');
    for (const [label, answer] of Object.entries({
      'no content, as for a file over 1 MB': { status: 200, body: { encoding: 'none', content: '' } },
      'no body': { status: 200, body: undefined },
      'a text without the required jobs': encoded('name: x\njobs:\n  a:\n    name: a\n'),
      'a text without jobs': encoded(''),
      'a chain of jobs too long to follow': encoded(mainText.replace(/^jobs:\n/m, (m) => `${m}${long}`).replace(/^ {4}needs: \[/gm, '    needs: [j0, ')),
      'a name with thousands of expressions': encoded(mainText.replace('name: Type Check · consumer gates', `name: ${'${{ a }}T'.repeat(20_000)}`)),
      'a name that opens thousands of expressions and closes none': encoded(mainText.replace('name: Type Check · consumer gates', `name: ${'${{'.repeat(100_000)}`)),
    })) {
      const front = (path) => (path.includes('runs/1/jobs') ? { status: 200, body: { jobs: [runningJob({ id: 1, group: 1 })] } } : path.includes(`lint.yml?ref=${sha(1)}`) ? answer : undefined);
      const began = Date.now();
      const r = await takeLook({ on: front });
      t(B, `${label}: that group is left alone, and the one behind it is judged at once`, r.code === 0 && r.removal?.pull === 2 && r.lines.some((l) => l.startsWith('#1 ') && l.includes('own workflow file')) && Date.now() - began < 5000);
    }
    for (const [label, line] of Object.entries({ 'thousands of comment marks before a line separator': `${' #'.repeat(200_000)}\u2028`, 'thousands of spaces': `${' '.repeat(400_000)}x`, 'thousands of words under `needs:`': `\n    needs: [${'lint-eslint, '.repeat(60_000)}]` })) {
      const began = Date.now();
      const text = inJob((job) => job.replace(/^ {4}name: .*$/m, (m) => `${m}${line}`));
      t(B, `a line with ${label} is read in linear time`, text(mainText).length > mainText.length + line.length - 1 && (await takeLook({ own: text })).code === 0 && Date.now() - began < 5000);
    }
    const asked = await checkout(28);
    t(B, 'the file is asked for at the group\'s head, once, and only for a step that stands still', same(asked.calls.filter((c) => c.includes('/contents/')), [`GET repos/${REPO}/contents/.github/workflows/lint.yml?ref=${sha(2)}`]) && (await checkout(27)).calls.every((c) => !c.includes('/contents/')));
    const two = await takeLook({ running: [runningJob({ step: 'Checkout repository', age: 28 * MIN }), runningJob({ id: 4, step: 'Checkout repository', age: 28 * MIN })], own: checkoutLimit(40) });
    t(B, 'two such steps of one group: read once', two.removal === null && two.calls.filter((c) => c.includes('/contents/')).length === 1);
    t(B, 'a group left alone by its own file does not hold up the one behind it', (await takeLook({ running: [runningJob({ step: 'Checkout repository', age: 28 * MIN })], on: (path) => (path.includes('runs/1/jobs') ? { status: 200, body: { jobs: [runningJob({ id: 1, group: 1, step: 'Checkout repository', age: 28 * MIN })] } } : path.includes(`/contents/.github/workflows/lint.yml?ref=${sha(1)}`) ? { status: 200, body: { encoding: 'base64', content: Buffer.from(checkoutLimit(40)(mainText)).toString('base64') } } : undefined) })).removal?.pull === 2);
  }
  {
    const B = 'the usual time';
    const at = (name, took, conclusion = 'success', step = 'Run tests') => ({ name, steps: [{ name: step, conclusion, started_at: iso(0), completed_at: iso(took * 1000) }] });
    t(B, 'the shards of a job count together, the longest wins', timeIn([at('Test Core (1/14)', 5), at('Test Core (9/14)', 900)], 'Test Core', 'Run tests') === 900_000);
    t(B, 'another job\'s step of that name does not', timeIn([at('Test Core (1/14)', 5), at('Test UI (1/16)', 900)], 'Test Core', 'Run tests') === 5000);
    t(B, 'nor does a step that did not pass', timeIn([at('Test Core (1/14)', 900, 'cancelled')], 'Test Core', 'Run tests') === null);
    t(B, 'a run without the step has no time', timeIn([at('Test Core (1/14)', 900)], 'Test Core', 'Build') === null);
    const thin = await takeLook({ green: [...Array(19).fill(7), ...Array(81).fill(null)] });
    t(B, 'and does not count among the runs that had it', thin.removal === null && thin.lines.some((l) => l.includes('only 19 of')));
  }
  {
    const B = 'recorded jobs';
    // [job id, step, its longest time in the green runs before, how long it ran, what became of the job, called?]
    for (const [id, step, longest, ran, fate, called] of [
      [162647887698, 'Check declared browser-reachable spec entries link no zod', 7, 2745, 'lost in the queue', true],
      [162522648396, 'Check docs YAML examples parse against live spec schemas', 9, 2412, 'hung, ended by its own limit', true],
      [161252627200, 'Type check workspace packages', 1125, 2758, 'hung, ended by its own limit', true],
      [159042993032, 'Build the workspace backend and the @objectstack packages objectui consumes', 714, 2327, 'slow, ended by its own limit', true],
      [158800992292, 'Boot example apps and exercise real user flows', 1163, 1724, 'slow, ended by its own limit', false],
      [159263606212, 'Run driver-sql suite against both live servers', 374, 707, 'slow, ended by its own limit', false],
      [161131266265, 'Type check workspace packages', 857, 1125, 'green', false],
      [158799166709, 'PM dispatch-gates self-test', 707, 973, 'green', false],
      [160172271792, "Run this shard's tests", 1135, 1745, 'green, a slice of the whole suite', false],
      [162462300826, "Run this shard's tests", 1091, 1714, 'green, a slice of the whole suite', false],
    ]) t(B, `${id} ${step} (${fate}): ${called ? 'called' : 'left alone'}`, judge({ step, age: ran * 1000, usual: usualIs(longest) }).stopped === called);
    // The same for steps that only fetch: [job id, its limit in minutes and whose, how long the step ran, how long the job had run before it, what became of it, called?]
    for (const [id, minutes, of, ran, before, fate, called] of [
      [162333947842, 20, 'step', 2810, 11, 'lost on a pull request', true],
      [159964017862, 30, 'job', 1798, 2, 'slow, ended by its job\'s limit', false],
      [160004107405, 30, 'job', 1577, 2, 'the checkout passed, the job ran out of time', false],
      [159965735907, 25, 'job', 1156, 2, 'green', false],
    ]) t(B, `${id} checkout or fetch (${fate}): ${called ? 'called' : 'left alone'}`, judge({ step: 'Checkout repository', age: ran * 1000, usual: null, limit: { of, minutes, since: iso(NOW - (of === 'job' ? ran + before : ran) * 1000) }, now: NOW }).stopped === called);
    t(B, 'the lost job of 2026-12-29 is called 10 min 9 s into its step, not before', !judge({ step: 'x', age: 608_000, usual: usualIs(7) }).stopped && judge({ step: 'x', age: 609_000, usual: usualIs(7) }).stopped);
  }

  {
    const B = 'the look';
    const found = await takeLook();
    t(B, 'a stopped step comes back with what the removal needs', found.code === 0 && same({ ...found.removal, reason: '' }, { repo: REPO, pull: 2, headSha: sha(77), branch: `${QUEUE_REFS}/main/pr-2-${sha(1)}`, groupHead: sha(2), stopped: { job: 2, step: 'Check docs', startedAt: iso(NOW - 11 * MIN) }, reason: '' }));
    t(B, 'every request is a read', found.calls.every((c) => c.startsWith('GET ')));
    const nobody = async (state) => { const r = await takeLook(state); return r.code === 0 && r.removal === null; };
    t(B, 'a job that feeds no required check removes nobody, whatever its history', await nobody({ running: [runningJob({ name: 'Some new advisory lane' })] }));
    t(B, 'a run on a branch that is no longer in the queue removes nobody', await nobody({ refs: [{ ref: `refs/heads/${QUEUE_REFS}/main/pr-2-${sha(1)}`, object: { sha: sha(8) } }] }));
    t(B, 'an entry with two live groups waits', await nobody({ refs: [2, 9].map((n) => ({ ref: `refs/heads/${QUEUE_REFS}/main/pr-2-${sha(n * 10)}`, object: { sha: sha(n) } })) }));
    t(B, 'the Version Packages pull request, by branch and by title', await nobody({ pull: { head: { sha: sha(77), ref: `${VERSION_PACKAGES_HEAD_PREFIX}main` } } }) && await nobody({ pull: { title: 'chore: version packages' } }));
    t(B, 'a closed pull request', await nobody({ pull: { state: 'closed' } }));
    const audit = dequeueAuditBody({ session: ACTOR, requestId: 'run-1', number: 2, cause: 'stopped-job', reading: 'x', reason: `Group: ${sha(9)}` });
    const said = (body, login = RELAY_COMMENT_AUTHOR) => ({ comments: [{ user: { login }, body }] });
    const once = await takeLook(said(audit));
    t(B, 'a pull request this workflow took out before, from any group, is left alone, and the log says so', once.code === 0 && once.removal === null && once.lines.some((l) => l.includes('taken out only once')));
    t(B, 'the same words from anybody else hold nothing up', (await takeLook(said(audit, 'someone'))).removal?.pull === 2);
    t(B, 'and neither does another comment of the relay that names this workflow, or its removal for another cause', (await takeLook(said(`Review record: ${ACTOR} reads well`))).removal?.pull === 2 && (await takeLook(said(audit.replace(ACTOR, 'merge-queue-eject.yml')))).removal?.pull === 2);
    const both = (over = {}) => ({ on: (path) => (/runs\/[13]\/jobs/.test(path) ? { status: 200, body: { jobs: [runningJob({ id: 1, group: 1 })] } } : undefined), ...over });
    t(B, 'three stopped groups: only the front one is removed', (await takeLook(both())).removal?.pull === 1);
    const skip = (path) => (path.endsWith('pulls/1') ? { status: 200, body: { state: 'closed' } } : both().on(path));
    t(B, 'one that may not be removed does not hold up the one behind it', (await takeLook({ on: skip })).removal?.pull === 2);
    for (const part of ['status=in_progress', 'status=success']) {
      const r = await takeLook({ on: (path) => (path.includes(part) ? { status: 200, body: {} } : undefined) });
      t(B, `a listing without its rows (${part}): exit 2, nobody`, r.code === 2 && r.removal === null);
    }
    t(B, 'a job that GitHub lists without steps is not judged', await nobody({ running: [{ ...runningJob(), steps: undefined }] }));
    for (const [label, part] of Object.entries({ 'the queue branches': 'matching-refs', 'the running runs': 'status=in_progress', 'a job list': 'runs/2/jobs', 'a green run': 'runs/1000/jobs', 'the pull request': 'pulls/2', 'the comments': 'issues/2/comments' })) {
      const r = await takeLook({ on: (path) => (path.includes(part) ? { status: 502, body: undefined } : undefined) });
      t(B, `${label} could not be read: exit 2, nobody, and it says so`, r.code === 2 && r.removal === null && r.lines.some((l) => l.includes('NOT MEASURED')));
    }
  }
  {
    const B = 'the look: what a reading costs';
    const counted = (r) => r.calls.length - 1;
    const empty = await takeLook({ refs: [] });
    t(B, 'an empty queue: 1 request', empty.code === 0 && counted(empty) === 1);
    t(B, 'runs younger than the floor: 2, no job list is read', counted(await takeLook({ runAge: 9 * MIN })) === 2);
    t(B, 'no step over the floor: one more per old run', counted(await takeLook({ running: [runningJob({ age: 9 * MIN })] })) === 5);
    const busy = await takeLook({ green: [500, ...Array(99).fill(7)] });
    t(B, `a step inside its usual time: the green list and ${BATCH} runs`, busy.removal === null && counted(busy) === 5 + 1 + BATCH);
    t(B, 'a stopped step: the whole history, the pull request, its comments and the group\'s own file, once', counted(await takeLook({ running: [runningJob(), runningJob({ id: 4 })] })) === 5 + 1 + HISTORY_RUNS + 3);
    const low = await takeLook({ on: (path) => (path === 'rate_limit' ? { status: 200, body: { resources: { core: { limit: 1000, remaining: 249 } } } } : undefined) });
    t(B, 'with under a quarter of the hour\'s requests left it reads nothing and says so', low.code === 0 && low.removal === null && low.calls.length === 1 && low.lines.some((l) => l.startsWith('::warning::')));
  }

  const { removal } = await takeLook();
  {
    const B = 'the audit comment text';
    const text = (over = {}) => reasonText({ group: { head: sha(2) }, job: runningJob(), step: 'Check docs', startedAt: iso(NOW - 11 * MIN), age: 11 * MIN, why: judge({ step: 'x', age: 11 * MIN, usual: usualIs(7) }).why, ...over });
    t(B, 'it names the job, the step, its start, its age, its usual time and the group', ['Type Check', '/job/2)', 'Check docs', '2026-12-29T16:49:00Z', '660 s', 'is 7 s', sha(2)].every((part) => text().includes(part)));
    t(B, 'it names all three explanations and does not choose', text().includes('The machine was lost, or the command hung, or it is far slower than usual; from outside they look the same.'));
    t(B, 'it says that it may be queued again, that this happens once, and when to read the step first', text().includes('may be queued again as it is, and this workflow does not take it out a second time') && text().includes('If the change touches what that step runs, read the step first'));
    const fetching = text({ step: 'Checkout repository', why: judge({ step: 'Checkout repository', age: 30 * MIN, usual: null, limit: { of: 'job', minutes: 30, since: iso(NOW - 33 * MIN) }, now: NOW }).why });
    t(B, 'past a time limit it gives the job\'s start and offers neither a hung nor a slow command', fetching.includes(`ends this job after 30 min, and it started at ${iso(NOW - 33 * MIN)}. So the machine was lost`) && !/hung|slower/.test(fetching));
    const hostile = text({ step: '@everyone `<!-- a --> #1\nFixes [x](https://e)' });
    t(B, 'a step name cannot mention, break out of its code span or add a line', !/@everyone|<!--|\n/.test(hostile) && hostile.split('`').length === text().split('`').length);
    t(B, 'the longest job and step stay inside the relay\'s limit', Buffer.byteLength(text({ job: { ...runningJob(), name: 'j'.repeat(500) }, step: '测'.repeat(5000) })) <= MAX_DEQUEUE_REASON_BYTES);
    let threw = false;
    try { text({ why: 'u'.repeat(2000) }); } catch { threw = true; }
    t(B, 'a text over the limit is never sent cut', threw);
  }

  {
    const B = 'the removal';
    const refPath = `repos/${REPO}/git/ref/heads/${removal.branch}`;
    const api = (head) => async (method, path) => (method === 'GET' && path === refPath && head ? { status: 200, body: { object: { sha: head } } } : { status: 404 });
    const run = async (over = {}) => {
      const sent = [];
      const lines = [];
      const code = await remove({ removal, repo: REPO, api: api(sha(2)), runId: '55', log: (l) => lines.push(l), dequeue: async (req, ctx) => { sent.push([req, ctx]); return { ok: true, result: 'out of the queue' }; }, ...over });
      return { code, sent, lines };
    };
    const good = await run();
    t(B, 'the relay\'s own action gets the pull, its head, the cause and the step', good.code === 0 && good.sent.length === 1 && same({ ...good.sent[0][0].dequeue, reason: '' }, { pull: 2, expectedHeadSha: sha(77), cause: 'stopped-job', reason: '', stopped: removal.stopped }));
    t(B, 'the comment is signed with this workflow and its run', good.sent[0][1].payload.session === ACTOR && good.sent[0][1].payload.request_id === 'run-55');
    for (const [label, head] of [['is gone', null], ['moved', sha(8)]]) {
      const r = await run({ api: api(head) });
      t(B, `a judged group that ${label}: nothing is sent`, r.code === 0 && r.sent.length === 0);
    }
    const mute = await run({ api: async () => { throw new Error('timeout'); } });
    t(B, 'a judged group whose branch does not answer: nothing is sent, and the log does not call it gone', mute.code === 0 && mute.sent.length === 0 && mute.lines.some((l) => l.includes('could not be read again')));
    for (const [label, bad] of Object.entries({ 'no file content': null, 'another repository': { ...removal, repo: 'o/r' }, 'a branch outside the queue': { ...removal, branch: 'main' }, 'no stopped job': { ...removal, stopped: undefined } })) {
      const r = await run({ removal: bad });
      t(B, `${label}: exit 2, nothing is sent`, r.code === 2 && r.sent.length === 0);
    }
    t(B, 'refused at a fence: exit 0 with a warning', await run({ dequeue: async () => ({ ok: false, status: 'not sent', why: 'moved on' }) }).then((r) => r.code === 0 && r.lines.some((l) => l.startsWith('::warning::'))));
    t(B, 'sent and not landed: exit 1', await run({ dequeue: async () => ({ ok: false, call: 'POST', status: 200, why: 'UNCONFIRMED' }) }).then((r) => r.code === 1));

    const naming = readdirSync(SCRIPTS_DIR, { recursive: true }).filter((f) => /\.[cm]?js$/.test(f) && !f.includes('node_modules') && readFileSync(new URL(f, SCRIPTS_DIR), 'utf8').match(/STOPPED_JOB_CAUSE|stopped-job/));
    t(B, 'no other script names this cause, by its constant or as text', same(naming.sort(), ['ci/end-lost-machine-group.mjs', 'pm/fleet-write/execute.mjs', 'pm/fleet-write/ops.mjs', 'pm/fleet-write/validate.mjs']));

    // The real `dequeueAction`, on a platform that answers as GitHub does.
    const wire = async (job) => {
      const writes = [];
      const limits = [];
      let upToDequeue = 0;
      let queued = true;
      const answer = (status, json) => ({ status, headers: new Headers(), json: async () => json });
      const fetchFake = async (url, init) => {
        const path = url.replace('https://api.test', '');
        const body = init.body ? JSON.parse(init.body) : null;
        limits.push(init.signal instanceof AbortSignal);
        if (path === `/repos/${REPO}/pulls/2`) return answer(200, { number: 2, state: 'open', merged: false, node_id: 'PR_2', title: 'fix: a', body: '', base: { ref: 'main' }, head: { sha: sha(77), ref: 'claude/a' }, mergeable_state: 'clean' });
        if (path === `/repos/${REPO}/actions/jobs/2`) return job ? answer(200, job) : answer(502, {});
        if (path === `/repos/${REPO}/issues/2/comments`) { writes.push(['comment', body.body]); return answer(201, { id: 9 }); }
        if (path === '/graphql' && body.query.includes('dequeuePullRequest')) { writes.push(['dequeue', body.variables]); upToDequeue = limits.length; queued = false; return answer(200, { data: { dequeuePullRequest: { mergeQueueEntry: { id: 'x' } } } }); }
        if (path === '/graphql') return answer(200, { data: { repository: { mergeQueue: { entries: { totalCount: queued ? 1 : 0, pageInfo: { hasNextPage: false }, nodes: queued ? [{ position: 2, jump: false, state: 'AWAITING_CHECKS', pullRequest: { number: 2 }, headCommit: { oid: sha(2), statusCheckRollup: { state: 'PENDING' } } }] : [] } } } } });
        throw new Error(`unmodelled ${path}`);
      };
      const pacer = { paceWrite: async () => {}, noteResponse: () => {}, releaseWriteLease: () => {} };
      const lines = [];
      const code = await remove({ removal, repo: REPO, api: api(sha(2)), apiBase: 'https://api.test', runId: '55', deps: { token: 't', fetch: fetchFake, pace: { pacer } }, now: () => NOW, pause: async () => {}, log: (l) => lines.push(l) });
      return { code, writes, lines, limits, upToDequeue };
    };
    const real = await wire(runningJob());
    t(B, 'the comment lands first, then one dequeue, then the queue is read back', real.code === 0 && same(real.writes.map(([kind]) => kind), ['comment', 'dequeue']) && real.lines.some((l) => l.startsWith('Removed:')));
    t(B, `every request has a limit, the read-back too, and ${REMOVAL_REQUESTS} of them go up to the dequeue`, real.limits.length > real.upToDequeue && real.limits.every(Boolean) && real.upToDequeue === REMOVAL_REQUESTS);
    t(B, 'the comment carries the cause, the proof and the opening the once-only check looks for', real.writes[0][1].startsWith(AUDIT_OPENING) && ['cause `stopped-job`', removal.reason, sha(2)].every((part) => real.writes[0][1].includes(part)));
    t(B, 'the dequeue names the pull request\'s node', same(real.writes[1][1], { id: 'PR_2' }));
    const moved = runningJob({ step: 'Check the next thing', age: 0 });
    moved.steps.push({ name: 'Check docs', status: 'completed', conclusion: 'success', started_at: iso(NOW - 11 * MIN), completed_at: iso(NOW) });
    for (const [label, job] of Object.entries({ 'the step has finished since': moved, 'the job has ended since': { ...runningJob(), status: 'completed' }, 'the step has started anew since': runningJob({ age: 12 * MIN }), 'the job could not be read again': null })) {
      const r = await wire(job);
      t(B, `${label}: refused with nothing written`, r.code === 0 && r.writes.length === 0);
    }
  }

  {
    const B = 'the workflow file';
    const file = new URL(ACTOR, WORKFLOWS_DIR);
    const text = readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const row = OPS.pr_dequeue;
    const minted = Object.fromEntries([...text.matchAll(/^\s+permission-([\w-]+): (\w+)/gm)].map((m) => [m[1], m[2]]));
    const due = [row.permission, ...row.alsoSpends].map((name) => [name, 'write']);
    t(B, 'the App token carries every grant the relay\'s row spends, at write, reads the job, and carries no other', same(Object.entries(minted).sort(), [...due, ['actions', 'read']].sort()));
    t(B, 'the App token reaches this repository only', text.includes('repositories: ${{ steps.look.outputs.repository }}'));
    t(B, 'the token is minted only after a look that found a removal', text.split(/^ {6}- /m).filter((s) => /create-github-app-token|end-lost-machine-group\.mjs remove/.test(s)).every((s) => s.includes("if: steps.look.outputs.remove == 'true'")));
    t(B, 'the workflow\'s own token writes nothing', /^permissions: \{\}$/m.test(text) && !/^ {6}[\w-]+: write/m.test(text));
    t(B, 'it starts on completed merge-group runs and on a schedule', /types: \[completed\]/.test(text) && text.includes("branches: ['gh-readonly-queue/**']") && text.includes("if: github.event_name == 'schedule' || github.event.workflow_run.event == 'merge_group'") && /^ {4}- cron: '/m.test(text));
    t(B, 'it checks out the default branch only, the scripts and the workflows it reads', !/^\s+ref:/m.test(text) && text.includes('persist-credentials: false') && /sparse-checkout: \|\n\s+scripts\n\s+\.github\/workflows\n/.test(text));
    t(B, 'one look at a time, never stopped half way', /group: merge-queue-lost-machine$/m.test(text) && text.includes('cancel-in-progress: false'));
    // The job's limit should not fall between the comment and the removal. So every step before them has its own limit,
    // and every request of the removal too; 20 s stay for the runner, which sets the job up on the same clock (3 s at
    // most in 20 runs).
    const minutes = (part) => Number(/^\s+timeout-minutes: (\d+)$/m.exec(part)?.[1] ?? NaN);
    const [head, ...steps] = text.split(/^ {6}- /m);
    const before = steps.filter((s) => !s.includes('end-lost-machine-group.mjs remove'));
    const spent = before.reduce((sum, s) => sum + minutes(s), 0);
    t(B, 'every step before the removal has its own limit, and the removal is the last step', before.length === steps.length - 1 && !before.includes(steps.at(-1)) && before.every((s) => minutes(s) >= 1) && Number.isNaN(minutes(steps.at(-1))));
    t(B, `the job's limit (${minutes(head)} min) less those steps (${spent}) leaves the removal ${REMOVAL_MINUTES}`, minutes(head) < 10 && minutes(head) - spent >= REMOVAL_MINUTES);
    t(B, 'and each request up to the removal, and the read-back after it, end inside that, all of them hanging', (minutes(head) - spent) * MIN - 20_000 >= BRANCH_READ_MS + REMOVAL_REQUESTS * DEQUEUE_REQUEST_MS + READ_BACK_MS);
    t(B, 'no event text reaches a shell line', !/run:.*\$\{\{/.test(text));
    const names = new Map([...texts].map(([f, body]) => [f, /^name: (.+)$/m.exec(body)[1]]));
    t(B, 'it wakes on the workflows that hold the required checks\' long jobs, by their names', text.includes(`workflows: [${names.get('ci.yml')}, ${names.get('lint.yml')}]`));
    t(B, 'the comment names a file that exists', file.pathname.endsWith(`/${ACTOR}`));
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
    console.error(`✗ end-lost-machine-group --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ end-lost-machine-group --self-test: ${checked} assertions across ${declared.length} floored batteries.`);
  selfTestReachedVerdict = true;
}

// ── CLI ────────────────────────────────────────────────────────────────────

async function main(argv, env) {
  const valueOf = (flag) => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : undefined; };
  const repo = valueOf('--repo') ?? env.GITHUB_REPOSITORY ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error('end-lost-machine-group: name the repository with --repo OWNER/NAME or GITHUB_REPOSITORY.');
    return 2;
  }
  if (argv[0] === 'look') {
    const { code, removal } = await look({ api: makeApi({ env }), repo, texts: readTexts() });
    const out = valueOf('--out');
    if (out && removal) writeFileSync(out, JSON.stringify(removal));
    // A `schedule` event may not name its repository, so the token step takes the name from here.
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `remove=${Boolean(out && removal)}\nrepository=${repo.split('/')[1]}\n`);
    return code;
  }
  if (argv[0] === 'remove') {
    let removal = null;
    try { removal = JSON.parse(readFileSync(valueOf('--in') ?? '', 'utf8')); } catch { /* `remove` says it */ }
    return remove({ removal, repo, api: makeApi({ env }), deps: { token: env.GITHUB_TOKEN ?? '' }, apiBase: env.GITHUB_API_URL || 'https://api.github.com', runId: env.GITHUB_RUN_ID ?? 'local' });
  }
  console.error('end-lost-machine-group: say `look`, `remove --in FILE` or `--self-test`.');
  return 2;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ end-lost-machine-group self-test: selfTest() returned without reaching its verdict, so it proves nothing.');
      process.exit(1);
    }
  } else {
    process.exitCode = await main(argv, process.env);
  }
}
