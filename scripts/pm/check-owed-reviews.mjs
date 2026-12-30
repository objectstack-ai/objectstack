#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-owed-reviews — REPORT-ONLY list of the open pull requests, drafts
 * included, whose face owes a contract review, and whether anybody is doing it.
 *
 *   node scripts/pm/check-owed-reviews.mjs [--repo OWNER/NAME] [--board OWNER/NAME] [--now ISO] [--json]
 *   node scripts/pm/check-owed-reviews.mjs --decisions [--repo OWNER/NAME] [--json]   # the decision box: each analysis's tier
 *   node scripts/pm/check-owed-reviews.mjs --self-test   # offline, no network
 *   node scripts/pm/check-owed-reviews.mjs --help
 *
 * ## Why it is a file in the repository
 *
 * The rule text (the pm-dispatch skill's `references/contract-review.md`,
 * 〈L2 归属与资格〉, and the L2 seat's charter `references/lanes/l2-review.md`)
 * says the dispatching seat reviews its own pull requests in its own seat — at
 * the tier, or by writing the hand-off line when it cannot reach it — and the
 * L2 SEAT (`l2-review#N`, a seat whose only job is the review, on any account
 * that reaches the tier) is the FALLBACK: it takes a head only when a hand-off
 * line names it, when the head is the delta of its own record, or when every
 * other seat able to review it is barred. An owed head that merely waited (b),
 * or whose lane seat left (c), stays with the lane; an L1 or `TIER_DEFAULT`
 * review is never the L2 seat's (SKILL.md 〈审核两级〉). ⛔ Never triage, which
 * takes no contract review and only counts the owed heads per lane in its
 * round record. Before it existed the list was a
 * session-local scratch script: lost when a container was replaced, rebuilt
 * without drafts and without the hand-off lines, and two Tier H drafts waited
 * about five rounds with a hand-off naming their head. A list every seat can
 * run from the tree is the cure, so ⛔ no round relies on a session-local copy.
 *
 * ## What one row says (one row per open pull request whose face owes a review)
 *
 *   face       why a review is owed: `schema` / `rules` (the path hits of
 *              `reviewFace`, the one function the queue guard decides the face
 *              with), `narrowing` / `declaration` (the PR body's `Clause-②:`
 *              lines, each read by `readClause2Line`), `clause2-unreadable` (a line
 *              nobody can grade, listed rather than dropped), `label` (the
 *              `needs:contract-review` waiting label). Drafts are IN: a Tier H
 *              pull request stays draft until its review is on file.
 *   head       the current head and the minutes it has waited: since its commit's
 *              committer date, or since the pull request was opened when that is
 *              later (a head committed long before its PR existed has not waited).
 *   record     `current` (a record on this head — PASS / FAIL as its one
 *              VERDICT line states it, `unstated` with none, `ambiguous` with
 *              two or more, and by whom), `stale` (the newest record names an
 *              earlier head: the delta re-review stays with that reviewer),
 *              `none`, or `unjudged` (the read could not be made). Read as the
 *              queue guard reads it: only comments by the relay or an account
 *              in `GOVERNED_APPROVERS`, and the verdict lines counted, never
 *              the first match (card #33705).
 *   hand-off   the newest `Contract-review-handoff:` line, as `contractReviewHandoff`
 *              reads it: `handed` (it names the current head, and the seat it hands
 *              to: `l2-review#N` (old spelling `review#N`) or `domain:<lane>#N`), `stale`, `absent`, `unreadable`
 *              (a line still naming `triage` is unreadable: it hands to nobody).
 *   claim      the `Contract-review-claim:` lines: `live` (who holds the head,
 *              the earliest live claim), `lapsed`, `none`.
 *   hold       the `Contract-review-hold:` lines, as `contractReviewHold` reads
 *              them, per head: `live` (a readable hold names the current head:
 *              trigger (b) does not fire, and its age is printed), `stale` (the
 *              head moved past every readable hold: cleared), `absent`,
 *              `unreadable` (every hold line is unreadable: it holds nothing). An
 *              unreadable line beside a live or stale reading voids nothing and is
 *              PRINTED on the row by comment id, so the gap is never silent. A live
 *              hold at `CONTRACT_REVIEW_HOLD_LIST_HOURS` or older on a WAIT row is
 *              LISTED, for the triage round record — the age is a reading, never a
 *              lapse.
 *   lane seat  the intake of the PR's card — its `area:*` labels and its epic
 *              parent (`cardIntakeKeys`), ⛔ never a `domain:*` label — against
 *              the areas and epics the open seat posts' titles name on the PR's
 *              repo lane (`seatIntakeKeys`): `seated`, `stood-down`, `absent`,
 *              `unknown`.
 *   L2 seat the L2 seats (`l2-review#N`, or `review#N`) against the same posts: `seated`
 *              (and which), `stood-down`, `absent`, `unknown` (roster unread).
 *              ⛔ No account is read: independence is per session, never per
 *              account (`lanes/l2-review.md` 独立性 — 「不限账号,派发账号亦可坐」),
 *              so a seat on the PR's own implementing or dispatching account is
 *              as seated as any other.
 *   status     `TAKE` (owed, nobody on it, a trigger holds), `WAIT` (owed,
 *              nobody on it, no trigger yet — the lane's own, a lane's live hold
 *              included), `HELD` (a live claim on this head), `DONE` (a record on
 *              this head). Four, ⛔ no fifth for a hold: a held head is the lane's
 *              own wait, and a `HOLD` beside `HELD` is one letter from a misread.
 *   trigger    the first that holds: (a) a hand-off line naming the current
 *              head, or the waiting label — taken the same round; (b) the head
 *              has waited a full round (`TRIAGE_ROUND_MINUTES`, the
 *              `seat-lifecycle.md` round line) and no
 *              live hold names it; (c) the lane's seat has stood down or is
 *              absent from the seat roster. A live hold holds (b) alone: the
 *              lane that holds ends it with (a), and a lane gone is (c).
 *   taker      on a TAKE row, who takes it: the seat the hand-off names; else
 *              a seated L2 seat on the delta of a record it signed; else the
 *              lane seat (its next seat on duty when (c) holds), which reviews
 *              at the tier or writes the hand-off. A row owed on the
 *              declaration face alone (`TIER_DEFAULT`) never names an L2 seat,
 *              a hand-off to one included. A bar is a per-session fact this
 *              reader never sees (every other seat able to review the head
 *              barred): it reaches the L2 seat the one way this reader can read,
 *              a hand-off line naming it. ⛔ Never triage.
 *
 * ## The release bot's Version Packages PR is skipped, and named (#39863)
 *
 * A pull opened by the release bot on a `changeset-release/*` head whose every commit is the bot's, and whose head
 * the bot itself pushed, owes no review: its version bump touches published skill files only as release tooling does,
 * and the maintainer releases by hand. It is dropped from the owed list and named on the report (`release bot Version
 * Packages PR, not owed`); one commit by anyone else, or a head somebody else pushed, keeps it listed as before, the
 * row saying why. Both readings are the queue guard's own, so the two agree on a head (`releaseBotOwed`): the commits'
 * attribution (`releaseBotSkip`, through the sibling `check-owed-reviews.release-bot.mjs`, #41909) and who pushed
 * (`releaseBotPushReading`, #42544: GitHub authenticates a push, and a commit's author is whatever its email says).
 * This file reads the commit list and the head ref's newest pushes, for those candidates alone; either read failing
 * keeps the pull listed, as a gap that names the read.
 *
 * ## `--decisions` — the other review a presenting seat owes: a decision analysis at the tier
 *
 * `references/decision-analysis.md` 〈落卡分析模板〉 asks every decision analysis to open its English part with
 * `Served-tier:` and `Analysed-by:`, and the presenting seat to read that line before it presents: missing or
 * below the tier ⇒ re-run at the tier; at the tier and still current ⇒ presented as it stands, its premise
 * re-checked. `--decisions` is that reading for every open `needs-user-decision` card, one row each:
 *
 *   tier       `readDecisionAnalysisTier` (`record-recognisers.mjs`, the record's own `Served-tier:` parser) on
 *              the NEWEST text on the card that carries a line of the pair — the body, or a comment (a delta
 *              re-analysis is newer than the body it re-runs): `at-tier`, `below-tier`, `unreadable`, `missing`
 *              (no line anywhere; the row says whether the card carries an analysis at all), or `unjudged` (the
 *              thread could not be read). ⛔ The newest ANALYSIS governs, not the newest line: an analysis posted
 *              after the carrier with no line of the pair reads `missing` (it names the analysis it supersedes and
 *              the line it leaves unread), never the older line it was written to replace. Read through the queue guard's author binding, as records are: a body
 *              or comment by any other author is never the carrier, and the drops are counted on the row.
 *   carrier    the comment id that carries the line, or `body`.
 *   current    whether the analysis is still the card's question: `stale` when a ruling comment
 *              (`classifyRulingComment`, the prior-rulings reader's three measured shapes, or a comment whose first
 *              content line is `Ruling-ref:` — the maintainer ruling a seat records on the card, a grade ruling
 *              included: the safe direction) follows the carrier,
 *              when the body carries a `Ruled:` record (`ruledRecords`) at or after it, or, for a comment
 *              carrier, when the body's newest protocol stamp (`lastWriteStamp`) is at or after its minute — a
 *              body written since. ⚠️ A body edit that writes no stamp is NOT seen: the REST issue carries no
 *              body-edit time (`check-half-states.mjs` states the measurement), so `current` is the strongest
 *              reading REST allows, and the premise re-check the rule orders is what covers the rest. An
 *              unstamped `Ruled:` record counts as after (the safe direction).
 *   ruled      the row STATE that overrides the tier when the card is still under a ruling: H73's reading through
 *              the one shared reader (`rulingInBox`, `check-half-states.mjs`) — the newest ruling record, a body
 *              `Ruled:` line, a `Ruling` first-line comment or a first-line `Ruling-ref:` comment citing a comment id
 *              (trusted authors only; a `Ruling-ref:` grade citing none is not a ruling), that the body's `Prior rulings on this card:` line does not name (a card that re-entered
 *              the box with a new question names it there, and reads as before). The row prints the ruling's id,
 *              age and recorder and the lane intake that owns the exit; the summary counts these rows apart.
 *   act        `ruled — exit owed, Ruling-ref <id>` on a `ruled` row, ⛔ never a re-run: the card owes its exit
 *              (`dispatch-runbook.md` 〈出决策箱〉, the lane seat's act); `present as it stands, premise re-check`
 *              on an `at-tier` and `current` row; every other row `re-run at tier before presenting`. The verdict
 *              stays the seat's, under the rule text.
 *
 * ## Report-only — the exit is 0 on every completed or incomplete read
 *
 * ⛔ Not a gate (the skill's 「新增门禁默认否」): it reads, prints and exits 0,
 * and it writes nothing — no comment, no label, no claim. A read that fails is
 * printed as `sweep INCOMPLETE` naming the pull request and the read, ⛔ never
 * dropped and never reported as clean; the exit stays 0 because a board fact is
 * no reason to fail whoever ran the list. Usage errors exit 2. The verdict on
 * a row — start the review, or not — is the reader's, under the rule text.
 */

import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';
import { cardIntakeKeys, classifyRulingComment, CONTRACT_REVIEW_HEADING_MARKER, contractReviewVerdictLines, DECISION_INBOX_LABEL, isRulingRefComment, latestMarkedComment, readSignatureLine, ruledRecords, rulingInBox, seatNameId, seatIntakeKeys, signedSeatId, withSeatNumbers } from './check-half-states.mjs';
import { lastWriteStamp } from './post-stamped.mjs';
import { repoIdForSlug } from './check-governed-merges.mjs';
import { GOVERNED_APPROVERS, NARROWING_FACE_LINE, narrowingDeclarationsIn, recordAuthorTrusted, recordTrustedAuthors, releaseBotPushReading } from './check-governed-queue-guard.mjs';
import { FLEET_BOT_LOGIN } from './check-handover.mjs';
import { readClause2Line } from './clause2-line.mjs';
import { parseSeat } from './fleet-roster.mjs';
import { ROUND_MINUTES } from './round-open.mjs';
import { isL2ReviewLane } from './mailbox-open.mjs';
import { ghApi, readAllPages } from './gh-pages.mjs';
import {
  CONTRACT_REVIEW_HOLD_LIST_HOURS,
  CONTRACT_REVIEW_HOLD_TEMPLATE,
  REVIEWED_BY_LINE,
  contractReviewClaims,
  contractReviewHandoff,
  contractReviewHold,
  deliveredCardNumber,
  locateReviewOfRecord,
  readDecisionAnalysisTier,
  reviewFace,
} from './record-recognisers.mjs';
import { PULL_COMMITS_CAP, RELEASE_BOT_LOGIN, RELEASE_SKIP_NOTE, releaseBotCandidate, releaseBotSkip } from './check-owed-reviews.release-bot.mjs';

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;

export const DEFAULT_REPO = 'objectstack-ai/objectstack';
/** The waiting label the dispatching seat hangs at ACCEPT (`references/contract-review.md` 〈等 L2 标记〉). */
export const WAITING_LABEL = 'needs:contract-review';
/** One full round, trigger (b): `round-open.mjs`'s `ROUND_MINUTES`, the number on `seat-lifecycle.md`'s round line — one source, never a second copy. The name is kept because this file reads it (the trigger (b) docblock above, `owedReviewRow`); nothing imports it. */
export const TRIAGE_ROUND_MINUTES = ROUND_MINUTES;
/** The seat posts' label (`seat-post-protocol.md`); `parseSeat` reads each one. */
export const SEAT_LABEL = 'pm:seat';

const REPO_SHAPE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/**
 * Who may post a record this list reads: the queue guard's own author binding (card #33705) — the
 * relay's identity and `GOVERNED_APPROVERS`, assembled by the guard's `recordTrustedAuthors` and
 * asked with its `recordAuthorTrusted`, ⛔ never a second login list. A comment by anyone else is
 * not read, so it is never the record and never shadows one: on a public repository anyone can
 * post a body shaped like a record, and the guard refuses to land on it.
 */
export const RECORD_AUTHORS = recordTrustedAuthors(FLEET_BOT_LOGIN);
const labelNames = (x) => (Array.isArray(x?.labels) ? x.labels.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean) : []);

// ---------------------------------------------------------------------------
// The pure core
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { repo: DEFAULT_REPO, board: null, now: null, json: false, decisions: false, selfTest: false, help: false, errors: [] };
  const args = [...argv];
  const value = (flag) => {
    const v = args.shift();
    if (v === undefined || v.startsWith('--')) {
      opts.errors.push(`${flag} needs a value`);
      return null;
    }
    return v;
  };
  while (args.length) {
    const a = args.shift();
    if (a === '--repo' || a === '--board') {
      const v = value(a);
      if (v !== null && !REPO_SHAPE.test(v)) opts.errors.push(`${a} takes OWNER/NAME, not ${v}`);
      // ⛔ The rules face is read off the governed register's rows for THIS repository, so a pull list
      // from a repository outside the register cannot be graded — refused, never graded as another's.
      else if (v !== null && a === '--repo' && repoIdForSlug(v) === null) opts.errors.push(`--repo ${v} is outside the governed register (check-governed-merges.mjs GOVERNED_REPOS)`);
      else if (v !== null) opts[a.slice(2)] = v;
    } else if (a === '--now') {
      const v = value(a);
      if (v !== null && !Number.isFinite(Date.parse(v))) opts.errors.push(`--now takes an ISO time, not ${v}`);
      else if (v !== null) opts.now = v;
    } else if (a === '--json') opts.json = true;
    else if (a === '--decisions') opts.decisions = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else opts.errors.push(`unknown argument ${a}`);
  }
  if (opts.selfTest && argv.length !== 1) opts.errors.push('--self-test takes no other argument');
  if (opts.board === null) opts.board = opts.repo;
  return opts;
}

/**
 * Why this pull request owes a contract review — the limbs, in the order a
 * reader is told them; empty means it owes none. Pure.
 *
 * ⭐ Composed from the fleet's readers, ⛔ never a second classification: the
 * path limbs are `reviewFace`'s `hits` (the queue guard's own reading), the
 * declaration limbs are `readClause2Line` on each line of the PR body, and the face named
 * beside them is `reviewFace`'s answer for the same inputs.
 *
 * ⭐ A narrowing is found the way the queue's narrowed leg finds one (`narrowingDeclarationsIn`, imported): a
 * `Metadata-protocol: narrowed` line counts as well as a `Clause-②:` narrowing arm, and the face is then read with
 * the narrowing spelling handed in first (`NARROWING_FACE_LINE`), exactly as that leg holds the record — so a
 * narrowing declared on the protocol line alone, on a diff with no schema and no governed path, is listed at the
 * narrowing face's tier, never missed (N4 of #35610). One bound, stated: this list reads the body alone; the queue
 * leg also reads the changesets its commits touch.
 */
export function owedFace(pull, repo = DEFAULT_REPO) {
  const paths = Array.isArray(pull?.files) ? pull.files : [];
  const body = String(pull?.body ?? '');
  const narrowing = narrowingDeclarationsIn(body).length > 0;
  // `reviewFace` takes the register's repository ID; an unregistered slug reaches it as null and is refused there, loudly.
  const face = reviewFace(paths, repoIdForSlug(repo), { declaredOn: narrowing ? [NARROWING_FACE_LINE, body] : [body] });
  const limbs = [];
  if (face.hits.schema.length > 0) limbs.push('schema');
  if (face.hits.rules.length > 0) limbs.push('rules');
  // #42042: EVERY declaring line, each read alone by the one reader — a body folding two cards carries one line per
  // card, and the whole-body reader stops on the first. Taken at the strictest: an unreadable line anywhere, then a
  // `yes` anywhere; with one line or none this is the first-line reading it replaces.
  const declared = body.split(/\r?\n/).map((line) => readClause2Line(line));
  if (narrowing) limbs.push('narrowing');
  else if (declared.some((r) => r?.kind === 'malformed')) limbs.push('clause2-unreadable');
  else if (declared.some((r) => r?.kind === 'declared' && r.value === 'yes')) limbs.push('declaration');
  if (labelNames(pull).includes(WAITING_LABEL)) limbs.push('label');
  return { limbs, face: face.face, tierName: face.tierName };
}

/** The `Reviewed-by:` value of a record, decoration stripped, or null. Pure. */
export function reviewedByOf(body) {
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const m = REVIEWED_BY_LINE.exec(line);
    if (m) return m[1].replace(/[`*]/g, '').trim().split(/\s+/)[0] || null;
  }
  return null;
}

/**
 * The record's verdict as the queue guard reads it (card #33705): the word of its ONE `VERDICT:`
 * line, counted by the fleet's reader `contractReviewVerdictLines` — `unstated` with none (a
 * heading-inline or bare word alone included), `ambiguous` with two or more (a quoted earlier
 * verdict, a FAIL appended under a PASS), which the guard refuses because a record states exactly
 * one. ⛔ Never the first match. A display, never a judgment. Pure.
 */
export function verdictOf(body) {
  const words = contractReviewVerdictLines(body);
  if (words.length === 0) return 'unstated';
  return words.length === 1 ? words[0] : 'ambiguous';
}

/**
 * The record on this head, or the newest one on another head, or none. Pure
 * over the threads. `locateReviewOfRecord` decides "on this head" — the queue
 * guard's own reading; it is handed no git reader, so a `Regen-provenance:`
 * carry is `unjudged` here rather than guessed. As the guard does, a comment
 * whose author `trusted` does not hold is dropped from both threads BEFORE the
 * locator reads them (card #33705); `ignored` counts the drops.
 */
export function recordReading(pull, trusted = RECORD_AUTHORS) {
  let ignored = 0;
  const kept = (rows) => {
    if (!Array.isArray(rows)) return rows;
    const out = rows.filter((row) => recordAuthorTrusted(row, trusted));
    ignored += rows.length - out.length;
    return out;
  };
  const pair = {
    pr: pull.number,
    card: pull.card ?? null,
    headSha: pull.head?.sha ?? null,
    prComments: kept(pull.comments),
    cardComments: pull.card === null || pull.card === undefined ? [] : kept(pull.cardComments),
  };
  const located = locateReviewOfRecord(pair);
  if (located.state === 'unreadable') return { state: 'unjudged', gaps: located.gaps, ignored };
  const rows = [...(Array.isArray(pair.prComments) ? pair.prComments : []), ...(Array.isArray(pair.cardComments) ? pair.cardComments : [])];
  if (located.state === 'found' || located.state === 'unsigned') {
    const row = rows.find((r) => (r?.id ?? null) === located.id) ?? null;
    return { state: 'current', id: located.id, where: located.where, by: reviewedByOf(row?.body), seat: signerSeatOf(row?.body), verdict: verdictOf(row?.body), signed: located.state === 'found', ignored };
  }
  const newest = latestMarkedComment(rows, CONTRACT_REVIEW_HEADING_MARKER);
  if (!newest) return { state: 'none', ignored };
  const row = rows[newest.index];
  return { state: 'stale', id: row?.id ?? null, by: reviewedByOf(row?.body), seat: signerSeatOf(row?.body), verdict: verdictOf(row?.body), ignored };
}

/**
 * The seat that signed a record — its first line's seat signature (`readSignatureLine`), as `lane#N` (or
 * `lane@account` for a seat named by its account), the spelling `reviewSeatsOf` names a seat with — or null when
 * it carries none. A retired number its signer's row carries reads as the account seat it became (`signedSeatId`),
 * the name `reviewSeatsOf` gives that seat's renamed post.
 */
export function signerSeatOf(body) {
  const sig = readSignatureLine(body);
  return sig === null ? null : signedSeatId(sig);
}

/** The limbs owe on the declaration face ALONE (`Clause-②: yes`, no schema and no governed path): `TIER_DEFAULT`. Pure. */
export function declarationFaceOnly(limbs) {
  const list = Array.isArray(limbs) ? limbs : [];
  return list.includes('declaration') && !list.some((l) => l === 'schema' || l === 'rules' || l === 'narrowing');
}

/**
 * The PR's lane seat: the card's intake keys (`cardIntakeKeys` — its `area:*`
 * labels and its epic parent) against the intake each open seat post's title
 * names (`intake`, `seatIntakeKeys` over the PR's repo lane). Lanes are seats
 * plus epics, so a seat takes a card by area or epic, ⛔ never by a `domain:*`
 * label. Pure. `seats` null means the roster could not be read; a card with no
 * intake has no lane seat to name (`unknown`).
 */
export function laneSeatOf(cardKeys, seats) {
  const keys = (Array.isArray(cardKeys) ? cardKeys : []).filter((k) => typeof k === 'string' && /^(?:area:[a-z0-9][a-z0-9-]*|epic:#[1-9][0-9]*)$/.test(k));
  if (keys.length === 0) return { lane: null, seat: 'unknown' };
  const lane = keys.join(' / ');
  if (!Array.isArray(seats)) return { lane, seat: 'unknown' };
  const rows = seats.filter((s) => Array.isArray(s?.intake) && s.intake.some((k) => keys.includes(k)));
  if (rows.some((s) => s.status === 'seated')) return { lane, seat: 'seated' };
  return { lane, seat: rows.length > 0 ? 'stood-down' : 'absent' };
}

/**
 * The L2 seats (`lanes/l2-review.md`: lane `l2-review`, seats `l2-review#N`; the old spelling `review` / `review#N` reads
 * the same — `isL2ReviewLane`, the opener's two words) on the open seat posts. Each is named by the word its own post spells. Pure.
 * `seats` null means the roster could not be read. `seated` names every seated one, canonically.
 */
export function reviewSeatsOf(seats) {
  if (!Array.isArray(seats)) return { state: 'unknown', seated: [] };
  const rows = seats.filter((s) => isL2ReviewLane(s?.lane));
  // A seat named by its account (`seat` is `@account`, fleet-roster's `parseSeat`) keeps that name: ⛔ never seat 1.
  // Named as readers compare it (`seatNameId`): `review@X` and `l2-review@X` are one seat, and a numbered post the table carries is its account's.
  const name = (s) => seatNameId(String(s.lane).trim().toLowerCase(), typeof s.seat === 'string' && s.seat.startsWith('@') ? s.seat : Number(s.seat) > 0 ? Number(s.seat) : 1);
  // `lanes/l2-review.md` 独立性: the pair is two SESSIONS, ⛔ never two accounts (ruling A on #33258) —
  // a seat's account is not read, so one on the PR's own implementing or dispatching account is seated like any other.
  const seated = rows.filter((s) => s.status === 'seated').map(name).sort();
  if (seated.length > 0) return { state: 'seated', seated };
  return { state: rows.length > 0 ? 'stood-down' : 'absent', seated: [] };
}

/**
 * Is this the release bot's Version Packages PR, by both of the queue guard's readings? null when it is no candidate;
 * else `{ skip, reason }`, in the order and the words the guard's narrowed leg uses: the commits' attribution first,
 * then who pushed the head, asked only of a pull the first would skip. `pull.headPushes` is the head ref's activity,
 * newest first, or null when it was not read. Pure.
 */
export function releaseBotOwed(pull) {
  const skip = releaseBotSkip(pull);
  if (skip?.skip !== true) return skip;
  const pushed = releaseBotPushReading({ headRef: pull.head.ref, sha: pull.head.sha, commits: pull.headCommits, pushes: pull.headPushes });
  return pushed.skip === true ? { skip: true, reason: `${skip.reason}, ${pushed.reason}` } : pushed;
}

/**
 * One row for one pull request, or null when its face owes no review. Pure.
 *
 * @param {object} pull  a REST pull row plus `files` (paths), `comments`, `card`, `cardComments`,
 *                       `cardLabels`, `cardParent` (the card's `parent_issue_url`), `headCommittedAt` (ISO) and `gaps` (reads that failed)
 * @param {{ now: number, seats: object[]|null, repo?: string }} context
 */
export function owedReviewRow(pull, { now, seats, repo = DEFAULT_REPO }) {
  const owed = owedFace(pull, repo);
  if (owed.limbs.length === 0) return null;
  // The release bot's Version Packages PR (#39863): skipped is no row; a candidate kept listed says why.
  const release = releaseBotOwed(pull);
  if (release?.skip === true) return null;
  const head = String(pull?.head?.sha ?? '');
  const committed = Date.parse(pull?.headCommittedAt ?? '');
  // The later of the head's commit and the PR's opening: a head cannot have waited longer than its PR has existed.
  const opened = Date.parse(pull?.created_at ?? '');
  const since = Number.isFinite(committed) ? Math.max(committed, Number.isFinite(opened) ? opened : committed) : Number.NaN;
  const waited = Number.isFinite(since) ? Math.max(0, Math.floor((now - since) / 60000)) : null;
  const record = recordReading(pull);
  const handoff = contractReviewHandoff(pull.comments, head);
  const claim = contractReviewClaims(pull.comments, head, { now });
  const hold = contractReviewHold(pull.comments, head, { now });
  const lane = laneSeatOf(cardIntakeKeys({ labels: pull.cardLabels ?? [], parent_issue_url: pull.cardParent ?? null }, repo), seats);
  const review = reviewSeatsOf(seats);
  const triggers = [];
  if (handoff.state === 'handed') triggers.push('(a) hand-off');
  if (owed.limbs.includes('label')) triggers.push('(a) label');
  // (b) alone yields to a live hold: the lane said "not this head yet", and only (a) or (c) overrides that.
  const roundWaited = waited !== null && waited >= TRIAGE_ROUND_MINUTES ? `(b) waited ${waited} min` : null;
  if (roundWaited !== null && hold.state !== 'live') triggers.push(roundWaited);
  if (lane.seat === 'stood-down' || lane.seat === 'absent') triggers.push(`(c) lane seat ${lane.seat}`);
  let status;
  if (record.state === 'current') status = 'DONE';
  else if (claim.state === 'live') status = 'HELD';
  else status = triggers.length > 0 ? 'TAKE' : 'WAIT';
  // Listed for the round record: a live hold the age reading calls overdue — or cannot time — on a row it keeps waiting.
  const listed = status === 'WAIT' && hold.state === 'live' && hold.overdue !== false;
  return {
    pr: pull.number,
    draft: pull.draft === true,
    face: owed.limbs,
    tierName: owed.tierName,
    head,
    waited,
    record,
    handoff: { state: handoff.state, to: handoff.state === 'handed' ? handoff.to : null, id: handoff.id ?? null },
    claim: { state: claim.state, holder: claim.holder ?? null, tie: claim.tie ?? false, unreadable: claim.unreadable ?? [] },
    hold: {
      state: hold.state,
      id: hold.id ?? null,
      session: hold.session ?? null,
      reason: hold.reason ?? null,
      until: hold.until ?? null,
      at: hold.at ?? null,
      ageMinutes: hold.ageMinutes ?? null,
      overdue: hold.overdue ?? null,
      holds: hold.state === 'live' ? roundWaited : null,
      listed,
      gaps: hold.gaps ?? [],
      unreadable: hold.unreadable ?? [],
    },
    lane: lane.lane,
    laneSeat: lane.seat,
    reviewSeat: review.state,
    reviewSeats: review.seated,
    status,
    trigger: status === 'TAKE' || status === 'WAIT' ? (triggers[0] ?? 'none yet') : null,
    taker: takerOf(status, handoff, lane, review, { limbs: owed.limbs, record }),
    release: release === null ? null : release.reason,
    gaps: Array.isArray(pull.gaps) ? pull.gaps : [],
  };
}

/**
 * Who takes a TAKE row (null on every other status). Pure. The rule text (`contract-review.md`
 * 〈L2 归属与资格〉, `lanes/l2-review.md` 路由): the L2 seat is the FALLBACK, never the default taker.
 * It is named where a hand-off line on this head names it, and where the row is the delta of a
 * record it signed while it is seated (`lanes/l2-review.md`: the delta stays with the original L2
 * reviewer). Every other TAKE row — the waiting label, (b) a full round, (c) the lane seat gone —
 * is the lane's, which reviews at the tier itself or writes the hand-off. A row owed on the
 * declaration face alone (`TIER_DEFAULT`, SKILL.md
 * 〈审核两级〉) never names an L2 seat, a hand-off to one included. ⛔ Never triage.
 */
export function takerOf(status, handoff, lane, review = { state: 'unknown', seated: [] }, { limbs = [], record = null } = {}) {
  if (status !== 'TAKE') return null;
  const seat = lane?.lane ? `the ${lane.lane} seat` : 'the lane seat';
  const laneGone = lane?.seat === 'stood-down' || lane?.seat === 'absent';
  const laneTaker = laneGone ? `${seat} next on duty` : seat;
  const isL2 = (name) => typeof name === 'string' && isL2ReviewLane(name.split(/[#@]/)[0]);
  const handedTo = handoff?.state === 'handed' && typeof handoff.to === 'string' ? handoff.to : null;
  if (declarationFaceOnly(limbs)) {
    if (handedTo !== null && !isL2(handedTo)) return handedTo;
    return `${laneTaker} (${TIER_DEFAULT_FACE_NOTE})`;
  }
  if (handedTo !== null) return handedTo;
  const signer = record?.state === 'stale' ? record.seat : null;
  // An unread card thread leaves the record itself `unjudged`, so no earlier-head signer is read and it never gets here.
  if (isL2(signer) && review?.state === 'seated' && review.seated.includes(signer)) return `${signer} (the delta of its own record ${record.id})`;
  return `${laneTaker} (${LANE_OWN_NOTE})`;
}

/** What the lane seat does with a row it takes — the rule's 「车道达档自审或交接」. */
export const LANE_OWN_NOTE = 'at the tier, or the hand-off line';
/** Why a declaration-face row names no L2 seat — SKILL.md 〈审核两级〉. */
export const TIER_DEFAULT_FACE_NOTE = 'TIER_DEFAULT face: the lane\'s own record, never an L2 seat\'s';

const STATUS_ORDER = Object.freeze(['TAKE', 'WAIT', 'HELD', 'DONE']);

/** The pulls whose face owes a review but which are the release bot's Version Packages PR (#39863): `[{ pr, reason }]`, by number. Pure. */
export function releaseBotSkips(snapshot) {
  const repo = snapshot?.repo ?? DEFAULT_REPO;
  return (snapshot?.pulls ?? [])
    .filter((pull) => owedFace(pull, repo).limbs.length > 0)
    .map((pull) => ({ pr: pull.number, skip: releaseBotOwed(pull) }))
    .filter((s) => s.skip?.skip === true)
    .map((s) => ({ pr: s.pr, reason: s.skip.reason }))
    .sort((a, b) => a.pr - b.pr);
}

/** Every owing row, TAKE first, then by PR number. Pure. */
export function owedReviewRows(snapshot, { now }) {
  const rows = (snapshot?.pulls ?? [])
    .map((pull) => owedReviewRow(pull, { now, seats: snapshot?.seats ?? null, repo: snapshot?.repo ?? DEFAULT_REPO }))
    .filter((row) => row !== null);
  return rows.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.pr - b.pr);
}

const short = (sha) => String(sha ?? '').slice(0, 12);

/** One printed line for one row. Pure. */
export function renderRow(row) {
  const record = row.record.state === 'current' || row.record.state === 'stale'
    ? `${row.record.state} ${row.record.verdict} by ${row.record.by ?? 'nobody named'} (${row.record.id})`
    : row.record.state;
  // The comments the author binding dropped are printed, never silent (card #33705).
  const untrusted = row.record.ignored > 0 ? ` (${row.record.ignored} by an untrusted author not read)` : '';
  const holder = row.claim.holder;
  const claim = holder === null
    ? row.claim.state
    : `live ${holder.session} (${holder.side}${row.claim.tie ? ', a triage claim yields' : ''}, ${holder.id}, ${holder.time})`;
  const parts = [
    `${row.status}  #${row.pr} ${row.draft ? 'draft' : 'ready'}`,
    `face ${row.face.join('+')}`,
    `head ${short(row.head)} (${row.waited === null ? '? min' : `${row.waited} min`})`,
    `record ${record}${untrusted}`,
    `hand-off ${row.handoff.state}${row.handoff.to ? ` ${row.handoff.to}` : ''}${row.handoff.id === null ? '' : ` (${row.handoff.id})`}`,
    `claim ${claim}`,
    `hold ${holdText(row.hold)}`,
    `lane ${row.lane ?? '?'} ${row.laneSeat}`,
    `L2 seat ${row.reviewSeat}${row.reviewSeats.length > 0 ? ` ${row.reviewSeats.join(',')}` : ''}`,
  ];
  const tail = row.trigger === null ? '' : ` → ${row.trigger}${row.taker ? ` · take: ${row.taker}` : ''}`;
  const listed = row.hold.listed ? `  ⏳ HOLD ${holdAge(row.hold)} — list it in the triage round record` : '';
  const gaps = row.gaps.length > 0 ? `  ⚠️ UNREAD: ${row.gaps.join('; ')}` : '';
  const release = row.release ? `  ⚠️ ${row.release}` : '';
  return `${parts.join(' · ')}${tail}${listed}${release}${gaps}`;
}

/** The hold's age as printed: hours, or that it could not be timed. Pure. */
function holdAge(hold) {
  return hold.ageMinutes === null ? 'age unknown' : `${Math.floor(hold.ageMinutes / 60)} h old`;
}

/**
 * The hold part of a row: who holds, since when, until what, and the (b) it holds — and, beside a live
 * or stale reading, every hold line that could not be read, by comment id: it voided nothing, and
 * it is printed so the gap is seen. Pure.
 */
function holdText(hold) {
  const unread = hold.unreadable ?? [];
  const gap = hold.state !== 'unreadable' && unread.length > 0
    ? ` ⚠️ ${unread.length} unreadable hold line(s) (${unread.map((u) => u.id ?? '?').join(', ')})`
    : '';
  if (hold.state === 'live') {
    const holds = hold.holds === null ? '' : `, holds ${hold.holds}`;
    return `live ${hold.session} (${hold.id}, ${holdAge(hold)}${holds}) until ${hold.until}${gap}`;
  }
  if (hold.state === 'stale' || hold.state === 'unreadable') return `${hold.state}${hold.id === null ? '' : ` (${hold.id})`}${gap}`;
  return hold.state;
}

/** The printed report. Pure. */
export function renderReport(rows, { repo, now, read, gaps, skipped = [] }) {
  const count = (s) => rows.filter((r) => r.status === s).length;
  const lines = [
    `check-owed-reviews — ${repo}, ${new Date(now).toISOString().replace(/:\d\d\.\d{3}Z$/, 'Z')}: ${read.pulls} open PR(s) read (${read.drafts} draft); `
      + `${rows.length} owe a contract review — ${count('TAKE')} to take, ${count('WAIT')} waiting on the lane, ${count('HELD')} claimed, ${count('DONE')} reviewed on this head.`,
    '',
    ...rows.map(renderRow),
  ];
  if (skipped.length > 0) {
    lines.push('', `Skipped ${skipped.length} — ${RELEASE_SKIP_NOTE}:`, ...skipped.map((s) => `  - #${s.pr}: ${s.reason}`));
  }
  const listed = rows.filter((r) => r.hold.listed);
  if (listed.length > 0) {
    lines.push(
      '',
      `⏳ ${listed.length} hold(s) ${CONTRACT_REVIEW_HOLD_LIST_HOURS} h or older keep a PR waiting — list each in the triage round record:`,
      ...listed.map((r) => `  - #${r.pr} held by ${r.hold.session} since ${r.hold.at ?? '?'} (${holdAge(r.hold)}) until ${r.hold.until}`),
    );
  }
  if (gaps.length > 0) {
    lines.push('', `⚠️ sweep INCOMPLETE — ${gaps.length} read(s) failed; the rows above are not the whole answer:`, ...gaps.map((g) => `  - ${g}`));
  }
  lines.push('', 'Report-only: exit 0, nothing written. The rule is `references/contract-review.md` 〈L2 归属与资格〉.');
  return lines;
}

// ---------------------------------------------------------------------------
// `--decisions` — the decision box, one row per card: the analysis's tier, its carrier, whether it is current
// ---------------------------------------------------------------------------

/** The tier states, re-run owed first; `unjudged` last of the owed (the thread was not read, nothing is claimed). */
export const DECISION_TIER_ORDER = Object.freeze(['missing', 'unreadable', 'below-tier', 'unjudged', 'at-tier']);
/** What the rule text has the presenting seat do with a row (`references/decision-analysis.md` 〈落卡分析模板〉). */
export const DECISION_ACT_PRESENT = 'present as it stands, premise re-check';
export const DECISION_ACT_RERUN = 're-run at tier before presenting';

const createdMs = (row) => {
  const at = Date.parse(String(row?.created_at ?? ''));
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY; // unreadable ⇒ newest, never silently old
};
const byThreadOrder = (a, b) => createdMs(a) - createdMs(b) || Number(a?.id) - Number(b?.id);
const minuteFloor = (ms) => Math.floor(ms / 60000) * 60000;

// `isRulingRefComment` — a first-line `Ruling-ref:` record — is the shared reader's (`check-half-states.mjs`, beside
// `classifyRulingComment` and `rulingInBox`), re-exported under the name this reader always gave it.
export { isRulingRefComment };

/** The act on a `ruled` row: the exit out of the box, by the ruling's id — ⛔ never a re-run. */
export const DECISION_ACT_RULED_PREFIX = 'ruled — exit owed, Ruling-ref';
export const decisionActRuled = (id) => `${DECISION_ACT_RULED_PREFIX} ${id ?? '?'}`;

/**
 * The ruling a box card is under (`rulingInBox`, the reading H73 takes) with what the `ruled` row prints beside it:
 * where it was recorded, by whom (the recording comment's seat signature, else its login; a body record names the
 * comment it points at when that comment is on the trusted thread), and the lane intake that owns the exit
 * (`cardIntakeKeys`: `area:*` and the epic parent, ⛔ never a `domain:*`). Null when the card is not ruled. Pure.
 */
export function decisionRuling(card, comments, repo) {
  const ruling = rulingInBox(card?.body ?? '', comments);
  if (ruling === null) return null;
  const row = ruling.row ?? comments.find((c) => String(c?.id) === ruling.id) ?? null;
  const signed = row === null ? null : readSignatureLine(String(row.body ?? ''));
  const recorder = signed !== null ? signedSeatId(signed) : row?.user?.login ?? null;
  const intake = cardIntakeKeys(card, repo);
  return { id: ruling.id, at: ruling.at, source: ruling.source, shape: ruling.shape, recorder, intake };
}

/**
 * Whether the analysis on `carrier` is still the card's question — the reasons it is not, empty when it is. Pure.
 * The bound (an unstamped body edit is unseen) is the header's.
 */
export function decisionCurrency(card, comments, carrier) {
  const reasons = [];
  const at = carrier.where === 'body' ? Number.NEGATIVE_INFINITY : createdMs(carrier.row);
  const after = carrier.where === 'body' ? comments : comments.filter((c) => byThreadOrder(c, carrier.row) > 0);
  const ruling = after.find((c) => classifyRulingComment(c?.body) !== null || isRulingRefComment(c?.body));
  if (ruling) reasons.push(`ruling comment ${ruling.id ?? '?'} after it${isRulingRefComment(ruling.body) ? ' (`Ruling-ref:`)' : ''}`);
  const ruled = ruledRecords(card?.body ?? '').find((r) => r.at === null || r.at >= minuteFloor(at));
  if (ruled) reasons.push(`body \`Ruled: ${ruled.id}\`${ruled.at === null ? ' (unstamped)' : ''} at or after it`);
  if (carrier.where === 'comment') {
    const stamp = lastWriteStamp(card?.body ?? '');
    if (stamp.from !== null && stamp.from >= minuteFloor(at)) reasons.push(`body stamp \`${stamp.stamp}\` at or after it`);
  }
  return { state: reasons.length === 0 ? 'current' : 'stale', reasons };
}

/**
 * One row for one decision card. Pure. `comments` null means the thread could not be read: `unjudged`, ⛔ never
 * `missing`. Body and comments are read only from `trusted` authors, as records are.
 */
export function decisionAnalysisRow(card, comments, trusted = RECORD_AUTHORS, repo = DEFAULT_REPO) {
  const base = { card: card?.number ?? null, title: String(card?.title ?? '') };
  if (!Array.isArray(comments)) return { ...base, state: 'unjudged', analysis: null, carrier: null, uncarried: null, analysedBy: null, current: null, ruled: null, act: DECISION_ACT_RERUN, ignored: 0, bodyRead: false };
  const kept = comments.filter((c) => recordAuthorTrusted(c, trusted)).sort(byThreadOrder);
  const bodyRead = recordAuthorTrusted(card, trusted);
  const texts = [
    ...(bodyRead ? [{ where: 'body', id: null, row: card, reading: readDecisionAnalysisTier(card.body) }] : []),
    ...kept.map((c) => ({ where: 'comment', id: c.id ?? null, row: c, reading: readDecisionAnalysisTier(c.body) })),
  ];
  // The newest ANALYSIS governs: one with no line of the pair supersedes an older carrier and reads `missing`.
  const newest = [...texts].reverse().find((x) => x.reading.analysis) ?? null;
  const older = [...texts].reverse().find((x) => x.reading.carriesLine) ?? null;
  const carrier = newest?.reading.carriesLine ? newest : null; // a line rides only on an analysis, so no analysis ⇒ no line
  const uncarried = carrier === null && newest !== null && older !== null ? { where: newest.where, id: newest.id, supersedes: older.where === 'body' ? 'body' : older.id } : null;
  const state = carrier === null ? 'missing' : carrier.reading.state;
  const current = carrier === null ? null : decisionCurrency(card, kept, carrier);
  // A ruling the card is still under (H73's reading, one reader) owes the EXIT, whatever the analysis reads.
  const ruled = decisionRuling(bodyRead ? card : { ...card, body: '' }, kept, repo);
  const by = carrier?.reading.analysedBy;
  return {
    ...base,
    state: ruled === null ? state : 'ruled',
    tier: state,
    analysis: texts.some((x) => x.reading.analysis),
    carrier: carrier === null ? null : { where: carrier.where, id: carrier.id, at: carrier.row?.created_at ?? null },
    uncarried,
    analysedBy: by === undefined ? null : by.state === 'read' ? by.value : by.state,
    current,
    ruled,
    act: ruled !== null ? decisionActRuled(ruled.id) : state === 'at-tier' && current?.state === 'current' ? DECISION_ACT_PRESENT : DECISION_ACT_RERUN,
    ignored: comments.length - kept.length,
    bodyRead,
  };
}

/** Every decision row — `ruled` (an exit owed) first, then re-run owed, then at tier but stale, then present-as-it-stands; by card number. Pure. */
export function decisionRows(snapshot) {
  const rows = (snapshot?.cards ?? []).map((c) => decisionAnalysisRow(c, c.comments, RECORD_AUTHORS, snapshot?.repo ?? DEFAULT_REPO));
  const rank = (r) => (r.state === 'ruled' ? -2 : DECISION_TIER_ORDER.indexOf(r.state) * 2 + (r.act === DECISION_ACT_PRESENT ? 1 : 0));
  return rows.sort((a, b) => rank(a) - rank(b) || a.card - b.card);
}

/** The `ruled` half of a row: where the ruling was recorded, its age, its recorder, and the seat that owns the exit. Pure. */
export function renderDecisionRuling(ruled, now) {
  const where = ruled.source === 'body' ? `body \`Ruled: ${ruled.id}\`` : `ruling comment ${ruled.id}${ruled.shape === 'ruling-ref' ? ' (first-line `Ruling-ref:`)' : ''}`;
  const age = ruled.at === null || !Number.isFinite(now) ? 'age unreadable (never read as fresh)' : `~${Math.max(0, Math.round((now - ruled.at) / 3_600_000))}h old`;
  const recorder = ruled.recorder === null ? 'recorder not on the thread read' : `recorded by ${ruled.recorder}`;
  const areas = ruled.intake.filter((k) => k.startsWith('area:')).map((k) => `\`${k}\``);
  const epic = ruled.intake.find((k) => k.startsWith('epic:'));
  const named = [...areas, ...(epic ? [`the epic ${epic.slice('epic:'.length)}`] : [])].join(' / ');
  const exit = named === '' ? 'exit owed by NO lane seat yet — no `area:*` and no epic parent, triage routes it first' : `exit owed by the lane seat whose post names ${named}`;
  return `${where}, ${age}, ${recorder} · ${exit}`;
}

/** One printed line for one decision row. Pure. `now` dates a `ruled` row's ruling. */
export function renderDecisionRow(row, now = Number.NaN) {
  const where = row.carrier === null ? null : row.carrier.where === 'body' ? 'line in the body' : `line on comment ${row.carrier.id}`;
  const parts = [`#${row.card}  ${row.state}`];
  if (row.state === 'ruled') parts.push(renderDecisionRuling(row.ruled, now));
  else if (row.state === 'unjudged') parts.push('thread not read');
  else if (row.uncarried) parts.push(`newer analysis ${row.uncarried.where === 'body' ? 'in the body' : `on comment ${row.uncarried.id}`} carries no Served-tier / Analysed-by line (supersedes the line ${row.uncarried.supersedes === 'body' ? 'in the body' : `on comment ${row.uncarried.supersedes}`})`);
  else if (row.carrier === null) parts.push(row.analysis ? 'analysis carries no Served-tier / Analysed-by line' : 'no analysis found on the card');
  else parts.push(`${where} (Analysed-by ${row.analysedBy})`, row.current.state === 'current' ? 'current' : `stale: ${row.current.reasons.join('; ')}`);
  const dropped = row.ignored > 0 || (row.bodyRead === false && row.state !== 'unjudged') ? ` (${row.bodyRead ? '' : 'body by an untrusted author not read; '}${row.ignored} comment(s) by an untrusted author not read)` : '';
  return `${parts.join(' · ')} → ${row.act}${dropped} · ${row.title}`;
}

/** The printed decision report. Pure. */
export function renderDecisionReport(rows, { repo, now, gaps }) {
  const n = (pred) => rows.filter(pred).length;
  const present = n((r) => r.act === DECISION_ACT_PRESENT);
  const ruled = n((r) => r.state === 'ruled');
  const lines = [
    `check-owed-reviews --decisions — ${repo}, ${new Date(now).toISOString().replace(/:\d\d\.\d{3}Z$/, 'Z')}: ${rows.length} open \`${DECISION_INBOX_LABEL}\` card(s), this repository only (another repository's box: --repo OWNER/NAME); `
      + `${ruled} ruled (exit owed, never re-run), `
      + `${present} at tier and current (${DECISION_ACT_PRESENT}), ${rows.length - present - ruled} to re-run at tier — `
      + `${n((r) => r.state === 'at-tier') - present} at tier but stale, ${n((r) => r.state === 'below-tier')} below tier, ${n((r) => r.state === 'missing')} missing, ${n((r) => r.state === 'unreadable')} unreadable, ${n((r) => r.state === 'unjudged')} unjudged.`,
    '',
    ...rows.map((r) => renderDecisionRow(r, now)),
  ];
  if (gaps.length > 0) lines.push('', `⚠️ sweep INCOMPLETE — ${gaps.length} read(s) failed; the rows above are not the whole answer:`, ...gaps.map((g) => `  - ${g}`));
  lines.push(
    '',
    '`ruled` is H73\'s reading (`rulingInBox`, one reader): the newest ruling record — a body `Ruled:` line, a `Ruling` first line or a first-line `Ruling-ref:` comment citing a comment id (a grade citing none is not one) — that the body\'s `Prior rulings on this card:` line does not name; the exit is the lane seat\'s, with that Ruling-ref.',
    '`current` reads ruling comments (a first-line `Ruling-ref:` too), `Ruled:` records and the body\'s newest stamp; a body edit that writes no stamp is not seen (REST carries no body-edit time) — the premise re-check covers it.',
    'Report-only: exit 0, nothing written. The rule is `references/decision-analysis.md` 〈落卡分析模板〉.',
  );
  return lines;
}

// ---------------------------------------------------------------------------
// The live read — every read through one injected `get`, so the self-test drives it offline
// ---------------------------------------------------------------------------

/**
 * Read the board into the snapshot the pure core takes. ⛔ A failed read is
 * recorded as a GAP on its pull request (or on the sweep) and the read goes
 * on — never a partial list returned as whole, and never a throw that loses
 * the rows already read.
 */
export function readSnapshot({ repo, board, get = ghApi }) {
  const gaps = [];
  const list = (path) => readAllPages(path, { get });
  const pullsRead = list(`/repos/${repo}/pulls?state=open`);
  if (!pullsRead.ok) return { repo, pulls: [], seats: null, gaps: [`the open pull list (${pullsRead.error})`] };
  const seatsRead = list(`/repos/${board}/issues?state=open&labels=${encodeURIComponent(SEAT_LABEL)}`);
  // Each row carries the intake its title names on THIS repo's lane — what the lane seat is read against.
  const seats = seatsRead.ok ? seatsRead.value.map((post) => { const seat = parseSeat(post, board); return seat === null ? null : { ...seat, intake: seatIntakeKeys(post, repo) }; }).filter((s) => s !== null) : null;
  if (!seatsRead.ok) gaps.push(`the seat posts on ${board} (${seatsRead.error}) — trigger (c) and the L2 seats are not judged`);
  const pulls = [];
  for (const raw of pullsRead.value) {
    const pull = { ...raw, files: [], comments: [], card: null, cardComments: [], cardLabels: [], cardParent: null, headCommittedAt: null, headCommits: null, headPushes: null, gaps: [] };
    const files = list(`/repos/${repo}/pulls/${raw.number}/files`);
    if (files.ok) pull.files = files.value.flatMap((f) => [f.filename, f.previous_filename].filter((p) => typeof p === 'string'));
    else pull.gaps.push(`files (${files.error})`);
    pulls.push(pull);
    // Threads, card and commit only where a review is owed: the face is read first, from the paths, body and labels.
    if (files.ok && owedFace(pull, repo).limbs.length === 0) continue;
    // The release bot's Version Packages PR (#39863): its commit list, then who pushed the head, read for that candidate
    // alone; skipped, it owes no more reads. The newest push decides (`releaseBotPushReading`), so one short page is read.
    if (releaseBotCandidate(raw)) {
      const commits = list(`/repos/${repo}/pulls/${raw.number}/commits`);
      if (commits.ok) pull.headCommits = commits.value;
      else pull.gaps.push(`commits (${commits.error}) — the release-bot skip is not judged, so it stays listed`);
      if (releaseBotSkip(pull)?.skip === true) {
        const path = `/repos/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${raw.head.ref}`)}&direction=desc&per_page=10`;
        const pushes = get(path);
        // An answer that is no list is a failed read, as `readAllPages` has it for the commits above.
        const error = !pushes.ok ? pushes.error : Array.isArray(pushes.value) ? null : `GET ${path} answered ${pushes.value === null ? 'null' : typeof pushes.value}, not a list page`;
        if (error === null) pull.headPushes = pushes.value;
        else pull.gaps.push(`pushes (${error}) — who pushed the head is not known, so the release-bot skip is not judged and it stays listed`);
      }
      if (releaseBotOwed(pull)?.skip === true) continue;
    }
    const comments = list(`/repos/${repo}/issues/${raw.number}/comments`);
    if (comments.ok) pull.comments = comments.value;
    else {
      pull.comments = null;
      pull.gaps.push(`comments (${comments.error})`);
    }
    const delivered = deliveredCardNumber(raw);
    if (delivered.card !== null) {
      pull.card = delivered.card;
      const card = get(`/repos/${repo}/issues/${delivered.card}`);
      if (card.ok) {
        pull.cardLabels = labelNames(card.value);
        pull.cardParent = card.value?.parent_issue_url ?? null;
      }
      else pull.gaps.push(`card #${delivered.card} (${card.error})`);
      const cardComments = list(`/repos/${repo}/issues/${delivered.card}/comments`);
      if (cardComments.ok) pull.cardComments = cardComments.value;
      else {
        pull.cardComments = null;
        pull.gaps.push(`card #${delivered.card} comments (${cardComments.error})`);
      }
    }
    const commit = get(`/repos/${repo}/commits/${raw.head?.sha}`);
    if (commit.ok) pull.headCommittedAt = commit.value?.commit?.committer?.date ?? null;
    else pull.gaps.push(`head commit (${commit.error})`);
  }
  for (const pull of pulls) for (const g of pull.gaps) gaps.push(`#${pull.number}: ${g}`);
  return { repo, pulls, seats, gaps };
}

/**
 * Read the decision box into the snapshot `decisionRows` takes: every open `needs-user-decision` issue and its
 * thread. ⛔ A failed thread read is a GAP and its card reads `unjudged`; a failed listing is the whole sweep's gap.
 */
export function readDecisionSnapshot({ repo, get = ghApi }) {
  const listed = readAllPages(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(DECISION_INBOX_LABEL)}`, { get });
  if (!listed.ok) return { repo, cards: [], gaps: [`the open \`${DECISION_INBOX_LABEL}\` list (${listed.error})`] };
  const gaps = [];
  const cards = listed.value.filter((issue) => !issue.pull_request).map((issue) => {
    const thread = readAllPages(`/repos/${repo}/issues/${issue.number}/comments`, { get });
    if (!thread.ok) gaps.push(`#${issue.number}: comments (${thread.error})`);
    return { ...issue, comments: thread.ok ? thread.value : null };
  });
  return { repo, cards, gaps };
}

const USAGE = [
  'usage: node scripts/pm/check-owed-reviews.mjs [--repo OWNER/NAME] [--board OWNER/NAME] [--now ISO] [--json]',
  '       node scripts/pm/check-owed-reviews.mjs --decisions [--repo OWNER/NAME] [--now ISO] [--json]',
  '       node scripts/pm/check-owed-reviews.mjs --self-test | --help',
  '',
  '  Lists the open pull requests, drafts included, whose face owes a contract review, with the record,',
  '  hand-off and claim on the current head, the trigger, and who takes it: the seat the hand-off',
  '  names; else the L2 seat (`l2-review@ACCOUNT`; a retired `l2-review#N` reads as its account\'s) on the',
  '  delta of its own record; else the lane seat, at the tier or by a hand-off line — the L2 seat is the',
  '  fallback, never the default; never triage.',
  `  --repo   the repository whose pulls are read (default ${DEFAULT_REPO}); --board, where the seat posts live`,
  '  --now    the clock (default: now); --json prints the rows as JSON',
  '  --decisions  instead: each open needs-user-decision card\'s analysis tier (at-tier / below-tier / unreadable /',
  '           missing), the comment that carries the line, and whether it is still current — at tier and current is',
  '           presented as it stands with a premise re-check, every other row is re-run at the tier first; a card',
  '           still under a ruling reads `ruled` (exit owed, by its Ruling-ref) whatever its tier',
  '  Report-only: reads through `gh api`, writes nothing, exits 0 on every read; 2 on a usage error.',
].join('\n');

export function main(argv, { get = ghApi, log = console.log, error = console.error } = {}) {
  const opts = parseArgs(argv);
  if (opts.errors.length > 0) {
    for (const e of opts.errors) error(`check-owed-reviews: ${e}`);
    error(`\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (opts.help) {
    log(USAGE);
    return EXIT_OK;
  }
  const now = opts.now === null ? Date.now() : Date.parse(opts.now);
  if (opts.decisions) {
    const box = readDecisionSnapshot({ repo: opts.repo, get });
    const rows = decisionRows({ ...box, repo: opts.repo });
    if (opts.json) log(JSON.stringify({ repo: opts.repo, now: new Date(now).toISOString(), gaps: box.gaps, rows }, null, 2));
    else for (const line of renderDecisionReport(rows, { repo: opts.repo, now, gaps: box.gaps })) log(line);
    return EXIT_OK;
  }
  const snapshot = readSnapshot({ repo: opts.repo, board: opts.board, get });
  const rows = owedReviewRows(snapshot, { now });
  const skipped = releaseBotSkips(snapshot);
  const read = { pulls: snapshot.pulls.length, drafts: snapshot.pulls.filter((p) => p.draft === true).length };
  if (opts.json) log(JSON.stringify({ repo: opts.repo, now: new Date(now).toISOString(), read, gaps: snapshot.gaps, rows, skipped }, null, 2));
  else for (const line of renderReport(rows, { repo: opts.repo, now, read, gaps: snapshot.gaps, skipped })) log(line);
  return EXIT_OK;
}

// ---------------------------------------------------------------------------
// Self-test — battery roster, floor and handshake (AGENTS.md § Writing a `--self-test`)
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const RELEASE_BOT_BATTERY = 'the release bot\'s Version Packages PR: skipped and named when every head commit is the bot\'s and the bot pushed the head, listed as before when either is not so';

const SELF_TEST_BATTERIES = Object.freeze({
  'arguments: modes and every refusal': 6,
  // 9 → 11 (N4 of #35610): a narrowing on the `Metadata-protocol:` line alone owes the narrowing face; its control.
  // 11 → 15 (#42042): every declaring line is read — a mixed body in both orders, the one-line control, an unreadable line below a `yes`.
  'the owed face: paths, the Clause-② line, the label — drafts included, nothing else owes': 15,
  // 8 → 13 (#33705): the queue guard's author binding (an untrusted PASS unread, unable to shadow a trusted FAIL, an
  // approver's read) and its counted verdict reading (two lines `ambiguous`, an inline word alone `unstated`).
  'the record: on this head (by whom, as stated), on an earlier head, none, unjudged': 13,
  // 10 → 13: the lane seat read off the card's intake (`area:*`, epic parent), a `domain:*` alone naming none.
  'the triggers: (a) hand-off or label the same round, (b) a full round, (c) the lane seat': 13,
  // 10 → 14 → 16: S2 and S4 of PR #29967's contract review — an L2 seat on the PR's own account is barred (`lanes/l2-review.md` 独立性); an unread card thread leaves the bar unjudged.
  // 16 → 17 (#34003): the area-lease exception is named beside a barred seat, which stays barred — the maintainer's word is off GitHub.
  // 17 → 18: the L2 lane word `l2-review` beside its old spelling `review`, each seat named by the word its own post spells.
  // 18 → 24 (#34376): the L2 seat is the fallback — (b), (c) and the label are the lane's; the TIER_DEFAULT face never
  // names an L2 seat; an L2 seat takes the delta of its own record. The lane-joins-after-a-further-round case retired with the rule.
  // 24 → 18 (#34400, ruling A on #33258): the account bar is gone — its eight cases (S2, S4, the area-lease note, the
  // own delta of a now-barred signer) retire with it; one case pins same account, different session ⇒ seated and named,
  // and one keeps the unread-card-thread reading (the record unjudged, no own delta), which never needed the bar.
  'the L2 seat is the fallback: named by a hand-off or on its own delta, never on (b), (c), the label or the TIER_DEFAULT face': 23,
  'a live claim holds the head and a record settles it; a lapsed claim holds nothing': 6,
  'the live instance: two Tier H drafts with a hand-off on the current head list as TAKE under (a)': 4,
  'the live read: every read through one reader; a failed read is INCOMPLETE, never clean': 6,
  'the report: one line per owing PR, TAKE first, exit 0': 5,
  // New with #39863: the release bot's Version Packages PR, both arms, the fail-closed readings and the live read.
  // 9 → 16: who pushed the head, by the queue guard's own reader: another account's push, an unread or short push list, no list.
  [RELEASE_BOT_BATTERY]: 16,
  'the hold: a live hold on this head holds (b) alone, (a) and (c) still fire; a new head clears it; at 24 hours it is listed, still WAIT': 14,
  // The decision box (`--decisions`): the analysis tier read by the record's own parser, its carrier, its currency.
  // 22 → 31: the `ruled` state — a card still under a ruling owes its exit (H73's reading, one shared reader).
  // 31 → 33: a first-line `Ruling-ref:` citing no comment id (a grade) is no ruling, beside its citing twin.
  'the decision box: each open needs-user-decision card\'s analysis tier on its newest carrier — at tier, below, missing, unjudged — whether it is still current, and what the seat does with it': 33,
});
// 10 → 12: eleven batteries were declared under a floor of 10; the release-bot battery makes twelve, pinned exact.
const SELF_TEST_BATTERY_FLOOR = 12;
const UNATTRIBUTED_BATTERY = '(no battery open)';

export function selfTest() {
  const cases = [];
  const seen = new Map();
  let open = null;
  const battery = (name) => {
    open = name;
  };
  const t = (name, ok, detail) => {
    const b = open ?? UNATTRIBUTED_BATTERY;
    seen.set(b, (seen.get(b) ?? 0) + 1);
    cases.push({ name: `[${b}] ${name}`, ok: Boolean(ok), detail });
  };

  const NOW = Date.parse('2026-10-28T13:00:00Z');
  const HEAD = '3beee64fe77741d07f035f1b80eeaa07e7280ab4';
  const HEAD2 = 'ff079cc066b82261e0827f995c83d075302f6798';
  const TRIAGE = 'session_01AavokzJ5DndAwitDXvKy4U';
  const LANE = 'session_01JQwxbZeBv2y91towxasSUT';
  const REVIEWER = 'session_01ReviewSeatFixture7Qx';
  const handoff = (head, at, to = 'review#1') => ({ id: 6463525633, created_at: at, body: `## Seat note · contract review owed\n\nContract-review-handoff: ${to} — CONTRACT_REVIEW_TIER unavailable (ceiling model out for the fleet since 2026-10-27, seat runs at TIER_DEFAULT, ${at.slice(0, 16)}Z) · head \`${head}\`` });
  const claimRow = (session, head, at, sig) => ({ id: 6468788431, created_at: at, body: `${sig}\n\nContract-review-claim: \`${session}\` · head \`${head}\` · ${at.slice(0, 16)}Z\n\nTaking the review.` });
  // Records are posted through the relay, so the fixtures carry its login: the author binding reads no other (#33705).
  const recordRow = (head, verdict = 'PASS', id = 6469007202, login = FLEET_BOT_LOGIN) => ({ id, created_at: '2026-10-28T12:29:43Z', user: { login }, body: `## Contract review\n\nServed-tier: \`CONTRACT_REVIEW_TIER\`\nHead-sha: \`${head}\`\nLocal-runs: none\n\nReviewed-by: \`${TRIAGE}\`\n\n**VERDICT: ${verdict}**` });
  const pull = (o = {}) => ({
    number: 27136,
    draft: true,
    body: 'Part of #25922\n\nClause-②: no\nMetadata-protocol: none',
    head: { sha: HEAD, ref: 'claude/project-thread-6d34fw' },
    labels: [],
    files: ['.github/workflows/ci.yml'],
    comments: [],
    card: null,
    cardComments: [],
    cardLabels: ['area:ux'],
    headCommittedAt: '2026-10-28T07:30:00Z',
    gaps: [],
    ...o,
  });
  // Seats plus epics: a seat row carries the intake its title names (`seatIntakeKeys`), and the card's `area:*` meets it.
  const SEATED = [{ lane: 'repo:objectstack', seat: 5, intake: ['area:ux'], status: 'seated' }, { lane: 'repo:objectstack', seat: 1, intake: ['area:build', 'area:fleet'], status: 'seated' }];
  const row = (o, seats = SEATED) => owedReviewRow(pull(o), { now: NOW, seats });

  battery('arguments: modes and every refusal');
  const d = parseArgs([]);
  t('defaults: this repository, its own board, no clock, text', d.errors.length === 0 && d.repo === DEFAULT_REPO && d.board === DEFAULT_REPO && d.now === null && d.json === false);
  t('--repo moves the board with it unless --board is named', parseArgs(['--repo', 'objectstack-ai/objectui']).board === 'objectstack-ai/objectui' && parseArgs(['--repo', 'objectstack-ai/objectui', '--board', 'o/b']).board === 'o/b');
  t('a repo not shaped OWNER/NAME, or outside the governed register, is refused', parseArgs(['--repo', 'nope']).errors.some((e) => e.includes('OWNER/NAME')) && parseArgs(['--repo', 'o/a']).errors.some((e) => e.includes('governed register')));
  t('--now takes an ISO time; anything else is refused', parseArgs(['--now', '2026-10-28T13:00Z']).now === '2026-10-28T13:00Z' && parseArgs(['--now', 'soon']).errors.length === 1);
  t('an unknown flag is refused, never ignored, and a flag with no value says so', parseArgs(['--bogus']).errors.some((e) => e.includes('--bogus')) && parseArgs(['--repo']).errors.some((e) => e.includes('needs a value')));
  t('--self-test runs alone', parseArgs(['--self-test']).errors.length === 0 && parseArgs(['--self-test', '--json']).errors.length === 1);

  battery('the owed face: paths, the Clause-② line, the label — drafts included, nothing else owes');
  t('⭐ a governed path owes (the rules face, read by `reviewFace`) — on a DRAFT', (() => { const r = row({}); return r !== null && r.face.includes('rules') && r.draft === true; })());
  t('a published schema path owes the schema face', owedFace(pull({ files: ['packages/spec/src/data/field.zod.ts'] })).limbs.includes('schema'));
  t('⭐ a `Clause-②: no (narrowing)` body owes with no contract path (the narrowing face)', owedFace(pull({ files: ['ui/packages/plugin-ai/package.json'], body: 'Clause-②: no (narrowing)\nMetadata-protocol: narrowed' })).limbs.join() === 'narrowing');
  t('a `Clause-②: yes` body owes the declaration face', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: yes\nMetadata-protocol: added' })).limbs.join() === 'declaration');
  // N4 of #35610: a narrowing declared on the `Metadata-protocol:` line alone owes, at the narrowing face's tier — as
  // the queue's narrowed leg demands; the control, the same body declaring `none`, owes nothing.
  t('⭐ a narrowing declared on `Metadata-protocol: narrowed` alone, beside a bare `Clause-②: no`, owes the narrowing face — as the queue leg reads it', ((r, q) => r.limbs.join() === 'narrowing' && r.face === q.face && r.tierName === q.tierName && r.face !== null)(owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no\nMetadata-protocol: narrowed' })), owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no (narrowing)\nMetadata-protocol: narrowed' }))));
  t('…the control: the same body with `Metadata-protocol: none` owes nothing, and the unfilled template menu declares nothing', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no\nMetadata-protocol: none' })).limbs.length === 0 && owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no\nMetadata-protocol: added | narrowed | semantic | none' })).limbs.length === 0);
  t('a malformed `Clause-②:` line is listed, never dropped', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: maybe' })).limbs.join() === 'clause2-unreadable');
  // #42042: a body folding two cards carries one `Clause-②:` line per card, and every line is read.
  t('⭐ #42042: `no (narrowing)` first and `yes (widening)` second owes at the narrowing face, and a bare `no` first no longer hides the `yes` below it', [owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no (narrowing) — card A\nClause-②: yes (widening) — card B\nMetadata-protocol: narrowed' })).limbs.join(), owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no — card A\nClause-②: yes (widening) — card B\nMetadata-protocol: added' })).limbs.join()].join(' / ') === 'narrowing / declaration');
  t('#42042, reverse order: `yes (widening)` first and a bare `no` second still owes the declaration face', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: yes (widening) — card B\nClause-②: no — card A\nMetadata-protocol: added' })).limbs.join() === 'declaration');
  t('⛔ CONTROL (#42042): ONE `Clause-②: yes (widening)` line owes the declaration face exactly as the first-line reading did, and one `no (narrowing)` the narrowing face', [owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: yes (widening)\nMetadata-protocol: added' })).limbs.join(), owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no (narrowing)\nMetadata-protocol: narrowed' })).limbs.join()].join(' / ') === 'declaration / narrowing');
  t('#42042: an unreadable line BELOW a readable `yes` is listed, never hidden behind it — the stricter reading', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: yes\nClause-②: maybe\nMetadata-protocol: added' })).limbs.join() === 'clause2-unreadable');
  t('⭐ the waiting label alone owes', owedFace(pull({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no', labels: [{ name: WAITING_LABEL }] })).limbs.join() === 'label');
  t('⛔ an ordinary runtime diff declaring `Clause-②: no` owes NOTHING — no row', row({ files: ['packages/runtime/src/x.ts'], body: 'Clause-②: no' }) === null);
  t('test files under the spec are no schema face (the suspect surface excepts them)', owedFace(pull({ files: ['packages/spec/src/data/field.test.ts'], body: '' })).limbs.length === 0);
  t('a ready PR owes exactly as a draft does', row({ draft: false }).face.join() === row({}).face.join() && row({ draft: false }).draft === false);

  battery('the record: on this head (by whom, as stated), on an earlier head, none, unjudged');
  const done = row({ comments: [recordRow(HEAD)] });
  t('⭐ a record on this head ⇒ DONE, current, PASS as stated, by the `Reviewed-by:` session', done.status === 'DONE' && done.record.state === 'current' && done.record.verdict === 'PASS' && done.record.by === TRIAGE && done.trigger === null);
  t('a FAIL record on this head is still DONE — the reviewer rendered; the delta stays theirs', row({ comments: [recordRow(HEAD, 'FAIL')] }).status === 'DONE');
  t('a record on the CARD thread counts as on the PR', row({ card: 25922, cardComments: [recordRow(HEAD)] }).status === 'DONE');
  const stale = row({ comments: [recordRow(HEAD2, 'PASS', 11)] });
  t('⭐ a record on an EARLIER head ⇒ stale, naming the earlier reviewer; the review is owed again', stale.record.state === 'stale' && stale.record.by === TRIAGE && stale.status !== 'DONE');
  t('no record at all ⇒ none', row({}).record.state === 'none');
  t('⛔ an unreadable thread is unjudged, never none', row({ comments: null }).record.state === 'unjudged');
  // ⭐ #27979, the measured instance (PR #27964, record 6516042954): a DELTA record on an earlier head whose prose
  // names this head three times. The whole-body span scan read it as `current` here and the queue guard cleared on
  // it; the `Head-sha:` line alone decides now, through the one locator both share.
  const deltaRow = { id: 6516042954, created_at: '2026-10-30T05:53:38Z', user: { login: FLEET_BOT_LOGIN }, body: `## Contract review\n\nServed-tier: \`CONTRACT_REVIEW_TIER\`\nHead-sha: \`${HEAD2}\`\nLocal-runs: none\n\nThis is a DELTA record. The PR has since moved to \`${HEAD.slice(0, 8)}\` (seat comment 6515952505); this record judges \`${HEAD2.slice(0, 8)}\` alone. The runs were cancelled by the push of \`${HEAD.slice(0, 8)}\`; landing waits on \`${HEAD}\` and that head's record.\n\nReviewed-by: \`${TRIAGE}\`\n\n**VERDICT: PASS**` };
  t('⛔ #27979: a delta record on an EARLIER head whose PROSE names this head is STALE for this head — the review is owed again', (() => { const r = row({ comments: [deltaRow] }); return r.record.state === 'stale' && r.record.id === 6516042954 && r.status !== 'DONE'; })());
  t('⭐ #27979: …and CURRENT for the head its `Head-sha:` line names', row({ head: { sha: HEAD2, ref: 'claude/project-thread-6d34fw' }, comments: [deltaRow] }).record.state === 'current');
  // #33705: the queue guard's author binding and its counted verdict reading, imported, never copied.
  const untrusted = row({ comments: [recordRow(HEAD, 'PASS', 6469007203, 'drive-by-commenter')] });
  t('⛔ #33705: a PASS record on this head posted by an author outside the relay and GOVERNED_APPROVERS is NOT read — none, still owed, and the drop is printed', untrusted.record.state === 'none' && untrusted.status !== 'DONE' && untrusted.record.ignored === 1 && renderRow(untrusted).includes('record none (1 by an untrusted author not read)'), JSON.stringify(untrusted.record));
  t('⛔ #33705: …nor does a newer untrusted PASS shadow a trusted FAIL on the same head, on either thread', (() => { const r = row({ card: 25922, comments: [recordRow(HEAD, 'FAIL', 11)], cardComments: [{ ...recordRow(HEAD, 'PASS', 12, 'drive-by-commenter'), created_at: '2026-10-28T12:50:00Z' }] }); return r.record.state === 'current' && r.record.id === 11 && r.record.verdict === 'FAIL' && r.record.ignored === 1; })());
  t('#33705: a record an account in GOVERNED_APPROVERS posted is read, and the binding is the guard\'s own set, relay first', row({ comments: [recordRow(HEAD, 'PASS', 13, GOVERNED_APPROVERS[0])] }).record.state === 'current' && JSON.stringify(RECORD_AUTHORS) === JSON.stringify([FLEET_BOT_LOGIN, ...GOVERNED_APPROVERS]));
  const twoLines = { ...recordRow(HEAD), body: `${recordRow(HEAD).body}\n\n> **VERDICT: FAIL**` };
  t('⛔ #33705: a record stating TWO `VERDICT:` lines reads `ambiguous` as the guard counts them, never its first match PASS', (() => { const r = row({ comments: [twoLines] }); return r.record.state === 'current' && r.record.verdict === 'ambiguous' && renderRow(r).includes('record current ambiguous by'); })());
  t('#33705: …a heading-inline word alone is `unstated` (the guard reads no `VERDICT:` line), and one line reads its word', [verdictOf('## Contract review (clause ②) — **PASS**\n\nPASS'), verdictOf(recordRow(HEAD).body), verdictOf(recordRow(HEAD, 'FAIL').body)].join() === 'unstated,PASS,FAIL');

  battery('the triggers: (a) hand-off or label the same round, (b) a full round, (c) the lane seat');
  const fresh = '2026-10-28T12:30:00Z';
  t('⭐ (a) a hand-off naming the current head ⇒ TAKE the same round, even 30 minutes in', (() => { const r = row({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z')] }); return r.status === 'TAKE' && r.trigger === '(a) hand-off' && r.handoff.state === 'handed' && r.handoff.to === 'review#1' && r.taker === 'review#1'; })());
  t('⭐ (a) the waiting label ⇒ TAKE the same round, taken by the lane seat — the label names no seat', (() => { const r = row({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] }); return r.status === 'TAKE' && r.trigger === '(a) label' && r.taker === `the area:ux seat (${LANE_OWN_NOTE})`; })());
  t('⭐ a hand-off to a sibling lane seat names that seat as the taker — the fallback while no L2 seat is seated', (() => { const r = row({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'domain:ui#2')] }); return r.status === 'TAKE' && r.taker === 'domain:ui#2' && renderRow(r).includes('hand-off handed domain:ui#2 (6463525633)') && renderRow(r).includes('→ (a) hand-off · take: domain:ui#2'); })());
  t('⛔ a hand-off line still naming `triage` hands to nobody: unreadable, no (a) from it, and the taker is never triage', (() => { const r = row({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }], comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'triage')] }); return r.handoff.state === 'unreadable' && r.trigger === '(a) label' && r.taker === `the area:ux seat (${LANE_OWN_NOTE})` && !/take: [^·]*triage/.test(renderRow(r)); })());
  t('a hand-off on an EARLIER head is no (a) — stale', (() => { const r = row({ headCommittedAt: fresh, comments: [handoff(HEAD2, '2026-10-28T12:40:00Z')] }); return r.handoff.state === 'stale' && r.status === 'WAIT'; })());
  t('⭐ (b) the head has waited a full triage round with no record and no claim ⇒ TAKE', (() => { const r = row({ headCommittedAt: '2026-10-28T11:59:00Z' }); return r.status === 'TAKE' && r.trigger === '(b) waited 61 min' && r.taker === `the area:ux seat (${LANE_OWN_NOTE})`; })());
  t('under a full round, nothing else holding ⇒ WAIT (the lane\'s own), trigger none yet', (() => { const r = row({ headCommittedAt: '2026-10-28T12:01:00Z' }); return r.status === 'WAIT' && r.trigger === 'none yet' && r.waited === 59; })());
  t('⭐ (c) the lane seat stood down, or absent from the roster ⇒ TAKE, by the lane\'s next seat', row({ headCommittedAt: fresh }, [{ lane: 'repo:objectstack', seat: 5, intake: ['area:ux'], status: 'paused' }]).trigger === '(c) lane seat stood-down' && row({ headCommittedAt: fresh }, [{ lane: 'repo:objectstack', seat: 1, intake: ['area:build', 'area:fleet'], status: 'seated' }]).trigger === '(c) lane seat absent' && row({ headCommittedAt: fresh }, [{ lane: 'repo:objectstack', seat: 5, intake: ['area:ux'], status: 'paused' }]).taker === `the area:ux seat next on duty (${LANE_OWN_NOTE})`);
  t('an unread roster or a card with no lane judges no (c)', row({ headCommittedAt: fresh }, null).laneSeat === 'unknown' && row({ headCommittedAt: fresh, cardLabels: [] }).laneSeat === 'unknown');
  t('⛔ a card whose only lane reading is a `domain:*` label has no lane seat — unknown, no (c) — even beside a seat row spelling that label as its lane', (() => { const r = row({ headCommittedAt: fresh, cardLabels: ['domain:ui'] }, [{ lane: 'domain:ui', status: 'paused' }]); return r.laneSeat === 'unknown' && r.lane === null && r.status === 'WAIT'; })());
  t('⭐ an epic seat takes its subtree: the card\'s sub-issue parent on this repo meets an `epic:#N` intake; the same number on another repo does not', (() => { const EPIC = [{ lane: 'repo:objectstack', seat: 3, intake: ['epic:#34571'], status: 'seated' }]; const r = row({ headCommittedAt: fresh, cardLabels: [], cardParent: 'https://api.github.com/repos/objectstack-ai/objectstack/issues/34571' }, EPIC); const other = row({ headCommittedAt: fresh, cardLabels: [], cardParent: 'https://api.github.com/repos/objectstack-ai/cloud/issues/34571' }, EPIC); return r.lane === 'epic:#34571' && r.laneSeat === 'seated' && other.laneSeat === 'unknown'; })());
  t('the roster\'s intake is the PR repo\'s lane only: a `repo:cloud` seat naming `area:data` takes nothing here, the `repo:objectstack` one does', [seatIntakeKeys({ title: '[PM seat] repo:cloud · seat 4 — 🟢 os-bob · area:data' }, DEFAULT_REPO).length, seatIntakeKeys({ title: '[PM seat] repo:objectstack · seat 7 — 🟢 os-tesla · 由 os-tesla 账户的项目负责 · area:data' }, DEFAULT_REPO).join()].join(), '0,area:data');
  t('an unknown commit time judges no (b); a PR opened after its head commit waits from its opening', row({ headCommittedAt: null }).waited === null && row({ headCommittedAt: null }).status === 'WAIT' && row({ headCommittedAt: '2026-10-28T07:30:00Z', created_at: '2026-10-28T12:30:00Z' }).waited === 30);

  battery('the L2 seat is the fallback: named by a hand-off or on its own delta, never on (b), (c), the label or the TIER_DEFAULT face');
  const WITH_REVIEW = [...SEATED, { lane: 'review', seat: 2, status: 'seated' }, { lane: 'review', seat: 1, status: 'seated' }];
  const rv = (o, seats = WITH_REVIEW) => owedReviewRow(pull(o), { now: NOW, seats });
  const LANE_TAKES = `the area:ux seat (${LANE_OWN_NOTE})`;
  const oneRound = '2026-10-28T11:59:00Z';
  const twoRounds = '2026-10-28T10:59:00Z';
  const DECLARED = { files: ['packages/runtime/src/x.ts'], body: 'Clause-②: yes\nMetadata-protocol: added' };
  const signed = (head, sig, id = 6911000001, verdict = 'FAIL') => ({ ...recordRow(head, verdict, id), body: `${sig}\n\n${recordRow(head, verdict, id).body}` });
  const MICKEY = `review#1 · os-mickey · ${REVIEWER}`;
  t('⭐ the roster reads the L2 seats: the seated ones named canonically and sorted; stood-down; absent; unknown when the roster was not read; a post with no number is seat 1', (() => { const s = reviewSeatsOf(WITH_REVIEW); return s.state === 'seated' && s.seated.join() === 'review#1,review#2' && reviewSeatsOf([...SEATED, { lane: 'review', seat: 1, status: 'paused' }]).state === 'stood-down' && reviewSeatsOf(SEATED).state === 'absent' && reviewSeatsOf(SEATED).seated.length === 0 && reviewSeatsOf(null).state === 'unknown' && reviewSeatsOf([{ lane: 'review', status: 'seated' }]).seated.join() === 'review#1'; })());
  t('⭐ both spellings of the L2 lane word read — `l2-review` (new seats) and `review` (seats seated under the old word) — each seat named by the word its own post spells; a hand-off to the new word names it; a word that is neither is no L2 seat', (() => { const MIXED = [...SEATED, { lane: 'review', seat: 1, status: 'seated' }, { lane: 'l2-review', seat: 2, status: 'seated' }]; const s = reviewSeatsOf(MIXED); const r = rv({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'l2-review#2')] }, MIXED); return s.state === 'seated' && s.seated.join() === 'l2-review#2,review#1' && r.status === 'TAKE' && r.taker === 'l2-review#2' && reviewSeatsOf([...SEATED, { lane: 'l2', seat: 1, status: 'seated' }, { lane: 'reviews', seat: 1, status: 'seated' }]).state === 'absent'; })());
  t('⭐ (a) the waiting label with L2 seats seated ⇒ the LANE seat takes — the label names no seat; the same head with a hand-off naming review#1 ⇒ review#1', (() => { const r = rv({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] }); const h = rv({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }], comments: [handoff(HEAD, '2026-10-28T12:40:00Z')] }); return r.status === 'TAKE' && r.reviewSeat === 'seated' && r.reviewSeats.join() === 'review#1,review#2' && r.taker === LANE_TAKES && h.taker === 'review#1'; })());
  t('⭐ (b) one round or two rounds waited with L2 seats seated ⇒ the LANE seat, the L2 seat never named; with a hand-off on the head ⇒ the seat it names', rv({ headCommittedAt: oneRound }).taker === LANE_TAKES && rv({ headCommittedAt: twoRounds }).taker === LANE_TAKES && !/review#/.test(rv({ headCommittedAt: twoRounds }).taker) && rv({ headCommittedAt: twoRounds, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'review#2')] }).taker === 'review#2');
  t('⭐ no L2 seat seated ⇒ the lane\'s own seat takes, at (b) and after — never triage', (() => { const r = rv({ headCommittedAt: twoRounds }, SEATED); return r.status === 'TAKE' && r.reviewSeat === 'absent' && r.taker === LANE_TAKES && !/triage/.test(renderRow(r)); })());
  t('an L2 seat that stood down is no L2 seat: the lane seat takes, and the row says stood-down', (() => { const r = rv({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] }, [...SEATED, { lane: 'review', seat: 1, status: 'paused' }]); return r.reviewSeat === 'stood-down' && r.taker === LANE_TAKES; })());
  t('⭐ (c) the lane seat gone, an L2 seat seated ⇒ the lane\'s NEXT seat, never the L2 seat; none seated ⇒ the same', rv({ headCommittedAt: fresh }, [{ lane: 'review', status: 'seated' }]).taker === `the area:ux seat next on duty (${LANE_OWN_NOTE})` && rv({ headCommittedAt: fresh }, [{ lane: 'repo:objectstack', seat: 1, intake: ['area:build', 'area:fleet'], status: 'seated' }]).taker === `the area:ux seat next on duty (${LANE_OWN_NOTE})`);
  t('the roster unread ⇒ the lane seat, and the row says unknown', (() => { const r = rv({ headCommittedAt: oneRound }, null); return r.reviewSeat === 'unknown' && r.taker === LANE_TAKES; })());
  t('a hand-off names its seat whatever the roster says — a sibling lane seat under a seated L2 seat included', rv({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'domain:ui#2')] }).taker === 'domain:ui#2' && rv({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z')] }, SEATED).taker === 'review#1');
  t('⭐ a live claim by an L2 seat ⇒ HELD on the review side, no taker, nobody else starts', (() => { const r = rv({ labels: [{ name: WAITING_LABEL }], comments: [claimRow(REVIEWER, HEAD, '2026-10-28T12:18:56Z', `review#1 · os-zhuang · ${REVIEWER}`)] }); return r.status === 'HELD' && r.claim.holder.side === 'review' && r.taker === null && renderRow(r).includes('(review,'); })());
  t('⭐ the TIER_DEFAULT face (the `Clause-②: yes` line alone) never names an L2 seat: a hand-off naming review#1 ⇒ the lane seat, saying why; the same hand-off on the rules face ⇒ review#1', (() => { const d = rv({ ...DECLARED, headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z')] }); const g = rv({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z')] }); return d.status === 'TAKE' && d.face.join() === 'declaration' && d.tierName === 'TIER_DEFAULT' && d.taker === `the area:ux seat (${TIER_DEFAULT_FACE_NOTE})` && g.taker === 'review#1'; })());
  t('the TIER_DEFAULT face: a hand-off to a SIBLING lane seat still names it; its own delta and (b) name the lane; the face is read off the limbs — the label beside it keeps it, a schema or governed path beside it ends it', rv({ ...DECLARED, headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'domain:ui#2')] }).taker === 'domain:ui#2' && rv({ ...DECLARED, comments: [signed(HEAD2, MICKEY)] }).taker === `the area:ux seat (${TIER_DEFAULT_FACE_NOTE})` && rv({ ...DECLARED, headCommittedAt: oneRound }).taker === `the area:ux seat (${TIER_DEFAULT_FACE_NOTE})` && [['declaration'], ['declaration', 'label'], ['rules', 'declaration'], ['schema', 'declaration'], ['label'], [], null].map(declarationFaceOnly).join() === 'true,true,false,false,false,false,false');
  t('⭐ the delta of its OWN record: a record on an earlier head signed by a seated L2 seat ⇒ that seat takes the head; with no record on an earlier head the same row ⇒ the lane', (() => { const r = rv({ comments: [signed(HEAD2, MICKEY)] }); return r.status === 'TAKE' && r.record.state === 'stale' && r.record.seat === 'review#1' && r.taker === 'review#1 (the delta of its own record 6911000001)' && rv({}).taker === LANE_TAKES; })());
  t('⛔ not its own delta ⇒ the lane: the signer stood down or is not seated, the record signed by a lane seat, or carrying no signature; the signer read off the first line, a signature the reader refuses naming nobody', rv({ comments: [signed(HEAD2, MICKEY)] }, [...SEATED, { lane: 'review', seat: 1, status: 'paused' }, { lane: 'review', seat: 2, status: 'seated' }]).taker === LANE_TAKES && rv({ comments: [signed(HEAD2, `domain:ui#1 · os-bill · ${LANE}`)] }).taker === LANE_TAKES && rv({ comments: [recordRow(HEAD2, 'FAIL', 11)] }).taker === LANE_TAKES && signerSeatOf(signed(HEAD2, `review#2 · os-mickey · ${REVIEWER}`).body) === 'review#2' && signerSeatOf(signed(HEAD2, `Review#2 · os-mickey · ${REVIEWER}`).body) === null && signerSeatOf(recordRow(HEAD).body) === null);
  const ACCT_REVIEW = [...SEATED, { lane: 'l2-review', seat: '@os-mickey', status: 'seated' }, { lane: 'review', seat: 1, status: 'seated' }];
  t('⭐ a seat named by its account (ruling record 7249169754): the roster names it `lane@account` beside the numbered one, never as seat 1; a hand-off naming it names it and is an L2 seat on the TIER_DEFAULT face', (() => { const s = reviewSeatsOf(ACCT_REVIEW); const h = rv({ headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'l2-review@os-mickey')] }, ACCT_REVIEW); const d = rv({ ...DECLARED, headCommittedAt: fresh, comments: [handoff(HEAD, '2026-10-28T12:40:00Z', 'l2-review@os-mickey')] }, ACCT_REVIEW); return s.state === 'seated' && s.seated.join() === 'l2-review@os-mickey,review#1' && h.status === 'TAKE' && h.taker === 'l2-review@os-mickey' && d.taker === `the area:ux seat (${TIER_DEFAULT_FACE_NOTE})`; })());
  t('⭐ its own delta by either mark: a record signed `l2-review@os-mickey · os-mickey` is that seat\'s and it takes the head; the signer is read off the first line in both forms', (() => { const r = rv({ comments: [signed(HEAD2, `l2-review@os-mickey · os-mickey · ${REVIEWER}`)] }, ACCT_REVIEW); return r.record.seat === 'l2-review@os-mickey' && r.taker === 'l2-review@os-mickey (the delta of its own record 6911000001)' && signerSeatOf(signed(HEAD2, `l2-review@Os-Mickey · os-mickey · ${REVIEWER}`).body) === 'l2-review@os-mickey' && signerSeatOf(signed(HEAD2, MICKEY).body) === 'review#1'; })());
  t('⛔ control — neither mark reads as the other: a `review#1` record stays the numbered seat\'s when only an account seat is seated (the lane takes; that seat, posted under the old word `review`, is named `l2-review@os-mickey`), an `l2-review@os-mickey` record is not `l2-review@os-bill`\'s, and a line signed for another account\'s seat names nobody', (() => { const ONLY_ACCT = [...SEATED, { lane: 'review', seat: '@os-mickey', status: 'seated' }]; const BILL = [...SEATED, { lane: 'l2-review', seat: '@os-bill', status: 'seated' }]; return rv({ comments: [signed(HEAD2, MICKEY)] }, ONLY_ACCT).taker === LANE_TAKES && reviewSeatsOf(ONLY_ACCT).seated.join() === 'l2-review@os-mickey' && rv({ comments: [signed(HEAD2, `l2-review@os-mickey · os-mickey · ${REVIEWER}`)] }, BILL).taker === LANE_TAKES && signerSeatOf(signed(HEAD2, `l2-review@os-bill · os-mickey · ${REVIEWER}`).body) === null; })());
  // A retired number and the account seat it became (`seat-numbers.mjs`): `review#1` is renamed to os-mickey's seat.
  const T1 = [{ lane: 'review', number: 1, account: 'os-mickey' }];
  t('⭐ after a rename the seat\'s old `review#1` record, signed by its account, is the account seat\'s own: it takes the delta, and a roster row still numbered names the same seat', withSeatNumbers(T1, () => { const ONLY_ACCT = [...SEATED, { lane: 'l2-review', seat: '@os-mickey', status: 'seated' }]; const r = rv({ comments: [signed(HEAD2, MICKEY)] }, ONLY_ACCT); return r.record.seat === 'l2-review@os-mickey' && r.taker === 'l2-review@os-mickey (the delta of its own record 6911000001)' && signerSeatOf(signed(HEAD2, MICKEY).body) === 'l2-review@os-mickey' && reviewSeatsOf([...SEATED, { lane: 'review', seat: 1, status: 'seated' }]).seated.join() === 'l2-review@os-mickey'; }));
  t('⛔ …an EARLIER holder\'s `review#1` record is not the renamed account\'s, a vacant `review#2` record is no account\'s, and with no row the old record stays the numbered seat\'s — the lane takes each', (() => { const ONLY_ACCT = [...SEATED, { lane: 'l2-review', seat: '@os-mickey', status: 'seated' }]; return withSeatNumbers(T1, () => signerSeatOf(signed(HEAD2, `review#1 · os-zhuang · ${REVIEWER}`).body) === 'review#1' && rv({ comments: [signed(HEAD2, `review#1 · os-zhuang · ${REVIEWER}`)] }, ONLY_ACCT).taker === LANE_TAKES && signerSeatOf(signed(HEAD2, `review#2 · os-mickey · ${REVIEWER}`).body) === 'review#2' && rv({ comments: [signed(HEAD2, `review#2 · os-mickey · ${REVIEWER}`)] }, ONLY_ACCT).taker === LANE_TAKES) && withSeatNumbers([], () => rv({ comments: [signed(HEAD2, MICKEY)] }, ONLY_ACCT).taker === LANE_TAKES); })());
  t('a record on THIS head is DONE — no taker at all, the signer\'s or anyone\'s', (() => { const r = rv({ comments: [signed(HEAD, MICKEY)] }); return r.status === 'DONE' && r.taker === null && r.record.seat === 'review#1'; })());
  const ATTR = '<!-- claude-projects-attribution: {"github_login":"OS-Support-AI"} -->\n_Requested by **Y**_\n\nPart of #25922\n\nClause-②: no\nMetadata-protocol: none';
  const CLAIMED = [{ id: 7, created_at: '2026-10-28T09:00:00Z', body: 'domain:skills#3 · os-zhuang · session_01Abcdefgh\n\nClaim: PM loop round 1 · 2026-10-28T09:00Z\nBranch: `claude/x`' }];
  // Ruling A on #33258 (6917060639): independence is per SESSION — an L2 seat on the PR's own implementing account (the
  // attribution login) and one on its dispatching account (the card claim's signer) are seated like any other.
  const OWN = [...SEATED, { lane: 'review', seat: 1, status: 'seated', account: 'os-support-ai' }, { lane: 'review', seat: 2, status: 'seated', account: 'OS-Zhuang' }];
  t('⭐ same account, different session ⇒ eligible: L2 seats on the PR\'s implementing and dispatching accounts are seated and named, nothing printed as barred, no note under the report; the label row stays the lane\'s, and the seat on the implementing account takes the delta of its own record', (() => { const r = rv({ body: ATTR, card: 25922, cardComments: CLAIMED, headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] }, OWN); const delta = rv({ body: ATTR, card: 25922, cardComments: CLAIMED, comments: [signed(HEAD2, MICKEY)] }, OWN); const report = renderReport([r, delta], { repo: DEFAULT_REPO, now: NOW, read: { pulls: 2, drafts: 0 }, gaps: [] }); return r.status === 'TAKE' && r.reviewSeat === 'seated' && r.reviewSeats.join() === 'review#1,review#2' && !('reviewBarred' in r) && r.taker === LANE_TAKES && delta.taker === 'review#1 (the delta of its own record 6911000001)' && !report.some((l) => /barred|area-lease|⚖️/.test(l)) && rv({ body: ATTR, headCommittedAt: fresh }, [{ lane: 'review', seat: 1, status: 'seated', account: 'os-support-ai' }]).taker === `the area:ux seat next on duty (${LANE_OWN_NOTE})`; })());
  t('⛔ an unreadable card thread leaves the record unjudged, so no own delta names an L2 seat — the lane takes; the seats still read seated, never a state of their own', (() => { const delta = rv({ card: 25922, cardComments: null, comments: [signed(HEAD2, MICKEY)] }, OWN); return delta.record.state === 'unjudged' && delta.taker === LANE_TAKES && delta.reviewSeat === 'seated' && delta.reviewSeats.join() === 'review#1,review#2'; })());
  t('the printed row carries the L2-seat reading and the taker', renderRow(rv({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] })).includes(`L2 seat seated review#1,review#2 → (a) label · take: ${LANE_TAKES}`) && renderRow(rv({ headCommittedAt: fresh, labels: [{ name: WAITING_LABEL }] }, SEATED)).includes(`L2 seat absent → (a) label · take: ${LANE_TAKES}`));

  battery('a live claim holds the head and a record settles it; a lapsed claim holds nothing');
  t('⭐ a live claim on the current head ⇒ HELD, naming the holder — whatever trigger holds', (() => { const r = row({ labels: [{ name: WAITING_LABEL }], comments: [claimRow(TRIAGE, HEAD, '2026-10-28T12:18:56Z', `triage#1 · os-zhuang · ${TRIAGE}`)] }); return r.status === 'HELD' && r.claim.holder.session === TRIAGE && r.trigger === null; })());
  t('⭐ a legacy `triage#N`-signed claim yields: triage first (posted before triage stopped reviewing), lane later ⇒ the lane holds', (() => { const r = row({ comments: [claimRow(TRIAGE, HEAD, '2026-10-28T12:18:56Z', `triage#1 · os-zhuang · ${TRIAGE}`), { ...claimRow(LANE, HEAD, '2026-10-28T12:20:00Z', `domain:ui#1 · os-bill · ${LANE}`), id: 2 }] }); return r.status === 'HELD' && r.claim.holder.session === LANE && r.claim.tie === true; })());
  t('⭐ two live claims ⇒ the EARLIEST holds, no tie: an L2 seat first, the lane later ⇒ the L2 seat holds, and the row prints no tie', (() => { const r = row({ comments: [claimRow(REVIEWER, HEAD, '2026-10-28T12:18:56Z', `review#1 · os-zhuang · ${REVIEWER}`), { ...claimRow(LANE, HEAD, '2026-10-28T12:20:00Z', `domain:ui#1 · os-bill · ${LANE}`), id: 2 }] }); return r.status === 'HELD' && r.claim.holder.session === REVIEWER && r.claim.tie === false && !renderRow(r).includes('yields'); })());
  t('a record on the head settles it even beside a live claim ⇒ DONE', row({ comments: [claimRow(TRIAGE, HEAD, '2026-10-28T12:18:56Z', `triage#1 · os-zhuang · ${TRIAGE}`), recordRow(HEAD)] }).status === 'DONE');
  t('⛔ a claim two hours old with no record holds nothing ⇒ the trigger reads again', (() => { const r = row({ comments: [claimRow(TRIAGE, HEAD, '2026-10-28T10:30:00Z', `triage#1 · os-zhuang · ${TRIAGE}`)] }); return r.claim.state === 'lapsed' && r.status === 'TAKE'; })());
  t('⛔ a claim on an earlier head holds nothing — the head moved', row({ comments: [claimRow(TRIAGE, HEAD2, '2026-10-28T12:50:00Z', `triage#1 · os-zhuang · ${TRIAGE}`)] }).claim.state === 'none');

  battery('the live instance: two Tier H drafts with a hand-off on the current head list as TAKE under (a)');
  // Modelled on the two drafts that waited about five rounds: a root workflow step deleted (Tier H, draft,
  // hand-off on the current head since 07:43Z) and a published package retired as a narrowing (draft, its
  // first hand-off stale after a merge-forward, renewed at 12:13Z on the new head).
  const ci = pull({ number: 27136, comments: [handoff(HEAD, '2026-10-28T07:43:43Z')], labels: [{ name: WAITING_LABEL }] });
  const ai = pull({ number: 27042, head: { sha: HEAD2, ref: 'claude/project-thread-26wk5s' }, files: ['ui/packages/plugin-ai/package.json', 'pnpm-lock.yaml'], body: 'Clause-②: no (narrowing)\nMetadata-protocol: narrowed', headCommittedAt: '2026-10-28T07:34:00Z', labels: [{ name: WAITING_LABEL }], comments: [{ ...handoff('7040d92f78f504b1ef037d8451106c0be452f375', '2026-10-28T03:10:38Z'), id: 6459640213 }, { ...handoff(HEAD2, '2026-10-28T12:14:25Z'), id: 6468695894 }] });
  const live = owedReviewRows({ repo: DEFAULT_REPO, pulls: [ci, ai], seats: SEATED }, { now: Date.parse('2026-10-28T12:15:00Z') });
  t('⭐ both list, both TAKE, both under (a) by their hand-off line — drafts, the case the rebuilt scan skipped — each taken by the L2 seat the line names', live.length === 2 && live.every((r) => r.status === 'TAKE' && r.trigger === '(a) hand-off' && r.draft === true && r.taker === 'review#1'));
  t('the workflow draft owes on the rules face, the retirement on the narrowing face and the label', live.find((r) => r.pr === 27136).face.join('+') === 'rules+label' && live.find((r) => r.pr === 27042).face.join('+') === 'narrowing+label');
  t('the renewed hand-off governs: the newest line names the current head', live.find((r) => r.pr === 27042).handoff.id === 6468695894);
  t('once the L2 seat posts its claim, the row reads HELD, with no taker, and nobody else starts', (() => { const r = owedReviewRows({ repo: DEFAULT_REPO, pulls: [{ ...ci, comments: [...ci.comments, claimRow(REVIEWER, HEAD, '2026-10-28T12:18:56Z', `review#1 · os-zhuang · ${REVIEWER}`)] }], seats: SEATED }, { now: Date.parse('2026-10-28T12:20:00Z') })[0]; return r.status === 'HELD' && r.claim.holder.session === REVIEWER && r.taker === null; })());

  battery('the live read: every read through one reader; a failed read is INCOMPLETE, never clean');
  const paths = [];
  const fake = (routes) => (path) => {
    paths.push(path);
    // The LONGEST matching route answers, so a card's thread is never answered by the card itself.
    const key = Object.keys(routes).filter((k) => path.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (key === undefined) return { ok: false, error: `no route for ${path}` };
    return routes[key];
  };
  const owing = { number: 27136, draft: true, body: 'Part of #25922\nClause-②: no', head: { sha: HEAD, ref: 'x' }, labels: [] };
  const quiet = { number: 27200, draft: false, body: 'Fixes #27100\nClause-②: no', head: { sha: HEAD2, ref: 'claude/issue-27100-x' }, labels: [] };
  const routes = {
    '/repos/objectstack-ai/objectstack/pulls?': { ok: true, value: [owing, quiet] },
    '/repos/objectstack-ai/objectstack/issues?': { ok: true, value: [{ number: 1, title: '[PM seat] repo:objectstack · seat 5 — 🟢 os-bill · area:ux', body: '' }] },
    '/repos/objectstack-ai/objectstack/pulls/27136/files': { ok: true, value: [{ filename: '.github/workflows/ci.yml' }] },
    '/repos/objectstack-ai/objectstack/pulls/27200/files': { ok: true, value: [{ filename: 'packages/runtime/src/x.ts' }] },
    '/repos/objectstack-ai/objectstack/issues/27136/comments': { ok: true, value: [handoff(HEAD, '2026-10-28T07:43:43Z')] },
    '/repos/objectstack-ai/objectstack/issues/25922': { ok: true, value: { labels: [{ name: 'area:ux' }, { name: 'domain:ui' }], parent_issue_url: 'https://api.github.com/repos/objectstack-ai/objectstack/issues/35205' } },
    '/repos/objectstack-ai/objectstack/issues/25922/comments': { ok: true, value: [] },
    '/repos/objectstack-ai/objectstack/commits/': { ok: true, value: { commit: { committer: { date: '2026-10-28T07:30:00Z' } } } },
  };
  const snap = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake(routes) });
  t('the snapshot holds both pulls, the seat roster parsed, no gap', snap.pulls.length === 2 && snap.seats.length === 1 && snap.seats[0].lane === 'repo:objectstack' && snap.seats[0].intake.join() === 'area:ux' && snap.gaps.length === 0, JSON.stringify([snap.pulls.length, snap.seats, snap.gaps]));
  t('⭐ threads, card and commit are read ONLY for the pull that owes — the face is read first', paths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/issues/27136/comments')) && !paths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/issues/27200/comments')) && paths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/issues/25922/comments')));
  t('the card is the one the body delivers (`deliveredCardNumber`), and its labels and sub-issue parent are read', snap.pulls[0].card === 25922 && snap.pulls[0].cardLabels.join() === 'area:ux,domain:ui' && snap.pulls[0].cardParent === 'https://api.github.com/repos/objectstack-ai/objectstack/issues/35205');
  const broken = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({ ...routes, '/repos/objectstack-ai/objectstack/issues/27136/comments': { ok: false, error: 'HTTP 502' } }) });
  t('⛔ a failed thread read is a GAP naming the PR and the read, and the record reads unjudged — never none', broken.gaps.some((g) => g.startsWith('#27136: comments')) && owedReviewRows(broken, { now: NOW })[0].record.state === 'unjudged');
  const noList = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({}) });
  t('⛔ a failed pull list is a gap and zero rows — never an empty board reported clean', noList.pulls.length === 0 && noList.gaps.length === 1 && renderReport([], { repo: DEFAULT_REPO, now: NOW, read: { pulls: 0, drafts: 0 }, gaps: noList.gaps }).some((l) => l.includes('sweep INCOMPLETE')));
  const noSeats = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({ ...routes, '/repos/objectstack-ai/objectstack/issues?': { ok: false, error: 'HTTP 403' } }) });
  t('an unread seat roster is a gap and judges no (c)', noSeats.seats === null && noSeats.gaps.some((g) => g.includes('trigger (c) and the L2 seats are not judged')));

  battery('the report: one line per owing PR, TAKE first, exit 0');
  const printed = [];
  const code = main(['--repo', DEFAULT_REPO, '--now', '2026-10-28T13:00:00Z'], { get: fake(routes), log: (l) => printed.push(l), error: (l) => printed.push(l) });
  t('⭐ exit 0, and the one owing PR prints as one TAKE line under (a)', code === EXIT_OK && printed.filter((l) => /^(TAKE|WAIT|HELD|DONE) {2}#/.test(l)).length === 1 && printed.some((l) => l.startsWith('TAKE  #27136 draft') && l.includes('→ (a) hand-off · take: review#1')) && !printed.some((l) => /take: [^·]*triage/.test(l)));
  t('the header counts what was read and what is owed', printed[0].includes('2 open PR(s) read (1 draft)') && printed[0].includes('1 owe a contract review — 1 to take'));
  t('rows sort TAKE, WAIT, HELD, DONE, then by number', owedReviewRows({ pulls: [pull({ number: 3, comments: [recordRow(HEAD)] }), pull({ number: 2, headCommittedAt: '2026-10-28T12:59:00Z' }), pull({ number: 1, labels: [{ name: WAITING_LABEL }] })], seats: SEATED }, { now: NOW }).map((r) => `${r.status}${r.pr}`).join() === 'TAKE1,WAIT2,DONE3');
  const jsonOut = [];
  t('--json prints the rows as one JSON document, still exit 0', main(['--repo', DEFAULT_REPO, '--json', '--now', '2026-10-28T13:00:00Z'], { get: fake(routes), log: (l) => jsonOut.push(l) }) === EXIT_OK && (() => { const doc = JSON.parse(jsonOut.join('\n')); return doc.rows[0].pr === 27136 && !('notes' in doc) && !('reviewBarred' in doc.rows[0]); })());
  t('a usage error exits 2 and prints the usage', main(['--bogus'], { get: fake({}), log: () => {}, error: () => {} }) === EXIT_USAGE);

  battery(RELEASE_BOT_BATTERY);
  {
    // This file's `t` takes a boolean: `te` compares a reading with its expected value and prints the reading on a miss.
    const te = (name, got, want) => t(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
    const BOT = { login: RELEASE_BOT_LOGIN };
    const botCommit = (sha = HEAD) => ({ sha, author: BOT, committer: BOT, commit: { author: { name: RELEASE_BOT_LOGIN } } });
    const humanCommit = { sha: HEAD2, author: { login: 'os-tesla' }, committer: { login: 'os-tesla' }, commit: { author: { name: 'os-tesla' } } };
    // PR #39794's shape (the card's reading): the bot's version bump rewrites published skill files, the rules face.
    const botPush = (o = {}) => ({ ref: 'refs/heads/changeset-release/main', before: '1'.repeat(40), after: HEAD, timestamp: '2026-10-28T07:30:05Z', activity_type: 'force_push', actor: BOT, ...o });
    const release = (o = {}) => pull({ number: 39794, draft: false, user: BOT, head: { sha: HEAD, ref: 'changeset-release/main' }, body: 'This PR was opened by the Changesets release GitHub action.', files: ['skills/objectstack-data/SKILL.md', 'packages/spec/package.json', 'packages/spec/CHANGELOG.md'], cardLabels: [], headCommittedAt: '2026-10-28T07:30:00Z', headCommits: [botCommit()], headPushes: [botPush()], ...o });
    te('the candidate is the bot\'s pull on a `changeset-release/*` head, nothing else', [releaseBotCandidate(release()), releaseBotCandidate(release({ head: { sha: HEAD, ref: 'claude/issue-1-x' } })), releaseBotCandidate(release({ user: { login: 'os-tesla' } }))], [true, false, false]);
    te('⭐ a bot-only release PR owing the rules face is skipped — no row — and named with the card\'s words', [owedFace(release()).limbs.includes('rules'), owedReviewRow(release(), { now: NOW, seats: SEATED }), releaseBotSkips({ pulls: [release()] }).map((s) => `${s.pr} ${s.reason.startsWith(RELEASE_SKIP_NOTE)}`)], [true, null, ['39794 true']]);
    const mixed = owedReviewRow(release({ headCommits: [botCommit(), humanCommit] }), { now: NOW, seats: SEATED });
    te('⭐ one non-bot commit on the release branch keeps it listed as today, the row saying why', [mixed !== null && mixed.face.includes('rules'), String(mixed?.release).includes('1 of 2 commit(s) not by the release bot'), renderRow(mixed).includes('release-bot head listed'), releaseBotSkips({ pulls: [release({ headCommits: [botCommit(), humanCommit] })] }).length], [true, true, true, 0]);
    te('⛔ a commit the bot only COMMITTED, authored by someone else, keeps it listed', owedReviewRow(release({ headCommits: [{ ...botCommit(), author: { login: 'os-tesla' } }] }), { now: NOW, seats: SEATED }) !== null, true);
    te('⛔ fail closed: commits unread, none read, or at the list\'s cap keep it listed', [null, [], Array.from({ length: PULL_COMMITS_CAP }, () => botCommit())].map((headCommits) => owedReviewRow(release({ headCommits }), { now: NOW, seats: SEATED }) !== null), [true, true, true]);
    // Attribution is what a commit's email says; a push is authenticated. One bot-attributed commit another account pushed.
    const forged = release({ headPushes: [botPush({ actor: { login: 'os-tesla' } })] });
    const forgedRow = owedReviewRow(forged, { now: NOW, seats: SEATED });
    te('⭐ a head whose every commit is attributed to the bot and which another account pushed is listed, the row naming who pushed', [releaseBotSkip(forged).skip, forgedRow !== null && forgedRow.face.includes('rules'), String(forgedRow?.release).includes('its head was pushed by os-tesla'), releaseBotSkips({ pulls: [forged] }).length], [true, true, true, 0]);
    te('⛔ fail closed: pushes unread, none read, no array, or none that put this head there keep it listed', [null, [], { message: 'x' }, [botPush({ after: HEAD2 })]].map((headPushes) => owedReviewRow(release({ headPushes }), { now: NOW, seats: SEATED }) !== null), [true, true, true, true]);
    te('⛔ a bot push that did not replace the branch, or a head of two bot commits, keeps it listed', [release({ headPushes: [botPush({ activity_type: 'push' })] }), release({ headCommits: [botCommit(HEAD2), botCommit()] })].map((p) => owedReviewRow(p, { now: NOW, seats: SEATED }) !== null), [true, true]);
    te('the face and the record rules do not move for any other pull: a human\'s PR of the same paths is a row with no release note', ((r) => [r !== null, r?.release])(owedReviewRow(release({ user: { login: 'os-tesla' }, head: { sha: HEAD, ref: 'claude/issue-1-x' } }), { now: NOW, seats: SEATED })), [true, null]);
    // The live read: the commit list read for the candidate alone, a skipped pull's threads never read, the skip printed.
    const relPaths = [];
    const relRoutes = {
      ...routes,
      '/repos/objectstack-ai/objectstack/pulls?': { ok: true, value: [owing, quiet, { number: 39794, draft: false, user: BOT, body: 'This PR was opened by the Changesets release GitHub action.', head: { sha: HEAD, ref: 'changeset-release/main' }, labels: [] }] },
      '/repos/objectstack-ai/objectstack/pulls/39794/files': { ok: true, value: [{ filename: 'skills/objectstack-data/SKILL.md' }, { filename: 'packages/spec/package.json' }] },
      '/repos/objectstack-ai/objectstack/pulls/39794/commits': { ok: true, value: [botCommit()] },
      '/repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&': { ok: true, value: [botPush()] },
    };
    const relGet = (path) => { relPaths.push(path); return fake(relRoutes)(path); };
    const relOut = [];
    const relCode = main(['--repo', DEFAULT_REPO, '--now', '2026-10-28T13:00:00Z'], { get: relGet, log: (l) => relOut.push(l), error: (l) => relOut.push(l) });
    te('⭐ live: the skipped PR is no row, the report names it with the card\'s words, exit 0', [relCode, relOut.some((l) => /^(TAKE|WAIT|HELD|DONE) {2}#39794/.test(l)), relOut.some((l) => l.startsWith(`Skipped 1 — ${RELEASE_SKIP_NOTE}`)), relOut.some((l) => l.startsWith('  - #39794: ') && l.includes('all 1 commit(s) by the release bot, put there by the release bot\'s own push'))], [EXIT_OK, false, true, true]);
    te('live: the pushes are read once, for the candidate alone', relPaths.filter((p) => p.includes('/activity?')).length, 1);
    te('live: commits are read for the candidate alone, and a skipped pull\'s threads are never read', [relPaths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/pulls/39794/commits')), relPaths.some((p) => /pulls\/(27136|27200)\/commits/.test(p)), relPaths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/issues/39794/comments'))], [true, false, false]);
    const failed = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({ ...relRoutes, '/repos/objectstack-ai/objectstack/pulls/39794/commits': { ok: false, error: 'HTTP 502' } }) });
    te('⛔ a failed commit read is a GAP and the pull stays listed — the skip is never assumed', [failed.gaps.some((g) => g.startsWith('#39794: commits (HTTP 502)')), owedReviewRows(failed, { now: NOW }).some((r) => r.pr === 39794), releaseBotSkips(failed).length], [true, true, 0]);
    const forgedPaths = [];
    readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: (path) => { forgedPaths.push(path); return fake({ ...relRoutes, '/repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&': { ok: true, value: [botPush({ actor: { login: 'os-tesla' } })] } })(path); } });
    te('live: a release head another account pushed has its thread read, as any listed pull has; the push list is asked newest first', [forgedPaths.some((p) => p.startsWith('/repos/objectstack-ai/objectstack/issues/39794/comments')), forgedPaths.filter((p) => p.includes('/activity?'))], [true, ['/repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&direction=desc&per_page=10']]);
    const unpushed = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({ ...relRoutes, '/repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&': { ok: false, error: 'HTTP 403' } }) });
    te('⛔ a failed push read is a GAP that names the read, and the pull is a row — the skip is never assumed', [unpushed.gaps.some((g) => g.startsWith('#39794: pushes (HTTP 403)')), owedReviewRows(unpushed, { now: NOW }).filter((r) => r.pr === 39794).map((r) => [String(r.release).includes('no push on `changeset-release/main` was read'), renderRow(r).includes('UNREAD: pushes (HTTP 403)')]), releaseBotSkips(unpushed).length], [true, [[true, true]], 0]);
    const unlisted = readSnapshot({ repo: DEFAULT_REPO, board: DEFAULT_REPO, get: fake({ ...relRoutes, '/repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&': { ok: true, value: { message: 'x' } } }) });
    te('⛔ a push read answered with something that is no list is a GAP that names the read, never a list as read, and the pull is a row', [unlisted.gaps.filter((g) => g.includes('pushes (')), unlisted.pulls.find((p) => p.number === 39794).headPushes, owedReviewRows(unlisted, { now: NOW }).some((r) => r.pr === 39794)], [['#39794: pushes (GET /repos/objectstack-ai/objectstack/activity?ref=refs%2Fheads%2Fchangeset-release%2Fmain&direction=desc&per_page=10 answered object, not a list page) — who pushed the head is not known, so the release-bot skip is not judged and it stays listed'], null, true]);
  }

  battery('the hold: a live hold on this head holds (b) alone, (a) and (c) still fire; a new head clears it; at 24 hours it is listed, still WAIT');
  // The lane's "not this head yet", posted as the lane posts it: signature, then the one line.
  const LANE_SIG = `domain:ui#1 · os-bill · ${LANE}`;
  const holdRow = (head, at, id = 6472451890) => ({ id, created_at: at, body: `${LANE_SIG}\n\nContract-review-hold: \`${LANE}\` · head \`${head}\` · the stack still lands under it · until the last sibling PR merges` });
  const ripe = '2026-10-28T11:59:00Z'; // committed 61 minutes before NOW: (b) holds when nothing holds it
  const heldAt = '2026-10-28T12:10:00Z';
  const held = row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt)] });
  t('⭐ a live hold on the current head holds (b): a full round waited, no record, no claim ⇒ WAIT, not TAKE — and with no hold the same row is TAKE under (b)', held.status === 'WAIT' && held.trigger === 'none yet' && held.hold.state === 'live' && held.hold.holds === '(b) waited 61 min' && row({ headCommittedAt: ripe }).status === 'TAKE' && row({ headCommittedAt: ripe }).trigger === '(b) waited 61 min', JSON.stringify(held.hold));
  t('the row prints the hold: who holds, the comment, its age, the (b) it holds and until what', renderRow(held).includes(`hold live ${LANE} (6472451890, 0 h old, holds (b) waited 61 min) until the last sibling PR merges`), renderRow(held));
  t('⛔ a hold on an EARLIER head holds nothing — the head moved, (b) fires ⇒ TAKE', (() => { const r = row({ headCommittedAt: ripe, comments: [holdRow(HEAD2, heldAt)] }); return r.hold.state === 'stale' && r.status === 'TAKE' && r.trigger === '(b) waited 61 min' && r.hold.holds === null; })());
  t('⭐ (a) still fires under a live hold — the label or a hand-off on this head is the holding lane ending its hold ⇒ TAKE', row({ headCommittedAt: ripe, labels: [{ name: WAITING_LABEL }], comments: [holdRow(HEAD, heldAt)] }).trigger === '(a) label' && row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt), handoff(HEAD, '2026-10-28T12:40:00Z')] }).trigger === '(a) hand-off');
  t('(c) still fires under a live hold — a lane seat that is gone holds nothing', row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt)] }, [{ lane: 'repo:objectstack', seat: 5, intake: ['area:ux'], status: 'paused' }]).trigger === '(c) lane seat stood-down');
  t('⛔ an unreadable hold holds nothing ⇒ (b) fires, and the row names the hold comment as unreadable', (() => { const r = row({ headCommittedAt: ripe, comments: [{ id: 7701, created_at: heldAt, body: 'Contract-review-hold: soon' }] }); return r.hold.state === 'unreadable' && r.status === 'TAKE' && renderRow(r).includes('hold unreadable (7701)'); })());
  // A later comment quoting the template line at a line start (a round record, a seat note, a review) is unreadable.
  const quotedTemplate = { id: 7701, created_at: '2026-10-28T12:40:00Z', body: `triage#1 · os-zhuang · ${TRIAGE}\n\nRound record: lanes hold a head with\n- \`${CONTRACT_REVIEW_HOLD_TEMPLATE}\`` };
  const voided = row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt), quotedTemplate] });
  t('⭐ an unreadable hold line NEWER than a live hold on this head voids nothing — the row stays WAIT under the live hold and PRINTS the unreadable line by comment id; the control (no such line) is WAIT with no mark', voided.status === 'WAIT' && voided.trigger === 'none yet' && voided.hold.state === 'live' && voided.hold.id === 6472451890 && voided.hold.holds === '(b) waited 61 min' && voided.hold.unreadable.length === 1 && voided.hold.unreadable[0].id === 7701 && renderRow(voided).includes('until the last sibling PR merges ⚠️ 1 unreadable hold line(s) (7701)') && held.status === 'WAIT' && held.hold.unreadable.length === 0 && !renderRow(held).includes('unreadable'), renderRow(voided));
  t('a hold changes neither a live claim (HELD) nor a record on this head (DONE)', row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt), claimRow(TRIAGE, HEAD, '2026-10-28T12:18:56Z', `triage#1 · os-zhuang · ${TRIAGE}`)] }).status === 'HELD' && row({ headCommittedAt: ripe, comments: [holdRow(HEAD, heldAt), recordRow(HEAD)] }).status === 'DONE');
  const aged = row({ headCommittedAt: '2026-10-27T08:00:00Z', comments: [holdRow(HEAD, '2026-10-27T13:00:00Z')] });
  t('⭐ at 24 hours the hold reads overdue and STILL holds — the row stays WAIT, no fifth status — and the row is LISTED for the round record', aged.status === 'WAIT' && aged.hold.state === 'live' && aged.hold.overdue === true && aged.hold.listed === true && renderRow(aged).includes('⏳ HOLD 24 h old — list it in the triage round record'), renderRow(aged));
  const report = renderReport([aged], { repo: DEFAULT_REPO, now: NOW, read: { pulls: 1, drafts: 1 }, gaps: [] });
  t('⭐ the report lists it under the rows: the PR, the holder, when it was posted, its age and the condition', report.some((l) => l.startsWith('⏳ 1 hold(s) 24 h or older keep a PR waiting')) && report.includes(`  - #27136 held by ${LANE} since 2026-10-27T13:00:00Z (24 h old) until the last sibling PR merges`), report.join(' | '));
  t('under 24 hours nothing is listed; an overdue hold on a DONE or HELD row is not listed — nothing waits on it', held.hold.listed === false && !renderReport([held], { repo: DEFAULT_REPO, now: NOW, read: { pulls: 1, drafts: 1 }, gaps: [] }).some((l) => l.startsWith('⏳')) && row({ headCommittedAt: '2026-10-27T08:00:00Z', comments: [holdRow(HEAD, '2026-10-27T13:00:00Z'), recordRow(HEAD)] }).hold.listed === false && row({ headCommittedAt: '2026-10-27T08:00:00Z', comments: [holdRow(HEAD, '2026-10-27T13:00:00Z'), claimRow(TRIAGE, HEAD, '2026-10-28T12:18:56Z', `triage#1 · os-zhuang · ${TRIAGE}`)] }).hold.listed === false);
  t('⛔ a live hold whose age cannot be timed is LISTED as unknown, never dropped as young', (() => { const r = row({ headCommittedAt: ripe, comments: [{ id: 9, body: holdRow(HEAD, heldAt).body }] }); return r.status === 'WAIT' && r.hold.overdue === null && r.hold.listed === true && renderRow(r).includes('⏳ HOLD age unknown'); })());
  const holdJson = [];
  main(['--repo', DEFAULT_REPO, '--json', '--now', '2026-10-28T13:00:00Z'], { get: fake({ ...routes, '/repos/objectstack-ai/objectstack/issues/27136/comments': { ok: true, value: [holdRow(HEAD, '2026-10-27T13:00:00Z')] } }), log: (l) => holdJson.push(l) });
  t('--json carries the hold on the row, live and listed, through the one live reader — the status still one of the four', (() => { const r = JSON.parse(holdJson.join('\n')).rows[0]; return r.pr === 27136 && r.status === 'WAIT' && r.hold.state === 'live' && r.hold.listed === true && r.hold.session === LANE && STATUS_ORDER.includes(r.status); })());
  t('⛔ the status vocabulary stays exactly four, in order — a hold is the lane\'s own WAIT', STATUS_ORDER.join() === 'TAKE,WAIT,HELD,DONE');

  battery('the decision box: each open needs-user-decision card\'s analysis tier on its newest carrier — at tier, below, missing, unjudged — whether it is still current, and what the seat does with it');
  {
    const BOT = FLEET_BOT_LOGIN;
    const DSIG = 'repo:objectstack@os-example · os-example · session_01DecisionSeatFixture3Q';
    const analysisBody = (tier, extra = '') => `${DSIG}\n## 维护者速读\n- 问题:一句话。\n\n${tier === null ? '' : `Served-tier: \`${tier}\`\nAnalysed-by: \`session_01AnalysisFixture9Qx\`\n`}\nos-decision-facets\n- ① 项目长远合理性:不扩大特例。\n${extra}`;
    const card = (o = {}) => ({ number: 38624, title: 'A decision', created_at: '2026-11-29T08:00:00Z', user: { login: BOT }, body: analysisBody(null), ...o });
    const cmt = (id, at, body, login = BOT) => ({ id, created_at: at, user: { login }, body });
    const AT = 'CONTRACT_REVIEW_TIER';
    const delta = (id, at, tier = AT) => cmt(id, at, `${DSIG}\n## Re-analysis for the decision: x\n\nServed-tier: \`${tier}\`\nAnalysed-by: \`session_01AnalysisFixture9Qx\`\n\nPer facet: same.`);
    const ruling = (id, at) => cmt(id, at, `${DSIG}\nRuling: batch #9 item 2 · letter A · maintainer 「同意」 2026-11-30T10:00Z`);
    const r1 = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z')]);
    t('⭐ AT TIER and CURRENT — a delta re-analysis carrying the pair, nothing after it ⇒ present as it stands, premise re-check; the comment named', r1.state === 'at-tier' && r1.carrier.id === 7301 && r1.current.state === 'current' && r1.act === DECISION_ACT_PRESENT && r1.analysedBy === 'session_01AnalysisFixture9Qx', JSON.stringify(r1));
    const r2 = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), ruling(7302, '2026-11-30T10:05:00Z')]);
    t('⛔ a RULING comment after the carrier makes the analysis stale, and the row names the ruling', r2.tier === 'at-tier' && r2.current.state === 'stale' && r2.current.reasons[0].includes('7302'));
    // The `ruled` state: a card still under a ruling owes its EXIT, never a re-run (H73's reading, one reader).
    const NOWD = Date.parse('2026-11-30T22:05:00Z');
    const boxCard = (o = {}) => card({ labels: [{ name: DECISION_INBOX_LABEL }, { name: 'area:data' }], ...o });
    const rr = decisionAnalysisRow(boxCard(), [delta(7301, '2026-11-30T09:00:00Z'), ruling(7302, '2026-11-30T10:05:00Z')]);
    t('⭐ ruled (1): a `Ruling ·` comment after the analysis ⇒ `ruled`, the act names the EXIT and the ruling id — never a re-run', rr.state === 'ruled' && rr.ruled.id === '7302' && rr.act === 'ruled — exit owed, Ruling-ref 7302' && !rr.act.includes('re-run'), JSON.stringify(rr));
    t('ruled (1): the row prints the ruling\'s age, its recorder and the lane seat that owns the exit', ['ruling comment 7302', '~12h old', 'recorded by repo:objectstack@os-example', 'exit owed by the lane seat whose post names `area:data`', 'ruled — exit owed, Ruling-ref 7302'].every((x) => renderDecisionRow(rr, NOWD).includes(x)), renderDecisionRow(rr, NOWD));
    const rb = decisionAnalysisRow(boxCard({ body: `Ruled: 7302999 · letter A · 2026-11-30T10:05Z\n${analysisBody(AT)}` }), []);
    t('⭐ ruled (2): a body `Ruled:` line ⇒ `ruled`, the act names the exit by that id', rb.state === 'ruled' && rb.ruled.source === 'body' && rb.act === 'ruled — exit owed, Ruling-ref 7302999' && renderDecisionRow(rb, NOWD).includes('body `Ruled: 7302999`'), JSON.stringify(rb));
    const rp = decisionAnalysisRow(boxCard({ body: `${analysisBody(null)}\nPrior rulings on this card: 7302 — letter A ruled the old question; this is a new one.` }), [delta(7301, '2026-11-30T09:00:00Z'), ruling(7302, '2026-11-30T10:05:00Z')]);
    t('⛔ ruled (3): a `Prior rulings on this card:` line naming that ruling ⇒ NOT ruled, the row reads as before (stale ⇒ re-run)', rp.state === 'at-tier' && rp.ruled === null && rp.current.state === 'stale' && rp.act === DECISION_ACT_RERUN, JSON.stringify(rp));
    t('ruled (3) control: …and the body-record form named on that line reads as before too, while a line naming a DIFFERENT ruling stays ruled', decisionAnalysisRow(boxCard({ body: `Ruled: 7302999 · letter A · 2026-11-30T10:05Z\n${analysisBody(AT)}\nPrior rulings on this card: 7302999 — old question.` }), []).act === DECISION_ACT_RERUN && decisionAnalysisRow(boxCard({ body: `${analysisBody(null)}\nPrior rulings on this card: 7200 — another.` }), [delta(7301, '2026-11-30T09:00:00Z'), ruling(7302, '2026-11-30T10:05:00Z')]).state === 'ruled');
    const rc = decisionAnalysisRow(boxCard(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7306, '2026-11-30T10:00:00Z', `${DSIG}\n\nClaim: PM loop round 4\nRuling-ref: 7300000001`), cmt(7307, '2026-11-30T10:30:00Z', `${DSIG}\nTriage: lands in area:data · p2\nRuling-ref: 7300000002 · the grade`)]);
    t('⛔ ruled (4): a claim and an audit citing `Ruling-ref:` BELOW their first content line do not make the card ruled', rc.state === 'at-tier' && rc.ruled === null && rc.act === DECISION_ACT_PRESENT, JSON.stringify(rc));
    const GRADE = `${DSIG}\nRuling-ref: priority:p2 · 2026-11-30T09:59Z · a grade set by the maintainer.`;
    const rg = decisionAnalysisRow(boxCard(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7309, '2026-11-30T10:00:00Z', GRADE)]);
    const rg0 = decisionAnalysisRow(boxCard(), [cmt(7309, '2026-11-30T08:00:00Z', GRADE), delta(7301, '2026-11-30T09:00:00Z')]);
    t('⛔ ruled: a first-line `Ruling-ref:` citing NO comment id (a maintainer-set grade, `filing-gate.md`) on a box card is no ruling — it keeps its tier reading, after the carrier or before it', rg.state === 'at-tier' && rg.ruled === null && rg.act === DECISION_ACT_RERUN && rg0.state === 'at-tier' && rg0.ruled === null && rg0.act === DECISION_ACT_PRESENT, JSON.stringify([rg.state, rg.act, rg0.state, rg0.act]));
    t('ruled control: …while the same box card under a first-line `Ruling-ref:` citing a comment id reads ruled', decisionAnalysisRow(boxCard(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7309, '2026-11-30T10:00:00Z', `${DSIG}\nRuling-ref: 7300000003 · maintainer 「不做」`)]).state === 'ruled');
    t('ruled: a first-line `Ruling-ref:` comment IS a ruling record ⇒ ruled, and a card with no area names triage, never a lane', (() => { const r = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7308, '2026-11-30T10:00:00Z', `${DSIG}\nRuling-ref: 7300000003 · maintainer 「不做」`)]); return r.state === 'ruled' && r.ruled.shape === 'ruling-ref' && r.act.endsWith('7308') && renderDecisionRow(r, NOWD).includes('triage routes it first'); })());
    t('⛔ ruled: a ruling comment by an UNTRUSTED author is never read — the binding the carrier is read through', decisionAnalysisRow(boxCard(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7302, '2026-11-30T10:05:00Z', ruling(7302, 'x').body, 'drive-by')]).state === 'at-tier');
    t('ruled: the report counts `ruled` rows APART and lists them first', (() => { const lines = renderDecisionReport(decisionRows({ cards: [{ ...boxCard({ number: 38001, body: analysisBody(AT) }), comments: [] }, { ...boxCard({ number: 38002 }), comments: [delta(7301, '2026-11-30T09:00:00Z'), ruling(7302, '2026-11-30T10:05:00Z')] }] }), { repo: DEFAULT_REPO, now: NOWD, gaps: [] }); return lines[0].includes('1 ruled (exit owed, never re-run), 1 at tier and current') && lines[0].includes(', 0 to re-run at tier') && lines[2].startsWith('#38002  ruled'); })());
    t('…while a ruling BEFORE it (a card back in the box, re-analysed since) leaves it current', decisionAnalysisRow(card(), [ruling(7300, '2026-11-30T08:00:00Z'), delta(7301, '2026-11-30T09:00:00Z')]).current.state === 'current');
    t('⛔ a body `Ruled:` record stamped after the carrier makes it stale; an unstamped one counts as after (the safe direction)', decisionAnalysisRow(card({ body: `Ruled: 7302999 · letter A · 2026-11-30T10:05Z\n${analysisBody(null)}` }), [delta(7301, '2026-11-30T09:00:00Z')]).current.state === 'stale' && decisionAnalysisRow(card({ body: `Ruled: 7302999 · letter A\n${analysisBody(null)}` }), [delta(7301, '2026-11-30T09:00:00Z')]).current.state === 'stale');
    t('⛔ the body\'s newest stamp at or after a comment carrier\'s minute is a body written since ⇒ stale; an older stamp is not', decisionAnalysisRow(card({ body: analysisBody(null, 'Refreshed 2026-11-30T09:00Z.') }), [delta(7301, '2026-11-30T09:00:30Z')]).current.state === 'stale' && decisionAnalysisRow(card({ body: analysisBody(null, 'Read at 2026-11-29T07:00Z.') }), [delta(7301, '2026-11-30T09:00:30Z')]).current.state === 'current');
    t('⭐ the line in the BODY is the carrier when no comment carries one — at tier and current with no ruling', (() => { const r = decisionAnalysisRow(card({ body: analysisBody(AT) }), []); return r.state === 'at-tier' && r.carrier.where === 'body' && r.act === DECISION_ACT_PRESENT; })());
    const r3 = decisionAnalysisRow(card({ body: analysisBody('TIER_DEFAULT') }), []);
    t('⭐ BELOW TIER — `TIER_DEFAULT` ⇒ re-run at tier', r3.state === 'below-tier' && r3.act === DECISION_ACT_RERUN);
    const r4 = decisionAnalysisRow(card(), []);
    t('⭐ MISSING — an analysis with no line ⇒ re-run, and the row says the card does carry an analysis', r4.state === 'missing' && r4.carrier === null && r4.analysis === true && r4.act === DECISION_ACT_RERUN && renderDecisionRow(r4).includes('analysis carries no Served-tier'));
    t('…and a card with no analysis at all says so', renderDecisionRow(decisionAnalysisRow(card({ body: `${DSIG}\nA plain question.` }), [])).includes('no analysis found on the card'));
    t('⭐ the NEWEST carrier governs, both ways — an at-tier body under a TIER_DEFAULT delta is below tier, and the reverse is at tier', decisionAnalysisRow(card({ body: analysisBody(AT) }), [delta(7301, '2026-11-30T09:00:00Z', 'TIER_DEFAULT')]).state === 'below-tier' && decisionAnalysisRow(card({ body: analysisBody('TIER_DEFAULT') }), [delta(7301, '2026-11-30T09:00:00Z')]).state === 'at-tier');
    // A later analysis with no line of the pair supersedes the older carrier (#38874 N-a): the newest ANALYSIS governs.
    const bare = (id, at) => cmt(id, at, `${DSIG}\n## Re-analysis\n\nos-decision-facets\n- ① 项目长远合理性:changed.\n\nThis seat now recommends **B**.`);
    const r5 = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), bare(7303, '2026-11-30T11:00:00Z')]);
    t('⛔ a NEWER analysis with no line supersedes the at-tier carrier ⇒ missing, re-run; the row names both comments', r5.state === 'missing' && r5.carrier === null && r5.act === DECISION_ACT_RERUN && r5.uncarried?.id === 7303 && r5.uncarried?.supersedes === 7301 && renderDecisionRow(r5).includes('newer analysis on comment 7303') && renderDecisionRow(r5).includes('line on comment 7301'), JSON.stringify(r5));
    t('…while a newer comment that is no analysis (a plain note) leaves the carrier governing', decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), cmt(7304, '2026-11-30T11:00:00Z', `${DSIG}\nPremise re-checked: holds.`)]).act === DECISION_ACT_PRESENT);
    // A maintainer ruling recorded on its first content line as `Ruling-ref:` (#38874 N-b, e.g. a grade ruling).
    const ref = (id, at, first) => cmt(id, at, `${DSIG}\n\n${first}\nQuestion, verbatim: 「x」`);
    t('⛔ a comment whose FIRST content line is `Ruling-ref:` after the carrier is a ruling ⇒ stale, and the reason says so', (() => { const r = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), ref(7305, '2026-11-30T10:00:00Z', 'Ruling-ref: priority:p2 · 2026-11-30T09:59Z · a grade set by the maintainer.')]); return r.current.state === 'stale' && r.current.reasons[0].includes('7305') && r.current.reasons[0].includes('Ruling-ref'); })());
    t('…while a claim that CITES a ruling on a later line is not one ⇒ still current', decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z'), ref(7306, '2026-11-30T10:00:00Z', 'Claim: PM loop round 4\nRuling-ref: 7300000001')]).current.state === 'current' && isRulingRefComment(`${DSIG}\n**Ruling-ref:** 7303021478`) && !isRulingRefComment('Claim: x\nRuling-ref: 1'));
    // The refresh order the rule states (#38874 N-c): body first, the delta in a LATER minute; the same minute reads stale.
    t('⭐ body refreshed first, delta posted in a later minute ⇒ current; the same minute ⇒ stale (stamps read to the minute, the safe direction)', decisionAnalysisRow(card({ body: analysisBody(null, 'Refreshed 2026-11-30T09:00Z.') }), [delta(7301, '2026-11-30T09:01:10Z')]).current.state === 'current' && decisionAnalysisRow(card({ body: analysisBody(null, 'Refreshed 2026-11-30T09:01Z.') }), [delta(7301, '2026-11-30T09:01:50Z')]).current.state === 'stale');
    t('⛔ the author binding: an at-tier delta by an untrusted author is never the carrier, and the drop is counted and printed', (() => { const r = decisionAnalysisRow(card(), [delta(7301, '2026-11-30T09:00:00Z')].map((c) => ({ ...c, user: { login: 'drive-by' } }))); return r.state === 'missing' && r.ignored === 1 && renderDecisionRow(r).includes('1 comment(s) by an untrusted author not read'); })());
    t('⛔ …and a body by an untrusted author is not read either', (() => { const r = decisionAnalysisRow(card({ body: analysisBody(AT), user: { login: 'drive-by' } }), []); return r.state === 'missing' && r.bodyRead === false && renderDecisionRow(r).includes('body by an untrusted author not read'); })());
    t('⛔ a `## Contract review` record on the card is not an analysis\'s carrier', decisionAnalysisRow(card(), [recordRow(HEAD)]).state === 'missing');
    t('⛔ a thread that could not be read is UNJUDGED, never missing', decisionAnalysisRow(card(), null).state === 'unjudged');
    const boxPaths = [];
    const boxGet = (path) => {
      boxPaths.push(path);
      if (path.startsWith('/repos/objectstack-ai/objectstack/issues?')) return { ok: true, value: [card({ body: analysisBody(AT) }), card({ number: 38700, title: 'Lost thread' }), { number: 1, pull_request: {} }] };
      if (path.startsWith('/repos/objectstack-ai/objectstack/issues/38624/comments')) return { ok: true, value: [] };
      return { ok: false, error: 'HTTP 502' };
    };
    const out = [];
    const code = main(['--decisions', '--now', '2026-12-01T00:00:00Z'], { get: boxGet, log: (l) => out.push(l) });
    t('the report states its SCOPE — one repository, and how to read another (#38874 N-f)', renderDecisionReport([], { repo: 'objectstack-ai/objectstack', now: Date.parse('2026-12-01T00:00:00Z'), gaps: [] })[0].includes('this repository only'));
    t('the live read: the label listing through the one reader, a PR dropped, a failed thread a GAP and its card unjudged, exit 0', code === EXIT_OK && boxPaths[0].includes(`labels=${encodeURIComponent(DECISION_INBOX_LABEL)}`) && boxPaths[0].includes('state=open') && out.some((l) => l.startsWith('#38700  unjudged')) && out.some((l) => l.includes('sweep INCOMPLETE')) && !out.some((l) => l.startsWith('#1 ')), out.join(' | '));
    t('the report: re-run rows first, the present row last, and the bound on body edits printed', (() => { const i = out.findIndex((l) => l.startsWith('#38700')); const j = out.findIndex((l) => l.startsWith('#38624')); return i > 0 && j > i && out[j].endsWith('A decision') && out[j].includes(DECISION_ACT_PRESENT) && out.some((l) => l.includes('a body edit that writes no stamp is not seen')); })(), out.join(' | '));
  }

  // Floor: the opened set equals the declared set, each battery at or above its pin.
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) cases.push({ name: `SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`, ok: false });
  for (const [name, n] of seen) if (!declared.includes(name)) cases.push({ name: `battery "${name}" registered ${n} case(s) but is not declared`, ok: false });
  for (const name of declared) {
    const n = seen.get(name) ?? 0;
    if (n < SELF_TEST_BATTERIES[name]) cases.push({ name: `battery "${name}" registered ${n} case(s), below its floor of ${SELF_TEST_BATTERIES[name]} — cases stopped running`, ok: false });
  }

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  if (failed.length > 0) {
    console.error(`✗ check-owed-reviews self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return 1;
  }
  console.log(
    `✓ check-owed-reviews self-test: ${cases.length} cases pass in ${declared.length} batteries (the owed face from paths, `
      + 'the Clause-② line and the label, drafts included; the record on this head, an earlier head, none, unjudged, read by the queue guard\'s author binding with its verdict lines counted; '
      + 'the (a) / (b) / (c) triggers and the taker — the seat a hand-off names, an L2 seat on the delta of its own record, else the lane seat, never triage; claims holding and lapsing, the earliest live claim holding; the two live drafts as TAKE; '
      + 'every read through one reader with failures as gaps; the report, exit 0; the release bot\'s Version Packages PR skipped and named, listed when one head commit is not the bot\'s or another account pushed the head; a lane\'s live hold holding (b) alone, '
      + 'cleared by a new head, an unreadable hold line voiding nothing and printed, listed at 24 hours and still WAIT; '
      + 'the decision box — each analysis\'s tier on its newest trusted carrier, at tier, below, missing or unjudged, a newer analysis with no line reading missing, stale after a ruling (a first-line `Ruling-ref:` too) or a body written since, `ruled` while still under a ruling the `Prior rulings on this card:` line does not name — exit owed, never re-run — and present-as-it-stands only at tier and current).',
  );
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--self-test') {
    let code;
    try {
      code = selfTest();
    } catch (error) {
      console.error(`\n✗ check-owed-reviews self-test threw: ${String(error?.stack ?? error)}\n`);
      process.exit(1);
    }
    if (!selfTestReachedVerdict) {
      console.error(
        '\n✗ check-owed-reviews self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
    process.exit(code);
  }
  process.exit(main(argv));
}
