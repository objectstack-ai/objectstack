#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// eject-own-failure -- take ONE pull request with a proven failure of its own out
// of the merge queue, before it reaches the front.
//
//   node scripts/ci/eject-own-failure.mjs look [--repo OWNER/NAME] [--out FILE]
//   node scripts/ci/eject-own-failure.mjs remove --in FILE [--repo OWNER/NAME]
//   node scripts/ci/eject-own-failure.mjs --self-test
//
// `.github/workflows/merge-queue-eject.yml` runs both halves; that file's header
// says when. `look` only reads and may be run by anyone; behind an HTTPS proxy as
// `node --use-env-proxy …`. `remove` is the relay's own `dequeueAction`
// (`scripts/pm/fleet-write/execute.mjs`): its fences, its audit comment before the
// mutation, its read-back. ⛔ No second copy of any of them here.
//
// ## The four conditions, all needed
//
//   1. a job J concluded `failure` in the group of pull request N;
//   2. J concluded `success` in the group N was built on;
//   3. J concluded `failure`, with the same first error, in a group stacked on N;
//   4. N is not at the front of the queue. What happens there is GitHub's.
//
// J need not be a required check, nor feed one. When it does, GitHub removes N at
// the front, and this only does it sooner. When it does not (`Spec property
// liveness` is one), GitHub never counts that red and would merge N with it: the
// removal is then a stop GitHub does not make.
//
// The queue is read from its branches, `gh-readonly-queue/<base>/pr-N-<sha>`: the
// sha is the head of the group ahead. A group whose sha is no live group's head is
// at the front. That is why condition 2 never has to ask `main`: the only group
// built on `main` is the front one, and condition 4 leaves it alone.
//
// ## Two readings that take the proof away again
//
//   - J passed in any group stacked on N. That group holds N's change too.
//   - J failed in a live group that does not hold N's change.
//
// Either means that J does not follow N, so nobody is removed.
//
// ## A failure may change shard
//
// `Test Core (3/14)` does not run the same tests in every group: a pull request
// that adds a test file can move other tests to other shards. The guilty change
// then fails in one shard, and the next pull request seems to break another. So a
// sharded job is compared by its first error too, never by its name alone:
//
//   - Every other shard of J in the group ahead has passed or failed. Without its
//     result, nobody knows that the test passed there.
//   - No job that failed in a live group without N's change failed on N's first
//     error. Each red there is read, whatever its name. One whose log cannot be
//     read, and another shard of J ahead that names nothing, also remove nobody.
//   - J passed in a group stacked on N, but another shard of J failed there on N's
//     first error: the test moved, so that pass clears nobody. In the same way
//     another shard of J may be the failure of condition 3.
//
// These logs are read only when such a red exists and the rest is already proven.
//
// ## The first error is a NAME, never raw log text
//
// `firstError` answers a key made of the failing test, the lint rule and its file,
// the type error and its file, the check script, or the red gate of a lane. A log
// that yields no such name proves nothing, and neither does a failure of the
// machine: a timeout, a failed checkout or setup step, a lost runner, a network
// error. ⛔ Add a kind only with a name both groups print the same way.
//
// A log read costs a bounded amount: a log over `MAX_LOG_BYTES`, or with a line
// over `MAX_LINE`, counts as one that could not be read. ⛔ Keep the cost bounded
// when you add a pattern.
//
// ## One at a time, nearest the front first
//
// Every removal rebuilds the groups behind it, and their proof is then about trees
// that no longer exist. So one run removes at most one entry, the first in queue
// order, and the next run starts from the new branches. Skipped, and never holding
// up an entry behind them: the Version Packages pull request, a pull request on a
// governed surface, and an entry whose group already carries this actor's comment
// (so a removal GitHub refuses is asked for once, not at every look).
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

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleepFor } from 'node:timers/promises';

import { isEntrypoint } from '../invoked-as.mjs';
import { governedPathsIn, pullPathsFrom, repoIdForSlug } from '../pm/check-governed-merges.mjs';
import { DEQUEUE_POLL_MS, DEQUEUE_REQUEST_MS, DEQUEUE_WINDOW_MS, dequeueAction } from '../pm/fleet-write/execute.mjs';
import { MAX_DEQUEUE_REASON_BYTES, OPS, RELAY_COMMENT_AUTHOR, VERSION_PACKAGES_HEAD_PREFIX, VERSION_PACKAGES_TITLE } from '../pm/fleet-write/ops.mjs';
import { makeApi } from './cancel-stale-queue-runs.mjs';

/** Named in the audit comment where a seat's session stands; the same-group check reads it back. */
export const ACTOR = 'merge-queue-eject.yml';
export const QUEUE_REFS = 'gh-readonly-queue';
export const QUEUE_REF = /^refs\/heads\/gh-readonly-queue\/(.+)\/pr-(\d+)-([0-9a-f]{40})$/;
export const SHA = /^[0-9a-f]{40}$/;
const PER_PAGE = 100;
/** Mates whose log is read before condition 3 counts as not met. */
const MAX_MATES = 3;
const MAX_PAGES = 30;
/**
 * The share of the token's hourly requests a look leaves to the other workflows,
 * which spend the same allowance: 15,000 for this repository, as the daily run of
 * `stale.yml` prints it.
 */
export const REQUESTS_KEPT = 0.25;
/** The longest log, and the longest line of one, that is read. The largest of 181 recorded logs had 19.8 MB, the longest line 9,970 characters. */
const MAX_LOG_BYTES = 32 * 1024 * 1024;
const MAX_LINE = 64 * 1024;

