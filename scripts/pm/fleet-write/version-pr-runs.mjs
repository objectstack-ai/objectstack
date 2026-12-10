// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/version-pr-runs — the Version Packages runs approval (`version_pr_runs_approve`), its own module.
 *
 * The row lives in `ops.mjs` (header: "The third row whose token carries `actions: write`"); everything it decides
 * lives here, ONCE, and both ends of the relay read it: the seat's door (`dispatch.mjs`) judges a stroke before it
 * dispatches, and the executor (`execute.mjs`) judges it again under the App token immediately before its writes.
 * The seat's judgement is an early refusal naming the fence that fails; it never replaces the executor's.
 *
 * ## What it releases, and why that is all
 *
 * The Version Packages pull (`chore: version packages`) is opened and force-pushed by `release.yml`'s `version-pr`
 * job with the default token, so its author is `github-actions[bot]` (type `Bot`), its head ref is
 * `changeset-release/main` on the board repository itself, and each fresh head's `pull_request` runs are held by
 * GitHub at `action_required` until someone with write releases them. Measured on the open pull's head
 * (`0b804c2233`): 13 runs, each `event` pull_request, `status` completed, `conclusion` action_required, actor and
 * triggering actor `github-actions[bot]`. Releasing them decides nothing about a release: the pull's content is
 * generated from `main`, and merging it, queueing it, arming auto-merge on it, the `release` environment's
 * deployment review and every publish stay the maintainer's (AGENTS.md Prime Directive #15).
 *
 * `POST /repos/{repo}/actions/runs/{run_id}/approve` is the release. GitHub's REST description names it "Approve a
 * workflow run for a fork pull request" and documents it for a first-time contributor's fork; its permission ledger
 * (`github/docs`, `server-to-server-permissions.json`, `approve-a-workflow-run-for-a-fork-pull-request`) lists it as
 * `actions` write, server-to-server, with no additional permission. Whether it releases a run held on a bot-pushed
 * head of the board repository itself is NOT MEASURED until the first live use: if GitHub refuses that case, the
 * action reads FAILED on the platform's answer, and nothing is retried.
 *
 * ## The fences — every one judged on the platform's own answers, at both ends
 *
 * On the PULL, read with its own `GET /repos/{repo}/pulls/{n}` (`VERSION_PR_FENCES`):
 *
 *   - `number`      the answer is the pull the payload names;
 *   - `open`        state open, not merged — a closed pull's runs are released for nothing;
 *   - `head-ref`    `changeset-release/main` (`VERSION_PR_HEAD_REF`);
 *   - `not-a-fork`  the head lives on the target repository itself — a fork's pull is a proposal, never a delivery;
 *   - `title`       opens `chore: version packages` (`VERSION_PR_TITLE_PREFIX`);
 *   - `author`      `github-actions[bot]`, type `Bot` — the login `release.yml`'s `version-pr` job opens it as;
 *   - `head`        a full 40-hex head sha, the one every run is judged against.
 *
 * On each RUN, listed by that head (`GET /repos/{repo}/actions/runs?head_sha={head}&per_page=100`,
 * `VERSION_PR_RUN_FENCES`):
 *
 *   - `held`        held at `action_required` (its `conclusion`, or its `status`) — a run already released or
 *                   finished, or one waiting on an environment's deployment review (`status` waiting), is never
 *                   approved here, and no row reaches `pending_deployments`;
 *   - `event`       `pull_request` — a `workflow_dispatch`, push, schedule, merge-group or `pull_request_target`
 *                   run is refused;
 *   - `head`        its `head_sha` is the pull's CURRENT head, from the pull's own answer — never an older head;
 *   - `head-branch` its `head_branch` is `changeset-release/main`, and
 *   - `head-repo`   its `head_repository.full_name` is the target repository: the listing is by commit, and any
 *                   fork or other branch pointed at that commit raises runs with the same `head_sha`, so these two
 *                   bind each run to the Version Packages pull's own branch;
 *   - `pull`        its `pull_requests` is exactly the pull the payload names, one entry and no other — fail
 *                   closed on an empty or missing list (a fork run's is empty) and on any second entry. Branch and
 *                   repository alone would pass a second open pull from `changeset-release/main` to another base,
 *                   and GitHub may list both pulls on such a run. Measured on #40416's head: each of its 13 runs lists
 *                   `[40416]`; if a bot-pushed head's runs ever carry no entry, the first live use reads FAILED,
 *                   and that is a finding, never a retry;
 *   - `id`          a positive integer id, the only thing the approve path is filled with.
 *
 * Every run on the head that fails a fence is LEFT, named with the fences it fails; it is never approved. A pull
 * that fails a fence, a listing that is unread or truncated, and a head with no run left to release are each
 * refused with ZERO writes. The stroke travels alone and its token alone carries `actions: write`
 * (`STROKE_SCOPED_PERMISSIONS`); the payload is `pull` and nothing else, so no request-time key names a run, an
 * environment or a workflow.
 *
 * ## The writes, and what LANDED means
 *
 * One bodiless POST per run the fences pass, in the listing's order; a POST answering anything but 2xx (201 is
 * GitHub's documented answer) stops the action at once, FAILED, naming the runs approved before it. Then every
 * approved run is read again with `GET /repos/{repo}/actions/runs/{id}` every `VERSION_PR_RUNS_POLL_MS` for up to
 * `VERSION_PR_RUNS_WINDOW_MS`: the action LANDS only when each reads off `action_required` (queued, in progress,
 * waiting or finished), judged by `versionPrRunsReadBack`. A read-back that never sees that inside its window is a
 * FAILED action, ⛔ never a success, and never a reason to re-send blind.
 *
 * ## When a seat uses it
 *
 * Right after its own refresh stroke on the Version Packages pull (`release.yml`'s `refresh_version_pr`), or when
 * the maintainer asks for checks there. ⛔ Never a standing patrol action: a six-hourly regeneration is not
 * approved unasked (`.claude/skills/pm-dispatch/references/rest-channel.md`).
 */

import { VERSION_PR_RUNS_APPROVE_PATH_SHAPE, VERSION_PR_RUNS_RUN_SLOT } from './ops.mjs';

/** The op this module serves — the row's name in `OPS`. */
export const VERSION_PR_RUNS_OP = 'version_pr_runs_approve';
/** The Version Packages pull's head ref, on the target repository itself. */
export const VERSION_PR_HEAD_REF = 'changeset-release/main';
/** What its title opens with (`chore: version packages (next)` in pre mode). */
export const VERSION_PR_TITLE_PREFIX = 'chore: version packages';
/** The login `release.yml`'s `version-pr` job opens it as — the default token's bot — and that account's type. */
export const VERSION_PR_AUTHOR = 'github-actions[bot]';
export const VERSION_PR_AUTHOR_TYPE = 'Bot';
/** The one event whose runs are released. */
export const VERSION_PR_RUNS_EVENT = 'pull_request';
/** The hold the release lifts — measured as `conclusion`, accepted as `status` too. */
export const VERSION_PR_RUNS_HELD = 'action_required';
/** One page of the head's runs; a head listing more than this is read as a SUBSET and refused. */
export const VERSION_PR_RUNS_PAGE_SIZE = 100;
/** The read-back's window and interval. */
export const VERSION_PR_RUNS_WINDOW_MS = 60_000;
export const VERSION_PR_RUNS_POLL_MS = 3_000;

const SHA40 = /^[0-9a-f]{40}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const short = (sha) => (typeof sha === 'string' ? sha.slice(0, 10) : String(sha));

/** The pull's own GET. Pure. */
export const versionPrPullPath = (repo, pull) => `/repos/${repo}/pulls/${pull}`;
/** One page of the runs on a head. Pure. */
export const versionPrRunsListPath = (repo, head) => `/repos/${repo}/actions/runs?head_sha=${head}&per_page=${VERSION_PR_RUNS_PAGE_SIZE}`;
/** One run's GET — the read-back. Pure. */
export const versionPrRunPath = (repo, id) => `/repos/${repo}/actions/runs/${id}`;

/**
 * The row's spelled path with its run slot filled by ONE fenced run id — or null for an id that is no positive
 * integer, or a fill that leaves the approve shape. Pure.
 */
export function versionPrRunsApprovePath(spelled, runId) {
  if (typeof spelled !== 'string' || !Number.isSafeInteger(runId) || runId <= 0) return null;
  if (spelled.split(VERSION_PR_RUNS_RUN_SLOT).length !== 2) return null;
  const path = spelled.replace(VERSION_PR_RUNS_RUN_SLOT, String(runId));
  return VERSION_PR_RUNS_APPROVE_PATH_SHAPE.test(path) && !path.includes(VERSION_PR_RUNS_RUN_SLOT) ? path : null;
}

/** The fences on the PULL (header). `holds(pull, repo, number)`, `reads(pull)` — what the answer said. */
export const VERSION_PR_FENCES = Object.freeze([
  Object.freeze({
    fence: 'number',
    wants: 'the pull the payload names',
    reads: (p) => p?.number ?? null,
    holds: (p, repo, number) => p?.number === number,
  }),
  Object.freeze({
    fence: 'open',
    wants: 'an open, unmerged pull',
    reads: (p) => (p?.merged === true ? 'merged' : (p?.state ?? null)),
    holds: (p) => p?.state === 'open' && p?.merged !== true,
  }),
  Object.freeze({
    fence: 'head-ref',
    wants: `head ref ${VERSION_PR_HEAD_REF}`,
    reads: (p) => p?.head?.ref ?? null,
    holds: (p) => p?.head?.ref === VERSION_PR_HEAD_REF,
  }),
  Object.freeze({
    fence: 'not-a-fork',
    wants: "a head on the target repository itself — a fork's pull is a proposal, never a delivery",
    reads: (p) => p?.head?.repo?.full_name ?? null,
    holds: (p, repo) => typeof repo === 'string' && p?.head?.repo?.full_name === repo,
  }),
  Object.freeze({
    fence: 'title',
    wants: `a title opening "${VERSION_PR_TITLE_PREFIX}"`,
    reads: (p) => p?.title ?? null,
    holds: (p) => typeof p?.title === 'string' && p.title.startsWith(VERSION_PR_TITLE_PREFIX),
  }),
  Object.freeze({
    fence: 'author',
    wants: `the author ${VERSION_PR_AUTHOR} (type ${VERSION_PR_AUTHOR_TYPE}), the login release.yml's version-pr job opens it as`,
    reads: (p) => (isObject(p?.user) ? `${p.user.login ?? null} (type ${p.user.type ?? null})` : null),
    holds: (p) => p?.user?.login === VERSION_PR_AUTHOR && p?.user?.type === VERSION_PR_AUTHOR_TYPE,
  }),
  Object.freeze({
    fence: 'head',
    wants: "a full 40-hex head sha on the pull's own answer",
    reads: (p) => p?.head?.sha ?? null,
    holds: (p) => typeof p?.head?.sha === 'string' && SHA40.test(p.head.sha),
  }),
]);

/** The pull's failing fences: `[{ fence, wants, got }]`, in `VERSION_PR_FENCES` order; `[]` when all hold. Pure. */
export function versionPrFenceFailures(pull, repo, number) {
  return VERSION_PR_FENCES.filter((f) => !f.holds(pull, repo, number)).map((f) => ({ fence: f.fence, wants: f.wants, got: f.reads(pull) }));
}

/** The fences on each RUN (header). `holds(run, head, repo, pull)`. */
export const VERSION_PR_RUN_FENCES = Object.freeze([
  Object.freeze({
    fence: 'held',
    wants: `a run held at ${VERSION_PR_RUNS_HELD} — never one already released or finished, nor one waiting on an environment's deployment review`,
    reads: (r) => `status ${r?.status ?? null}, conclusion ${r?.conclusion ?? null}`,
    holds: (r) => r?.conclusion === VERSION_PR_RUNS_HELD || r?.status === VERSION_PR_RUNS_HELD,
  }),
  Object.freeze({
    fence: 'event',
    wants: `a ${VERSION_PR_RUNS_EVENT} run — never workflow_dispatch, push, schedule, merge_group or pull_request_target`,
    reads: (r) => r?.event ?? null,
    holds: (r) => r?.event === VERSION_PR_RUNS_EVENT,
  }),
  Object.freeze({
    fence: 'head',
    wants: "the pull's current head, from the pull's own answer — never an older head",
    reads: (r) => r?.head_sha ?? null,
    holds: (r, head) => typeof head === 'string' && r?.head_sha === head,
  }),
  Object.freeze({
    fence: 'head-branch',
    wants: `a run on the Version Packages branch ${VERSION_PR_HEAD_REF} — never another branch pointed at the same commit`,
    reads: (r) => r?.head_branch ?? null,
    holds: (r) => r?.head_branch === VERSION_PR_HEAD_REF,
  }),
  Object.freeze({
    fence: 'head-repo',
    wants: "a run on the target repository itself — never a fork's run on the same commit",
    reads: (r) => r?.head_repository?.full_name ?? null,
    holds: (r, head, repo) => typeof repo === 'string' && r?.head_repository?.full_name === repo,
  }),
  Object.freeze({
    fence: 'pull',
    wants: "a run whose pull_requests is exactly the pull the payload names — an empty or missing list, or any other entry beside it, never binds",
    reads: (r) => (Array.isArray(r?.pull_requests) ? r.pull_requests.map((x) => x?.number ?? null) : null),
    holds: (r, head, repo, pull) => Number.isSafeInteger(pull) && Array.isArray(r?.pull_requests) && r.pull_requests.length === 1 && r.pull_requests[0]?.number === pull,
  }),
  Object.freeze({
    fence: 'id',
    wants: 'a positive integer run id',
    reads: (r) => r?.id ?? null,
    holds: (r) => Number.isSafeInteger(r?.id) && r.id > 0,
  }),
]);

/** One run's failing fences: `[{ fence, wants, got }]`; `[]` when all hold. Pure. */
export function versionPrRunFenceFailures(run, head, repo, pull) {
  return VERSION_PR_RUN_FENCES.filter((f) => !f.holds(run, head, repo, pull)).map((f) => ({ fence: f.fence, wants: f.wants, got: f.reads(run) }));
}

/** The sentence a list of failures reads as — each fence named, what was read beside what is released. Pure. */
export function versionPrFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: read ${JSON.stringify(f.got)}, and it releases only ${f.wants}`).join('; ');
}

const runLabel = (r) => `\`${typeof r?.name === 'string' ? r.name : '?'}\` (run ${r?.id ?? '?'})`;

/**
 * The head's runs split: `approve` — every run all seven fences pass, in the listing's order — and `left`, every
 * other run with the fences it fails. Pure.
 */
export function versionPrRunsPlan(runs, head, repo, pull) {
  const approve = [];
  const left = [];
  for (const run of Array.isArray(runs) ? runs : []) {
    const failures = versionPrRunFenceFailures(run, head, repo, pull);
    if (failures.length === 0) approve.push({ id: run.id, name: typeof run.name === 'string' ? run.name : null });
    else left.push({ id: run?.id ?? null, name: typeof run?.name === 'string' ? run.name : null, failures });
  }
  return { approve, left };
}

/** What a plan leaves, by name. Pure. */
export function versionPrRunsLeftText(left) {
  return left.map((r) => `${runLabel(r)} — ${r.failures.map((f) => `\`${f.fence}\` read ${JSON.stringify(f.got)}`).join(', ')}`).join('; ');
}

const answered = (call, a) => `${call} answered ${a?.status === 0 || a?.status === undefined ? `nothing${a?.detail ? ` — ${a.detail}` : ''}` : `HTTP ${a.status}${a.detail ? ` (${a.detail})` : ''}`}`;

/**
 * The judgement both ends make, on the platform's answers: the pull's own GET, then the runs on its head. `read`
 * is the caller's transport for a GET (`(path) => { status, json, detail }`). Returns `{ verdict, why, head?, plan? }`:
 * `pass` with the plan; `refused` (a fence fails, or nothing on the head is held for release); `unread` (an answer
 * that does not read, or a truncated listing). Reads only; never throws on a status.
 */
export async function versionPrRunsPreflight({ repo, pull, read }) {
  const pullPath = versionPrPullPath(repo, pull);
  const p = await read(pullPath);
  if (p?.status !== 200 || !isObject(p.json)) return { verdict: 'unread', why: `${answered(`GET ${pullPath}`, p)}, so pull #${pull} was not read — ⛔ an unread pull is never a pass` };
  const failures = versionPrFenceFailures(p.json, repo, pull);
  if (failures.length) return { verdict: 'refused', why: `#${pull} on ${repo} is not the Version Packages pull this stroke releases runs on — ${versionPrFenceText(failures)}` };
  const head = p.json.head.sha;
  const listPath = versionPrRunsListPath(repo, head);
  const l = await read(listPath);
  if (l?.status !== 200 || !isObject(l.json) || !Array.isArray(l.json.workflow_runs)) return { verdict: 'unread', why: `${answered(`GET ${listPath}`, l)} without a run list, so head ${short(head)}'s runs were not read`, head };
  const runs = l.json.workflow_runs;
  if (runs.length >= VERSION_PR_RUNS_PAGE_SIZE || (Number.isInteger(l.json.total_count) && l.json.total_count > runs.length)) {
    return { verdict: 'unread', why: `head ${short(head)} lists ${l.json.total_count ?? runs.length} run(s), past the one ${VERSION_PR_RUNS_PAGE_SIZE}-run page read — a truncated list is a SUBSET`, head };
  }
  const plan = versionPrRunsPlan(runs, head, repo, pull);
  if (plan.approve.length === 0) {
    return { verdict: 'refused', why: `no run on #${pull}'s head ${short(head)} is held for release (${runs.length} listed)${plan.left.length ? `: ${versionPrRunsLeftText(plan.left)}` : ''} — nothing to approve`, head, plan };
  }
  return { verdict: 'pass', why: '', head, plan };
}

/** The line a passing judgement prints at the seat — the runs the executor will judge again. Pure. */
export function versionPrRunsPassText(pull, pre) {
  const left = pre.plan.left.length ? `; left by name: ${versionPrRunsLeftText(pre.plan.left)}` : '';
  return `#${pull} is the Version Packages pull, head ${short(pre.head)}: ${pre.plan.approve.length} held ${VERSION_PR_RUNS_EVENT} run(s) to release — ${pre.plan.approve.map(runLabel).join(', ')}${left}. The relay judges them again before its writes.`;
}

/**
 * What LANDED means (header): every approved run, read again, reads off `action_required`. `reads` is
 * `[{ run: { id, name }, answer: { status, json } }]`. Returns `{ ok, released, held, unread, why }`. Pure.
 */
export function versionPrRunsReadBack(reads) {
  const released = [];
  const held = [];
  const unread = [];
  for (const { run, answer } of reads) {
    if (answer?.status !== 200 || !isObject(answer.json)) unread.push({ ...run, status: answer?.status ?? 0 });
    else if (answer.json.conclusion === VERSION_PR_RUNS_HELD || answer.json.status === VERSION_PR_RUNS_HELD) held.push(run);
    else released.push({ ...run, status: answer.json.status ?? null, conclusion: answer.json.conclusion ?? null });
  }
  if (held.length || unread.length) {
    const parts = [];
    if (held.length) parts.push(`${held.map(runLabel).join(', ')} still ${VERSION_PR_RUNS_HELD}`);
    if (unread.length) parts.push(`${unread.map((r) => `${runLabel(r)} unread (HTTP ${r.status})`).join(', ')}`);
    return { ok: false, released, held, unread, why: parts.join('; ') };
  }
  return { ok: true, released, held, unread, why: '' };
}

/** The row's result when the action landed. Pure. */
export function versionPrRunsLandedText(v, pre, pull) {
  const left = pre.plan.left.length ? `; left ${pre.plan.left.length} run(s) on that head by name: ${versionPrRunsLeftText(pre.plan.left)}` : '';
  return `LANDED: released ${v.released.length} held ${VERSION_PR_RUNS_EVENT} run(s) on #${pull}'s head ${short(pre.head)}, each read back off ${VERSION_PR_RUNS_HELD} — ${v.released.map((r) => `${runLabel(r)} ${r.status}${r.conclusion ? ` ${r.conclusion}` : ''}`).join(', ')}${left}`;
}

/**
 * The executor's whole action (header): the judgement, one bodiless POST per fenced run, and the read-back.
 * `get(path)` and `post(path)` are the executor's transport — its GET, and its bodiless POST paced behind the
 * shared write gate (`write-pace.mjs`'s roster names the executor, so ⛔ this module spells no write verb of its
 * own); `sleep` / `now` its clock. Returns `{ ok, call, status, result?, why? }`; never throws on a status.
 */
export async function versionPrRunsAction(req, { payload, get, post, sleep, now, windowMs = VERSION_PR_RUNS_WINDOW_MS, pollMs = VERSION_PR_RUNS_POLL_MS }) {
  const { pull } = req.versionPrRuns;
  const label = `${req.verb} ${req.path}`;
  const pre = await versionPrRunsPreflight({ repo: payload.repo, pull, read: get });
  if (pre.verdict !== 'pass') return { ok: false, call: label, status: 'not sent', why: `REFUSED at the relay's fence on pull #${pull}, nothing sent — ${pre.why}` };
  const legs = pre.plan.approve.map((run) => ({ run, path: versionPrRunsApprovePath(req.path, run.id) }));
  const unfilled = legs.filter((l) => l.path === null);
  if (unfilled.length) return { ok: false, call: label, status: 'not sent', why: `the approve path could not be filled for ${unfilled.map((l) => runLabel(l.run)).join(', ')} — nothing sent` };
  const approved = [];
  let status = null;
  for (const { run, path } of legs) {
    const r = await post(path);
    if (!(r.status >= 200 && r.status < 300)) {
      const before = approved.length ? ` (${approved.map(runLabel).join(', ')})` : '';
      return { ok: false, call: `POST ${path}`, status: r.status, why: `HTTP ${r.status}${r.detail ? ` — ${r.detail}` : ''} on ${runLabel(run)}; ${approved.length} of ${legs.length} run(s) approved before this answer${before} — ⛔ do not re-send blind: read the pull's runs first` };
    }
    approved.push(run);
    status = r.status;
  }
  const started = now();
  for (;;) {
    const reads = [];
    for (const run of approved) reads.push({ run, answer: await get(versionPrRunPath(payload.repo, run.id)) });
    const v = versionPrRunsReadBack(reads);
    if (v.ok) return { ok: true, call: label, status, result: versionPrRunsLandedText(v, pre, pull) };
    if (now() - started >= windowMs) {
      return { ok: false, call: label, status, why: `UNCONFIRMED — ${approved.length} approve call(s) answered ${status}, but after ${windowMs} ms ${v.why} — ⛔ do not re-send blind: read the runs first` };
    }
    await sleep(pollMs);
  }
}

/**
 * The seat's judgement over a stroke's actions (`dispatch.mjs`, before it dispatches — a dry run included): one row
 * per `version_pr_runs_approve` action, `{ action, pull, verdict, why, line }`. Reads only.
 */
export async function versionPrRunsSeatRows(actions, { repo, read }) {
  const rows = [];
  for (const [i, a] of (Array.isArray(actions) ? actions : []).entries()) {
    if (!isObject(a) || a.op !== VERSION_PR_RUNS_OP) continue;
    const pre = await versionPrRunsPreflight({ repo, pull: a.pull, read });
    rows.push({ action: i + 1, pull: a.pull, verdict: pre.verdict, why: pre.why, line: pre.verdict === 'pass' ? versionPrRunsPassText(a.pull, pre) : pre.why });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The batteries — offline, registered by the three self-tests that load this module (`validate.mjs`,
// `execute.mjs`, `dispatch.mjs`), each declared in that file's battery ledger by the name and floor below.
// ---------------------------------------------------------------------------

const FIX_REPO = 'objectstack-ai/objectstack';
const FIX_HEAD = '0b804c2233227bd9c06a3da4e823ab819434ae7c';
const FIX_OLD = 'c7fcaf27cd8cb2c6cd375e7a89d96dc6b7b023b6';
const FIX_NUMBER = 40416;
/** The open Version Packages pull as its GET answered (2026-12-09), the fields the fences read. */
const fixturePull = (patch = {}) => ({
  number: FIX_NUMBER,
  state: 'open',
  merged: false,
  title: 'chore: version packages (next)',
  user: { login: VERSION_PR_AUTHOR, type: VERSION_PR_AUTHOR_TYPE },
  head: { ref: VERSION_PR_HEAD_REF, sha: FIX_HEAD, repo: { full_name: FIX_REPO } },
  base: { ref: 'main', repo: { full_name: FIX_REPO } },
  ...patch,
});
/** A held run as the head's listing answered it (2026-12-09). */
const fixtureRun = (id, patch = {}) => ({ id, name: `Workflow ${id}`, event: 'pull_request', status: 'completed', conclusion: 'action_required', head_sha: FIX_HEAD, head_branch: VERSION_PR_HEAD_REF, head_repository: { full_name: FIX_REPO }, pull_requests: [{ number: FIX_NUMBER }], ...patch });
/** A first-time contributor's fork pull pointed at the Version Packages head commit: same sha, held, pull_request. */
const forkRun = (id) => fixtureRun(id, { name: 'Fork PR on the same commit', head_branch: 'patch-1', head_repository: { full_name: 'someone/objectstack' }, pull_requests: [] });
/** A second open pull from the Version Packages branch to another base: same branch, same repository, another number. */
const secondPullRun = (id) => fixtureRun(id, { name: 'Second pull from the version branch', pull_requests: [{ number: 7 }] });
/** The head's listing: three held runs, and one of each kind the fences leave. */
const fixtureRuns = () => [
  fixtureRun(48243148820, { name: 'CI' }),
  fixtureRun(48243148735, { name: 'Lint & Type Check' }),
  fixtureRun(9001, { name: 'Old head', head_sha: FIX_OLD }),
  fixtureRun(9002, { name: 'Dispatched', event: 'workflow_dispatch' }),
  fixtureRun(9003, { name: 'Already ran', conclusion: 'success' }),
  fixtureRun(9004, { name: 'Deployment review', status: 'waiting', conclusion: null }),
  forkRun(9005),
  fixtureRun(9006, { name: 'Other branch on the same commit', head_branch: 'claude/issue-1-x', pull_requests: [{ number: 7 }] }),
  secondPullRun(9007),
  fixtureRun(48243148553, { name: 'Spec Liveness Check' }),
];
const APPROVED_IDS = [48243148820, 48243148735, 48243148553];

/** The validator's battery: the row, the grant, the fences, the plan and the read-back, pure. */
export const VERSION_PR_RUNS_TABLE_BATTERY = Object.freeze({
  name: "version_pr_runs_approve: pull alone, nothing that widens it; one bodiless POST whose run slot only the executor fills, on a path no refused family reaches; a stroke of exactly that one action, actions write minted for it alone; the pull's seven fences and each run's seven, every failure named; the plan approving exactly the held pull_request runs on the current head; landed only when each reads back off action_required",
  cases: 16,
});

/**
 * @param {{ t: Function, battery: Function, OPS: object, REFUSED_PATH_FAMILIES: RegExp[], validatePayload: Function,
 *   tokenPermissionsOf: Function, outputLine: Function, refuses: Function, fixturePayload: Function }} ctx
 */
export function versionPrRunsTableBattery({ t, battery, OPS, REFUSED_PATH_FAMILIES, validatePayload, tokenPermissionsOf, outputLine, refuses, fixturePayload }) {
  battery(VERSION_PR_RUNS_TABLE_BATTERY.name);
  const spec = OPS[VERSION_PR_RUNS_OP];
  const one = (action) => fixturePayload({ actions: [action] });
  const approve = (extra = {}) => ({ op: VERSION_PR_RUNS_OP, pull: FIX_NUMBER, ...extra });
  t('the row: pull alone, nothing optional; actions, alone, no grant of its own, no second repository, no alsoSpends', [spec.required, spec.optional, spec.permission, spec.alone, spec.grant ?? null, spec.secondRepo ?? null, spec.alsoSpends ?? null], [['pull'], [], 'actions', true, null, null, null]);
  const req = spec.requests(approve(), FIX_REPO);
  t('its one request: POST to the approve path with the run slot unfilled, NO body, carrying the pull alone to the executor — a path the approve shape names and no refused family reaches', [req.length, req[0].verb, req[0].path, 'body' in req[0], req[0].versionPrRuns, VERSION_PR_RUNS_APPROVE_PATH_SHAPE.test(req[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(req[0].path)).map(String)], [1, 'POST', `/repos/${FIX_REPO}/actions/runs/${VERSION_PR_RUNS_RUN_SLOT}/approve`, false, { pull: FIX_NUMBER }, true, []]);
  const filled = versionPrRunsApprovePath(req[0].path, 48243148820);
  t('the executor fills the slot with ONE positive integer run id: the filled path is runs/{digits}/approve, on no refused family; zero, negative, fractional, string and unsafe ids fill nothing', [filled, REFUSED_PATH_FAMILIES.some((re) => re.test(filled)), [0, -1, 1.5, '5', Number.MAX_SAFE_INTEGER + 1].map((id) => versionPrRunsApprovePath(req[0].path, id))], [`/repos/${FIX_REPO}/actions/runs/48243148820/approve`, false, [null, null, null, null, null]]);
  const ok = validatePayload(one(approve()));
  t('accepted: the minimal stroke, whose normalised action is op and pull alone', [ok.ok, ok.payload?.actions[0]], [true, { op: VERSION_PR_RUNS_OP, pull: FIX_NUMBER }], ok.errors.join(' | '));
  t('⛔ refused BY NAME: a missing pull, and a run id, head sha, environment, workflow or event beside it — no request-time key names a run, a head or an approval kind', [refuses(one({ op: VERSION_PR_RUNS_OP }), `actions[0].pull is required by \`${VERSION_PR_RUNS_OP}\``), ...['run_id', 'expected_head_sha', 'environment', 'workflow', 'event'].map((k) => refuses(one(approve({ [k]: k === 'run_id' ? 1 : 'x' })), `actions[0].${k}`))], [true, true, true, true, true, true]);
  t('⛔ alone: beside a comment or a workflow_dispatch, and twice in one stroke, refused', [refuses(fixturePayload({ actions: [approve(), { op: 'comment', issue: 7, body: 'x' }] }), `actions[1] is \`comment\` in a stroke that carries a \`${VERSION_PR_RUNS_OP}\``), refuses(fixturePayload({ actions: [approve(), { op: 'workflow_dispatch', workflow: 'release.yml', ref: 'main', inputs: { refresh_version_pr: true } }] }), `actions[1] is \`workflow_dispatch\` in a stroke that carries a \`${VERSION_PR_RUNS_OP}\``), refuses(fixturePayload({ actions: [approve(), approve({ pull: 2 })] }), `a stroke carries exactly ONE \`${VERSION_PR_RUNS_OP}\` and nothing else`)], [true, true, true]);
  const plain = validatePayload(fixturePayload()).payload;
  t('the grant: its stroke adds actions write to the five literal grants, spelled permission_actions=write, and a comment stroke beside it stays without', [tokenPermissionsOf(ok.payload), outputLine(ok.payload, 'permission_actions'), outputLine(plain, 'permission_actions')], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', actions: 'write' }, 'permission_actions=write', 'permission_actions=']);
  t('accepted: the measured Version Packages pull passes all seven fences', versionPrFenceFailures(fixturePull(), FIX_REPO, FIX_NUMBER), []);
  const fencedOn = (patch, repo = FIX_REPO, number = FIX_NUMBER) => versionPrFenceFailures(fixturePull(patch), repo, number).map((f) => f.fence);
  t("⛔ each pull fence refuses by name: another pull's answer, closed, merged, another head ref, a fork's head, another title, another author login, a user account of that login, a short head sha", [fencedOn({ number: 1 }), fencedOn({ state: 'closed' }), fencedOn({ merged: true }), fencedOn({ head: { ...fixturePull().head, ref: 'claude/issue-1-x' } }), fencedOn({ head: { ...fixturePull().head, repo: { full_name: 'someone/objectstack' } } }), fencedOn({ title: 'feat: version packages' }), fencedOn({ user: { login: 'objectstack-fleet[bot]', type: 'Bot' } }), fencedOn({ user: { login: VERSION_PR_AUTHOR, type: 'User' } }), fencedOn({ head: { ...fixturePull().head, sha: 'c7fcaf27cd' } })], [['number'], ['open'], ['open'], ['head-ref'], ['not-a-fork'], ['title'], ['author'], ['author'], ['head']]);
  t('…and the sentence quotes what was read beside what is released', versionPrFenceText(versionPrFenceFailures(fixturePull({ title: 'chore: bump' }), FIX_REPO, FIX_NUMBER)), `fence \`title\`: read "chore: bump", and it releases only a title opening "${VERSION_PR_TITLE_PREFIX}"`);
  const runFenced = (patch) => versionPrRunFenceFailures(fixtureRun(5, patch), FIX_HEAD, FIX_REPO, FIX_NUMBER).map((f) => f.fence);
  t("⛔ each run fence refuses by name: an older head, a workflow_dispatch run, a run already finished, one waiting on a deployment review, one with no id; a run held as status passes as one held as conclusion", [runFenced({}), runFenced({ head_sha: FIX_OLD }), runFenced({ event: 'workflow_dispatch' }), runFenced({ conclusion: 'success' }), runFenced({ status: 'waiting', conclusion: null }), runFenced({ id: null }), runFenced({ status: 'action_required', conclusion: null })], [[], ['head'], ['event'], ['held'], ['held'], ['id'], []]);
  t("⛔ a run on the same commit but not the Version Packages pull's own is refused by name: a fork's run, another branch's run, a run that carries neither field — the listing is by commit, so the sha alone never binds a run to the pull", [runFenced({ head_repository: { full_name: 'someone/objectstack' }, head_branch: 'patch-1' }), runFenced({ head_branch: 'claude/issue-1-x' }), runFenced({ head_repository: { full_name: 'someone/objectstack' } }), runFenced({ head_branch: undefined, head_repository: undefined }), versionPrRunFenceFailures(fixtureRun(5), FIX_HEAD, undefined, FIX_NUMBER).map((f) => f.fence)], [['head-branch', 'head-repo'], ['head-branch'], ['head-repo'], ['head-branch', 'head-repo'], ['head-repo']]);
  t("⛔ a run not bound to the pull the payload names is refused by name: an empty pull_requests (a fork's, or a bot push that lists none), a missing one, another pull's number from the same branch, the pull listed beside another (GitHub may list both pulls from one branch on a run); only exactly [pull] passes", [runFenced({ pull_requests: [] }), runFenced({ pull_requests: undefined }), runFenced({ pull_requests: [{ number: 7 }] }), runFenced({ pull_requests: [{ number: 7 }, { number: FIX_NUMBER }] }), runFenced({ pull_requests: [{ number: FIX_NUMBER }, { number: 7 }] }), runFenced({ pull_requests: [{ number: FIX_NUMBER }] }), versionPrRunFenceFailures(fixtureRun(5), FIX_HEAD, FIX_REPO, undefined).map((f) => f.fence)], [['pull'], ['pull'], ['pull'], ['pull'], ['pull'], [], ['pull']]);
  const plan = versionPrRunsPlan(fixtureRuns(), FIX_HEAD, FIX_REPO, FIX_NUMBER);
  t('the plan approves exactly the held pull_request runs on the current head, in the listing order, and leaves every other run by name with its fences', [plan.approve.map((r) => r.id), plan.left.map((r) => [r.id, r.failures.map((f) => f.fence)])], [APPROVED_IDS, [[9001, ['head']], [9002, ['event']], [9003, ['held']], [9004, ['held']], [9005, ['head-branch', 'head-repo', 'pull']], [9006, ['head-branch', 'pull']], [9007, ['pull']]]]);
  const run = (id) => ({ id, name: `Workflow ${id}` });
  const back = (json, status = 200) => ({ status, json });
  const landed = versionPrRunsReadBack([{ run: run(1), answer: back({ status: 'queued', conclusion: null }) }, { run: run(2), answer: back({ status: 'in_progress', conclusion: null }) }]);
  t('⭐ lands when each approved run reads off action_required — queued or in progress', [landed.ok, landed.released.map((r) => r.status)], [true, ['queued', 'in_progress']]);
  const still = versionPrRunsReadBack([{ run: run(1), answer: back({ status: 'queued', conclusion: null }) }, { run: run(2), answer: back({ status: 'completed', conclusion: 'action_required' }) }, { run: run(3), answer: back(null, 404) }]);
  t('⛔ a run still held, or one that does not read, is not landed — each named', [still.ok, still.held.map((r) => r.id), still.unread.map((r) => r.id), still.why.includes('run 2') && still.why.includes('still action_required') && still.why.includes('HTTP 404')], [false, [2], [3], true]);
}

/** The executor's battery: the whole action through `executeFleetWrite`, on a faked platform. */
export const VERSION_PR_RUNS_EXECUTE_BATTERY = Object.freeze({
  name: "version_pr_runs_approve: the pull's own GET and its head's runs read before any write, then ONE bodiless POST per held pull_request run on that head and each read back off action_required; another pull, title, head ref, author or fork, an unread or truncated listing and a head with nothing held each refused with ZERO writes; a refused POST stops the action naming what was approved; a read-back that never leaves action_required is FAILED",
  cases: 14,
});

/**
 * @param {{ t: Function, battery: Function, run: Function, writes: Function, base: Function, allowed: object,
 *   EXIT_OK: number, EXIT_REFUSED: number, EXIT_ACTION_FAILED: number }} ctx — `run(payload, answers, extra)` is the
 *   executor's own harness (`executeFleetWrite` on a faked platform keyed by `METHOD pathname`).
 */
export async function versionPrRunsExecuteBattery({ t, battery, run, writes, base, allowed, EXIT_OK, EXIT_REFUSED, EXIT_ACTION_FAILED }) {
  battery(VERSION_PR_RUNS_EXECUTE_BATTERY.name);
  const PULL = `GET /repos/${FIX_REPO}/pulls/${FIX_NUMBER}`;
  const RUNS = `GET /repos/${FIX_REPO}/actions/runs`;
  const APPROVE = (id) => `POST /repos/${FIX_REPO}/actions/runs/${id}/approve`;
  const RUN = (id) => `GET /repos/${FIX_REPO}/actions/runs/${id}`;
  const stroke = base([{ op: VERSION_PR_RUNS_OP, pull: FIX_NUMBER }]);
  const listing = (runs = fixtureRuns(), total = runs.length) => ({ status: 200, json: { total_count: total, workflow_runs: runs } });
  const released = (id, status = 'queued') => ({ status: 200, json: { ...fixtureRun(id), status, conclusion: null } });
  const happy = (patch = {}) => ({
    ...allowed,
    [PULL]: { status: 200, json: fixturePull() },
    [RUNS]: listing(),
    ...Object.fromEntries(APPROVED_IDS.map((id) => [APPROVE(id), { status: 201, json: {} }])),
    ...Object.fromEntries(APPROVED_IDS.map((id) => [RUN(id), released(id)])),
    ...patch,
  });
  let clock = 0;
  const timed = { versionPrRuns: { now: () => clock, sleep: async (ms) => { clock += ms; } } };
  const go = async (answers, payload = stroke) => {
    clock = 0;
    return run(payload, answers, timed);
  };

  const ok = await go(happy());
  const sent = writes(ok.seen);
  t('⭐ accepted: exit 0, ONE POST per held pull_request run on the current head — exactly those runs, in the listing order — and no other write', [ok.exit, sent.map((s) => s.call)], [EXIT_OK, APPROVED_IDS.map(APPROVE)]);
  t('…every POST bodiless, under the App token', [sent.every((s) => s.body === null), sent.every((s) => s.auth.startsWith('Bearer '))], [true, true]);
  const firstWrite = ok.seen.findIndex((s) => !s.call.startsWith('GET '));
  t("…the pull's own GET and its head's run listing read BEFORE the first write, the listing by that head", [ok.seen.findIndex((s) => s.call === PULL) < firstWrite, ok.seen.findIndex((s) => s.call === RUNS) < firstWrite, ok.seen.filter((s) => s.call === RUNS).length], [true, true, 1]);
  t("…landed on the read-back: each approved run read again after the POSTs, the row naming the release and every run left by name", [APPROVED_IDS.every((id) => ok.seen.findIndex((s) => s.call === RUN(id)) > firstWrite), ok.rows[0]?.status, ok.rows[0]?.result.startsWith('LANDED: released 3 held pull_request run(s)'), ['Old head', 'Dispatched', 'Already ran', 'Deployment review', 'Fork PR on the same commit', 'Other branch on the same commit', 'Second pull from the version branch'].every((n) => ok.rows[0]?.result.includes(n))], [true, 201, true, true]);

  const refusedWith = async (answers) => {
    const r = await go(answers);
    return [r.exit, writes(r.seen).length, r.rows[0]?.status, r.rows[0]?.result ?? ''];
  };
  const fences = [];
  for (const patch of [{ title: 'feat: something else' }, { head: { ...fixturePull().head, ref: 'feature/x' } }, { user: { login: 'os-dev-a', type: 'User' } }, { head: { ...fixturePull().head, repo: { full_name: 'someone/objectstack' } } }, { state: 'closed' }]) {
    fences.push(await refusedWith(happy({ [PULL]: { status: 200, json: fixturePull(patch) } })));
  }
  t('⛔ another title, head ref, author, a fork, a closed pull: each a FAILED action with ZERO writes, NOT SENT, the fence named', fences.map(([exit, n, status, result]) => [exit, n, status, result.includes("REFUSED at the relay's fence") && result.includes('nothing sent')]), Array(5).fill([EXIT_ACTION_FAILED, 0, 'not sent', true]));
  t('…each sentence naming its own fence', fences.map(([, , , result]) => ['title', 'head-ref', 'author', 'not-a-fork', 'open'].find((f) => result.includes(`fence \`${f}\``))), ['title', 'head-ref', 'author', 'not-a-fork', 'open']);
  const nothing = await refusedWith(happy({ [RUNS]: listing([fixtureRun(9001, { head_sha: FIX_OLD }), fixtureRun(9002, { event: 'workflow_dispatch' }), fixtureRun(9003, { conclusion: 'success' })]) }));
  t('⛔ a head whose runs are an older head\'s, a workflow_dispatch run and a finished run: nothing to approve, ZERO writes, each run named', [nothing[0], nothing[1], nothing[3].includes('nothing to approve') && ['run 9001', 'run 9002', 'run 9003'].every((n) => nothing[3].includes(n))], [EXIT_ACTION_FAILED, 0, true]);
  const forkOnly = await refusedWith(happy({ [RUNS]: listing([forkRun(9005), fixtureRun(9006, { head_branch: 'claude/issue-1-x' })]) }));
  t("⛔ a head whose only held runs are a fork's and another branch's on the same commit: nothing to approve, ZERO writes, each named with its fence", [forkOnly[0], forkOnly[1], forkOnly[3].includes('nothing to approve') && forkOnly[3].includes('run 9005') && forkOnly[3].includes('`head-repo`') && forkOnly[3].includes('run 9006') && forkOnly[3].includes('`head-branch`')], [EXIT_ACTION_FAILED, 0, true]);
  const notBound = await refusedWith(happy({ [RUNS]: listing([secondPullRun(9007), fixtureRun(9008, { name: 'Lists no pull', pull_requests: [] }), fixtureRun(9009, { name: 'Lists the pull beside another', pull_requests: [{ number: FIX_NUMBER }, { number: 7 }] })]) }));
  t("⛔ a head whose only held runs are a second pull's from the version branch, one listing no pull and one listing the pull beside another: nothing to approve, ZERO writes, each named with the `pull` fence", [notBound[0], notBound[1], notBound[3].includes('nothing to approve') && ['run 9007', 'run 9008', 'run 9009'].every((n) => notBound[3].includes(n)) && notBound[3].includes('`pull`')], [EXIT_ACTION_FAILED, 0, true]);
  const unreadPull = await refusedWith(happy({ [PULL]: { status: 404, json: { message: 'Not Found' } } }));
  const truncated = await refusedWith(happy({ [RUNS]: listing(fixtureRuns(), 250) }));
  t('⛔ an unread pull and a truncated listing: ZERO writes, the read named', [unreadPull[0], unreadPull[1], unreadPull[3].includes('HTTP 404'), truncated[0], truncated[1], truncated[3].includes('SUBSET')], [EXIT_ACTION_FAILED, 0, true, EXIT_ACTION_FAILED, 0, true]);
  const halfway = await go(happy({ [APPROVE(APPROVED_IDS[1])]: { status: 403, json: { message: 'Resource not accessible by integration' } } }));
  t('⛔ a refused POST stops the action at once: FAILED naming the status and the run approved before it, no later POST sent', [halfway.exit, writes(halfway.seen).map((s) => s.call), halfway.rows[0]?.status, halfway.rows[0]?.result.includes('1 of 3 run(s) approved before this answer') && halfway.rows[0]?.result.includes('do not re-send blind')], [EXIT_ACTION_FAILED, [APPROVE(APPROVED_IDS[0]), APPROVE(APPROVED_IDS[1])], 403, true]);
  const late = await go(happy({ [RUN(APPROVED_IDS[2])]: [{ status: 200, json: fixtureRun(APPROVED_IDS[2]) }, released(APPROVED_IDS[2], 'in_progress')] }));
  t('a run that leaves action_required on a later read lands, re-read at the interval', [late.exit, clock, late.rows[0]?.result.includes('in_progress')], [EXIT_OK, VERSION_PR_RUNS_POLL_MS, true]);
  const never = await go(happy({ [RUN(APPROVED_IDS[0])]: { status: 200, json: fixtureRun(APPROVED_IDS[0]) } }));
  t('⛔ a read-back that never leaves action_required is FAILED — UNCONFIRMED after the window, never re-sent', [never.exit, never.rows[0]?.result.includes('UNCONFIRMED') && never.rows[0]?.result.includes('still action_required'), writes(never.seen).length, clock >= VERSION_PR_RUNS_WINDOW_MS], [EXIT_ACTION_FAILED, true, 3, true]);
  const beside = await go(happy(), base([{ op: VERSION_PR_RUNS_OP, pull: FIX_NUMBER }, { op: 'comment', issue: 1, body: 'x' }]));
  t('⛔ beside another action the payload is refused before any request — exit 2, nothing read or written', [beside.exit, beside.seen.length], [EXIT_REFUSED, 0]);
}

/** The seat's battery: the door's judgement in `dispatch.mjs`, on a dry run, on a faked platform. */
export const VERSION_PR_RUNS_SEAT_BATTERY = Object.freeze({
  name: 'version_pr_runs_approve at the seat: it packs as ONE action carrying pull alone; the door reads the pull and its head\'s runs before anything is sent — a dry run included — and passes only the Version Packages pull with a held pull_request run on its current head; another title, head ref, author, a fork, nothing held, or only a fork\'s, another branch\'s or another pull\'s runs on the same commit is refused (2), an unread pull or no token is a prerequisite (3), each with no write',
  cases: 10,
});

/**
 * @param {{ t: Function, battery: Function, main: Function, packRequest: Function, writeFileSync: Function,
 *   join: Function, dir: string, TOKEN: string, SESSION: string, SESSION_ENV: string,
 *   EXIT_OK: number, EXIT_USAGE: number, EXIT_PREREQUISITE: number }} ctx
 */
export async function versionPrRunsSeatBattery({ t, battery, main, packRequest, writeFileSync, join, dir, TOKEN, SESSION, SESSION_ENV, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE }) {
  battery(VERSION_PR_RUNS_SEAT_BATTERY.name);
  const ACTION = { op: VERSION_PR_RUNS_OP, pull: FIX_NUMBER };
  const PULL = `/repos/${FIX_REPO}/pulls/${FIX_NUMBER}`;
  const RUNS = `/repos/${FIX_REPO}/actions/runs`;
  const packed = packRequest({ repo: FIX_REPO, session: SESSION, actions: [ACTION], requestId: 'fw-test-1' });
  t('the stroke packs: one action, op and pull alone', [packed.ok, packed.payload?.actions], [true, [ACTION]], packed.errors.join(' | '));
  const widened = packRequest({ repo: FIX_REPO, session: SESSION, actions: [{ ...ACTION, run_id: 1 }], requestId: 'fw-test-1' });
  const besides = packRequest({ repo: FIX_REPO, session: SESSION, actions: [ACTION, { op: 'comment', issue: 1, body: 'x' }], requestId: 'fw-test-1' });
  t('⛔ at the packer: a run id beside pull, or a comment beside the action, refused before anything is sent', [widened.ok, widened.errors.some((e) => e.includes(`actions[0].run_id is not a key \`${VERSION_PR_RUNS_OP}\` takes`)), besides.ok, besides.errors.some((e) => e.includes(`in a stroke that carries a \`${VERSION_PR_RUNS_OP}\``))], [false, true, false, true]);
  const cli = async (store, envExtra = {}) => {
    const file = join(dir, `version-pr-runs-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(file, JSON.stringify([ACTION]), 'utf8');
    const seen = [];
    const fetch = async (url, init) => {
      const path = new URL(url).pathname;
      seen.push(`${init?.method ?? 'GET'} ${path}`);
      const answer = store[path];
      if (answer === undefined) throw new Error('connect ECONNREFUSED (fixture)');
      return { status: answer.status, headers: { get: () => null }, json: async () => answer.json };
    };
    const out = [];
    const err = [];
    const [log, error] = [console.log, console.error];
    console.log = (l) => out.push(String(l));
    console.error = (l) => err.push(String(l));
    try {
      const code = await main(['--repo', FIX_REPO, '--actions-file', file, '--request-id', 'fw-test-1', '--dry-run'], { env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION, ...envExtra }, read: { api: 'https://api.github.test', fetch } });
      return { code, out: out.join('\n'), err: err.join('\n'), seen };
    } finally {
      [console.log, console.error] = [log, error];
    }
  };
  const store = (patch = {}) => ({ [PULL]: { status: 200, json: fixturePull() }, [RUNS]: { status: 200, json: { total_count: fixtureRuns().length, workflow_runs: fixtureRuns() } }, ...patch });
  const passed = await cli(store());
  t("⭐ the Version Packages pull with held runs passes on a DRY RUN: the pull and its head's runs read once each, reads only, exit 0, the payload printed, the runs to release named", [passed.code, passed.seen, passed.code === EXIT_OK ? JSON.parse(passed.out).client_payload.actions : null, APPROVED_IDS.every((id) => passed.err.includes(`run ${id}`))], [EXIT_OK, [`GET ${PULL}`, `GET ${RUNS}`], [ACTION], true]);
  const refused = [];
  for (const patch of [{ title: 'feat: x' }, { head: { ...fixturePull().head, ref: 'feature/x' } }, { user: { login: 'os-dev-a', type: 'User' } }, { head: { ...fixturePull().head, repo: { full_name: 'someone/objectstack' } } }]) {
    const r = await cli(store({ [PULL]: { status: 200, json: fixturePull(patch) } }));
    refused.push([r.code, r.seen.every((s) => s.startsWith('GET ')), r.err.includes('REFUSED') && r.err.includes('nothing was sent'), r.out.includes('"event_type"')]);
  }
  t('⛔ another title, head ref, author or a fork: refused (2) before anything is sent — reads only, no payload printed', refused, Array(4).fill([EXIT_USAGE, true, true, false]));
  const nothing = await cli(store({ [RUNS]: { status: 200, json: { total_count: 1, workflow_runs: [fixtureRun(9001, { head_sha: FIX_OLD })] } } }));
  t('⛔ a head with nothing held for release — only an older head\'s run listed — is refused (2), the run named', [nothing.code, nothing.err.includes('nothing to approve') && nothing.err.includes('run 9001'), nothing.out.includes('"event_type"')], [EXIT_USAGE, true, false]);
  const forkOnly = await cli(store({ [RUNS]: { status: 200, json: { total_count: 2, workflow_runs: [forkRun(9005), fixtureRun(9006, { head_branch: 'claude/issue-1-x' })] } } }));
  t("⛔ a head whose only held runs are a fork's and another branch's on the same commit is refused (2), each run and its fence named, no payload printed", [forkOnly.code, forkOnly.err.includes('nothing to approve') && forkOnly.err.includes('run 9005') && forkOnly.err.includes('`head-repo`') && forkOnly.err.includes('run 9006') && forkOnly.err.includes('`head-branch`'), forkOnly.out.includes('"event_type"')], [EXIT_USAGE, true, false]);
  const notBound = await cli(store({ [RUNS]: { status: 200, json: { total_count: 3, workflow_runs: [secondPullRun(9007), fixtureRun(9008, { name: 'Lists no pull', pull_requests: [] }), fixtureRun(9009, { name: 'Lists the pull beside another', pull_requests: [{ number: FIX_NUMBER }, { number: 7 }] })] } } }));
  t("⛔ a head whose only held runs are a second pull's from the version branch, one listing no pull and one listing the pull beside another is refused (2), each named with the `pull` fence, no payload printed", [notBound.code, notBound.err.includes('nothing to approve') && ['run 9007', 'run 9008', 'run 9009'].every((n) => notBound.err.includes(n)) && notBound.err.includes('`pull`'), notBound.out.includes('"event_type"')], [EXIT_USAGE, true, false]);
  const unread = await cli(store({ [PULL]: { status: 503, json: { message: 'down' } } }));
  t('⛔ an unread pull is PREREQUISITE NOT MET (3), never a pass', [unread.code, unread.err.includes('PREREQUISITE NOT MET') && unread.err.includes('HTTP 503'), unread.out.includes('"event_type"')], [EXIT_PREREQUISITE, true, false]);
  const noToken = await cli(store(), { GITHUB_TOKEN: '', GH_TOKEN: '' });
  t('…and with no token the pull cannot be read: exit 3 before any request', [noToken.code, noToken.seen], [EXIT_PREREQUISITE, []]);
  const sentNothing = [passed, nothing, forkOnly, notBound, unread, noToken].every((r) => r.seen.every((s) => s.startsWith('GET ')));
  t('no path of the door writes: every request it sent, on every outcome, is a GET', sentNothing, true);
}
