#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * blocked-liveness — the triage round's blocked-card liveness read, across the three boards in ONE run: which open
 * `pm:blocked` cards have outlived EVERY blocker they name (the unlock candidates), and which name no blocker at all
 * (H4). Read-only: REST GETs, nothing written anywhere.
 *
 *   node scripts/pm/round-open.mjs --blocked-liveness [--repos OWNER/NAME,…] [--json] [--fixture FILE]
 *   node scripts/pm/blocked-liveness.mjs [the same flags]
 *   node scripts/pm/blocked-liveness.mjs --self-test     # offline, no network at all
 *
 * ## Why this file exists
 *
 * `check-half-states.mjs` already asks both questions — H19 (a `Blocked-by:` target closed or merged) and H4 (no
 * `Blocked-by:` line in either channel) — but only inside its daily patrol, one repo per install, and nothing ran
 * that patrol on a schedule. So a card whose every blocker had long closed waited for someone to read it by hand. The
 * triage round already runs `round-open.mjs` every round (`--gap`, `--writes`), so the read is a flag of that door:
 * `round-open.mjs --blocked-liveness`. It lives here because `round-open.mjs` is past the 1,000-line bound
 * (`.claude/agents/os-dev.md`: a new concern in such a file goes to a sibling module, the file only adds the call).
 *
 * ## The two lists
 *
 *   unlock candidates  open `pm:blocked` cards whose JUDGED `Blocked-by:` targets are ALL closed as done (an issue's
 *                      `state_reason: completed`) or merged (a PR's `merged_at`): H19's full discharge, and nothing
 *                      less. A partial row (「1 of 3 closed」), a PR closed unmerged, a target nobody could read, or an
 *                      archive-only target that could not be read is NOT a candidate — those stay H19's rows, counted
 *                      on the summary line and never listed here. A card whose every judged target closed but one
 *                      closed NOT as done (`not_planned`, `duplicate`, or no reason recorded) is printed apart, as
 *                      HELD: the close is real, the work it waited on may never have landed.
 *   no line (H4)       open `pm:blocked` cards with a `Blocked-by:` line in neither the body nor any comment.
 *
 * A card whose comment thread could not be read is in NEITHER list: an unread archive may hold the live blocker of a
 * re-park (#11747), so it is named as a gap and the run is INCOMPLETE — ⛔ never an ambiguity resolved toward release.
 *
 * ## Every reader is borrowed, never re-spelled
 *
 * From `check-half-states.mjs`: the targets (`blockerTargetsFor`, both channels, cross-repo refs resolved against
 * their own repo), the resolution rows (`blockerResolutionFromRow`, `blockerUnresolvedResolution`), H19's carrier
 * split and buckets (`h19JudgedSets`), H4 itself (`h4BlockedNoBlockedBy`) and the target renderer (`namedTargets`).
 * From `gh-pages.mjs`: the paging. What is this file's own is the transport (one resolution per DISTINCT target,
 * cached across the three boards, and the cross-repo readability probe H19's resolver takes) and the narrower
 * question: is the discharge FULL, and is every close a done one.
 *
 * ## Report-only
 *
 * The release is the unlock sweep's act, through `label-write.mjs`, after the state model's two double-checks
 * (「放行双查」). ⛔ Never a label, a comment or a line written from this file.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  READ — every board listed and every listed card's thread read
 *   1  `--self-test` failed
 *   2  usage
 *   4  INCOMPLETE — a board or a card's thread could not be read (each named; a refused board is NOT MEASURED)
 *
 * The self-test carries the floor and the handshake AGENTS.md § "Writing a `--self-test`" requires (copied, never
 * imported).
 */

import process from 'node:process';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import {
  blockerResolutionFromRow,
  blockerTargetsFor,
  blockerUnresolvedResolution,
  h19BlockOutlivedBlocker,
  h19JudgedSets,
  h4BlockedNoBlockedBy,
  labelNames,
  namedTargets,
} from './check-half-states.mjs';
import { ghApi, readAllPages } from './gh-pages.mjs';

export const BLOCKED_LIVENESS_BOARDS = Object.freeze(['objectstack-ai/objectstack', 'objectstack-ai/cloud', 'objectstack-ai/hotcrm']);
/** An issue close that counts as DONE. Every other `state_reason` (`not_planned`, `duplicate`, none) holds. */
export const DONE_STATE_REASON = 'completed';

const EXIT_READ = 0;
const EXIT_SELF_TEST_FAILED = 1;
const EXIT_USAGE = 2;
const EXIT_INCOMPLETE = 4;

/** The HTTP status a failed `gh api` read names, or null. */
export function httpStatusOf(error) {
  const m = /HTTP (\d{3})/u.exec(String(error ?? ''));
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// Reading — the listings, the threads, the targets
// ---------------------------------------------------------------------------

/**
 * Read every board: its open `pm:blocked` cards (pulls dropped — the label is a card's), each card's comment bodies,
 * and every DISTINCT `Blocked-by:` target any of them names, resolved once across all boards.
 *
 * A target that is itself one of the listed open cards is answered from the listing (positive evidence, no request);
 * every other one is fetched, because absence from a listing is not evidence of a close. A failed target read is
 * the third state, never a silent drop, and a cross-repo failure takes the repo probe H19's resolver takes.
 *
 * @param {{ repos?: string[], get?: (path: string) => { ok: boolean, value?: any, error?: string } }} o
 */
export function readBlockedLiveness({ repos = BLOCKED_LIVENESS_BOARDS, get = ghApi } = {}) {
  const boards = [];
  const openListed = new Map();
  for (const repo of repos) {
    const listed = readAllPages(`/repos/${repo}/issues?state=open&labels=pm:blocked`, { get });
    if (!listed.ok) {
      boards.push({ repo, ok: false, status: httpStatusOf(listed.error), error: listed.error, cards: [] });
      continue;
    }
    const issues = listed.value.filter((i) => i && i.pull_request == null && labelNames(i).includes('pm:blocked'));
    for (const issue of issues) openListed.set(`${repo}#${issue.number}`, issue);
    boards.push({ repo, ok: true, issues, cards: [] });
  }

  const rowCache = new Map();
  const repoReadCache = new Map();
  const probeRepoReadable = (repo) => {
    if (!repoReadCache.has(repo)) {
      const r = get(`/repos/${repo}`);
      const status = r.ok ? null : httpStatusOf(r.error);
      repoReadCache.set(repo, r.ok ? true : status === 401 || status === 403 || status === 404 ? false : null);
    }
    return repoReadCache.get(repo);
  };
  const resolve = (target) => {
    if (!rowCache.has(target.key)) {
      const listedOpen = openListed.get(target.key);
      if (listedOpen) rowCache.set(target.key, { ok: true, value: { ...listedOpen, state: 'open' } });
      else rowCache.set(target.key, get(`/repos/${target.repo}/issues/${target.number}`));
    }
    const read = rowCache.get(target.key);
    if (read.ok) return { ...blockerResolutionFromRow(target, read.value), stateReason: read.value?.state_reason ?? null };
    const status = httpStatusOf(read.error);
    return blockerUnresolvedResolution(target, status ? `HTTP ${status}` : 'unreadable', target.local ? undefined : probeRepoReadable(target.repo));
  };

  for (const board of boards) {
    if (!board.ok) continue;
    for (const issue of board.issues) {
      const thread = readAllPages(`/repos/${board.repo}/issues/${issue.number}/comments`, { get });
      const comments = thread.ok ? thread.value.map((c) => String(c?.body ?? '')) : null;
      const resolutions = blockerTargetsFor(issue, comments, board.repo).map(resolve);
      board.cards.push({ issue, comments, threadError: thread.ok ? null : thread.error, resolutions });
    }
    delete board.issues;
  }
  return { boards, distinctTargets: rowCache.size, reposProbed: repoReadCache.size };
}

// ---------------------------------------------------------------------------
// Judging — H4 first, then H19's buckets, then the narrower question
// ---------------------------------------------------------------------------

/**
 * One card's place: `no-line` (H4 fires), `unjudged` (the thread could not be read and H4 is silent), `candidate`
 * (H19's full discharge, every close a done one), `held` (full discharge, some close not a done one), `h19-other`
 * (H19 fires short of a full discharge: partial, unmerged, unjudged), or `waiting` (H19 silent). Pure.
 *
 * @param {{ issue: object, comments: string[]|null, resolutions: object[] }} card
 * @param {string} repo — the card's own board: H19's carrier split compares keys canonicalised against it.
 */
export function classifyBlockedCard(card, repo) {
  const { issue, comments, resolutions } = card;
  if (h4BlockedNoBlockedBy(issue, comments) !== null) return { kind: 'no-line', threadRead: comments !== null };
  if (comments === null) return { kind: 'unjudged' };
  const sets = h19JudgedSets(issue, resolutions, repo);
  const full =
    sets.closed.length > 0 &&
    sets.open.length === 0 &&
    sets.unmerged.length === 0 &&
    sets.unresolved.length === 0 &&
    sets.supersededUnreadable.length === 0;
  if (!full) return { kind: h19BlockOutlivedBlocker(issue, resolutions, repo) === null ? 'waiting' : 'h19-other', sets };
  const notDone = sets.closed.filter((r) => r.merged !== true && r.stateReason !== DONE_STATE_REASON);
  return notDone.length > 0 ? { kind: 'held', sets, notDone } : { kind: 'candidate', sets };
}

/** Every card judged, grouped per board, plus the gaps that make a run INCOMPLETE. Pure. */
export function judgeBlockedLiveness(reading) {
  const out = { boards: [], candidates: [], noLine: [], held: [], gaps: [] };
  for (const board of reading.boards) {
    const counts = { listed: board.cards.length, candidate: 0, 'no-line': 0, held: 0, 'h19-other': 0, unjudged: 0, waiting: 0 };
    if (!board.ok) {
      out.boards.push({ repo: board.repo, ok: false, status: board.status, error: board.error, counts });
      out.gaps.push(`${board.repo}: NOT MEASURED — the \`pm:blocked\` listing was refused (${board.status ? `HTTP ${board.status}` : board.error})`);
      continue;
    }
    for (const card of board.cards) {
      const v = classifyBlockedCard(card, board.repo);
      counts[v.kind] += 1;
      const row = { repo: board.repo, number: card.issue.number, title: String(card.issue.title ?? ''), ...v };
      if (v.kind === 'candidate') out.candidates.push(row);
      else if (v.kind === 'no-line') out.noLine.push(row);
      else if (v.kind === 'held') out.held.push(row);
      if (card.comments === null) out.gaps.push(`${board.repo}#${card.issue.number}: the comment thread could not be read (${card.threadError ?? 'unreadable'}) — ${v.kind === 'no-line' ? 'H4 fires unjudged' : 'not judged for release'}`);
    }
    out.boards.push({ repo: board.repo, ok: true, counts });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const TITLE_CHARS = 70;
const shortTitle = (t) => (t.length > TITLE_CHARS ? `${t.slice(0, TITLE_CHARS - 1)}…` : t);
const judgedWord = (sets) => (sets.judgedFrom === 'body' ? 'body' : 'comments');

/** The text a triage round reads. Pure. */
export function renderBlockedLiveness(j) {
  const L = ['blocked-liveness — open `pm:blocked` cards, every board in one run (report-only: the release is the unlock sweep\'s, through label-write.mjs)'];
  for (const b of j.boards) {
    if (!b.ok) {
      L.push(`  board ${b.repo}: NOT MEASURED — ${b.status ? `HTTP ${b.status}` : b.error}`);
      continue;
    }
    const c = b.counts;
    L.push(`  board ${b.repo}: ${c.listed} pm:blocked · ${c.candidate} unlock candidate(s) · ${c['no-line']} no line (H4) · ${c.held} held · ${c['h19-other']} other H19 row(s), not listed · ${c.unjudged} unjudged`);
  }
  L.push('', `Unlock candidates — EVERY judged \`Blocked-by:\` target closed as done or merged (H19's full discharge): ${j.candidates.length}`);
  for (const r of j.candidates) L.push(`  ${r.repo}#${r.number} — ${shortTitle(r.title)} — judged from ${judgedWord(r.sets)}: ${namedTargets(r.sets.closed)}`);
  L.push('', `No \`Blocked-by:\` line in either channel (H4): ${j.noLine.length}`);
  for (const r of j.noLine) L.push(`  ${r.repo}#${r.number} — ${shortTitle(r.title)}${r.threadRead ? '' : ' — ⚠️ thread unread: H4 fires UNJUDGED'}`);
  if (j.held.length > 0) {
    L.push('', `Held — every judged target closed, but not every close is a done one: ${j.held.length}`);
    for (const r of j.held) L.push(`  ${r.repo}#${r.number} — ${shortTitle(r.title)} — ${r.notDone.map((t) => `${t.local ? `#${t.number}` : t.key} (${t.stateReason ?? 'no state_reason'})`).join(', ')}`);
  }
  if (j.gaps.length > 0) {
    L.push('', `INCOMPLETE — ${j.gaps.length} reading(s) not taken:`);
    for (const g of j.gaps) L.push(`  gap: ${g}`);
  }
  L.push('', 'Not listed: H19 rows short of a full discharge (a partial 「k of n closed」, a PR closed unmerged, an unreadable target) — `check-half-states.mjs` reports those. ⛔ Nothing here is written: the unlock sweep releases, after 「放行双查」.');
  return L.join('\n');
}

/** The same reading as JSON. Pure. */
export function blockedLivenessJson(j) {
  const ref = (r) => ({ repo: r.repo, number: r.number, title: r.title });
  const targets = (rows) => rows.map((t) => ({ key: t.key, state: t.state, merged: t.merged === true, stateReason: t.stateReason ?? null, closedAt: t.closedAt ?? null }));
  return {
    boards: j.boards.map((b) => (b.ok ? { repo: b.repo, measured: true, ...b.counts } : { repo: b.repo, measured: false, status: b.status ?? null })),
    candidates: j.candidates.map((r) => ({ ...ref(r), judgedFrom: r.sets.judgedFrom, targets: targets(r.sets.closed) })),
    noLine: j.noLine.map((r) => ({ ...ref(r), threadRead: r.threadRead })),
    held: j.held.map((r) => ({ ...ref(r), notDone: targets(r.notDone) })),
    gaps: j.gaps,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = [
  'blocked-liveness — the unlock candidates and the no-line (H4) cards across the boards, report-only.',
  '',
  '  node scripts/pm/round-open.mjs --blocked-liveness [--repos OWNER/NAME,…] [--json] [--fixture FILE]',
  '  node scripts/pm/blocked-liveness.mjs [--repos OWNER/NAME,…] [--json] [--fixture FILE]',
  '  node scripts/pm/blocked-liveness.mjs --self-test',
  '',
  `  --repos    the boards (default: ${BLOCKED_LIVENESS_BOARDS.join(', ')}).`,
  '  --fixture  a JSON object mapping a GET path (no per_page/page) to its answer, or to {"error": "… (HTTP 403)"}.',
  `  Exits: ${EXIT_READ} READ · ${EXIT_USAGE} usage · ${EXIT_INCOMPLETE} INCOMPLETE (a board NOT MEASURED or a thread unread, each named).`,
].join('\n');

/** A `get` over a fixture: page 1 answers the stored value, a later page answers an empty list. */
export function fixtureGet(fixture) {
  return (path) => {
    const [base, query = ''] = String(path).split('?', 2);
    const page = Number(/(?:^|&)page=(\d+)/u.exec(query)?.[1] ?? '1');
    const keep = query.split('&').filter((kv) => kv && !/^(?:per_page|page)=/u.test(kv));
    const key = keep.length > 0 ? `${base}?${keep.join('&')}` : base;
    if (!Object.hasOwn(fixture, key)) return { ok: false, error: `gh: Not Found (HTTP 404) — no fixture for ${key}` };
    const v = fixture[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.error === 'string') return { ok: false, error: v.error };
    if (Array.isArray(v) && page > 1) return { ok: true, value: [] };
    return { ok: true, value: v };
  };
}

export function blockedLivenessMain(argv, deps = {}) {
  const o = { repos: [...BLOCKED_LIVENESS_BOARDS], json: false, fixture: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const eq = /^(--[a-z-]+)=(.*)$/u.exec(argv[i]);
    const flag = eq ? eq[1] : argv[i];
    const take = () => String((eq ? eq[2] : argv[++i]) ?? '');
    if (flag === '--blocked-liveness' && !eq) continue;
    if (flag === '--json' && !eq) o.json = true;
    else if ((flag === '--help' || flag === '-h') && !eq) o.help = true;
    else if (flag === '--repos') {
      o.repos = take().split(',').map((s) => s.trim()).filter(Boolean);
      const bad = o.repos.find((r) => !/^[\w.-]+\/[\w.-]+$/u.test(r));
      if (o.repos.length === 0 || bad !== undefined) return usage(`--repos takes OWNER/NAME, comma-separated${bad ? `; \`${bad}\` is not one` : ''}`);
    } else if (flag === '--fixture') {
      o.fixture = take();
      if (!o.fixture) return usage('--fixture needs a file');
    } else return usage(`\`${argv[i]}\` is not an argument this tool takes`);
  }
  if (o.help) {
    console.log(USAGE);
    return EXIT_READ;
  }
  let get = deps.get ?? ghApi;
  if (o.fixture) {
    try {
      get = fixtureGet(JSON.parse(readFileSync(o.fixture, 'utf8')));
    } catch (e) {
      return usage(`--fixture \`${o.fixture}\` could not be read as JSON (${e.message})`);
    }
  }
  const j = judgeBlockedLiveness(readBlockedLiveness({ repos: o.repos, get }));
  console.log(o.json ? JSON.stringify(blockedLivenessJson(j), null, 2) : renderBlockedLiveness(j));
  return j.gaps.length > 0 ? EXIT_INCOMPLETE : EXIT_READ;
}

function usage(message) {
  console.error(`blocked-liveness: ${message}`);
  console.error(USAGE);
  return EXIT_USAGE;
}

// ---------------------------------------------------------------------------
// Self-test — floor (battery names pinned) + handshake, copied from the landed shape
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the unlock candidates: every judged target closed as done or merged, cross-repo included': 6,
  'not a candidate: a partial row, an unmerged PR, an unread target, a live re-park, a close not done': 7,
  'the no-line list: H4, both channels, an unread thread': 6,
  'the boards: one run, three boards, one target cache, a refused board NOT MEASURED': 5,
  'the reuse: H19 and H4 are borrowed, never restated': 5,
  'the CLI: usage, exits, json, and the round-open door': 6,
});
const SELF_TEST_BATTERY_FLOOR = 6;
const UNATTRIBUTED_BATTERY = '(unattributed)';
const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

const quiet = (fn) => (...args) => {
  const log = console.log;
  const err = console.error;
  const out = [];
  console.log = (...a) => out.push(a.join(' '));
  console.error = (...a) => out.push(a.join(' '));
  try {
    return { code: fn(...args), out: out.join('\n') };
  } finally {
    console.log = log;
    console.error = err;
  }
};

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true) => {
    const key = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(key, (batteryCases.get(key) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const OS = 'objectstack-ai/objectstack';
  const CLOUD = 'objectstack-ai/cloud';
  const HOT = 'objectstack-ai/hotcrm';
  const blocked = (number, body, extra = {}) => ({ number, title: `card ${number}`, state: 'open', labels: [{ name: 'pm:blocked' }], body, ...extra });
  const closedIssue = (number, state_reason = 'completed') => ({ number, state: 'closed', state_reason, closed_at: '2026-12-01T00:00:00Z', labels: [] });
  const mergedPr = (number) => ({ number, state: 'closed', state_reason: null, closed_at: '2026-12-01T00:00:00Z', labels: [], pull_request: { merged_at: '2026-12-01T00:00:00Z' } });
  const unmergedPr = (number) => ({ number, state: 'closed', state_reason: null, closed_at: '2026-12-01T00:00:00Z', labels: [], pull_request: { merged_at: null } });
  const openIssue = (number) => ({ number, state: 'open', state_reason: null, closed_at: null, labels: [] });
  const listing = (repo) => `/repos/${repo}/issues?state=open&labels=pm:blocked`;
  const thread = (repo, n) => `/repos/${repo}/issues/${n}/comments`;
  const issueAt = (repo, n) => `/repos/${repo}/issues/${n}`;
  /** One board's fixture: cards, their threads (default empty), and the targets' rows. */
  const board = (repo, cards, threads = {}, targets = {}) => {
    const fx = { [listing(repo)]: cards };
    for (const c of cards) fx[thread(repo, c.number)] = threads[c.number] ?? [];
    for (const [path, row] of Object.entries(targets)) fx[path] = row;
    return fx;
  };
  const runFx = (fx, repos = [OS]) => {
    const calls = [];
    const g = fixtureGet(fx);
    const get = (p) => {
      calls.push(p);
      return g(p);
    };
    return { j: judgeBlockedLiveness(readBlockedLiveness({ repos, get })), calls };
  };
  const nums = (rows) => rows.map((r) => `${r.repo}#${r.number}`);

  battery('the unlock candidates: every judged target closed as done or merged, cross-repo included');
  {
    const fx = board(OS, [
      blocked(101, '- Blocked-by: #1, #2, #3'),
      blocked(102, '- Blocked-by: #4 (a merged PR)'),
      blocked(103, '- Blocked-by: objectstack-ai/cloud#5832'),
      blocked(104, 'no body line'),
    ], { 104: [{ body: 'Blocked-by: #1' }] }, {
      [issueAt(OS, 1)]: closedIssue(1), [issueAt(OS, 2)]: closedIssue(2), [issueAt(OS, 3)]: closedIssue(3),
      [issueAt(OS, 4)]: mergedPr(4), [issueAt(CLOUD, 5832)]: closedIssue(5832),
    });
    const { j } = runFx(fx);
    t('⭐ all three targets closed as done ⇒ an unlock candidate', nums(j.candidates).includes(`${OS}#101`));
    t('a PR target that MERGED ⇒ an unlock candidate', nums(j.candidates).includes(`${OS}#102`));
    t('⭐ a cross-repo target (objectstack → cloud) is resolved against ITS repo and, closed as done, makes a candidate', [nums(j.candidates).includes(`${OS}#103`), j.candidates.find((r) => r.number === 103)?.sets.closed[0]?.key], [true, `${CLOUD}#5832`]);
    t('a comment-borne line on a body-less card is judged from the comments, as H19 judges it', [nums(j.candidates).includes(`${OS}#104`), j.candidates.find((r) => r.number === 104)?.sets.judgedFrom], [true, 'comments']);
    t('the candidate list is exactly those four, nothing listed twice', nums(j.candidates), [`${OS}#101`, `${OS}#102`, `${OS}#103`, `${OS}#104`]);
    const text = renderBlockedLiveness(j);
    t('the text names each candidate under its own heading with the targets that closed', [text.includes('Unlock candidates — EVERY judged `Blocked-by:` target closed as done or merged'), text.includes(`${OS}#103 — card 103 — judged from body: \`${CLOUD}#5832\` (closed 2026-12-01T00:00:00Z)`)], [true, true]);
  }

  battery('not a candidate: a partial row, an unmerged PR, an unread target, a live re-park, a close not done');
  {
    const fx = board(OS, [
      blocked(201, '- Blocked-by: #1, #2, #3'),
      blocked(202, '- Blocked-by: #5'),
      blocked(203, '- Blocked-by: #1 and objectstack-ai/cloud#9'),
      blocked(204, '- Blocked-by: #1'),
      blocked(205, '- Blocked-by: #6'),
      blocked(206, '- Blocked-by: #7'),
    ], { 204: [{ body: 'Re-parked.\n\nBlocked-by: #2' }] }, {
      [issueAt(OS, 1)]: closedIssue(1), [issueAt(OS, 2)]: openIssue(2), [issueAt(OS, 3)]: openIssue(3),
      [issueAt(OS, 5)]: unmergedPr(5), [issueAt(CLOUD, 9)]: { error: 'gh: Not Found (HTTP 404)' }, [`/repos/${CLOUD}`]: { error: 'gh: Forbidden (HTTP 403)' },
      [issueAt(OS, 6)]: closedIssue(6, 'not_planned'), [issueAt(OS, 7)]: closedIssue(7, null),
    });
    const { j } = runFx(fx);
    const kindOf = (n) => classifyBlockedCard(readBlockedLiveness({ repos: [OS], get: fixtureGet(fx) }).boards[0].cards.find((c) => c.issue.number === n), OS).kind;
    t('⭐ 「1 of 3 closed」 is H19\'s partial row, ⛔ never a candidate — counted, not listed', [kindOf(201), nums(j.candidates).includes(`${OS}#201`)], ['h19-other', false]);
    t('a PR that closed UNMERGED landed nothing: not a candidate (#27925)', [kindOf(202), nums(j.candidates).includes(`${OS}#202`)], ['waiting', false]);
    t('a target nobody could read withholds a full discharge (#4690), the repo probe naming the scope gap', [kindOf(203), j.candidates.length === 0 || !nums(j.candidates).includes(`${OS}#203`)], ['h19-other', true]);
    t('⭐ a RE-PARK — the spent blocker in the body, the LIVE one in a comment — is ⛔ never a candidate (#11747)', [kindOf(204), nums(j.candidates).includes(`${OS}#204`)], ['h19-other', false]);
    t('⭐ every target closed, one as not_planned ⇒ HELD, printed apart, ⛔ never a candidate', [kindOf(205), nums(j.held).includes(`${OS}#205`), nums(j.candidates).includes(`${OS}#205`)], ['held', true, false]);
    t('a close with NO state_reason is not proof of done ⇒ HELD', [kindOf(206), j.held.find((r) => r.number === 206)?.notDone[0]?.stateReason], ['held', null]);
    t('this board lists no candidate at all, and the summary line counts the H19 rows it does not list', [j.candidates.length, renderBlockedLiveness(j).includes('3 other H19 row(s), not listed')], [0, true]);
  }

  battery('the no-line list: H4, both channels, an unread thread');
  {
    const fx = board(OS, [
      blocked(301, 'Waiting on the cloud port, no line at all'),
      blocked(302, 'body clean'),
      blocked(303, 'body clean, thread unreadable'),
      blocked(304, '- Blocked-by：objectstack-ai/cloud#5832'),
    ], { 302: [{ body: 'Blocked-by: #1' }], 303: { error: 'gh: Server Error (HTTP 502)' } }, { [issueAt(OS, 1)]: openIssue(1), [issueAt(CLOUD, 5832)]: openIssue(5832) });
    const { j } = runFx(fx);
    t('⭐ no `Blocked-by:` line in either channel ⇒ the H4 list', nums(j.noLine).includes(`${OS}#301`));
    t('a line parked in a COMMENT clears H4, as H4 reads it', nums(j.noLine).includes(`${OS}#302`), false);
    t('an unreadable thread on a body-clean card: H4 fires UNJUDGED, listed with the mark, and the run is INCOMPLETE', [j.noLine.find((r) => r.number === 303)?.threadRead, j.gaps.some((g) => g.startsWith(`${OS}#303`))], [false, true]);
    const card304 = readBlockedLiveness({ repos: [OS], get: fixtureGet(fx) }).boards[0].cards.find((c) => c.issue.number === 304);
    t('⭐ the full-width colon (U+FF1A) is a line, as `:` is — inherited from H4\'s shared reader, so the card leaves the H4 list', [nums(j.noLine).includes(`${OS}#304`), classifyBlockedCard(card304, OS).kind], [false, 'waiting']);
    t('…and its cross-repo target is read against its own repo', card304.resolutions.map((r) => `${r.key}:${r.state}`), [`${CLOUD}#5832:open`]);
    t('the text marks the unjudged row', renderBlockedLiveness(j).includes(`${OS}#303 — card 303 — ⚠️ thread unread: H4 fires UNJUDGED`));
  }

  battery('the boards: one run, three boards, one target cache, a refused board NOT MEASURED');
  {
    const fx = {
      ...board(OS, [blocked(401, '- Blocked-by: objectstack-ai/hotcrm#77'), blocked(402, '- Blocked-by: hotcrm#77')], {}, { [issueAt(HOT, 77)]: closedIssue(77) }),
      [listing(CLOUD)]: { error: 'gh: Forbidden (HTTP 403)' },
      ...board(HOT, [blocked(77, 'closed already? no — open here', { state: 'open' }), blocked(78, '- Blocked-by: objectstack-ai/objectstack#401')]),
    };
    // HOT#77 is in hotcrm's open listing, so it is OPEN: the listing is positive evidence and wins over a fetch.
    delete fx[issueAt(HOT, 77)];
    const { j, calls } = runFx(fx, [OS, CLOUD, HOT]);
    t('⭐ one run reads all three boards, in the order given', j.boards.map((b) => `${b.repo}:${b.ok}`), [`${OS}:true`, `${CLOUD}:false`, `${HOT}:true`]);
    t('⭐ a board answering 403 is NOT MEASURED, named, and the run is INCOMPLETE', [renderBlockedLiveness(j).includes(`board ${CLOUD}: NOT MEASURED — HTTP 403`), j.gaps.some((g) => g.startsWith(`${CLOUD}: NOT MEASURED`))], [true, true]);
    t('a cross-repo target that is an OPEN card on another listed board is answered from that listing — no fetch, and no candidate', [calls.includes(issueAt(HOT, 77)), nums(j.candidates)], [false, []]);
    t('the qualified and the owner-relative spelling of one target are ONE cache entry', readBlockedLiveness({ repos: [OS, HOT], get: fixtureGet(fx) }).distinctTargets, 2);
    t('a pull carrying the label is not a card', readBlockedLiveness({ repos: [OS], get: fixtureGet({ [listing(OS)]: [{ ...blocked(9, 'x'), pull_request: {} }] }) }).boards[0].cards.length, 0);
  }

  battery('the reuse: H19 and H4 are borrowed, never restated');
  {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const code = src.slice(src.indexOf('\nimport process'), src.indexOf('// Self-test — floor'));
    t('⭐ no `Blocked-by` pattern of its own: no regex in this file\'s reading half names the key', /\/[^/\n]*Blocked-by/u.test(code) || code.includes("RegExp('Blocked") || code.includes('RegExp(`Blocked'), false);
    t('the readers come from check-half-states.mjs by name', ['blockerTargetsFor', 'blockerResolutionFromRow', 'blockerUnresolvedResolution', 'h19JudgedSets', 'h4BlockedNoBlockedBy'].every((n) => new RegExp(`\\b${n},\\n`, 'u').test(src.slice(0, src.indexOf("from './check-half-states.mjs'")))));
    // Agreement with the row itself: every candidate FIRES H19 with its full-discharge sentence.
    const fx = board(OS, [blocked(501, '- Blocked-by: #1, #2'), blocked(502, '- Blocked-by: #1, #3')], {}, { [issueAt(OS, 1)]: closedIssue(1), [issueAt(OS, 2)]: mergedPr(2), [issueAt(OS, 3)]: openIssue(3) });
    const r = readBlockedLiveness({ repos: [OS], get: fixtureGet(fx) });
    const sentence = (n) => h19BlockOutlivedBlocker(r.boards[0].cards.find((c) => c.issue.number === n).issue, r.boards[0].cards.find((c) => c.issue.number === n).resolutions, OS) ?? '';
    t('⭐ a candidate is a card H19 reports as a FULL discharge', sentence(501).includes('Every target it names is closed'));
    t('…and a card H19 reports as PARTIAL is not one', [sentence(502).includes('PARTIAL'), judgeBlockedLiveness(r).candidates.map((x) => x.number)], [true, [501]]);
    // The #40919 shape: one target closed, one cross-repo target unreadable (403, its repo refused), none open.
    const fx40919 = board(OS, [blocked(503, '- Blocked-by: #1 and objectstack-ai/cloud#5698')], {}, { [issueAt(OS, 1)]: closedIssue(1), [issueAt(CLOUD, 5698)]: { error: 'gh: Forbidden (HTTP 403)' }, [`/repos/${CLOUD}`]: { error: 'gh: Forbidden (HTTP 403)' } });
    const r40919 = readBlockedLiveness({ repos: [OS], get: fixtureGet(fx40919) });
    const c40919 = r40919.boards[0].cards[0];
    const s40919 = h19BlockOutlivedBlocker(c40919.issue, c40919.resolutions, OS) ?? '';
    t('⭐ the #40919 shape (one closed, one cross-repo unread, none open) is ⛔ not a candidate, and H19 agrees: no FULL discharge', [classifyBlockedCard(c40919, OS).kind, judgeBlockedLiveness(r40919).candidates.length, s40919.includes('Every target it names is closed'), s40919.includes('NOT reported as a full discharge')], ['h19-other', 0, false, true]);
  }

  battery('the CLI: usage, exits, json, and the round-open door');
  {
    const fx = { ...board(OS, [blocked(601, '- Blocked-by: #1'), blocked(602, 'no line')], {}, { [issueAt(OS, 1)]: closedIssue(1) }) };
    const ok = quiet(blockedLivenessMain)(['--repos', OS], { get: fixtureGet(fx) });
    t('a complete read exits 0 (READ), whatever it found', ok.code, EXIT_READ);
    const down = quiet(blockedLivenessMain)(['--repos', `${OS},${CLOUD}`], { get: fixtureGet({ ...fx, [listing(CLOUD)]: { error: 'gh: Forbidden (HTTP 403)' } }) });
    t('a refused board exits 4 (INCOMPLETE), ⛔ never 0', down.code, EXIT_INCOMPLETE);
    t('usage: an unknown flag, a malformed --repos, an empty --fixture exit 2', [quiet(blockedLivenessMain)(['--bogus']).code, quiet(blockedLivenessMain)(['--repos', 'nope']).code, quiet(blockedLivenessMain)(['--fixture=']).code], [EXIT_USAGE, EXIT_USAGE, EXIT_USAGE]);
    const json = JSON.parse(quiet(blockedLivenessMain)(['--repos', OS, '--json'], { get: fixtureGet(fx) }).out);
    t('--json carries both lists and the per-board counts', [json.candidates.map((x) => x.number), json.noLine.map((x) => x.number), json.boards[0].measured, json.boards[0].listed], [[601], [602], true, 2]);
    t('the default boards are the three the triage round covers', [...BLOCKED_LIVENESS_BOARDS], [OS, CLOUD, HOT]);
    const door = spawnSync(process.execPath, [fileURLToPath(new URL('./round-open.mjs', import.meta.url)), '--blocked-liveness', '--help'], { encoding: 'utf8' });
    t('⭐ the triage round\'s door: `round-open.mjs --blocked-liveness` reaches this file (its usage answers, exit 0)', [door.status, String(door.stdout).startsWith('blocked-liveness — the unlock candidates')], [0, true]);
  }

  const failed = cases.filter((x) => !x.ok);
  for (const f of failed) console.error(`  ✗ ${f.name} — ${f.detail}`);
  const floor = [];
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`the battery ledger declares ${declared.length} batteries, below its floor of ${SELF_TEST_BATTERY_FLOOR}`);
  for (const [name, count] of batteryCases) if (!(name in SELF_TEST_BATTERIES)) floor.push(`self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES`);
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor.push(count === 0 ? `self-test battery "${name}" DID NOT RUN` : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}`);
  }
  for (const f of floor) console.error(`  ✗ floor: ${f}`);
  if (failed.length > 0 || floor.length > 0) {
    console.error(`✗ blocked-liveness self-test: ${failed.length} of ${cases.length} case(s) failed, ${floor.length} floor breach(es).`);
    selfTestReachedVerdict = true;
    return EXIT_SELF_TEST_FAILED;
  }
  console.log(`✓ blocked-liveness self-test: ${cases.length} cases pass across ${declared.length} batteries — offline, no network.`);
  selfTestReachedVerdict = true;
  return EXIT_READ;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const code = await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ blocked-liveness self-test: selfTest() returned without reaching its verdict — not a pass.');
      process.exit(1);
    }
    process.exit(code);
  }
  process.exit(blockedLivenessMain(process.argv.slice(2)));
}