// ── The first error ────────────────────────────────────────────────────────

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
/** A step that only repeats another job's red. */
const VERDICT_STEP = /^Verify .* (?:results|succeeded)$/;
const LANE_STEP = 'Lane verdict';
const SETUP_STEP = /^(?:set ?up|checkout|install|initialize|start|fetch|restore|download|pull|cache|prepare|enable|mint)\b/i;
/** The runner's own words for a failure of the machine. */
const MACHINE = /^##\[error\](?:The action '.*' has timed out|The operation was cancell?ed|The runner has received a shutdown signal|The job .*exceeded the maximum execution time|The hosted runner .*lost communication|.*No space left on device)/i;
const TIMED_OUT = /\btimed? ?out\b/i;
const NETWORK = /\b(?:timed out after \d|(?:connection|operation|request) timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|socket hang up|fetch failed|could not resolve host|RPC failed|early EOF|rate limit|bad gateway|service unavailable|gateway time-?out|HTTP (?:429|5\d\d)|ERR_PNPM_(?:FETCH|META_FETCH)\w*)\b/i;
const STEP_END = /^##\[error\]Process completed with exit code \d+/;
/** Task runners print `pkg:task: ` in front of a line. */
const TASK_PREFIX = /^@?[\w./-]+(?::|#)[\w:-]+: /;

const TEST_FAIL = /(?:^|\s)FAIL\s+(?:\S+\s+)??((?:[\w.@-]+\/)*[\w.@-]+\.(?:test|spec)\.[cm]?[jt]sx?(?:\s+>\s[^]*)?)$/;
const REASON = /(?:Test|Hook|Teardown) timed out in \d+|(?:^|\s)\w*Error: /;
const REASON_WINDOW = 12;
const UNREAD = 'its log could not be read';
const TS_ERROR = /(?:^(?:##\[error\])?|\s)((?:[\w.@()[\]-]+\/)*[\w.@-]+\.[cm]?tsx?)(?:\(\d+,\d+\)|:\d+:\d+)(?::| -) error (TS\d+)/;
const LINT_FILE = /^(\/\S+\.[cm]?[jt]sx?)$/;
const LINT_ERROR = /^(?:##\[error\])?\s*\d+:\d+\s+error\s.*?\s(@?[\w-]+(?:\/[\w-]+)*)$/;
const CHECK_SCRIPT = /ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL\s+(@?[\w./-]+)@\S+ (check:[\w:-]+):/;
const RED_GATE = /^(?:##\[error\]|\W*)gate step ".*" \(id ([\w-]+)\) failed/;
const CHECKOUT_ROOT = /^\/home\/runner\/work\/[^/]+\/[^/]+\//;

/**
 * What first failed in one job, as a name two groups can be compared on:
 * `{ key }`, or `{ why }` when the job proves nothing. A failing test comes with
 * `also`, the tests that failed after it. `job` is one answer of the jobs API,
 * `log` its text. Pure.
 */
export function firstError(job, log) {
  if (job?.conclusion !== 'failure') return { why: `the job concluded ${job?.conclusion ?? 'nothing'}` };
  const failed = (job.steps ?? []).filter((s) => s?.conclusion === 'failure').map((s) => s.name);
  if (failed.length === 0) return { why: 'no step of the job failed' };
  if (failed.every((name) => VERDICT_STEP.test(name))) return { why: 'the job only repeats the red of other jobs' };
  if (SETUP_STEP.test(failed[0])) return { why: `the setup step "${failed[0]}" failed` };
  if (typeof log !== 'string' || log.length > MAX_LOG_BYTES) return { why: UNREAD };

  const raw = log.split('\n');
  if (raw.some((l) => l.length > MAX_LINE)) return { why: UNREAD };
  const lines = raw.map((l) => l.replace(/\r/g, '').replace(/^\S+Z /, '').replace(ANSI, '').replace(TASK_PREFIX, ''));
  const machine = lines.find((l) => MACHINE.test(l));
  if (machine) return { why: 'the runner reported a timeout or a lost machine' };
  const end = lines.findIndex((l) => STEP_END.test(l));
  if (end < 0) return { why: 'no command of the job reported a failure' };

  let lintFile = null;
  let named = null;
  const lane = failed[0] === LANE_STEP;
  for (let i = 0; i < end; i += 1) {
    const line = lines[i];
    const test = lane ? null : TEST_FAIL.exec(line);
    if (test) {
      const reason = lines.slice(i + 1, i + 1 + REASON_WINDOW).find((l) => REASON.test(l)) ?? '';
      if (TIMED_OUT.test(reason)) return { why: 'the first failing test timed out' };
      // A test run prints whatever its product prints, so a FAIL line outranks an earlier match below.
      const also = lines.slice(i + 1, end).map((l) => TEST_FAIL.exec(l)).filter(Boolean).map((m) => `test ${m[1].trim()}`);
      return { key: `test ${test[1].trim()}`, also };
    }
    if (named) continue;
    lintFile = LINT_FILE.exec(line)?.[1].replace(CHECKOUT_ROOT, '') ?? lintFile;
    const type = TS_ERROR.exec(line);
    const lint = lintFile ? LINT_ERROR.exec(line) : null;
    if (type) named = `type error ${type[2]} in ${type[1].replace(CHECKOUT_ROOT, '')}`;
    else if (lint) named = `lint rule ${lint[1]} in ${lintFile}`;
  }
  const tail = lines.slice(Math.max(0, end - 80), end);
  if (!named && tail.some((l) => NETWORK.test(l))) return { why: 'the failing command reported a network error or a timeout' };
  if (lane) {
    const gate = lines.map((l) => RED_GATE.exec(l)?.[1]).find(Boolean);
    return gate ? { key: `gate ${gate}${named ? `, ${named}` : ''}` } : { why: 'the lane names no red gate' };
  }
  if (named) return { key: named };
  const check = tail.map((l) => CHECK_SCRIPT.exec(l)).find(Boolean);
  return check ? { key: `check ${check[1]} ${check[2]}` } : { why: 'its log names no test, rule, type error or check' };
}

// ── The queue ──────────────────────────────────────────────────────────────

/** The live groups, front first: `{ pr, base, head, branch, depth }`; `depth` 0 is a front. Pure. */
export function readQueue(refs) {
  const groups = [];
  for (const row of refs ?? []) {
    const m = QUEUE_REF.exec(row?.ref ?? '');
    if (m && SHA.test(row.object?.sha ?? '')) groups.push({ pr: Number(m[2]), base: m[3], head: row.object.sha, branch: row.ref.slice('refs/heads/'.length) });
  }
  const byHead = new Map(groups.map((g) => [g.head, g]));
  const depth = (g, seen = new Set()) => {
    const ahead = byHead.get(g.base);
    if (!ahead || seen.has(g.head)) return 0;
    return 1 + depth(ahead, seen.add(g.head));
  };
  for (const g of groups) g.depth = depth(g);
  return groups.sort((a, b) => a.depth - b.depth || a.pr - b.pr);
}

/** `Test Core (3/14)` is shard 3 of `Test Core`. */
export const SHARD = /^(.+?) ?\(\d+\/\d+\)$/;

/** The groups that hold `group`'s change, nearest first. Pure. */
function stackedOn(groups, group) {
  const heads = new Set([group.head]);
  const out = [];
  for (const g of groups) if (g.depth > group.depth && heads.has(g.base)) { heads.add(g.head); out.push(g); }
  return out;
}

/**
 * The decision (header). `checks` is head → (job name → `{ conclusion, id, url }`),
 * `errors` is job id → `firstError`'s answer, `scope` is pull number → null when it
 * may be removed, else the reason it may not. An entry missing from `errors` or
 * `scope` is asked for in `needs`, and nothing behind it is judged before it is
 * known. Pure.
 */
export function decide({ groups, checks, errors = new Map(), scope = new Map() }) {
  const rows = [];
  const answer = (over) => ({ remove: null, needs: { errors: [], scope: [] }, rows, ...over });
  const at = (g, job) => checks.get(g?.head)?.get(job);
  const byHead = new Map(groups.map((g) => [g.head, g]));
  /** The other shards of `job` in one group; none for a job that is not sharded. */
  const shardsBeside = (g, job) => {
    const family = SHARD.exec(job)?.[1];
    return family ? [...(checks.get(g?.head) ?? [])].filter(([name]) => name !== job && SHARD.exec(name)?.[1] === family).map(([name, c]) => ({ name, ...c })) : [];
  };
  const isRed = (c) => c?.conclusion === 'failure';
  /** The red ones among `job` and its other shards in one group. */
  const redShards = (g, job) => [at(g, job), ...shardsBeside(g, job)].filter(isRed);
  const names = (id, key) => errors.get(id)?.key === key || Boolean(errors.get(id)?.also?.includes(key));
  const unread = (reds) => reds.map((c) => c.id).filter((id) => !errors.has(id));

  for (const group of groups) {
    const stacked = stackedOn(groups, group);
    for (const [job, red] of checks.get(group.head) ?? []) {
      if (red.conclusion !== 'failure') continue;
      const row = { pr: group.pr, job, why: '' };
      rows.push(row);
      if (group.depth === 0) { row.why = 'it is at the front, which is left to GitHub'; continue; }
      if (groups.some((g) => g !== group && g.pr === group.pr)) { row.why = 'it has two live groups'; continue; }
      const ahead = byHead.get(group.base);
      const before = at(ahead, job);
      if (before?.conclusion !== 'success') { row.why = `the job did not pass in the group ahead (${before?.conclusion ?? 'no answer yet'})`; continue; }
      const unsettled = shardsBeside(ahead, job).find((c) => c.conclusion !== 'success' && !isRed(c));
      if (unsettled) { row.why = `"${unsettled.name}" did not pass or fail in the group ahead, and it may run the same test (${unsettled.conclusion ?? 'no answer yet'})`; continue; }
      const passed = stacked.filter((g) => at(g, job)?.conclusion === 'success');
      const cleared = passed.find((g) => redShards(g, job).length === 0);
      if (cleared) { row.why = `the job passed in the group of #${cleared.pr}, which holds this change too`; continue; }
      const others = groups.filter((g) => g !== group && !stacked.includes(g));
      const apart = others.find((g) => isRed(at(g, job)));
      if (apart) { row.why = `the job also failed in the group of #${apart.pr}, which does not hold this change`; continue; }
      const mates = stacked.filter((g) => redShards(g, job).length > 0).slice(0, MAX_MATES);
      if (mates.length === 0) { row.why = 'no group stacked on it failed the same job'; continue; }

      if (!errors.has(red.id)) return answer({ needs: { errors: [red.id], scope: [] } });
      const own = errors.get(red.id);
      if (!own?.key) { row.why = own?.why ?? 'its first error could not be read'; continue; }
      let mate = null;
      for (const g of mates) {
        for (const other of redShards(g, job)) {
          if (!errors.has(other.id)) return answer({ needs: { errors: [other.id], scope: [] } });
          if (errors.get(other.id)?.key === own.key) { mate = { pr: g.pr, ...other }; break; }
        }
        if (mate) break;
      }
      if (!mate) { row.why = `no group stacked on it failed on the same first error (${own.key})`; continue; }

      // The job passed by name there; only the same failure in another shard explains that.
      const held = unread(passed.flatMap((g) => redShards(g, job)));
      if (held.length) return answer({ needs: { errors: held, scope: [] } });
      const healed = passed.find((g) => !redShards(g, job).some((c) => names(c.id, own.key)));
      if (healed) { row.why = `the job passed in the group of #${healed.pr}, which holds this change too`; continue; }

      const redsApart = others.flatMap((g) => [...(checks.get(g.head) ?? [])].filter(([, c]) => isRed(c)).map(([name, c]) => ({ pr: g.pr, name, ...c })));
      const asked = unread(redsApart);
      if (asked.length) return answer({ needs: { errors: asked, scope: [] } });
      const moved = redsApart.find((c) => names(c.id, own.key));
      if (moved) { row.why = `"${moved.name}" failed on the same error in the group of #${moved.pr}, which does not hold this change`; continue; }
      const beside = new Set(shardsBeside(ahead, job).map((c) => c.id));
      const blank = redsApart.find((c) => errors.get(c.id).why === UNREAD || (beside.has(c.id) && !errors.get(c.id).key));
      if (blank) { row.why = `"${blank.name}" failed in the group of #${blank.pr}, which does not hold this change, and does not say on what (${errors.get(blank.id).why})`; continue; }

      if (!scope.has(group.pr)) return answer({ needs: { errors: [], scope: [group.pr] } });
      if (scope.get(group.pr)) { row.why = scope.get(group.pr); continue; }
      row.why = 'proven';
      return answer({ remove: { group, job, error: own.key, own: red, ahead: { pr: ahead.pr, ...before }, mate } });
    }
  }
  return answer({});
}

/** Pull request authors choose test names, so the text goes in as one plain line. Pure. */
export const plain = (text, max) => String(text).replace(/[^\x20-\x7e]/g, ' ').replace(/[`<>@#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The audit comment's reason: J, the runs, the first error, and the group it was read on. Pure. */
export function reasonText({ group, job, error, own, ahead, mate }) {
  const text = `\`${plain(job, 90)}\` [failed in this pull request's group](${own.url}), [passed in the group ahead](${ahead.url}) (#${ahead.pr}) and [failed the same way in a group stacked on it](${mate.url}) (#${mate.pr}). First error: \`${plain(error, 260)}\`. Group: \`${group.head}\`.`;
  if (Buffer.byteLength(text) > MAX_DEQUEUE_REASON_BYTES) throw new Error(`the reason is ${Buffer.byteLength(text)} bytes, over the relay's ${MAX_DEQUEUE_REASON_BYTES}`);
  return text;
}

// ── The reader ─────────────────────────────────────────────────────────────

/** A reading the decision needs was not taken. */
export class NotMeasured extends Error {}

export async function get(api, path) {
  let res;
  try { res = await api('GET', path); } catch (error) { throw new NotMeasured(`GET ${path}: ${String(error?.message ?? error).split('\n')[0]}`); }
  if (res?.status !== 200) throw new NotMeasured(`GET ${path}: HTTP ${res?.status}`);
  return res.body;
}

/** Every row of a listing; `rowsOf` takes the rows out of a page. */
export async function getAll(api, path, rowsOf) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = rowsOf(await get(api, `${path}${path.includes('?') ? '&' : '?'}per_page=${PER_PAGE}&page=${page}`));
    if (!Array.isArray(batch)) throw new NotMeasured(`GET ${path}: malformed answer`);
    rows.push(...batch);
    if (batch.length < PER_PAGE) return rows;
  }
  throw new NotMeasured(`GET ${path}: more than ${MAX_PAGES} pages`);
}

/** One group's jobs by name. A name two jobs share answers nothing. */
async function readChecks(api, repo, head) {
  const jobs = new Map();
  for (const run of await getAll(api, `repos/${repo}/commits/${head}/check-runs?filter=latest`, (b) => b?.check_runs)) {
    if (run?.app?.slug !== 'github-actions') continue;
    jobs.set(run.name, jobs.has(run.name) ? { conclusion: 'ambiguous' } : { conclusion: run.conclusion, id: run.id, url: run.details_url });
  }
  return jobs;
}

/** Why this pull request is not this actor's to remove, or null. */
async function readScope(api, repo, group) {
  const pull = await get(api, `repos/${repo}/pulls/${group.pr}`);
  if (pull?.state !== 'open' || !SHA.test(pull.head?.sha ?? '')) return { why: 'it is not an open pull request' };
  if (String(pull.head.ref).startsWith(VERSION_PACKAGES_HEAD_PREFIX) || VERSION_PACKAGES_TITLE.test(pull.title ?? '')) return { why: 'it is the Version Packages pull request' };
  const files = await getAll(api, `repos/${repo}/pulls/${group.pr}/files`, (b) => b);
  if (files.length !== pull.changed_files) return { why: 'its file list could not be read whole' };
  const repoId = repoIdForSlug(repo);
  if (!repoId) return { why: 'the repository is not in the governed register' };
  const governed = governedPathsIn(pullPathsFrom(files).paths, repoId).flatMap((surface) => surface.files);
  if (governed.length) return { why: `it touches a governed surface (${governed[0]})` };
  const comments = await getAll(api, `repos/${repo}/issues/${group.pr}/comments`, (b) => b);
  if (comments.some((c) => c?.user?.login === RELAY_COMMENT_AUTHOR && String(c.body).includes(ACTOR) && String(c.body).includes(group.head))) return { why: 'its removal from this group was already asked for' };
  return { why: null, headSha: pull.head.sha };
}

/** One look at the queue. Returns `{ code, removal }`; `removal` is what `remove` takes. */
export async function look({ api, readLog, repo, log = console.log }) {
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
    // A removal needs a group ahead and a group behind, so a shorter queue asks nothing more.
    if (!groups.some((g) => g.depth >= 2)) {
      log(`${groups.length} group(s) in the queue: no entry has both a group ahead and a group behind it.`);
      return { code: 0, removal: null };
    }
    const checks = new Map(await Promise.all(groups.map(async (g) => [g.head, await readChecks(counted, repo, g.head)])));
    const errors = new Map();
    const scope = new Map();
    const heads = new Map();
    for (;;) {
      const verdict = decide({ groups, checks, errors, scope });
      for (const id of verdict.needs.errors) {
        const job = await get(counted, `repos/${repo}/actions/jobs/${id}`);
        const early = firstError(job, null);
        // Only a job whose steps leave it open costs its log.
        errors.set(id, early.why === UNREAD ? firstError(job, await readLog(repo, id)) : early);
      }
      for (const pr of verdict.needs.scope) {
        const got = await readScope(counted, repo, groups.find((g) => g.pr === pr));
        scope.set(pr, got.why);
        heads.set(pr, got.headSha);
      }
      if (verdict.needs.errors.length || verdict.needs.scope.length) continue;

      for (const row of verdict.rows) log(`#${row.pr} · ${plain(row.job, 90)} · ${plain(row.why, 300)}`);
      log(`${groups.length} group(s), ${verdict.rows.length} red job(s), ${requests} request(s) with ${remaining} of ${limit} left before them: ${verdict.remove ? `remove #${verdict.remove.group.pr}` : 'nothing to remove'}.`);
      if (!verdict.remove) return { code: 0, removal: null };
      const { group } = verdict.remove;
      return { code: 0, removal: { repo, pull: group.pr, headSha: heads.get(group.pr), branch: group.branch, groupHead: group.head, reason: reasonText(verdict.remove) } };
    }
  } catch (error) {
    if (!(error instanceof NotMeasured)) throw error;
    log(`::error::NOT MEASURED: ${error.message}. Nothing was removed.`);
    return { code: 2, removal: null };
  }
}

/**
 * The removal. The group that was judged must still be there; everything else is
 * `dequeueAction`'s, which reads the pull request, its queue entry and the entry's
 * rollup again before it writes.
 */
export async function remove({ removal, repo, api, dequeue = dequeueAction, deps, apiBase, runId, pause = (ms) => sleepFor(ms), log = console.log }) {
  const { pull, headSha, branch, groupHead, reason } = removal ?? {};
  if (removal?.repo !== repo || !Number.isInteger(pull) || !SHA.test(headSha ?? '') || !SHA.test(groupHead ?? '') || typeof reason !== 'string' || !QUEUE_REF.test(`refs/heads/${branch}`)) {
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
  const [req] = OPS.pr_dequeue.requests({ pull, expected_head_sha: headSha, cause: 'own-failure', reason });
  const out = await dequeue(req, { payload: { repo, session: ACTOR, request_id: `run-${runId}` }, api: apiBase, t: deps, sleep: pause, now: () => Date.now() });
  if (out.ok) { log(`Removed: ${out.result}`); return 0; }
  if (out.status === 'not sent') { log(`::warning::#${pull} was not removed: ${out.why}`); return 0; }
  log(`::error::#${pull}: ${out.call} answered ${out.status}: ${out.why}`);
  return 1;
}

/** `readLog(repo, jobId)` → a finished job's log text, or null, also for one over `MAX_LOG_BYTES`. The job may be read while its run goes on. ⛔ The token is never printed. */
export function makeReadLog({ env = process.env, fetchImpl = fetch } = {}) {
  const base = env.GITHUB_API_URL || 'https://api.github.com';
  return async (repo, id) => {
    try {
      const res = await fetchImpl(`${base}/repos/${repo}/actions/jobs/${id}/logs`, {
        signal: AbortSignal.timeout(60_000),
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${env.GITHUB_TOKEN || env.GH_TOKEN || ''}` },
      });
      if (res.status !== 200) return null;
      const parts = [];
      let bytes = 0;
      for await (const part of res.body ?? []) {
        bytes += part.length;
        if (bytes > MAX_LOG_BYTES) return null;
        parts.push(part);
      }
      return Buffer.concat(parts).toString('utf8');
    } catch {
      return null;
    }
  };
}

// ── Self-test ──────────────────────────────────────────────────────────────
//
// Offline. The replays are recorded runs (`scripts/fixtures/eject-own-failure/`);
// everything else is an in-memory queue. Roster and floor per AGENTS.md "Writing
// a `--self-test`".

const SELF_TEST_BATTERIES = Object.freeze({
  'condition 1: the job failed in the group of N': 4,
  'condition 2: the job passed in the group ahead': 5,
  'condition 3: a group stacked on N failed on the same first error': 5,
  'condition 4: N is not at the front': 2,
  'the job passed in a group that holds the change': 3,
  'the job failed in a group that does not hold the change': 3,
  'a failure that changed shard': 12,
  'one removal, nearest the front first': 5,
  'first error: the names': 9,
  'first error: what proves nothing': 12,
  'a log read costs a bounded amount': 10,
  'first error: recorded lines': 6,
  'the look: scope, requests, readings not taken': 16,
  'the check-runs reader: a recorded answer': 6,
  'the audit comment text': 5,
  'the removal': 17,
  'the workflow file': 12,
  'replays of recorded runs': 12,
});
const SELF_TEST_BATTERY_FLOOR = 18;

let selfTestReachedVerdict = false;

const WORKFLOW_FILE = new URL('../../.github/workflows/merge-queue-eject.yml', import.meta.url);
const REPLAYS_FILE = new URL('../fixtures/eject-own-failure/replays.json', import.meta.url);
const REPO = 'objectstack-ai/objectstack';
/** What the workflow must leave the removal. It took 10 s in the relay's run 43767458575, and it reads the queue back for up to `DEQUEUE_WINDOW_MS`. */
const REMOVAL_MINUTES = 4;
/** `makeApi`'s three attempts at the judged branch, 20 s each, and their two waits. */
const BRANCH_READ_MS = 63_000;
/** Then `dequeueAction`: the pull request, the queue, the comment, the removal. */
const REMOVAL_REQUESTS = 4;
/** Then its read-back. The last round starts one interval after the window at most, and reads the queue, then the pull request twice, one interval apart. */
const READ_BACK_MS = DEQUEUE_WINDOW_MS + 2 * DEQUEUE_POLL_MS + 3 * DEQUEUE_REQUEST_MS;
const sha = (n) => String(n).padStart(40, '0');

/** A straight queue of `prs`, front first; `jobs` is pull → what its J concluded (else success), `errors` pull → its first error. */
function mkQueue({ prs = [1, 2, 3, 4], jobs = {}, errors = {}, scope = {}, extra = [] } = {}) {
  const groups = readQueue([
    ...prs.map((pr, i) => ({ ref: `refs/heads/${QUEUE_REFS}/main/pr-${pr}-${sha(i === 0 ? 999 : prs[i - 1])}`, object: { sha: sha(pr) } })),
    ...extra,
  ]);
  const checks = new Map(groups.map((g) => [g.head, new Map([['J', { conclusion: jobs[g.pr] ?? 'success', id: g.pr, url: `https://x/${g.pr}` }]])]));
  return {
    groups,
    checks,
    errors: new Map(groups.map((g) => [g.pr, errors[g.pr] ?? { key: 'test a.test.ts > one' }])),
    scope: new Map(groups.map((g) => [g.pr, scope[g.pr] ?? null])),
  };
}
const removed = (state) => decide(mkQueue(state)).remove?.group.pr ?? null;
const whyOf = (state, pr) => decide(mkQueue(state)).rows.find((r) => r.pr === pr)?.why ?? '';
/** The smallest queue in which #2 is proven: every condition case changes one fact of it. */
const PROVEN = Object.freeze({ prs: [1, 2, 3], jobs: { 2: 'failure', 3: 'failure' } });

/**
 * Four groups, a job cut into six shards. `reds` is pull → shard → what it says: a
 * test, a list of tests in the order they failed, `{ why }`, or null for a shard
 * that still runs. `extra` is pull → what another job, `K`, failed on.
 */
function mkShards({ reds, extra = {}, scope = {} }) {
  const state = mkQueue({ prs: [1, 2, 3, 4], scope });
  const put = (g, name, id, says) => {
    state.checks.get(g.head).set(name, { conclusion: says === undefined ? 'success' : says === null ? null : 'failure', id, url: `https://x/${id}` });
    if (says) state.errors.set(id, says.why ? says : { key: [says].flat()[0], also: [says].flat().slice(1) });
  };
  for (const g of state.groups) {
    for (let i = 1; i <= 6; i += 1) put(g, `Dogfood (${i}/6)`, `${g.pr}/${i}`, reds[g.pr]?.[i]);
    put(g, 'K', `${g.pr}/K`, extra[g.pr]);
  }
  return state;
}

const failedJob = (step, over = {}) => ({ conclusion: 'failure', steps: [{ name: 'Checkout repository', conclusion: 'success' }, { name: step, conclusion: 'failure' }], ...over });
const logOf = (...lines) => [...lines, '##[error]Process completed with exit code 1.'].map((l) => `2026-12-25T11:52:00.0000000Z ${l}`).join('\n');

/** An in-memory GitHub for `look`: three groups, #2 proven. `on(path)` overrides one answer. */
function fakeQueue({ on = () => undefined, pull = {}, files = [{ filename: 'packages/a/src/x.ts' }], comments = [], logs = {} } = {}) {
  const calls = [];
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    const forced = on(path);
    if (forced) return forced;
    const p = path.replace(`repos/${REPO}/`, '').replace(/[?&](?:filter=latest|per_page=\d+|page=\d+)/g, '');
    const ok = (body) => ({ status: 200, body });
    let m;
    if (p === 'rate_limit') return ok({ resources: { core: { limit: 1000, remaining: 900 } } });
    if (p.startsWith('git/matching-refs/')) return ok([1, 2, 3].map((n) => ({ ref: `refs/heads/${QUEUE_REFS}/main/pr-${n}-${sha(n === 1 ? 999 : n - 1)}`, object: { sha: sha(n) } })));
    if ((m = /^commits\/0*(\d+)\/check-runs$/.exec(p))) {
      const n = Number(m[1]);
      return ok({ check_runs: [{ name: 'J', id: n, conclusion: n === 1 ? 'success' : 'failure', details_url: `https://github.com/${REPO}/actions/runs/7/job/${n}`, app: { slug: 'github-actions' } }] });
    }
    if (/^actions\/jobs\/\d+$/.test(p)) return ok(failedJob('Run tests'));
    if (p === 'pulls/2') return ok({ state: 'open', title: 'fix: a', changed_files: files.length, head: { sha: sha(77), ref: 'claude/a' }, ...pull });
    if (p === 'pulls/2/files') return ok(files);
    if (p === 'issues/2/comments') return ok(comments);
    throw new Error(`unmodelled call ${method} ${path}`);
  };
  const readLog = async (repo, id) => (id in logs ? logs[id] : logOf(' FAIL  a.test.ts > one'));
  return { api, readLog, calls };
}

async function takeLook(state) {
  const gh = fakeQueue(state);
  const lines = [];
  return { ...await look({ api: gh.api, readLog: gh.readLog, repo: REPO, log: (l) => lines.push(l) }), lines, calls: gh.calls };
}

/**
 * The recorded queue at one moment, judged as `look` would: the live groups, and
 * every job already concluded. Scope is open for all, so a replay that removes
 * nobody does so on the proof alone.
 */
function judgeAt(replay, at) {
  const abs = (hms) => (hms === null ? Infinity : Date.parse(`${replay.day}T${hms}Z`));
  const live = replay.groups.filter(([, , , born, gone]) => abs(born) <= at && abs(gone) > at);
  const groups = readQueue(live.map(([pr, head, base]) => ({ ref: `refs/heads/${QUEUE_REFS}/main/pr-${pr}-${base.padEnd(40, '0')}`, object: { sha: head.padEnd(40, '0') } })));
  const errors = new Map();
  const checks = new Map(live.map(([, head, , , , jobs]) => [head.padEnd(40, '0'), new Map(jobs.filter(([, , done]) => abs(done) <= at).map(([index, conclusion, done, error]) => {
    const id = `${head}/${index}`;
    if (conclusion === 'failure') { const [key, why] = replay.errors[error]; errors.set(id, key ? { key } : { why }); }
    return [replay.jobs[index], { conclusion, id, at: abs(done) }];
  }))]));
  return decide({ groups, checks, errors, scope: new Map(groups.map((g) => [g.pr, null])) });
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

  {
    const B = 'condition 1: the job failed in the group of N';
    t(B, 'all four conditions met: #2 is removed', removed(PROVEN) === 2);
    for (const conclusion of ['cancelled', 'timed_out', 'skipped']) t(B, `a job that concluded ${conclusion} is not a failure`, removed({ ...PROVEN, jobs: { 2: conclusion, 3: 'failure' } }) === null);
  }
  {
    const B = 'condition 2: the job passed in the group ahead';
    for (const conclusion of ['cancelled', 'skipped', 'timed_out', null]) {
      const state = mkQueue(PROVEN);
      state.checks.get(sha(1)).get('J').conclusion = conclusion;
      t(B, `the job read ${conclusion} ahead`, decide(state).remove === null);
    }
    const state = mkQueue(PROVEN);
    state.checks.get(sha(1)).delete('J');
    t(B, 'the job is not listed ahead', decide(state).remove === null);
  }
  {
    const B = 'condition 3: a group stacked on N failed on the same first error';
    t(B, 'the job behind was cancelled', removed({ ...PROVEN, jobs: { 2: 'failure', 3: 'cancelled' } }) === null);
    t(B, 'a red with nothing behind it', removed({ prs: [1, 2], jobs: { 2: 'failure' } }) === null);
    t(B, 'the job failed behind on another first error', removed({ ...PROVEN, errors: { 3: { key: 'test b.test.ts > two' } } }) === null);
    t(B, 'the failure behind has no name', removed({ ...PROVEN, errors: { 3: { why: 'a timeout' } } }) === null);
    t(B, 'the second group behind matches', removed({ prs: [1, 2, 3, 4], jobs: { 2: 'failure', 3: 'failure', 4: 'failure' }, errors: { 3: { key: 'test b.test.ts > two' } } }) === 2);
  }
  {
    const B = 'condition 4: N is not at the front';
    const front = { prs: [2, 3], jobs: { 2: 'failure', 3: 'failure' } };
    t(B, 'the front entry is left to GitHub', removed(front) === null && whyOf(front, 2).includes('at the front'));
    // Its base passed the job, so only condition 4 holds the front back.
    const state = mkQueue(front);
    state.checks.set(sha(999), new Map([['J', { conclusion: 'success', id: 999 }]]));
    t(B, 'also when the job passed on the commit it was built on', decide(state).remove === null);
  }
  {
    const B = 'the job passed in a group that holds the change';
    const state = { prs: [1, 2, 3, 4], jobs: { 2: 'failure', 3: 'failure' } };
    t(B, 'red, red, then green over the same change: nobody', removed(state) === null);
    t(B, 'and the log says which group passed', whyOf(state, 2).includes('#4'));
    t(B, 'and no job log is read for it', same(decide({ ...mkQueue(state), errors: new Map() }).needs.errors, []));
  }
  {
    const B = 'the job failed in a group that does not hold the change';
    const state = { prs: [1, 2, 3, 4, 5], jobs: { 1: 'failure', 3: 'failure', 4: 'failure', 5: 'failure' } };
    t(B, 'a red ahead of the change: nobody', removed(state) === null);
    t(B, 'and the log says which group failed', whyOf(state, 3).includes('#1'));
    t(B, 'also when it failed there on something else', removed({ ...state, errors: { 1: { key: 'test b.test.ts > two' } } }) === null);
  }
  {
    const B = 'a failure that changed shard';
    const who = (state) => decide(mkShards(state)).remove?.group.pr ?? null;
    const why = (state, pr) => decide(mkShards(state)).rows.find((r) => r.pr === pr)?.why ?? '';
    // #2 breaks T in shard 4. #3 adds a test file, so from #3 on T runs in shard 3.
    const moved = { reds: { 2: { 4: 'T' }, 3: { 3: 'T' }, 4: { 3: 'T' } } };
    const stays = { 2: { 4: 'T' }, 3: { 4: 'T' }, 4: { 4: 'T' } };
    const governed = { ...moved, scope: { 2: 'it touches a governed surface' } };
    t(B, 'the one that broke the test is removed, not the one that moved it', who(moved) === 2);
    t(B, 'when that one may not be removed, nobody is', who(governed) === null);
    t(B, 'and the log names the shard the test failed in before', why(governed, 3).includes('Dogfood (4/6)') && why(governed, 3).includes('#2'));
    t(B, 'the shard ahead still runs: nobody', who({ reds: { ...moved.reds, 2: { 4: null } } }) === null);
    t(B, 'the test is not the first that failed ahead: nobody', who({ reds: { ...moved.reds, 2: { 4: ['X', 'T'] } } }) === null);
    t(B, 'the shard that failed ahead names nothing: nobody', who({ reds: { ...moved.reds, 2: { 4: { why: 'a timeout' } } } }) === null);
    t(B, 'the test failed ahead in a job of another name: nobody', who({ reds: stays, extra: { 1: 'T' } }) === null);
    t(B, 'another job ahead failed on something else: that holds nothing up', who({ reds: stays, extra: { 1: 'X' } }) === 2);
    t(B, 'and neither does one that names nothing', who({ reds: stays, extra: { 1: { why: 'a timeout' } } }) === 2);
    t(B, 'but one whose log could not be read does', who({ reds: stays, extra: { 1: { why: UNREAD } } }) === null);
    t(B, 'the shard passed behind, and another shard failed there on something else: nobody', who({ reds: { 2: { 4: 'T' }, 3: { 3: 'X' }, 4: { 4: 'T' } } }) === null);
    const asking = mkShards({ reds: stays, extra: { 1: 'X' } });
    asking.errors.delete('1/K');
    t(B, 'the log of a red ahead is asked for before anybody is removed', same(decide(asking).needs.errors, ['1/K']) && decide(asking).remove === null);
  }
  {
    const B = 'one removal, nearest the front first';
    const two = { prs: [1, 2, 3, 4, 5, 6], jobs: { 2: 'failure', 3: 'failure', 4: 'failure', 5: 'failure', 6: 'failure' } };
    const state = mkQueue(two);
    // A second job fails from #4 on, so #4 is proven too, for another reason.
    for (const g of state.groups) state.checks.get(g.head).set('K', { conclusion: g.pr >= 4 ? 'failure' : 'success', id: `k${g.pr}`, url: 'https://x' });
    for (const g of state.groups) state.errors.set(`k${g.pr}`, { key: 'check p check:k' });
    t(B, 'two proven entries: the one nearest the front', decide(state).remove?.group.pr === 2);
    state.scope.set(2, 'it touches a governed surface');
    t(B, 'an entry out of scope does not hold up the one behind it', decide(state).remove?.group.pr === 4);
    t(B, 'the order is the queue order, not the pull number', removed({ prs: [9, 8, 7], jobs: { 8: 'failure', 7: 'failure' } }) === 8);
    const twice = mkQueue({ ...PROVEN, extra: [{ ref: `refs/heads/${QUEUE_REFS}/main/pr-2-${sha(500)}`, object: { sha: sha(501) } }] });
    t(B, 'an entry with two live groups, mid-rebuild, waits', decide(twice).remove === null);
    t(B, 'a branch that is not a queue group is not read', readQueue([{ ref: 'refs/heads/feature/pr-1', object: { sha: sha(1) } }, { ref: `refs/heads/${QUEUE_REFS}/main/pr-1-short`, object: { sha: sha(1) } }, null]).length === 0);
  }

  {
    const B = 'first error: the names';
    const key = (step, ...lines) => firstError(failedJob(step), logOf(...lines)).key;
    const esc = String.fromCharCode(27);
    t(B, 'a vitest test, through colour and the task prefix', key('Run tests', `@objectstack/dogfood:test: ${esc}[41m FAIL ${esc}[49m test/roll-up.test.ts > sums > one write per parent`, 'AssertionError: expected 2 to be 1') === 'test test/roll-up.test.ts > sums > one write per parent');
    t(B, 'a vitest project label is not part of the name', key('Run tests', ' FAIL  |unit| src/a.test.ts > x') === 'test src/a.test.ts > x');
    t(B, 'a lint rule and its file', key('Run ESLint', '/home/runner/work/objectstack/objectstack/ui/a.test.tsx', '##[error]  12:3  error  No fixed sleeps here  object-ui/no-fixed-sleep-in-test') === 'lint rule object-ui/no-fixed-sleep-in-test in ui/a.test.tsx');
    t(B, 'a type error and its file, without the position', key('Type check', 'src/b.ts(3,7): error TS2322: Type A is not B') === 'type error TS2322 in src/b.ts');
    t(B, 'a check script', key('Check generated', 'ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @objectstack/spec@17.0.0 check:strictness-ledger: `node x.mjs`') === 'check @objectstack/spec check:strictness-ledger');
    t(B, 'the red gate of a lane', key('Lane verdict', '✗ gate step "Doc links" (id doc-links) failed') === 'gate doc-links');
    t(B, 'the first of several tests', key('Run tests', ' FAIL  a.test.ts > one', ' FAIL  b.test.ts > two') === 'test a.test.ts > one');
    t(B, 'and the tests that failed after it', same(firstError(failedJob('Run tests'), logOf(' FAIL  a.test.ts > one', ' FAIL  b.test.ts > two')).also, ['test b.test.ts > two']));
    t(B, 'a test outranks what a product printed before it', key('Run tests', 'src/b.ts(3,7): error TS2322: printed by the code under test', ' FAIL  a.test.ts > one') === 'test a.test.ts > one');
  }
  {
    const B = 'first error: what proves nothing';
    const none = (job, log) => { const got = firstError(job, log); return got.key === undefined && typeof got.why === 'string'; };
    const FAIL = ' FAIL  a.test.ts > one';
    t(B, 'a job that did not fail', none({ conclusion: 'cancelled' }, logOf(FAIL)));
    t(B, 'no failed step', none({ conclusion: 'failure', steps: [] }, logOf(FAIL)));
    t(B, 'a failed checkout', none({ conclusion: 'failure', steps: [{ name: 'Checkout repository', conclusion: 'failure' }] }, logOf(FAIL)));
    t(B, 'a failed install', none(failedJob('Install dependencies'), logOf(FAIL)));
    t(B, 'a job that only sums up others', none(failedJob('Verify shard results'), logOf(FAIL)));
    t(B, 'the runner timed a step out', none(failedJob('Run tests'), logOf(FAIL, "##[error]The action 'Run tests' has timed out after 20 minutes.")));
    t(B, 'a lost runner', none(failedJob('Run tests'), logOf(FAIL, '##[error]The runner has received a shutdown signal.')));
    t(B, 'a test that timed out', none(failedJob('Run tests'), logOf(FAIL, 'Error: Test timed out in 5000ms.')));
    t(B, 'a network error', none(failedJob('Check generated'), logOf('request to https://x failed, reason: read ECONNRESET', 'ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  p@1.0.0 check:x: `node x`')));
    t(B, 'a log with no name in it', none(failedJob('Run tests'), logOf('something went wrong')));
    t(B, 'a lane that names no gate', none(failedJob('Lane verdict'), logOf('red')));
    t(B, 'a log that could not be read', none(failedJob('Run tests'), null));
  }

  {
    const B = 'a log read costs a bounded amount';
    const FAIL = ' FAIL  a.test.ts > one';
    const read = (log, step = 'Run tests') => firstError(failedJob(step), log);
    const unnamed = (got) => got.key === undefined && got.why === UNREAD;
    const long = 'x'.repeat(MAX_LINE + 1);
    t(B, 'an over-long line before the first error: no name', unnamed(read(logOf(long, FAIL))));
    t(B, 'the first error stands on an over-long line: no name', unnamed(read(logOf(`${FAIL} ${long}`))));
    t(B, 'an over-long line behind the first error: no name', unnamed(read(logOf(FAIL, long))));
    const big = `${logOf(FAIL)}\n${'x\n'.repeat(MAX_LOG_BYTES / 2)}`;
    t(B, 'an over-long log: no name', unnamed(read(big)));
    const most = 'x'.repeat(MAX_LINE - 200);
    t(B, 'the longest line that is read holds nothing up', read(logOf(most, FAIL)).key === 'test a.test.ts > one');
    // Ten lines of each shape, as long as a line may be. The time is printed, never judged: a slow machine must not fail a required job.
    const fill = (part) => part.repeat(Math.floor((MAX_LINE - 200) / part.length));
    const slow = [fill(']'), fill(']a/'), `1:1 error${fill(' ')}!`, fill('gate step "'), `${fill(' FAIL a.test.ts > ')}\u2028`, fill(' FAIL')];
    const started = performance.now();
    const answers = ['Run tests', 'Lane verdict'].map((step) => read(logOf('/a/b.ts', ...slow.slice(0, 4).flatMap((l) => Array(10).fill(l)), ...Array(10).fill(slow[5])), step));
    answers.push(read(logOf(...Array(10).fill(slow[4]))));
    console.log(`  long lines of any shape: read in ${Math.round(performance.now() - started)} ms (reported only)`);
    t(B, 'long lines of any shape: no name', answers[0].key === undefined && answers[1].key === undefined);
    // The reader stops at the limit: what stands behind it is never asked for.
    let pulled = 0;
    const MB = Buffer.alloc(1024 * 1024, 'x');
    const endless = new ReadableStream({ pull: (c) => { pulled += 1; c.enqueue(MB); } }, { highWaterMark: 0 });
    const reader = (body, status = 200) => makeReadLog({ env: {}, fetchImpl: async () => new Response(body, { status }) })(REPO, 1);
    t(B, 'an endless answer is left at the limit', await reader(endless) === null && pulled === MAX_LOG_BYTES / MB.length + 1);
    t(B, 'an ordinary log comes back whole', await reader(logOf(FAIL, '✗ 测试')) === logOf(FAIL, '✗ 测试'));
    t(B, 'an answer that is not 200 is no log', await reader('gone', 410) === null);
    const looked = await takeLook({ logs: { 2: logOf(long, FAIL) } });
    t(B, 'and nobody is removed on such a log', looked.code === 0 && looked.removal === null);
  }
  {
    const B = 'first error: recorded lines';
    for (const { step, lines, key } of JSON.parse(readFileSync(REPLAYS_FILE, 'utf8')).firstErrors) {
      const got = firstError(failedJob(step), `${lines.join('\n')}\n2026-12-25T00:00:00.0000000Z ##[error]Process completed with exit code 1.`);
      t(B, `${key} (got ${got.key ?? got.why})`, got.key === key);
    }
  }

  {
    const B = 'the look: scope, requests, readings not taken';
    const found = await takeLook();
    t(B, 'the proven entry comes back with what the removal needs', found.code === 0 && same({ ...found.removal, reason: '' }, { repo: REPO, pull: 2, headSha: sha(77), branch: `${QUEUE_REFS}/main/pr-2-${sha(1)}`, groupHead: sha(2), reason: '' }));
    t(B, 'every request is a read', found.calls.every((c) => c.startsWith('GET ')));
    const nobody = async (state) => { const r = await takeLook(state); return r.code === 0 && r.removal === null; };
    t(B, 'the Version Packages pull request, by branch', await nobody({ pull: { head: { sha: sha(77), ref: `${VERSION_PACKAGES_HEAD_PREFIX}main` } } }));
    t(B, 'the Version Packages pull request, by title', await nobody({ pull: { title: 'chore: version packages' } }));
    t(B, 'a pull request on a governed surface', await nobody({ files: [{ filename: '.github/workflows/ci.yml' }] }));
    t(B, 'a file list that is not whole', await nobody({ pull: { changed_files: 5 } }));
    t(B, 'a closed pull request', await nobody({ pull: { state: 'closed' } }));
    const asked = (login, head) => ({ comments: [{ user: { login }, body: `Relay · ${ACTOR} · Group: ${head}` }] });
    t(B, 'a group this actor already asked about is not asked again', await nobody(asked(RELAY_COMMENT_AUTHOR, sha(2))));
    t(B, 'the same words from anybody else hold nothing up', (await takeLook(asked('someone', sha(2)))).removal?.pull === 2);
    t(B, 'and neither does this actor\'s comment on an older group', (await takeLook(asked(RELAY_COMMENT_AUTHOR, sha(9)))).removal?.pull === 2);
    t(B, 'an unreadable log removes nobody', await nobody({ logs: { 2: null } }));
    for (const [label, part] of Object.entries({ 'the queue branches': 'matching-refs', 'a job list': 'check-runs', 'the files': 'pulls/2/files' })) {
      const r = await takeLook({ on: (path) => (path.includes(part) ? { status: 502, body: undefined } : undefined) });
      t(B, `${label} could not be read: exit 2, nobody`, r.code === 2 && r.removal === null && r.lines.some((l) => l.includes('NOT MEASURED')));
    }
    const short = await takeLook({ on: (path) => (path.includes('matching-refs') ? { status: 200, body: [{ ref: `refs/heads/${QUEUE_REFS}/main/pr-1-${sha(999)}`, object: { sha: sha(1) } }] } : undefined) });
    t(B, 'a queue of one costs one counted request', short.code === 0 && short.removal === null && short.calls.length === 2);
    const low = await takeLook({ on: (path) => (path === 'rate_limit' ? { status: 200, body: { resources: { core: { limit: 1000, remaining: 249 } } } } : undefined) });
    t(B, 'with under a quarter of the hour\'s requests left it reads nothing and says so', low.code === 0 && low.removal === null && low.calls.length === 1 && low.lines.some((l) => l.startsWith('::warning::')));
  }

  {
    const B = 'the check-runs reader: a recorded answer';
    // Trimmed rows of two recorded answers: the group b035dd43 of #45228, and, last, a group read while it ran.
    const recorded = [
      { id: 160082746574, name: 'Test Core', status: 'completed', conclusion: 'success', details_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/51778444808/job/160082746574', app: { id: 15368, slug: 'github-actions' } },
      { id: 160076062041, name: 'Test UI (${{ matrix.shard }}/16)', status: 'completed', conclusion: 'skipped', details_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/51778444808/job/160076062041', app: { id: 15368, slug: 'github-actions' } },
      { id: 160073002400, name: 'Dogfood Regression Gate (5/6)', status: 'completed', conclusion: 'cancelled', details_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/51778444808/job/160073002400', app: { id: 15368, slug: 'github-actions' } },
      { id: 160073002365, name: 'Dogfood Regression Gate (3/6)', status: 'completed', conclusion: 'failure', details_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/51778444808/job/160073002365', app: { id: 15368, slug: 'github-actions' } },
      { id: 163350503606, name: 'Test Core (4/14)', status: 'in_progress', conclusion: null, details_url: 'https://github.com/objectstack-ai/objectstack/actions/runs/52774988163/job/163350503606', app: { id: 15368, slug: 'github-actions' } },
    ];
    const paths = [];
    const read = (rows) => readChecks(async (method, path) => { paths.push(`${method} ${path}`); return { status: 200, body: { total_count: rows.length, check_runs: rows } }; }, REPO, sha(1));
    const jobs = await read(recorded);
    t(B, 'it asks for the latest attempt of each job of that commit, in one page', paths.length === 1 && paths[0] === `GET repos/${REPO}/commits/${sha(1)}/check-runs?filter=latest&per_page=${PER_PAGE}&page=1`);
    t(B, 'every job is there under its own name, with the conclusion GitHub gave it', recorded.every((r) => jobs.get(r.name)?.conclusion === r.conclusion) && jobs.size === recorded.length);
    t(B, 'the failed job carries the id its log is read by and the address a person opens', jobs.get('Dogfood Regression Gate (3/6)').id === 160073002365 && jobs.get('Dogfood Regression Gate (3/6)').url.endsWith('/actions/runs/51778444808/job/160073002365'));
    t(B, 'a job still running has no conclusion, so it reads as neither passed nor failed', jobs.get('Test Core (4/14)').conclusion === null);
    const twice = await read([...recorded, { ...recorded[0], id: 1, conclusion: 'failure' }]);
    t(B, 'a name two jobs share answers nothing', twice.get('Test Core').conclusion === 'ambiguous' && twice.get('Test Core').id === undefined);
    const foreign = await read([...recorded, { ...recorded[3], id: 2, app: { id: 1, slug: 'another-app' } }]);
    t(B, 'a row of another app is not a job, even under a job\'s name', foreign.size === recorded.length && foreign.get(recorded[3].name).conclusion === 'failure');
  }

  {
    const B = 'the audit comment text';
    const url = `https://github.com/${REPO}/actions/runs/43767458575/job/123456789012`;
    const text = (over = {}) => reasonText({ group: { head: sha(2) }, job: 'Dogfood (3/6)', error: 'test a.test.ts > one', own: { url }, ahead: { pr: 1, url }, mate: { pr: 3, url }, ...over });
    t(B, 'it names the job, three runs, the first error and the group', ['Dogfood (3/6)', url, '#1', '#3', 'test a.test.ts', sha(2)].every((part) => text().includes(part)));
    const hostile = text({ error: 'test x.test.ts > @everyone `<!-- a --> #1\nFixes [x](https://e)' });
    t(B, 'a test name cannot mention, break out of its code span or add a line', !/@everyone|<!--|\n/.test(hostile) && hostile.split('`').length === text().split('`').length);
    t(B, 'the longest job and error stay inside the relay\'s limit', Buffer.byteLength(text({ job: 'j'.repeat(500), error: 'e'.repeat(5000) })) <= MAX_DEQUEUE_REASON_BYTES);
    t(B, 'non-ASCII text is flattened, so bytes and characters agree', Buffer.byteLength(text({ error: '测试'.repeat(900) })) <= MAX_DEQUEUE_REASON_BYTES);
    let threw = false;
    try { text({ own: { url: 'u'.repeat(2000) } }); } catch { threw = true; }
    t(B, 'a text over the limit is never sent cut', threw);
  }

  {
    const B = 'the removal';
    const removal = (await takeLook()).removal;
    const refPath = `repos/${REPO}/git/ref/heads/${removal.branch}`;
    const api = (head) => async (method, path) => (method === 'GET' && path === refPath && head ? { status: 200, body: { object: { sha: head } } } : { status: 404 });
    const run = async (over = {}) => {
      const sent = [];
      const lines = [];
      const code = await remove({ removal, repo: REPO, api: api(sha(2)), runId: '55', log: (l) => lines.push(l), dequeue: async (req, ctx) => { sent.push([req, ctx]); return { ok: true, result: 'out of the queue' }; }, ...over });
      return { code, sent, lines };
    };
    const good = await run();
    t(B, 'the relay\'s own action gets the pull, its head and the own-failure cause', good.code === 0 && good.sent.length === 1 && same([good.sent[0][0].dequeue.pull, good.sent[0][0].dequeue.expectedHeadSha, good.sent[0][0].dequeue.cause], [2, sha(77), 'own-failure']));
    t(B, 'the comment is signed with this workflow and its run', good.sent[0][1].payload.session === ACTOR && good.sent[0][1].payload.request_id === 'run-55');
    for (const [label, head] of [['is gone', null], ['moved', sha(8)]]) {
      const r = await run({ api: api(head) });
      t(B, `a judged group that ${label}: nothing is sent`, r.code === 0 && r.sent.length === 0);
    }
    for (const [label, answer] of Object.entries({ 'answers 502': async () => ({ status: 502 }), 'does not answer': async () => { throw new Error('timeout'); } })) {
      const r = await run({ api: answer });
      t(B, `a judged group whose branch ${label}: nothing is sent, and the log does not call it gone`, r.code === 0 && r.sent.length === 0 && r.lines.some((l) => l.includes('could not be read again')) && !r.lines.some((l) => l.includes('no longer in the queue')));
    }
    t(B, 'the audit comment did not land: exit 1', await run({ dequeue: async () => ({ ok: false, call: 'POST', status: 403, why: 'the audit comment did not land' }) }).then((r) => r.code === 1));
    for (const [label, bad] of Object.entries({ 'no file content': null, 'another repository': { ...removal, repo: 'o/r' }, 'a branch outside the queue': { ...removal, branch: 'main' } })) {
      const r = await run({ removal: bad });
      t(B, `${label}: exit 2, nothing is sent`, r.code === 2 && r.sent.length === 0);
    }
    t(B, 'refused at a fence: exit 0 with a warning', await run({ dequeue: async () => ({ ok: false, status: 'not sent', why: 'moved on' }) }).then((r) => r.code === 0 && r.lines.some((l) => l.startsWith('::warning::'))));
    t(B, 'sent and not landed: exit 1', await run({ dequeue: async () => ({ ok: false, call: 'POST', status: 200, why: 'UNCONFIRMED' }) }).then((r) => r.code === 1));

    // The real `dequeueAction`, on a platform that answers as GitHub does.
    const wire = async ({ rollup = 'FAILURE' } = {}) => {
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
        if (path === `/repos/${REPO}/issues/2/comments`) { writes.push(['comment', body.body]); return answer(201, { id: 9 }); }
        if (path === '/graphql' && body.query.includes('dequeuePullRequest')) { writes.push(['dequeue', body.variables]); upToDequeue = limits.length; queued = false; return answer(200, { data: { dequeuePullRequest: { mergeQueueEntry: { id: 'x' } } } }); }
        if (path === '/graphql') return answer(200, { data: { repository: { mergeQueue: { entries: { totalCount: queued ? 1 : 0, pageInfo: { hasNextPage: false }, nodes: queued ? [{ position: 2, jump: false, state: 'AWAITING_CHECKS', pullRequest: { number: 2 }, headCommit: { statusCheckRollup: { state: rollup } } }] : [] } } } } });
        throw new Error(`unmodelled ${path}`);
      };
      const pacer = { paceWrite: async () => {}, noteResponse: () => {}, releaseWriteLease: () => {} };
      const lines = [];
      const code = await remove({ removal, repo: REPO, api: api(sha(2)), apiBase: 'https://api.test', runId: '55', deps: { token: 't', fetch: fetchFake, pace: { pacer } }, pause: async () => {}, log: (l) => lines.push(l) });
      return { code, writes, lines, limits, upToDequeue };
    };
    const real = await wire();
    t(B, 'the comment lands first, then one dequeue, then the queue is read back', real.code === 0 && same(real.writes.map(([kind]) => kind), ['comment', 'dequeue']) && real.lines.some((l) => l.startsWith('Removed:')));
    t(B, `every request has a limit, the read-back too, and ${REMOVAL_REQUESTS} of them go up to the dequeue`, real.limits.length > real.upToDequeue && real.limits.every(Boolean) && real.upToDequeue === REMOVAL_REQUESTS);
    t(B, 'the comment carries the proof and what the same-group check looks for', [removal.reason, ACTOR, sha(2)].every((part) => real.writes[0][1].includes(part)));
    t(B, 'the dequeue names the pull request\'s node', same(real.writes[1][1], { id: 'PR_2' }));
    const green = await wire({ rollup: 'PENDING' });
    t(B, 'an entry GitHub does not read as failed is refused with nothing written', green.code === 0 && green.writes.length === 0);
  }

  {
    const B = 'the workflow file';
    const text = readFileSync(WORKFLOW_FILE, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const row = OPS.pr_dequeue;
    const minted = Object.fromEntries([...text.matchAll(/^\s+permission-([\w-]+): (\w+)/gm)].map((m) => [m[1], m[2]]));
    const due = [row.permission, ...row.alsoSpends].map((name) => [name, 'write']);
    t(B, 'the App token carries every grant the relay\'s row spends, at write, and no other', same(Object.entries(minted).sort(), due.sort()));
    t(B, 'the App token reaches this repository only', text.includes('repositories: ${{ github.event.repository.name }}'));
    t(B, 'the token is minted only after a look that found a removal', text.split(/^ {6}- /m).filter((s) => /create-github-app-token|eject-own-failure\.mjs remove/.test(s)).every((s) => s.includes("if: steps.look.outputs.remove == 'true'")));
    t(B, 'the workflow\'s own token writes nothing', /^permissions: \{\}$/m.test(text) && !/^ {6}[\w-]+: write/m.test(text));
    t(B, 'it starts on completed merge-group runs only', /types: \[completed\]/.test(text) && text.includes("branches: ['gh-readonly-queue/**']") && text.includes("if: github.event.workflow_run.event == 'merge_group'"));
    t(B, 'it checks out the default branch only', !/^\s+ref:/m.test(text) && text.includes('persist-credentials: false'));
    t(B, 'one look at a time, never stopped half way', /group: merge-queue-eject$/m.test(text) && text.includes('cancel-in-progress: false'));
    // The job's limit should not fall between the comment and the removal. So every step before them has its own limit,
    // and every request of the removal too; 30 s stay for the runner, which sets the job up on the same clock.
    const minutes = (part) => Number(/^\s+timeout-minutes: (\d+)$/m.exec(part)?.[1] ?? NaN);
    const [head, ...steps] = text.split(/^ {6}- /m);
    const before = steps.filter((s) => !s.includes('eject-own-failure.mjs remove'));
    const spent = before.reduce((sum, s) => sum + minutes(s), 0);
    t(B, 'every step before the removal has its own limit, and the removal is the last step', before.length === steps.length - 1 && !before.includes(steps.at(-1)) && before.every((s) => minutes(s) >= 1) && Number.isNaN(minutes(steps.at(-1))));
    t(B, `the job's limit (${minutes(head)} min) less those steps (${spent}) leaves the removal ${REMOVAL_MINUTES}, six times its read-back`, minutes(head) < 10 && minutes(head) - spent >= REMOVAL_MINUTES && REMOVAL_MINUTES * 60_000 >= 6 * DEQUEUE_WINDOW_MS);
    t(B, 'and each request up to the removal, and the read-back after it, end inside that, all of them hanging', (minutes(head) - spent) * 60_000 - 30_000 >= BRANCH_READ_MS + REMOVAL_REQUESTS * DEQUEUE_REQUEST_MS + READ_BACK_MS);
    t(B, 'no event text reaches a shell line', !/run:.*\$\{\{/.test(text));
    t(B, 'the comment names the file that wrote it', WORKFLOW_FILE.pathname.endsWith(`/${ACTOR}`));
  }

  {
    const B = 'replays of recorded runs';
    const { replays } = JSON.parse(readFileSync(REPLAYS_FILE, 'utf8'));
    // From the run that ends to the first request: median 10 s and p90 115 s on the model workflow.
    const START_DELAY_MS = 120_000;
    const play = (name) => {
      const replay = replays[name];
      let reds = 0;
      for (const hms of replay.runsCompleted) {
        const at = Date.parse(`${replay.day}T${hms}Z`) + START_DELAY_MS;
        const verdict = judgeAt(replay, at);
        reds += verdict.rows.length;
        if (!verdict.remove) continue;
        // A look woken before the proof may already see it; the time counted is that of the first one woken after it.
        const proven = Math.max(verdict.remove.own.at, verdict.remove.mate.at);
        const woken = replay.runsCompleted.map((end) => Date.parse(`${replay.day}T${end}Z`)).find((end) => end >= proven);
        return { pr: verdict.remove.group.pr, job: verdict.remove.job, after: (woken + START_DELAY_MS - proven) / 1000, reds };
      }
      return { pr: null, reds };
    };
    const MOST = 300;
    for (const [name, pr, job] of [['own-failure-45228', 45228, 'Dogfood Regression Gate (3/6)'], ['own-failure-45559', 45559, 'Spec property liveness']]) {
      const got = play(name);
      t(B, `${name}: removes #${pr} and nobody before it (got #${got.pr})`, got.pr === pr);
      t(B, `${name}: names the job that proved it`, got.job === job);
      t(B, `${name}: within ${MOST} s of the second matching red (${got.after} s)`, got.after >= 0 && got.after <= MOST);
    }
    for (const name of ['burst-2026-12-23', 'checkout-timeout-2026-12-25', 'moving-test-2026-12-23']) {
      const got = play(name);
      t(B, `${name}: removes nobody (got #${got.pr})`, got.pr === null);
      t(B, `${name}: and it did judge red jobs (${got.reds})`, got.reds > 0);
    }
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
    console.error(`✗ eject-own-failure --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ eject-own-failure --self-test: ${checked} assertions across ${declared.length} floored batteries.`);
  selfTestReachedVerdict = true;
}

// ── CLI ────────────────────────────────────────────────────────────────────

async function main(argv, env) {
  const valueOf = (flag) => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : undefined; };
  const repo = valueOf('--repo') ?? env.GITHUB_REPOSITORY ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error('eject-own-failure: name the repository with --repo OWNER/NAME or GITHUB_REPOSITORY.');
    return 2;
  }
  if (argv[0] === 'look') {
    const { code, removal } = await look({ api: makeApi({ env }), readLog: makeReadLog({ env }), repo });
    const out = valueOf('--out');
    if (out && removal) writeFileSync(out, JSON.stringify(removal));
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `remove=${Boolean(out && removal)}\n`);
    return code;
  }
  if (argv[0] === 'remove') {
    let removal = null;
    try { removal = JSON.parse(readFileSync(valueOf('--in') ?? '', 'utf8')); } catch { /* `remove` says it */ }
    return remove({ removal, repo, api: makeApi({ env }), deps: { token: env.GITHUB_TOKEN ?? '' }, apiBase: env.GITHUB_API_URL || 'https://api.github.com', runId: env.GITHUB_RUN_ID ?? 'local' });
  }
  console.error('eject-own-failure: say `look`, `remove --in FILE` or `--self-test`.');
  return 2;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ eject-own-failure self-test: selfTest() returned without reaching its verdict, so it proves nothing.');
      process.exit(1);
    }
  } else {
    process.exitCode = await main(argv, process.env);
  }
}
