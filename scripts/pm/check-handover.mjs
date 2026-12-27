#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-handover — the pre-handover check: a departing seat session may write its `⏳ vacant` body only when
 * this exits 0 (#23396, ruling 6162084315, letter A).
 *
 *   node scripts/pm/check-handover.mjs --session=session_01… --account=LOGIN [--since=ISO] [--repo=OWNER/NAME]
 *                                      [--stay-behind=#N[,#N…] --body-file=PATH]
 *   node scripts/pm/check-handover.mjs --inflight --paths=PATH[,PATH…] [--card=N] [--repo=OWNER/NAME]
 *   node scripts/pm/check-handover.mjs --probe        # can the live read run HERE? (no board read)
 *   node scripts/pm/check-handover.mjs --self-test    # offline, no network, no token
 *
 * ## What it refuses, and the exact strings each predicate keys on
 *
 * The handover checklist (`.claude/skills/pm-dispatch/references/seat-post-protocol.md`, 交接收尾清单) gained
 * three steps on that ruling; two of them are mechanical, and these are their readings on the LIVE board:
 *
 *   (a) CLAIM UNRELEASED  an OPEN issue labelled `pm:dispatched`, whose assignees include `--account`, whose
 *                         NEWEST `Claim:` comment (`CLAIM_COMMENT_MARKER`, read through `markerMatches`) carries
 *                         `--session`, and after which no `Release:` comment (`RELEASE_COMMENT_MARKER`) carrying
 *                         `--session` was written. The release is an explicit act — `Release:` line plus the
 *                         assignee cleared in one write (`state-machine.md`, 释放者) — and a card the departing
 *                         session still holds this way is the measured half-state: the devx seat clocked out
 *                         with #23193 at `pm:dispatched`, its own assignee on it, and no `Release:`.
 *   (b) DECISION NOT IN   an OPEN issue on which the departing session's LATEST comment authored by
 *       THE INBOX         `objectstack-fleet[bot]` and carrying `--session` contains the four-facet marker
 *                         (`DECISION_FACET_MARKER`, `os-decision-facets`, read by `hasDecisionFacetMarker` over
 *                         the comment with its code blanked — `stripMarkdownCode` — so the plain line and its
 *                         HTML-comment form both read while a QUOTATION in code does not), with no ruling comment (`check-prior-rulings.mjs`'s `classifyRulingComment`)
 *                         newer than it, and whose state labels (`PM_EXCLUSIVE_STATE_LABELS`, the six
 *                         mutually exclusive states of `SKILL.md`) are anything but `needs-user-decision` alone.
 *
 * The sign-off hand-back rule (`seat-post-protocol.md`, 交接收尾清单 step 2) names one refusal inside (a);
 * `seat-lifecycle.md` 离任留守 narrows (a)'s stay-behind (section below):
 *
 *   (a′) NEEDS_DECISION   a card (a) holds whose NEWEST `os-dev-report` (`latestDevReport`, the patrol's newest-of
 *        HELD             reading) is newer than the claim and declares `"status": "needs_decision"`, while the card
 *                         is not `needs-user-decision`. Refused under its own name because its remedy differs: a
 *                         card whose dev asked a question is handed to the decision box, ⛔ never back to `pm:queue`,
 *                         where the question reaches no maintainer — the measured shape left such a card
 *                         `pm:dispatched` under a seat that had gone home.
 *
 * Two readings in those definitions go past the order's literal spelling, and both are why the check can be
 * passed by a seat that did everything right:
 *
 *   - (a) is scoped by the CLAIM, not by the assignee alone. Accounts are shared across seats, so a card at
 *     `pm:dispatched` under the departing account may be held by ANOTHER live session under the same login; the
 *     identity record is the `Claim:` comment (AGENTS.md, the claim rule), so "the departing session holds it"
 *     is read there. A card under the account whose newest claim names another session is LISTED, not refused;
 *     so is one with no claim at all (H2's half-state, which this check cannot attribute).
 *   - (b) declines a card whose ruling was recorded after the analysis. The director records `Ruling:` on the
 *     card and moves its state; the departing seat's analysis is then still its latest comment there, and the
 *     literal predicate would refuse every handover that followed a ruling made the ordinary way.
 *
 * ## What it reads, and the coverage it states
 *
 *   (a) every open `pm:dispatched` card (`pmLabelListingPath`, paged to exhaustion under the patrol's own
 *       `OPEN_LISTING_PAGE_CEILING`) and, for each one assigned to `--account`, its whole comment thread.
 *   (b) the repository's comment stream (`GET /repos/{repo}/issues/comments?since=…`) from `--since` (default:
 *       the last `DEFAULT_WINDOW_HOURS` hours), and for each card whose latest session comment carries the
 *       marker, the card itself. A session comment older than the window is UNREAD, and the verdict says so;
 *       pass `--since` at the seating time the seat post registers to cover a longer shift.
 *   (c) only when a held card is declared a stay-behind: the board's open pulls (one paged listing), then each pull
 *       that delivers such a card — its comment thread, and its timeline only when its labels and `auto_merge` did
 *       not already answer.
 *
 * A listing the ceiling bound, or a read that failed mid-run, is NOT a clean board (#4690): exit 4, never 0.
 *
 * ## Why a sibling and not a mode of `check-half-states.mjs`
 *
 * The ruling allows either. That file is REPORT-ONLY by its own header contract — "the workflow never fails a
 * build over findings" — and this one is a refusal whose whole point is a non-zero exit on a finding; a mode
 * flipping that contract inside a 35k-line patrol would be a second contract in one file. So the readers are
 * IMPORTED from it (and the ruling classifier from `check-prior-rulings.mjs`), ⛔ never restated here, and the
 * self-test pins that.
 *
 * ## Local, by ruling
 *
 * "Two local scripts, no CI time": no workflow runs this, and its `--self-test` is the author's and reviewer's
 * instrument. It writes nothing — every request below is a GET.
 *
 * ## What it cannot see, stated
 *
 * (b) keys on the facet marker, as ruled — and the round-2 ruling kept it so (Q2 → A): the two decision analyses the
 * card measured carried no marker, so (b) would not have fired on them; its recall is the four-facet filing duty's
 * (`decision-analysis.md`), and making the marker mandatory on a comment-anchored analysis is the director's card.
 *
 * The stay-behind reading asks whether the pull's NEWEST seat record is an ACCEPT, not whether that record was made
 * for the pull's current head (H69 patrols that half on Tier H). And (a′) reads HELD claims only: a card already
 * released to `pm:queue` while its dev's question is open has left (a)'s population; H52 (open questions unrouted)
 * is the reader that still sees it.
 *
 * ## A declared stay-behind is REPORTED only for an ACCEPTed pull that waits (round 2, Q1 → B; narrowed at sign-off)
 *
 * The default at sign-off is the hand-back (`seat-post-protocol.md`, 交接收尾清单 step 2): every claimed card goes
 * back to `pm:queue` in one write — `Release:` with `Resume-from:`, the assignee cleared, `pm:dispatched` →
 * `pm:queue`. Stay-behind (留守) is the one exception: a card whose pull request the seat has ACCEPTed and which now
 * waits on someone else. Such a card is still held at `pm:dispatched` under the seat's claim, and (a) reports it —
 * one `[stay-behind] #N` line — instead of refusing it, only when all three hold:
 *
 *   1. DECLARED TWICE  on the command line (`--stay-behind=#N[,#N…]`) and on the `Stay-behind:` line of the vacant
 *                      body about to be written (`--body-file=PATH`);
 *   2. ACCEPTED        an open pull request delivers the card (`deliveryEvidence`, the patrol's one reading of "this
 *                      pull delivers card N") and its NEWEST seat record (`## 席位核对`, `seat-record.mjs`) is ACCEPT;
 *   3. WAITING         that pull is in the merge queue (its timeline's newest queue event is `added_to_merge_queue`:
 *                      `enqueuerFromTimeline`, the queue guard's reading), has auto-merge armed (read only in this
 *                      finding-reducing direction, as H12 reads it), or awaits a human approval
 *                      (`pm:awaiting-merge` on the pull, the label the seat writes beside the approval request;
 *                      `needs-user-decision` is the decision-card inbox and never sits on a pull).
 *
 * Short of any one, it stays `[claim-unreleased]` and says which one failed; the measured half-state (#23193, never a
 * declared tail) is refused exactly as before, and a card (a′) names is refused whatever it declares.
 *
 *   - The body comes from `--body-file`, ⛔ not from the live seat post (`--seat=#N` was the other offer): step 5 of the
 *     checklist runs this BEFORE the vacant body is written, so at that moment the live post is still the seated body
 *     and carries no stay-behind line to read. The file is also the smaller of the two — no request.
 *   - The body must itself be VACANT (`seatPostVacancy`, imported from `post-stamped.mjs`, the one reading of it).
 *   - The stay-behind line is `STAY_BEHIND_LINE`: a line whose text, list marker and emphasis stripped, opens with
 *     `Stay-behind` or the protocol's `留守` / `留守登记` and a colon — measured `- **Stay-behind:** none.` on two live
 *     vacant bodies (#21118, #6024). Its cards are the `#N` (or `owner/name#N` naming the swept board) outside code
 *     on that line.
 *
 * ## `--inflight` — the dispatch-time in-flight check (`SKILL.md` 〈车道与域〉)
 *
 * The rule: before a dispatch, read the file surface each `pm:dispatched` card's claim declares and intersect it with
 * the surface about to be dispatched, locally — the seat used to retype that reading claim by claim. This mode is the
 * reading; the rule and what a hit means (queue behind it or yield, `area-lease.md` 重叠检查) stay in the rule text.
 * It shares (a)'s population and its paging (`readDispatched`): every open `pm:dispatched` card, every thread. Per card,
 * the NEWEST `Claim:` (`CLAIM_COMMENT_MARKER`) not followed by any `Release:`, its `File surface:` line (one line, or
 * an empty value and the list under it) and every later `Claim amendment`'s, in thread order; the code spans that are
 * paths, braces expanded, minus what a `Not …` / `No …` / `⛔ …` clause fences (`surfaceTokens`). Then each pair of a
 * dispatch entry and a claimed entry that could hold one file (`meetKind`: literal paths, directories, globs read
 * root-relative; a claimed bare file name reads anywhere and a claimed path fragment as a whole-segment suffix, a
 * dispatched one is the root file; a name against a directory or `DIR/**` is not judged, and is listed as NOT
 * COMPARED). The surface is read in thread order: a fence removes only what was declared at or before it. `--card=N` leaves the card being
 * dispatched out. ⛔ The overlap does not read open PRs' diffs — `overlap-check.mjs` is that reading — nor a surface written in
 * prose with no path in it: such a claim is named, and the run exits 5, never 0. A key qualified in parentheses
 * (`File surface (PR 1):`) is the same key, and every such line of one comment is read.
 *
 * Beside the verdict, INFORMATIONAL and never changing the exit: each held claim's WIDTH (`surfaceWidth`: `wide` = a
 * top-level directory, a whole package or a package-wide `**`; `dir` = a sub-directory; `file`), and, for a claim
 * whose card an open pull delivers (`claimPulls`), its RECONCILIATION against that pull's file list (`reconcileClaim`):
 * EXCESS = claimed and untouched, BREACH = touched and unclaimed, with tests beside a claimed file, generated outputs
 * and changesets implicit. Those reads are GETs too; one that fails prints NOT MEASURED on its row, ⛔ never silence
 * and never a clean line, and never the exit 4 that belongs to the overlap reading.
 *
 * Exit: 0 handover clear (`--inflight`: no claimed surface meets) · 1 usage · 2 REFUSED (a finding; `--inflight`: an
 * OVERLAP, each pair named) · 3 PREREQUISITE NOT MET (no route; nothing read) · 4 the read failed or was truncated
 * (no verdict) · 5 `--inflight` only: no readable surface meets, but a held claim's surface names no path.
 */

import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from '../invoked-as.mjs';
import {
  CLAIM_COMMENT_MARKER,
  DECISION_FACET_MARKER,
  DECISION_INBOX_LABEL,
  GOVERNED_PR_AWAITING_MERGE_LABEL,
  OPEN_LISTING_PAGE_CEILING,
  OS_DEV_REPORT_MARKER,
  PM_EXCLUSIVE_STATE_LABELS,
  PROXY_FLAG,
  RELEASE_COMMENT_MARKER,
  SEAT_SESSION_ID,
  claimedBranches,
  classifyTransportProbe,
  deliveryEvidence,
  describeTransportRoute,
  devReportPayloadCandidates,
  hasDecisionFacetMarker,
  labelNames,
  latestDevReport,
  latestMarkedComment,
  markerMatches,
  pmLabelListingPath,
  proxyRearmPlan,
  readSignatureLine,
  resolveSweepRepo,
  signedSeatId,
  stripMarkdownCode,
  stripSignatureLine,
  withSeatNumbers,
} from './check-half-states.mjs';
import { enqueuerFromTimeline } from './check-governed-queue-guard.mjs';
import { classifyRulingComment } from './check-prior-rulings.mjs';
import { seatPostVacancy } from './post-stamped.mjs';
import { SEAT_RECORD_MARKER, seatRecordAccepts } from './seat-record.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
/** The checkout this file sits in — where `--inflight` reads the workspace globs and the generated-artifact register. */
const CHECKOUT_ROOT = resolve(dirname(SELF_PATH), '..', '..');
const API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';

export const EXIT_OK = 0;
export const EXIT_USAGE = 1;
export const EXIT_REFUSED = 2;
export const EXIT_PREREQUISITE_NOT_MET = 3;
export const EXIT_UNREAD = 4;

/** This tool's own re-exec guard — ⛔ never the patrol's name, whose inherited value would silence this one. */
export const PROXY_REARM_GUARD = 'OS_CHECK_HANDOVER_PROXY_REARMED';

/** The identity every relay write carries; (b) reads the departing session's comments by this author only. */
export const FLEET_BOT_LOGIN = 'objectstack-fleet[bot]';

/** (b)'s default window: a seat shift measured 41 h and 49 h in the two vacant bodies the card read; ×3 headroom. */
export const DEFAULT_WINDOW_HOURS = 168;

/** The comment stream's backstop — 20,000 comments; one 41-hour shift read 1,846. A bound that binds is exit 4. */
export const STREAM_PAGE_CEILING = 200;

// ---------------------------------------------------------------------------
// Pure core — every function below is offline and is what `--self-test` pins.
// ---------------------------------------------------------------------------

const carries = (body, session) => String(body ?? '').includes(session);
const stampOf = (row) => {
  const ms = Date.parse(row?.created_at ?? '');
  return Number.isFinite(ms) ? ms : null;
};
const isNewer = (a, b) => {
  const sa = stampOf(a);
  const sb = stampOf(b);
  return sa !== null && sb !== null && sa !== sb ? sa > sb : Number(a?.id ?? 0) > Number(b?.id ?? 0);
};

/**
 * Predicate (a) over one card and its whole thread (REST rows, thread order).
 * @returns {{ verdict: 'out'|'unclaimed'|'other-session'|'released'|'held', claim?: object, release?: object }}
 *   `held` is the refusal; `other-session` and `unclaimed` are listed, never refused.
 */
export function claimHolding(issue, comments, { session, account }) {
  if (issue?.pull_request || issue?.state !== 'open') return { verdict: 'out' };
  if (!labelNames(issue).includes('pm:dispatched')) return { verdict: 'out' };
  const login = String(account ?? '').toLowerCase();
  if (!(issue.assignees ?? []).some((a) => String(a?.login ?? '').toLowerCase() === login)) return { verdict: 'out' };
  const rows = Array.isArray(comments) ? comments : [];
  const newest = latestMarkedComment(rows, CLAIM_COMMENT_MARKER);
  if (newest === null) return { verdict: 'unclaimed' };
  const claim = rows[newest.index];
  if (!carries(claim?.body, session)) return { verdict: 'other-session', claim };
  const release = rows
    .filter((c) => carries(c?.body, session) && markerMatches(RELEASE_COMMENT_MARKER, String(c?.body ?? '')))
    .reduce((best, c) => (best === null || isNewer(c, best) ? c : best), null);
  if (release !== null && isNewer(release, claim)) return { verdict: 'released', claim, release };
  return { verdict: 'held', claim };
}

/**
 * The `status` an `os-dev-report` comment's payload declares, or `null` when the comment is no report or no payload
 * reads. WHERE a payload sits is the patrol's reading (`devReportPayloadCandidates`: fenced blocks, then an unfenced
 * object opening its own line), called rather than restated; only the field is read here.
 */
export function reportedStatus(body) {
  const text = String(body ?? '');
  if (!OS_DEV_REPORT_MARKER.test(text)) return null;
  for (const candidate of devReportPayloadCandidates(text)) {
    let doc;
    try {
      doc = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (doc && typeof doc === 'object' && !Array.isArray(doc) && typeof doc.status === 'string') return doc.status;
  }
  return null;
}

/**
 * (a′) over a card (a) HOLDS: the thread's newest `os-dev-report` (`latestDevReport`, the patrol's newest-of reading),
 * when it is newer than the claim and reports `needs_decision` while the card is not `needs-user-decision` — that
 * report's row; otherwise `null`. A report older than the claim belongs to an earlier dispatch, whose question was
 * answered before this claim was made.
 */
export function decisionReportHeld(issue, comments, claim) {
  if (labelNames(issue).includes(DECISION_INBOX_LABEL)) return null;
  const report = latestDevReport(comments);
  if (report === null || !isNewer(report.row, claim)) return null;
  return reportedStatus(report.row?.body) === 'needs_decision' ? report.row : null;
}

/**
 * Predicate (b) over one card, the departing session's fleet-bot comments on it, and every comment on it that the
 * stream holds (for the ruling-after test). `null` when the card is not pending a decision from this session, or
 * when it sits in the inbox alone; otherwise the row.
 */
export function decisionOutsideInbox(issue, sessionComments, cardComments) {
  if (issue?.pull_request || issue?.state !== 'open') return null;
  const mine = (Array.isArray(sessionComments) ? sessionComments : []).filter((c) => c?.user?.login === FLEET_BOT_LOGIN);
  const latest = mine.reduce((best, c) => (best === null || isNewer(c, best) ? c : best), null);
  if (latest === null || !carriesFacetMarker(latest.body)) return null;
  const ruled = (Array.isArray(cardComments) ? cardComments : []).find((c) => isNewer(c, latest) && classifyRulingComment(c?.body) !== null);
  if (ruled) return null;
  const labels = labelNames(issue);
  const states = PM_EXCLUSIVE_STATE_LABELS.filter((l) => labels.includes(l));
  if (states.length === 1 && states[0] === DECISION_INBOX_LABEL) return null;
  return { number: issue.number, title: issue.title ?? '', states, comment: latest };
}

/**
 * Does this comment CARRY the four-facet marker, rather than quote it? `hasDecisionFacetMarker` over the comment with
 * fenced and inline code blanked (`stripMarkdownCode`). H62's literal grep is right for a report-only reader, whose
 * accepted error is a quoting card read as clean; in a REFUSAL the same reading refuses a seat for quoting the token.
 * Measured on two days of the comment stream: the 20 real markers are a bare `os-decision-facets` line or its
 * HTML-comment wrapping, never in code; the 3 other hits are quotations in code (the reading, the ruling and the dev
 * report on #23396 — the last one refused a live run of this check before this reading existed).
 */
export function carriesFacetMarker(body) {
  return hasDecisionFacetMarker(stripMarkdownCode(String(body ?? '')));
}

/** The comment stream grouped by card number: the departing session's fleet-bot comments, and every comment. */
export function groupStream(stream, session) {
  const byCard = new Map();
  for (const c of Array.isArray(stream) ? stream : []) {
    const number = Number(String(c?.issue_url ?? '').split('/').pop());
    if (!Number.isInteger(number) || number <= 0) continue;
    if (!byCard.has(number)) byCard.set(number, { all: [], session: [] });
    const entry = byCard.get(number);
    entry.all.push(c);
    if (c?.user?.login === FLEET_BOT_LOGIN && carries(c?.body, session)) entry.session.push(c);
  }
  return byCard;
}

/** Cards whose latest session comment carries the marker — the only ones (b) buys a card read for. */
export function decisionCandidates(byCard) {
  const out = [];
  for (const [number, entry] of byCard) {
    if (entry.session.length === 0) continue;
    const latest = entry.session.reduce((best, c) => (best === null || isNewer(c, best) ? c : best), null);
    if (carriesFacetMarker(latest.body)) out.push(number);
  }
  return out.sort((a, b) => a - b);
}

/** A stay-behind registration line (`seat-post-protocol.md`: 留守登记 = one line), read after its list marker and emphasis. */
export const STAY_BEHIND_LINE = /^(?:stay-behind|留守(?:登记)?)[ \t]*[:：]/iu;

const STAY_BEHIND_CARD = /(?:^|[^\w&#/])#(\d+)(?!\w)|([\w.-]+\/[\w.-]+)#(\d+)(?!\w)/gu;

/**
 * What the vacant body about to be written declares as its stay-behind tails.
 * @returns {{ vacant: boolean, cards: Set<number>, lines: string[] }} — `cards` from every stay-behind line, code blanked.
 */
export function stayBehindDeclared(body, repo) {
  const raw = String(body ?? '');
  const cards = new Set();
  const lines = [];
  for (const line of stripMarkdownCode(raw).split('\n')) {
    const text = line.replace(/^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/u, '').replace(/^[*_]+/u, '');
    if (!STAY_BEHIND_LINE.test(text)) continue;
    lines.push(line.trim());
    for (const m of text.matchAll(STAY_BEHIND_CARD)) {
      if (m[1] !== undefined) cards.add(Number(m[1]));
      else if (String(m[2]).toLowerCase() === String(repo ?? '').toLowerCase()) cards.add(Number(m[3]));
    }
  }
  return { vacant: seatPostVacancy(raw).vacant, cards, lines };
}

/** `--stay-behind=#N[,#N…]` → card numbers, or the usage error. */
export function parseStayBehind(value) {
  const parts = String(value ?? '').split(',').map((p) => p.trim()).filter((p) => p !== '');
  const cards = [];
  for (const part of parts) {
    const m = /^#?(\d+)$/u.exec(part);
    if (!m) return { ok: false, error: `--stay-behind takes card numbers, \`#N[,#N…]\`; ${JSON.stringify(part)} is not one` };
    cards.push(Number(m[1]));
  }
  if (cards.length === 0) return { ok: false, error: '--stay-behind names no card' };
  return { ok: true, cards };
}

/**
 * Conditions 2 and 3 of a stay-behind over ONE open pull request that delivers the card. Pure; `timeline` is
 * `undefined` until it is read, and it is read only when the cheaper readings did not answer.
 * @returns {{ state: 'waiting', how: string } | { state: 'no-accept' } | { state: 'not-waiting' } | { state: 'needs-timeline' }}
 */
export function acceptedPullWait(pr, comments, timeline) {
  const rows = Array.isArray(comments) ? comments : [];
  const record = latestMarkedComment(rows, SEAT_RECORD_MARKER);
  if (record === null || !seatRecordAccepts(rows[record.index]?.body)) return { state: 'no-accept' };
  if (labelNames(pr ?? {}).includes(GOVERNED_PR_AWAITING_MERGE_LABEL)) {
    return { state: 'waiting', how: `awaiting a human approval (\`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` on the pull)` };
  }
  if (pr?.auto_merge != null) return { state: 'waiting', how: 'armed for auto-merge' };
  if (timeline === undefined) return { state: 'needs-timeline' };
  if (enqueuerFromTimeline(timeline).state === 'read') return { state: 'waiting', how: 'in the merge queue' };
  return { state: 'not-waiting' };
}

/** Why a declared stay-behind's pulls do not make it one — the sentence the refusal prints. */
export function waitShortfall(pulls) {
  if (!Array.isArray(pulls)) return 'no reading shows an ACCEPTed pull that waits';
  if (pulls.length === 0) return 'no open pull request delivers it';
  return pulls
    .map((p) =>
      p.state === 'no-accept'
        ? `pull #${p.number} carries no ACCEPT as its newest \`## 席位核对\` record`
        : `pull #${p.number} is ACCEPTed but is neither in the merge queue, armed for auto-merge, nor awaiting a human approval`,
    )
    .join('; ');
}

/**
 * The verdict over what the live read found — pure, so every arm is pinned offline. A held card is REPORTED only
 * when it is listed on the command line, declared on the vacant body's stay-behind line, AND its `wait` reading names
 * an ACCEPTed pull that waits; a held card carrying a `needs_decision` report (`decisionReport`, (a′)) is refused by
 * that name whatever it declares; every other held card, and every decision outside the inbox, is refused.
 */
export function handoverVerdict({ held = [], decisions = [], stayBehind = [], declared = new Set() } = {}) {
  const listed = new Set(stayBehind);
  const refused = [];
  const reported = [];
  for (const h of held) {
    const n = h.issue.number;
    const twice = listed.has(n) && declared.has(n);
    if (h.decisionReport) refused.push({ kind: 'needs-decision', ...h });
    else if (twice && h.wait) reported.push(h);
    else {
      const arm = twice ? 'not-waiting' : listed.has(n) ? 'listed-undeclared' : declared.has(n) ? 'declared-unlisted' : null;
      refused.push({ kind: 'held', ...h, stayBehind: arm });
    }
  }
  for (const row of decisions) refused.push({ kind: 'decision', row });
  const heldNumbers = new Set(held.map((h) => h.issue.number));
  return { exit: refused.length > 0 ? EXIT_REFUSED : EXIT_OK, refused, reported, notHeld: [...listed].filter((n) => !heldNumbers.has(n)) };
}

/** The `[stay-behind]` lines — printed on a clear run and beside a refusal alike. */
export function stayBehindText(reported) {
  return reported
    .map(
      (h) =>
        `  [stay-behind] #${h.issue.number} ${JSON.stringify(h.issue.title ?? '')} — held under this session's claim, declared on the ` +
        `vacant body's \`Stay-behind:\` line, and its pull #${h.wait?.pr} is ACCEPTed and ${h.wait?.how}: reported, not refused. ` +
        'The tail stays this session\'s to land.',
    )
    .join('\n');
}

// ---------------------------------------------------------------------------
// --inflight — the dispatch-time in-flight check: the file surfaces the open `pm:dispatched` claims declare,
// intersected locally with the surface about to be dispatched. Pure below; the reads are the live layer's.
// ---------------------------------------------------------------------------

/** `--inflight`'s own exit: no finding meets, but some held claim's surface names no path (read those by hand). */
export const EXIT_SURFACE_UNREAD = 5;

/** How many `inflight: ` self-test cases must register — the mode's battery floor (AGENTS.md, writing a `--self-test`). */
const INFLIGHT_CASE_FLOOR = 47;

/**
 * The claim template's `File surface:` key line (SKILL.md 〈模板与表〉), read one line at a time. A qualifier in
 * parentheses between the key and its colon — `File surface (PR 1):`, the measured spelling of a claim that splits its
 * surface by pull request — is the same key: group 1 is the value, group 2 the qualifier when one is written.
 */
export const FILE_SURFACE_LINE = /^[ \t]*(?:>[ \t]*)?(?:[-*+][ \t]+)?(?:\*\*)?`?File surface`?(?:\*\*)?(?:[ \t]*(\([^()\n]*\)))?(?:\*\*)?[ \t]*[:：](?:\*\*)?(.*)$/u;

/** A key line that ends a multi-line value — `Container & model:`, `Clause-②:` and the template's other keys. */
const NEXT_KEY_LINE = /^[ \t]*(?:>[ \t]*)?(?:\*\*)?`?[A-Z][^\s:：`*]*(?:[ \t][^\s:：`*]+){0,3}`?(?:\*\*)?[ \t]*[:：]/u;

/** A list item or an indented line under an EMPTY key value — the measured multi-line spelling of the surface. */
const CONTINUATION_LINE = /^(?:[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+\S|[ \t]+\S)/u;

/** The headline of an amendment to a claim (`Claim amendment: slice 2 · …`), which re-declares the surface. */
export const CLAIM_AMENDMENT_HEAD = /^[ \t>]*(?:\*\*)?Claim amendment\b/iu;

/**
 * The `File surface:` value of one comment, or `null` when it carries no such line. The value is the line's own text
 * and, when that is empty or ends the line in a list, every continuation line under it up to the next key or a blank
 * line — the measured multi-line spelling (`File surface:` then `- PATH: …` items).
 *
 * The FIRST surface line is read, as it always was; a later one is read too only when its key carries a qualifier
 * (`File surface (PR 2):`), the per-pull-request spelling, whose lines together are one claim's surface. A second
 * plain `File surface:` line is not read, so a claim that reads today reads exactly as it did.
 */
export function fileSurfaceValue(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  const values = [];
  for (let at = 0; at < lines.length; at++) {
    const key = FILE_SURFACE_LINE.exec(lines[at]);
    if (key === null || (values.length > 0 && key[1] === undefined)) continue;
    const parts = [key[2]];
    for (let i = at + 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === '' || NEXT_KEY_LINE.test(line) || !CONTINUATION_LINE.test(line)) break;
      parts.push(line);
    }
    values.push(parts.join('\n').trim());
  }
  return values.length === 0 ? null : values.join('\n');
}

/** `{a,b}` groups expanded, left to right, every combination. */
export function expandBraces(token) {
  const m = /\{([^{}]*,[^{}]*)\}/u.exec(token);
  if (!m) return [token];
  return m[1].split(',').flatMap((alt) => expandBraces(token.slice(0, m.index) + alt + token.slice(m.index + m[0].length)));
}

const hasExtension = (p) => /\.[A-Za-z][A-Za-z0-9]{0,7}$/u.test(p.split('/').pop() ?? '');

/**
 * Is a code-span token a PATH? No whitespace, no `:`/`#`/`=`/quotes/angle brackets (a seat, a `file:line`, a flag
 * value, a URL, a placeholder), not a flag, and either a slash in it or a file extension on its last segment.
 */
export function isPathToken(token) {
  const t = String(token ?? '');
  if (t === '' || /[\s:#=<>"'()`]/u.test(t) || t.startsWith('-')) return false;
  return t.includes('/') || hasExtension(t);
}

/** An EXCLUSION clause of the surface — it opens with `Not`, `No`, `none`, `never`, `except` or `⛔`. */
// A clause that bounds the surface FROM the outside (`No changes outside \`x\``) names x as surface, not as a fence.
const EXCLUSION_CLAUSE = /^[\s([*>-]*(?:⛔|(?:not|no|none|never|nor|except|excluding)\b)(?![^`\n]*\boutside\b)/iu;

/**
 * The paths a surface value names, split into what it INCLUDES and what an exclusion clause names (`Not
 * \`area-lease.md\`, not \`os-dev.md\`` — the measured spelling of a claim's fence). Clauses split at a sentence end
 * (`. ` or `; `) and at a line break; only code spans are read, braces expanded, a leading `./` dropped.
 * @returns {{ paths: string[], excluded: string[] }}
 */
export function surfaceTokens(value) {
  const paths = new Set();
  const excluded = new Set();
  for (const clause of String(value ?? '').split(/(?<=[.;])[ \t]+|\n/u)) {
    const into = EXCLUSION_CLAUSE.test(clause) ? excluded : paths;
    for (const m of clause.matchAll(/`([^`\n]+)`/gu)) {
      for (const raw of expandBraces(m[1].trim())) {
        const t = raw.replace(/^\.\//u, '').replace(/[,.;]+$/u, '');
        if (isPathToken(t)) into.add(t);
      }
    }
  }
  for (const t of excluded) paths.delete(t);
  return { paths: [...paths], excluded: [...excluded] };
}

// Brackets are literal: a Next.js route is `app/[lang]/docs/[[...slug]]/page.tsx`, and no claim uses a bracket class.
const GLOB_CHAR = /[*?]/u;
const staticPrefix = (p) => {
  const i = p.search(GLOB_CHAR);
  if (i < 0) return p;
  const cut = p.lastIndexOf('/', i);
  return cut < 0 ? '' : p.slice(0, cut + 1);
};
const globRegex = (p) =>
  new RegExp(
    `^${p
      .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
      .replace(/\*\*\/?|\*|\?/gu, (g) => (g.startsWith('**') ? (g.endsWith('/') ? '(?:.*/)?' : '.*') : g === '*' ? '[^/]*' : '[^/]'))}$`,
    'u',
  );

/**
 * HOW a dispatch entry meets a claimed entry — could one file be inside both? `null` when it cannot; else `'path'`,
 * `'name'` or `'suffix'`, the reading that met, printed beside the pair. A dispatch entry is a repo-relative path,
 * so a bare `package.json` there is the root file. A claimed entry is read three ways, in order:
 *
 *   path    root-relative: a literal path meets itself, its directories and everything under it; a glob meets a path
 *           it matches, a directory its static part lies under, and another glob whose static part shares a prefix;
 *   name    a claimed BARE file name (`own-door-bridge.ts`, no slash) is prose shorthand for that name anywhere: it
 *           meets a path or glob whose last segment is or matches it;
 *   suffix  a claimed path FRAGMENT (`lanes/director.md`, `references/contract-review.md`, the fleet's way of naming
 *           a skill file) meets a dispatch path ending in it on whole segments, a dispatch directory — bare or
 *           spelled `DIR/**`, one directory — that the fragment STARTS inside (its leading segments end the
 *           directory), a glob whose trailing segments match it, and a glob under a directory the fragment starts
 *           inside whose remainder matches the fragment's rest (`DIR/**` followed by `/*.md` answers as `DIR/**`).
 *
 * Where it cannot tell it does NOT report: a name against a `DIR/**` or a bare directory (whose contents this reader
 * cannot list — it would meet every claim that names a `package.json`) is no meeting, and `inflightVerdict` lists such
 * a claimed name as NOT COMPARED; a fragment that would sit DEEPER inside the directory, and a claimed fragment that is
 * itself a glob, are not judged either, and the clear line says so on every run.
 */
export function meetKind(dispatch, claimed) {
  const norm = (p) => String(p ?? '').replace(/^\.\//u, '').replace(/\/+$/u, '');
  const a = norm(dispatch);
  const b = norm(claimed);
  if (a === '' || b === '') return null;
  if (!String(claimed).replace(/^\.\//u, '').includes('/') && a.includes('/')) {
    const last = a.split('/').pop();
    if (!GLOB_CHAR.test(a)) return last === b || (GLOB_CHAR.test(b) && globRegex(b).test(last)) ? 'name' : null;
    return !/^\*\*$/u.test(last) && globRegex(last).test(b) ? 'name' : null;
  }
  if (rootMeets(a, b)) return 'path';
  if (!b.includes('/') || GLOB_CHAR.test(b)) return null;
  const segs = b.split('/');
  // A trailing `/**` is its directory here: `DIR` and `DIR/**` name one directory and answer alike.
  const dir = /\/\*\*$/u.test(a) && !GLOB_CHAR.test(a.slice(0, -3)) ? a.slice(0, -3) : null;
  if (dir !== null) {
    for (let k = 1; k < segs.length; k++) if (dir.endsWith(`/${segs.slice(0, k).join('/')}`)) return 'suffix';
    return null;
  }
  if (!GLOB_CHAR.test(a)) {
    if (a.endsWith(`/${b}`)) return 'suffix';
    if (hasExtension(a)) return null;
    for (let k = 1; k < segs.length; k++) if (a.endsWith(`/${segs.slice(0, k).join('/')}`)) return 'suffix';
    return null;
  }
  const tail = a.split('/').slice(-segs.length);
  if (tail.length === segs.length && !tail.includes('**') && globRegex(tail.join('/')).test(b)) return 'suffix';
  // A glob under a literal directory (`DIR/**/*.md`) answers as `DIR/**` does: the fragment's leading segments end
  // that directory, and its remaining segments match what the glob spells below it.
  const head = staticPrefix(a).replace(/\/$/u, '');
  const below = globRegex(a.slice(staticPrefix(a).length));
  for (let k = 1; k < segs.length; k++) if (head.endsWith(`/${segs.slice(0, k).join('/')}`) && below.test(segs.slice(k).join('/'))) return 'suffix';
  return null;
}

/** The root-relative reading of `meetKind` (its `path` arm). Pure. */
function rootMeets(a, b) {
  const ga = GLOB_CHAR.test(a);
  const gb = GLOB_CHAR.test(b);
  if (!ga && !gb) return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  if (ga && gb) {
    const sa = staticPrefix(a);
    const sb = staticPrefix(b);
    return sa.startsWith(sb) || sb.startsWith(sa);
  }
  const [glob, path] = ga ? [a, b] : [b, a];
  if (globRegex(glob).test(path)) return true;
  if (hasExtension(path)) return false;
  const head = staticPrefix(glob);
  return head.startsWith(`${path}/`) || `${path}/`.startsWith(head);
}

/** Does a dispatch entry meet a claimed entry, by any reading of `meetKind`? */
export const surfacesMeet = (dispatch, claimed) => meetKind(dispatch, claimed) !== null;

/** A claimed bare name against a dispatch entry `meetKind` cannot judge it against: a `DIR/**` glob or a bare directory. */
const notComparable = (dispatch, claimed) => {
  const d = String(dispatch).replace(/\/+$/u, '');
  return !String(claimed).includes('/') && String(dispatch).includes('/') && (/(?:^|\/)\*\*$/u.test(d) || (!GLOB_CHAR.test(d) && !hasExtension(d)));
};

// ---------------------------------------------------------------------------
// --inflight's width and reconciliation readings — INFORMATIONAL: neither changes the exit or the overlap verdict.
// ---------------------------------------------------------------------------

/** A path segment that names a FILE: a dot AFTER its first character, then an extension — `.claude` is a directory. */
const fileSegment = (seg) => /^.+\.[A-Za-z][A-Za-z0-9]{0,7}$/u.test(String(seg ?? ''));

/** The package globs a `pnpm-workspace.yaml` text lists under `packages:`, negations dropped. Pure; the live layer reads the checkout's file. */
export function workspacePackageGlobs(yaml) {
  const out = [];
  let inList = false;
  for (const line of String(yaml ?? '').split(/\r?\n/u)) {
    if (/^packages[ \t]*:/u.test(line)) {
      inList = true;
      continue;
    }
    if (!inList || /^[ \t]*(?:#.*)?$/u.test(line)) continue;
    if (/^\S/u.test(line)) break;
    const m = /^[ \t]+-[ \t]+['"]?([^'"#\s]+)['"]?/u.exec(line);
    if (m && !m[1].startsWith('!')) out.push(m[1].replace(/\/+$/u, ''));
  }
  return out;
}

/** A directory (no trailing slash) under the workspace globs: `'package'` when it is a package root, `'holds'` when packages sit under it, else null. */
const packageReading = (dir, workspace) =>
  workspace.some((g) => globRegex(g).test(dir)) ? 'package' : workspace.some((g) => staticPrefix(g).startsWith(`${dir}/`)) ? 'holds' : null;

/** A directory's width: top-level, a package or a directory holding packages is wide; anything deeper is `dir`. */
const directoryWidth = (dir, workspace, how) => {
  if (dir === '') return { width: 'wide', why: `${how} the whole repository`.trim() };
  if (!dir.includes('/')) return { width: 'wide', why: `${how} a top-level directory`.trim() };
  const pkg = packageReading(dir, workspace);
  if (pkg === 'package') return { width: 'wide', why: how === '' ? 'a whole package' : 'a package-wide `**`' };
  if (pkg === 'holds') return { width: 'wide', why: `${how} a directory holding packages`.trim() };
  return { width: 'dir', why: how === '' ? 'a sub-directory' : `${how} a sub-directory` };
};

/**
 * How WIDE one claimed entry is; the claim template's unit is the file. Pure, and informational in `--inflight`:
 *
 *   wide  a top-level directory (`scripts`, `docs/`, `ui/**`), a whole package or a directory holding packages by the
 *         workspace globs (`packages/lint`, `packages/plugins/`), or a `**` rooted at one of them (`packages/lint/**`,
 *         a package-wide `**`); a glob whose last segment is no file pattern (`packages/*`) reads as that `**`;
 *   dir   any other directory (`docs/adr`, `scripts/pm/`, `scripts/pm/**`), or a glob over one directory's files
 *         (`scripts/pm/*.mjs`, `docs/adr/0162-*.md`);
 *   file  a path, a path fragment or a bare name whose last segment names a file (a dot after its first character).
 *
 * A file with no extension (`Dockerfile`) reads as a directory: the classifier sees spelling, never the tree.
 * @returns {{ width: 'wide'|'dir'|'file', why: string }}
 */
export function surfaceWidth(entry, { workspace = [] } = {}) {
  const raw = String(entry ?? '').trim().replace(/^\.\//u, '');
  const trailing = raw.endsWith('/');
  const p = raw.replace(/\/+$/u, '');
  if (GLOB_CHAR.test(p)) {
    const head = staticPrefix(p).replace(/\/+$/u, '');
    const last = p.split('/').pop() ?? '';
    if (p.includes('**') || !fileSegment(last)) return directoryWidth(head, workspace, 'a `**` over');
    return { width: 'dir', why: "a glob over one directory's files" };
  }
  if (!trailing && fileSegment(p.split('/').pop())) return { width: 'file', why: 'a file' };
  return directoryWidth(p, workspace, '');
}

/** A changeset — `.changeset/NAME.md` — is implicit beside every claim. */
const CHANGESET_PATH = /^\.changeset\/[^/]+\.md$/u;

/** The generated outputs this reader knows without the checkout: the `*.generated.*` spelling AGENTS.md's AUTO-GEN rows carry. */
export const GENERATED_OUTPUT_GLOBS = Object.freeze(['**/*.generated.*']);

/**
 * The generator-owned artifacts a `.gitattributes` text declares — every pattern routed to `merge=os-regen`, the
 * register the regeneration driver keeps (`pnpm check:merge-driver` holds it to the generators). A pattern with no
 * slash matches at any depth, as git reads it. Pure; the live layer reads the checkout's file.
 */
export function gitattributesGeneratedGlobs(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    const [pattern, ...attributes] = line.trim().split(/\s+/u);
    if (!pattern || pattern.startsWith('#') || !attributes.includes('merge=os-regen')) continue;
    const rooted = pattern.replace(/^\//u, '');
    out.push(rooted.includes('/') ? rooted : `**/${rooted}`);
  }
  return out;
}

/** The test file's tail after `STEM.` or `STEM-`: optional words, then `test`, `spec`, `self-test` or `fixture`, then the extension. */
const TEST_TAIL = /^(?:[\w-]+\.)*?(?:test|spec|self-test|fixture)\.[A-Za-z0-9]+$/u;

/**
 * Is `file` a test beside the claimed `claimed` file — named after the claimed file's stem, joined by `.` or `-`, and
 * ending `.test|spec|self-test|fixture.EXT` (`x.test.mjs`, `x.self-test.mjs`, `x.topic-123.test.ts`,
 * `x-38236-topic.test.ts`, the measured spellings), in the claimed file's directory or its `__tests__`? Lenient on
 * purpose: `a-b.test.ts` beside a claimed `a.ts` reads as its test. Read through `meetKind`: the test's own name swapped
 * for the claimed name must be a path the claimed entry meets, so a claimed bare name or fragment is honoured as the
 * overlap reads it. Pure.
 */
export function besideClaimedTest(file, claimed) {
  const c = String(claimed ?? '');
  if (GLOB_CHAR.test(c) || surfaceWidth(c).width !== 'file') return false;
  const name = c.replace(/\/+$/u, '').split('/').pop();
  const stem = name.replace(/\.[^.]+$/u, '');
  const segs = String(file ?? '').split('/');
  const base = segs.pop() ?? '';
  if (base === name || !(base.startsWith(`${stem}.`) || base.startsWith(`${stem}-`)) || !TEST_TAIL.test(base.slice(stem.length + 1))) return false;
  if (segs.at(-1) === '__tests__') segs.pop();
  return meetKind([...segs, name].join('/'), c) !== null;
}

/**
 * One held claim against the files its pull request touches, both read as the overlap reads them (`meetKind`, the
 * touched file in the dispatch position). Pure.
 *
 *   EXCESS    a claimed entry that no touched file meets — claimed, untouched;
 *   BREACH    a touched file that no claimed entry meets and that is not implicit — touched, unclaimed;
 *   implicit  a test beside a claimed file (`besideClaimedTest`), a generated output (`generated`, globs) or a
 *             changeset: never BREACH, each listed with why.
 * @returns {{ excess: string[], breach: string[], implicit: { file: string, why: string }[] }}
 */
export function reconcileClaim({ paths = [], files = [], generated = GENERATED_OUTPUT_GLOBS } = {}) {
  const touched = (c) => files.some((f) => meetKind(f, c) !== null);
  const excess = paths.filter((c) => !touched(c));
  const breach = [];
  const implicit = [];
  for (const f of files) {
    if (paths.some((c) => meetKind(f, c) !== null)) continue;
    const why = CHANGESET_PATH.test(f)
      ? 'a changeset'
      : generated.some((g) => globRegex(g).test(f))
        ? 'a generated output'
        : paths.some((c) => besideClaimedTest(f, c))
          ? 'a test beside a claimed file'
          : null;
    if (why === null) breach.push(f);
    else implicit.push({ file: f, why });
  }
  return { excess, breach, implicit };
}

/**
 * The open pull(s) a held claim is reconciled against: those delivering its card (`deliveryEvidence`, the patrol's
 * one reading of "this pull delivers card N"), narrowed to the pull on the claim's own `Branch:` (`claimedBranches`)
 * when one is. Pure.
 */
export function claimPulls(pulls, number, claimBody) {
  const delivering = (Array.isArray(pulls) ? pulls : []).filter((p) => deliveryEvidence(p, number) !== null);
  const branches = claimedBranches(claimBody);
  const own = delivering.filter((p) => branches.includes(p?.head?.ref));
  return own.length > 0 ? own : delivering;
}

/** How many EXCESS or BREACH entries one row prints before it says how many more there are. */
export const RECONCILE_LIST_CAP = 12;

/**
 * The width and reconciliation block `--inflight` prints, from the live layer's rows. Each row's `state`:
 * `measured` (EXCESS / BREACH / implicit read), `no-pull`, `surface-unread`, or `not-measured` with its `reason` —
 * ⛔ a read that failed is never silence and never a clean line. Pure.
 */
export function reconcileText(recon) {
  const rows = recon?.rows ?? [];
  const tick = (xs) => xs.slice(0, RECONCILE_LIST_CAP).map((x) => `\`${x}\``).join(', ') + (xs.length > RECONCILE_LIST_CAP ? ` … and ${xs.length - RECONCILE_LIST_CAP} more (${xs.length} in all)` : '');
  const who = (r) => `#${r.issue.number} (claim ${r.claim?.id ?? '?'} · ${r.session ?? 'no session read'}${r.seat ? ` · ${r.seat}` : ''})`;
  const lines = ['  Claim width and reconciliation — INFORMATIONAL: neither changes the exit nor the verdict above.'];
  for (const r of rows) {
    const count = (w) => (r.widths ?? []).filter((x) => x.width === w).length;
    const broad = (r.widths ?? []).filter((x) => x.width !== 'file');
    const width = (r.widths ?? []).length === 0
      ? 'width: no path read'
      : `width: ${count('file')} file · ${count('dir')} dir · ${count('wide')} wide${broad.length > 0 ? ` — ${broad.map((x) => `\`${x.path}\` ${x.width} (${x.why})`).join(', ')}` : ''}`;
    lines.push(`    ${who(r)}: ${width}`);
    const pulls = (r.pulls ?? []).map((n) => `#${n}`).join(', ');
    if (r.state === 'measured') {
      const imp = (r.implicit ?? []).length;
      const parts = [];
      if (r.excess.length > 0) parts.push(`EXCESS ${tick(r.excess)}`);
      if (r.breach.length > 0) parts.push(`BREACH ${tick(r.breach)}`);
      const head = `      pull ${pulls}, ${r.fileCount} file(s) touched: `;
      lines.push(head + (parts.length > 0 ? parts.join('; ') : 'reconciled — every claimed entry touched, every touched file claimed or implicit') + (imp > 0 ? `; ${imp} implicit (${[...new Set(r.implicit.map((x) => x.why))].join(', ')})` : ''));
    } else if (r.state === 'no-pull') lines.push('      no open pull delivers it — nothing to reconcile yet');
    else if (r.state === 'surface-unread') lines.push('      not reconciled — the claim\'s surface names no path');
    else lines.push(`      NOT MEASURED: ${r.reason ?? 'no reason recorded'}${pulls ? ` (pull ${pulls})` : ''} — no EXCESS or BREACH reading, ⛔ not a clean one`);
  }
  if (rows.length === 0) lines.push('    no held claim to read.');
  if (recon?.sources) lines.push(`    Read with: ${recon.sources}.`);
  return lines.join('\n');
}

/** The session a claim names: its `Session:` line, else its signature's, else the first session id in it. */
export function claimSession(body) {
  const text = String(body ?? '');
  const keyed = new RegExp(`^[ \\t>*-]*\`?Session\`?(?:\\*\\*)?[ \\t]*[:：][ \\t]*\`?(${SEAT_SESSION_ID.source})`, 'mu').exec(text);
  if (keyed) return keyed[1];
  return readSignatureLine(text)?.session ?? SEAT_SESSION_ID.exec(text)?.[0] ?? null;
}

/**
 * One open card's in-flight surface: its NEWEST `Claim:` and every later `Claim amendment` that re-declares the
 * surface, read in THREAD ORDER — each declaration adds its paths to what came before (an amendment may only add,
 * 就地修's 同轮增补), and each fence removes only what was declared AT OR BEFORE it: the newest declaration wins, so a
 * path a later amendment names is surface even when the claim fenced that name. `held` is the population; `released` (a `Release:` newer than the claim, whoever wrote it), `unclaimed`
 * and `out` (not an open `pm:dispatched` issue) are not in flight.
 * @returns {{ verdict: 'out'|'unclaimed'|'released'|'held', claim?: object, session?: string|null, seat?: string|null,
 *             declared?: boolean, paths?: string[], excluded?: string[] }}
 */
export function inflightSurface(issue, comments) {
  if (issue?.pull_request || issue?.state !== 'open' || !labelNames(issue).includes('pm:dispatched')) return { verdict: 'out' };
  const rows = Array.isArray(comments) ? comments : [];
  const newest = latestMarkedComment(rows, CLAIM_COMMENT_MARKER);
  if (newest === null) return { verdict: 'unclaimed' };
  const claim = rows[newest.index];
  const release = rows.find((c) => c !== claim && isNewer(c, claim) && markerMatches(RELEASE_COMMENT_MARKER, String(c?.body ?? '')));
  if (release) return { verdict: 'released', claim, release };
  const amendments = rows.filter((c) => c !== claim && isNewer(c, claim) && CLAIM_AMENDMENT_HEAD.test(stripSignatureLine(String(c?.body ?? '')).trimStart()));
  const order = [claim, ...amendments.sort((x, y) => (isNewer(x, y) ? 1 : isNewer(y, x) ? -1 : 0))];
  // A fence names a path or a bare file name; a bare name fences that name wherever the surface put it.
  const fences = (list) => (p) => list.some((e) => e === p || (!e.includes('/') && p.split('/').pop() === e));
  let declared = false;
  const current = new Set();
  const excludedAll = new Set();
  for (const row of order) {
    const value = fileSurfaceValue(row?.body);
    if (value === null) continue;
    declared = true;
    const t = surfaceTokens(value);
    const fenced = fences(t.excluded);
    for (const p of [...current]) if (fenced(p)) current.delete(p);
    for (const p of t.paths) if (!fenced(p)) current.add(p);
    for (const e of t.excluded) excludedAll.add(e);
  }
  const paths = [...current];
  const excluded = [...excludedAll];
  const sig = readSignatureLine(String(claim?.body ?? ''));
  return { verdict: 'held', claim, session: claimSession(claim?.body), seat: sig ? signedSeatId(sig) : null, declared, paths, excluded };
}

/** `--paths=a,b` → the dispatch's surface entries (code-span backticks tolerated), or the usage error. */
export function parseInflightPaths(value) {
  // Commas inside a `{a,b}` group belong to the entry; the rest separate entries.
  const parts = (String(value ?? '').match(/(?:\{[^{}]*\}|[^,])+/gu) ?? [])
    .map((p) => p.trim().replace(/^`|`$/gu, ''))
    .filter((p) => p !== '')
    .flatMap(expandBraces);
  const bad = parts.find((p) => !isPathToken(p) && !GLOB_CHAR.test(p));
  if (parts.length === 0) return { ok: false, error: '--inflight needs --paths=PATH[,PATH…]: the surface about to be dispatched' };
  if (bad !== undefined) return { ok: false, error: `--paths entry ${JSON.stringify(bad)} is not a path, a directory or a glob (spell a root directory \`NAME/\`)` };
  return { ok: true, paths: parts };
}

/**
 * The verdict over every held surface: each (dispatch entry, claimed entry) pair that meets, per card; the held cards
 * whose surface names no path (no `File surface:` line, or prose only); and the exit — OVERLAP (2) over UNREAD (5).
 */
export function inflightVerdict({ paths = [], held = [], exclude = new Set() } = {}) {
  const overlaps = [];
  const unread = [];
  const notCompared = [];
  for (const h of held) {
    if (exclude.has(h.issue.number)) continue;
    if (h.paths.length === 0) {
      unread.push(h);
      continue;
    }
    const pairs = [];
    for (const d of paths) {
      for (const c of h.paths) {
        const kind = meetKind(d, c);
        if (kind !== null) pairs.push([d, c, kind]);
        else if (notComparable(d, c)) notCompared.push({ issue: h.issue, dispatch: d, claimed: c });
      }
    }
    if (pairs.length > 0) overlaps.push({ ...h, pairs });
  }
  const exit = overlaps.length > 0 ? EXIT_REFUSED : unread.length > 0 ? EXIT_SURFACE_UNREAD : EXIT_OK;
  return { exit, overlaps, unread, notCompared };
}

/** What `--inflight` prints — the verdict line first, then every overlap with its meeting pairs, then the unread. */
export function inflightText(verdict, { repo, paths, read, reconcile = null }) {
  const who = (h) => `#${h.issue.number} (claim ${h.claim?.id ?? '?'} · ${h.session ?? 'no session read'}${h.seat ? ` · ${h.seat}` : ''})`;
  const head =
    verdict.exit === EXIT_REFUSED
      ? `check-handover --inflight: OVERLAP — ${verdict.overlaps.length} in-flight claim(s) on ${repo} meet the surface about to be dispatched.`
      : verdict.exit === EXIT_SURFACE_UNREAD
        ? `check-handover --inflight: NO OVERLAP READ, ${verdict.unread.length} SURFACE(S) UNREAD — no readable in-flight surface on ${repo} meets this one; the cards below name no path, so read their claims by hand.`
        : `check-handover --inflight: clear — no in-flight claim on ${repo} declares a surface that meets this one${verdict.notCompared?.length > 0 ? `; ${verdict.notCompared.length} claimed bare name(s) NOT COMPARED, listed below` : ''}. A claimed path fragment deeper inside a dispatched directory, spelled DIR, DIR/** or DIR/**/GLOB alike, and a claimed glob fragment, are never judged.`;
  const lines = [head, `  Dispatch surface: ${paths.map((p) => `\`${p}\``).join(', ')}.`];
  verdict.overlaps.forEach((h, i) => {
    const how = { path: '', name: ' (a bare file name on the claim, read anywhere)', suffix: ' (a path fragment on the claim, read as a suffix)' };
    lines.push(`  ${i + 1}. ${who(h)}: ${h.pairs.map(([d, c, kind]) => `\`${d}\` meets \`${c}\`${how[kind] ?? ''}`).join('; ')}`);
  });
  if (verdict.overlaps.length > 0) lines.push('     Queue behind each, or yield, as the overlap check rules (`area-lease.md`); ⛔ never dispatch over it.');
  if (verdict.unread.length > 0) lines.push(`  Surface unread (no \`File surface:\` line, or no path in it): ${verdict.unread.map((h) => `${who(h)}${h.declared ? '' : ' — no line'}`).join(', ')}.`);
  if (verdict.notCompared?.length > 0) lines.push(`  Not compared (a claimed bare name against a directory or a \`DIR/**\`, whose contents this reader cannot list): ${verdict.notCompared.map((x) => `#${x.issue.number} \`${x.claimed}\` against \`${x.dispatch}\``).join(', ')}.`);
  if (reconcile !== null) lines.push(reconcileText(reconcile));
  lines.push(`  Read: ${read}.`);
  return lines.join('\n');
}

export function parseArgs(argv) {
  const options = { session: null, account: null, since: null, repo: null, stayBehind: null, bodyFile: null, selfTest: false, probe: false, inflight: false, paths: null, card: null };
  for (const arg of argv) {
    if (arg === '--self-test') options.selfTest = true;
    else if (arg === '--probe') options.probe = true;
    else if (arg === '--inflight') options.inflight = true;
    else if (arg === '--help' || arg === '-h') return { ok: false, help: true };
    else {
      const m = /^--(session|account|since|repo|stay-behind|body-file|paths|card)=(.*)$/u.exec(arg);
      if (!m) return { ok: false, error: `unknown argument ${JSON.stringify(arg)} (spell options as --key=value)` };
      options[{ 'stay-behind': 'stayBehind', 'body-file': 'bodyFile' }[m[1]] ?? m[1]] = m[2].trim();
    }
  }
  if (options.selfTest || options.probe) return { ok: true, options };
  if (options.repo !== null && !/^[^/\s]+\/[^/\s]+$/u.test(options.repo)) {
    return { ok: false, error: `--repo=${JSON.stringify(options.repo)} is not \`owner/name\`` };
  }
  if (options.inflight) {
    const handover = ['session', 'account', 'since', 'stayBehind', 'bodyFile'].filter((k) => options[k] !== null);
    if (handover.length > 0) return { ok: false, error: `--inflight reads the board's in-flight claims, not a handover: it takes --paths, --card and --repo, never ${handover.map((k) => `--${k.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`).join(', ')}` };
    const read = parseInflightPaths(options.paths);
    if (!read.ok) return { ok: false, error: read.error };
    options.inflightPaths = read.paths;
    if (options.card !== null && !/^#?[1-9][0-9]*$/u.test(options.card)) return { ok: false, error: `--card=${JSON.stringify(options.card)} is not a card number (the card being dispatched, left out of its own check)` };
    options.cardNumber = options.card === null ? null : Number(options.card.replace('#', ''));
    return { ok: true, options };
  }
  if (options.paths !== null || options.card !== null) return { ok: false, error: '--paths and --card belong to --inflight' };
  if (!options.session || !new RegExp(`^${SEAT_SESSION_ID.source}$`, 'u').test(options.session)) {
    return { ok: false, error: '--session must be ONE session id, `session_01` plus 22 characters — the id the claims and releases carry' };
  }
  if (!options.account || !/^[A-Za-z0-9-]+(?:\[bot\])?$/u.test(options.account)) {
    return { ok: false, error: '--account must be the departing seat\'s GitHub login — the assignee its claims set' };
  }
  if (options.since !== null && !Number.isFinite(Date.parse(options.since))) {
    return { ok: false, error: `--since=${JSON.stringify(options.since)} is not an instant (write e.g. 2026-10-12T13:57Z)` };
  }
  if (options.stayBehind !== null) {
    const sb = parseStayBehind(options.stayBehind);
    if (!sb.ok) return { ok: false, error: sb.error };
    if (!options.bodyFile) {
      return { ok: false, error: '--stay-behind needs --body-file=PATH: a tail is declared on the `Stay-behind:` line of the vacant body about to be written, and read there' };
    }
    options.stayBehindCards = sb.cards;
  }
  return { ok: true, options };
}

/**
 * The refusal a departing seat reads. Rows: `{ kind: 'held', issue, claim, stayBehind?, pulls? }`,
 * `{ kind: 'needs-decision', issue, claim, decisionReport }` or `{ kind: 'decision', row }`.
 */
export function refusalText(findings, { session, account, repo }) {
  const lines = findings.map((f, i) =>
    f.kind === 'held'
      ? `  ${i + 1}. [claim-unreleased] #${f.issue.number} ${JSON.stringify(f.issue.title ?? '')} — \`pm:dispatched\`, assignee ` +
        `\`${account}\`, newest \`Claim:\` (comment ${f.claim?.id}) carries this session, and no \`Release:\` from this session follows it.\n` +
        '     Land it, or hand it back in ONE write: `Release:` (session · reason · next, with `Resume-from: BRANCH@SHA` when work was\n' +
        '     pushed), the assignee cleared, `pm:dispatched` → `pm:queue`. Only a card whose pull is ACCEPTed and waits on the merge\n' +
        '     queue or a human approval stays behind: declare it on the vacant body\'s `Stay-behind:` line and pass\n' +
        '     `--stay-behind=#N --body-file=PATH`.' +
        (f.stayBehind === 'listed-undeclared'
          ? '\n     It is listed in --stay-behind, but the vacant body\'s `Stay-behind:` line does not declare it.'
          : f.stayBehind === 'declared-unlisted'
            ? '\n     The vacant body\'s `Stay-behind:` line declares it, but --stay-behind does not list it.'
            : f.stayBehind === 'not-waiting'
              ? `\n     It is declared a stay-behind on both, but ${waitShortfall(f.pulls)}: no ACCEPTed pull waits, so hand it back.`
              : '')
      : f.kind === 'needs-decision'
        ? `  ${i + 1}. [needs-decision-unreleased] #${f.issue.number} ${JSON.stringify(f.issue.title ?? '')} — \`pm:dispatched\` under ` +
          `this session's unreleased claim (comment ${f.claim?.id}), and its dev's newest \`os-dev-report\` (comment ${f.decisionReport?.id}) ` +
          `reports \`needs_decision\` while the card is not \`${DECISION_INBOX_LABEL}\`.\n` +
          `     Hand it to the decision box, ⛔ not back to \`pm:queue\`: \`Release:\` and the assignee cleared in ONE write, ` +
          `\`pm:dispatched\` → \`${DECISION_INBOX_LABEL}\`,\n` +
          '     with the four-facet analysis on the card. Declaring it a stay-behind does not excuse it.'
      : `  ${i + 1}. [decision-outside-inbox] #${f.row.number} ${JSON.stringify(f.row.title)} — this session's latest comment ` +
        `(${f.row.comment?.id}) carries the four-facet block and no ruling follows it, but the card's states are ` +
        `${f.row.states.length === 0 ? 'none' : f.row.states.map((s) => `\`${s}\``).join(' + ')}.\n` +
        `     A card awaiting the maintainer carries \`${DECISION_INBOX_LABEL}\` and no other state — replace, ⛔ never add.`,
  );
  return (
    `check-handover: REFUSED — ${findings.length} handover problem(s) for ${session} (account ${account}) on ${repo}.\n` +
    `${lines.join('\n')}\n\n` +
    '  The vacant body is not written until this exits 0. ⛔ No flag turns it off.'
  );
}

// ---------------------------------------------------------------------------
// Live layer — GETs only.
// ---------------------------------------------------------------------------

async function rest(path) {
  const res = await fetch(`${API}${path}`, {
    headers: { accept: 'application/vnd.github+json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
  });
  if (!res.ok) {
    const err = new Error(`GET ${path} -> HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Every page of a listing, in the API's order; a listing that fills `ceiling` pages is truncated — exit 4, never 0. */
async function readPages(path, what, ceiling = OPEN_LISTING_PAGE_CEILING * 5) {
  const rows = [];
  const joiner = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= ceiling; page++) {
    const batch = await rest(`${path}${joiner}per_page=100&page=${page}`);
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
  const err = new Error(`${what} filled ${ceiling} pages — not read to its end`);
  err.truncated = true;
  throw err;
}

const readThread = (repo, number) => readPages(`/repos/${repo}/issues/${number}/comments`, `the thread of #${number}`);
const readTimeline = (repo, number) => readPages(`/repos/${repo}/issues/${number}/timeline`, `the timeline of #${number}`);
const readOpenPulls = (repo) => readPages(`/repos/${repo}/pulls?state=open`, 'the open pull listing', OPEN_LISTING_PAGE_CEILING);

/** A pull's file list stops at 3,000 files, 30 pages: a list that fills them is truncated, and reads NOT MEASURED. */
export const PULL_FILES_PAGE_CEILING = 30;
const readPullFiles = (repo, number) => readPages(`/repos/${repo}/pulls/${number}/files`, `the file list of pull #${number}`, PULL_FILES_PAGE_CEILING);

/** `owner/name` from a git remote URL (https, ssh or a proxy path), or null. Pure. */
export function remoteRepoName(url) {
  const m = /[/:]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/u.exec(String(url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * The two declarations `--inflight`'s width and reconciliation read from THIS checkout — the workspace's package globs
 * and the generated-artifact register — applied only when the checkout's `origin` is the swept board; otherwise, or
 * when a read fails, the reading goes on without them and its `Read with:` line says so.
 */
function readCheckoutDeclarations(repo) {
  const notes = [];
  const origin = spawnSync('git', ['-C', CHECKOUT_ROOT, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
  const checkout = origin.status === 0 ? remoteRepoName(origin.stdout) : null;
  if (checkout === null || checkout.toLowerCase() !== String(repo).toLowerCase()) {
    return { workspace: [], generated: [...GENERATED_OUTPUT_GLOBS], sources: `no workspace globs and only \`${GENERATED_OUTPUT_GLOBS.join('`, `')}\` as generated output — this checkout's origin is ${checkout === null ? 'unread' : `\`${checkout}\``}, not \`${repo}\`, so a whole package reads \`dir\`` };
  }
  let workspace = [];
  try {
    workspace = workspacePackageGlobs(readFileSync(resolve(CHECKOUT_ROOT, 'pnpm-workspace.yaml'), 'utf8'));
    notes.push(`${workspace.length} workspace glob(s) from \`pnpm-workspace.yaml\``);
  } catch (err) {
    notes.push(`no workspace globs (\`pnpm-workspace.yaml\` unread: ${err.message}), so a whole package reads \`dir\``);
  }
  let generated = [...GENERATED_OUTPUT_GLOBS];
  try {
    const declared = gitattributesGeneratedGlobs(readFileSync(resolve(CHECKOUT_ROOT, '.gitattributes'), 'utf8'));
    generated = [...generated, ...declared];
    notes.push(`generated outputs: \`${GENERATED_OUTPUT_GLOBS.join('`, `')}\` and ${declared.length} \`merge=os-regen\` pattern(s) from \`.gitattributes\``);
  } catch (err) {
    notes.push(`generated outputs: \`${GENERATED_OUTPUT_GLOBS.join('`, `')}\` only (\`.gitattributes\` unread: ${err.message})`);
  }
  return { workspace, generated, sources: notes.join('; ') };
}

/**
 * The reconciliation rows over what the reads returned — pure, so every state is pinned offline. `pulls` is the open
 * pull listing, or null when it failed (`listingError` then says why); `pullFiles` maps a pull number to
 * `{ files }` (REST rows: `filename`, and `previous_filename` on a rename, both touched) or `{ error }`. A claim whose
 * pull did not read is NOT MEASURED with that reason — ⛔ never a partial union read as EXCESS or BREACH.
 */
export function reconcileRows(held, { pulls = null, listingError = null, pullFiles = new Map(), workspace = [], generated = GENERATED_OUTPUT_GLOBS } = {}) {
  const rows = [];
  for (const h of Array.isArray(held) ? held : []) {
    const paths = h.paths ?? [];
    const row = { issue: h.issue, claim: h.claim, session: h.session, seat: h.seat, widths: paths.map((path) => ({ path, ...surfaceWidth(path, { workspace }) })), pulls: [] };
    rows.push(row);
    if (paths.length === 0) {
      row.state = 'surface-unread';
      continue;
    }
    if (pulls === null) {
      row.state = 'not-measured';
      row.reason = `the open pull listing did not read (${listingError ?? 'no reason recorded'})`;
      continue;
    }
    const mine = claimPulls(pulls, h.issue.number, h.claim?.body);
    row.pulls = mine.map((p) => p.number);
    if (mine.length === 0) {
      row.state = 'no-pull';
      continue;
    }
    const files = new Set();
    const failed = [];
    for (const pr of mine) {
      const read = pullFiles.get(pr.number);
      if (!read || !Array.isArray(read.files)) {
        failed.push(`pull #${pr.number}'s file list did not read (${read?.error ?? 'never read'})`);
        continue;
      }
      for (const f of read.files) {
        if (typeof f?.filename === 'string') files.add(f.filename);
        if (typeof f?.previous_filename === 'string') files.add(f.previous_filename);
      }
    }
    if (failed.length > 0) {
      row.state = 'not-measured';
      row.reason = failed.join('; ');
      continue;
    }
    row.state = 'measured';
    row.fileCount = files.size;
    Object.assign(row, reconcileClaim({ paths, files: [...files], generated }));
  }
  return rows;
}

/**
 * The reconciliation reads: the open pull listing once, then the file list of each pull a held claim is reconciled
 * against, once per pull. Every failure is caught HERE and handed to `reconcileRows` as a NOT MEASURED reason — ⛔ it
 * never throws into the overlap verdict's catch, whose exit 4 belongs to the overlap reading alone.
 */
async function reconcileHeld(repo, held) {
  const local = readCheckoutDeclarations(repo);
  let pulls = null;
  let listingError = null;
  try {
    pulls = await readOpenPulls(repo);
  } catch (err) {
    listingError = err?.message ?? String(err);
  }
  const pullFiles = new Map();
  if (pulls !== null) {
    for (const h of held) {
      if ((h.paths ?? []).length === 0) continue;
      for (const pr of claimPulls(pulls, h.issue.number, h.claim?.body)) {
        if (pullFiles.has(pr.number)) continue;
        try {
          pullFiles.set(pr.number, { files: await readPullFiles(repo, pr.number) });
        } catch (err) {
          pullFiles.set(pr.number, { error: err?.message ?? String(err) });
        }
      }
    }
  }
  const rows = reconcileRows(held, { pulls, listingError, pullFiles, workspace: local.workspace, generated: local.generated });
  const lists = [...pullFiles.values()];
  const read =
    pulls === null
      ? `reconciliation: the open pull listing did not read (${listingError})`
      : `reconciliation: ${pulls.length} open pull(s) listed, ${lists.filter((x) => x.files).length} pull file list(s) read${lists.some((x) => x.error) ? `, ${lists.filter((x) => x.error).length} NOT read` : ''}`;
  return { rows, sources: local.sources, read };
}

async function probeOnce(path, token = TOKEN) {
  try {
    const res = await fetch(`${API}${path}`, { headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    return { status: res.status, rateLimitRemaining: Number(res.headers.get('x-ratelimit-remaining') ?? NaN) };
  } catch (err) {
    return { networkError: err?.cause?.code ?? err?.message ?? 'fetch failed' };
  }
}

/** The patrol's own classifier over the same two readings it takes — one place where a transport verdict is named. */
async function probeTransport(repo) {
  const transport = describeTransportRoute({ env: process.env, execArgv: process.execArgv });
  const first = await probeOnce('/rate_limit');
  const account = TOKEN
    ? classifyTransportProbe({ token: TOKEN, authed: first, anon: first.status === 200 ? null : await probeOnce('/rate_limit', ''), transport })
    : classifyTransportProbe({ token: '', anon: first, transport });
  if (account?.kind !== 'reachable') return account;
  const repoRead = await probeOnce(`/repos/${repo}`);
  return TOKEN ? classifyTransportProbe({ token: TOKEN, authed: first, repo: repoRead, transport }) : classifyTransportProbe({ token: '', anon: first, repo: repoRead, transport });
}

function prerequisiteText(v) {
  return (
    `check-handover: PREREQUISITE NOT MET — ${v?.headline ?? 'the transport probe returned no verdict'}\n` +
    (v?.detail ?? []).map((l) => (l ? `  ${l}` : '')).join('\n') +
    `\n  Fix:  ${(v?.fix ?? ['run this where node\'s fetch reaches api.github.com with a token that can read issues']).join('\n        ')}\n` +
    '  NOTHING WAS READ: this is no verdict about the handover, neither clear nor refused.'
  );
}

/** Every open `pm:dispatched` issue, paged to exhaustion under the patrol's ceiling; a bound that binds throws truncated. */
async function readDispatched(repo) {
  const dispatched = [];
  for (let page = 1; page <= OPEN_LISTING_PAGE_CEILING; page++) {
    const batch = await rest(pmLabelListingPath(repo, 'pm:dispatched', page));
    dispatched.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < 100) return dispatched;
  }
  throw Object.assign(new Error(`the \`pm:dispatched\` listing filled its ${OPEN_LISTING_PAGE_CEILING}-page ceiling`), { truncated: true });
}

/** `--inflight`: every open `pm:dispatched` card's thread, its claim's surface, the local intersection. */
async function runInflight(options, repo) {
  const reach = await probeTransport(repo);
  if (reach?.kind !== 'reachable') {
    console.error(prerequisiteText(reach));
    return EXIT_PREREQUISITE_NOT_MET;
  }
  let dispatched = [];
  try {
    dispatched = await readDispatched(repo);
    const held = [];
    const notHeld = [];
    for (const issue of dispatched) {
      const s = inflightSurface(issue, await readThread(repo, issue.number));
      if (s.verdict === 'held') held.push({ issue, ...s });
      else notHeld.push(`#${issue.number} (${s.verdict})`);
    }
    const exclude = new Set(options.cardNumber === null ? [] : [options.cardNumber]);
    const verdict = inflightVerdict({ paths: options.inflightPaths, held, exclude });
    // The verdict is fixed above; the reconciliation only reads beside it, and catches its own failures.
    const reconcile = await reconcileHeld(repo, held.filter((h) => !exclude.has(h.issue.number)));
    const read =
      `${dispatched.length} open \`pm:dispatched\` card(s), every thread read; ${held.length} held claim(s)` +
      (exclude.size > 0 ? `, #${options.cardNumber} left out as the card being dispatched` : '') +
      (notHeld.length > 0 ? `; not in flight: ${notHeld.join(', ')}` : '') +
      `; ${reconcile.read}`;
    const text = inflightText(verdict, { repo, paths: options.inflightPaths, read, reconcile });
    if (verdict.exit === EXIT_OK) console.log(text);
    else console.error(text);
    return verdict.exit;
  } catch (err) {
    console.error(
      `check-handover --inflight: NO VERDICT — ${err.message}. ${dispatched.length > 0 ? `${dispatched.length} open \`pm:dispatched\` card(s) were listed before it stopped. ` : ''}` +
        'A read that failed or was truncated is not a clear board, and it is not an overlap either.',
    );
    return EXIT_UNREAD;
  }
}

async function run(options) {
  const repoRes = options.repo ? { repo: options.repo, valid: true } : resolveSweepRepo(process.env);
  if (!repoRes.valid) {
    console.error(`check-handover: ${JSON.stringify(repoRes.repo)} is not \`owner/name\`; refusing to read a different board.`);
    return EXIT_USAGE;
  }
  const repo = repoRes.repo;
  if (options.inflight) return runInflight(options, repo);
  let declared = { vacant: false, cards: new Set(), lines: [] };
  if (options.bodyFile) {
    let body;
    try {
      body = readFileSync(options.bodyFile, 'utf8');
    } catch (err) {
      console.error(`check-handover: could not read --body-file (${err.message}).`);
      return EXIT_USAGE;
    }
    declared = stayBehindDeclared(body, repo);
    if (!declared.vacant) {
      console.error(
        `check-handover: --body-file=${JSON.stringify(options.bodyFile)} is not a VACANT seat post — its Current-PM section's first status ` +
          'token is not `⏳ vacant`. A stay-behind tail is declared on the vacant body about to be written, so that is the body this reads.',
      );
      return EXIT_USAGE;
    }
  }
  const probe = await probeTransport(repo);
  if (probe?.kind !== 'reachable') {
    console.error(prerequisiteText(probe));
    return EXIT_PREREQUISITE_NOT_MET;
  }
  const sinceMs = options.since !== null ? Date.parse(options.since) : Date.now() - DEFAULT_WINDOW_HOURS * 3600_000;
  const since = new Date(sinceMs).toISOString();
  const coverage = [];
  const listed = [];
  try {
    // (a) every open pm:dispatched card, then the departing account's threads.
    const dispatched = await readDispatched(repo);
    const login = options.account.toLowerCase();
    const mine = dispatched.filter((i) => (i.assignees ?? []).some((a) => String(a?.login ?? '').toLowerCase() === login));
    const held = [];
    const decisions = [];
    for (const issue of mine) {
      const thread = await readThread(repo, issue.number);
      const holding = claimHolding(issue, thread, options);
      if (holding.verdict === 'held') held.push({ issue, claim: holding.claim, decisionReport: decisionReportHeld(issue, thread, holding.claim) });
      else if (holding.verdict === 'other-session' || holding.verdict === 'unclaimed') listed.push(`#${issue.number} (${holding.verdict === 'unclaimed' ? 'no `Claim:` at all' : 'held by another session'})`);
    }
    coverage.push(`(a) ${dispatched.length} open \`pm:dispatched\` card(s), ${mine.length} assigned to \`${options.account}\`, every one of their threads read`);

    // (c) the stay-behind reads — bought only for a held card declared twice that (a′) does not already refuse.
    const listedTails = new Set(options.stayBehindCards ?? []);
    const tails = held.filter((h) => !h.decisionReport && listedTails.has(h.issue.number) && declared.cards.has(h.issue.number));
    if (tails.length > 0) {
      const pulls = await readOpenPulls(repo);
      let threads = 0;
      let timelines = 0;
      for (const h of tails) {
        h.pulls = [];
        h.wait = null;
        for (const pr of pulls.filter((p) => deliveryEvidence(p, h.issue.number) !== null)) {
          const comments = await readThread(repo, pr.number);
          threads += 1;
          let reading = acceptedPullWait(pr, comments);
          if (reading.state === 'needs-timeline') {
            reading = acceptedPullWait(pr, comments, await readTimeline(repo, pr.number));
            timelines += 1;
          }
          h.pulls.push({ number: pr.number, ...reading });
          if (h.wait === null && reading.state === 'waiting') h.wait = { pr: pr.number, how: reading.how };
        }
      }
      coverage.push(
        `(c) ${tails.length} declared stay-behind card(s): ${pulls.length} open pull(s) listed, ${threads} delivering pull ` +
          `thread(s) and ${timelines} timeline(s) read`,
      );
    }

    // (b) the comment stream since the window opened, then the candidates' cards.
    const stream = [];
    let streamPages = 0;
    let streamDone = false;
    for (let p = 1; p <= STREAM_PAGE_CEILING; p++) {
      const batch = await rest(`/repos/${repo}/issues/comments?since=${encodeURIComponent(since)}&sort=created&direction=asc&per_page=100&page=${p}`);
      streamPages = p;
      stream.push(...batch);
      if (batch.length < 100) {
        streamDone = true;
        break;
      }
    }
    if (!streamDone) throw Object.assign(new Error(`the comment stream since ${since} filled its ${STREAM_PAGE_CEILING}-page ceiling`), { truncated: true });
    const byCard = groupStream(stream, options.session);
    const sessionCount = [...byCard.values()].reduce((n, e) => n + e.session.length, 0);
    const candidates = decisionCandidates(byCard);
    for (const number of candidates) {
      const issue = await rest(`/repos/${repo}/issues/${number}`);
      const entry = byCard.get(number);
      const row = decisionOutsideInbox(issue, entry.session, entry.all);
      if (row !== null) decisions.push(row);
    }
    coverage.push(
      `(b) ${streamPages} page(s) of the comment stream since ${since} — ${stream.length} comment(s), ${sessionCount} by the fleet ` +
        `carrying this session on ${[...byCard.values()].filter((e) => e.session.length > 0).length} card(s), ${candidates.length} whose latest carries the ` +
        `four-facet block; a session comment older than the window is UNREAD (widen with --since)`,
    );
    const context = { session: options.session, account: options.account, repo };
    const verdict = handoverVerdict({ held, decisions, stayBehind: options.stayBehindCards ?? [], declared: declared.cards });
    const tail =
      `  Read: ${coverage.join('; ')}.` +
      (listed.length > 0 ? `\n  Listed, not refused: ${listed.join(', ')}.` : '') +
      (verdict.notHeld.length > 0 ? `\n  In --stay-behind but not held under this session's claim: ${verdict.notHeld.map((n) => `#${n}`).join(', ')}.` : '');
    const stayed = verdict.reported.length > 0 ? `\n${stayBehindText(verdict.reported)}` : '';
    if (verdict.exit !== EXIT_OK) {
      console.error(`${refusalText(verdict.refused, context)}${stayed}\n${tail}`);
      return verdict.exit;
    }
    console.log(`✓ check-handover: clear — no unreleased claim and no decision outside the inbox for ${options.session} on ${repo}.${stayed}\n${tail}`);
    return EXIT_OK;
  } catch (err) {
    console.error(
      `check-handover: NO VERDICT — ${err.message}. ${coverage.length > 0 ? `Read before it stopped: ${coverage.join('; ')}. ` : ''}` +
        'A read that failed or was truncated is not a clean board, and it is not a refusal either.',
    );
    return EXIT_UNREAD;
  }
}

function rearmThroughProxy(args) {
  const plan = proxyRearmPlan({ env: process.env, execArgv: process.execArgv, flagSupported: process.allowedNodeEnvironmentFlags.has(PROXY_FLAG), guard: PROXY_REARM_GUARD });
  if (plan.hint) {
    console.error(`ℹ️  ${plan.reason}. A refusal below may be about the route, not this container.`);
    return null;
  }
  if (!plan.rearm) return null;
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-warning') ? ['--disable-warning=UNDICI-EHPA'] : [];
  const child = spawnSync(process.execPath, [plan.flag, ...quiet, SELF_PATH, ...args], { stdio: 'inherit', env: { ...process.env, [PROXY_REARM_GUARD]: '1' } });
  if (typeof child.status === 'number') return child.status;
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process — every request will bypass the proxy.`);
  return null;
}

const USAGE = [
  'check-handover — refuse a seat handover while the departing session still holds a claim or a decision outside the inbox.',
  '',
  '  node scripts/pm/check-handover.mjs --session=session_01… --account=LOGIN [--since=ISO] [--repo=OWNER/NAME]',
  '    [--stay-behind=#N[,#N…] --body-file=PATH]   a tail this seat stays behind on — an ACCEPTed pull waiting on the queue or a',
  '                                                human approval — declared on the vacant body\'s Stay-behind: line',
  '  node scripts/pm/check-handover.mjs --inflight --paths=PATH[,PATH…] [--card=N] [--repo=OWNER/NAME]',
  '    the dispatch-time in-flight check: the surface about to be dispatched against every open pm:dispatched',
  '    claim\'s File surface: line, intersected locally; --card leaves the card being dispatched out',
  '  node scripts/pm/check-handover.mjs --probe | --self-test',
  '',
  `  Exit: ${EXIT_OK} clear · ${EXIT_USAGE} usage · ${EXIT_REFUSED} REFUSED (--inflight: OVERLAP) · ${EXIT_PREREQUISITE_NOT_MET} prerequisite not met (nothing read) · ${EXIT_UNREAD} no verdict (a read failed or was truncated) · ${EXIT_SURFACE_UNREAD} --inflight: no overlap read, a held surface names no path.`,
].join('\n');

// ---------------------------------------------------------------------------
// --self-test — offline; fixtures are the measured shapes.
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

export function selfTest() {
  const cases = [];
  const t = (name, ok) => cases.push({ name, ok: Boolean(ok) });
  const S = 'session_012zwsLMxQBwHUYJgPyrpEvx';
  const OTHER = 'session_01LqNgdPZB2Jnr5HpGbaqLeB';
  const at = (m) => `2026-10-13T${String(8 + Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00Z`;
  const comment = (id, m, body, login = FLEET_BOT_LOGIN, number = 23193) => ({ id, created_at: at(m), body, user: { login }, issue_url: `https://api.github.com/repos/o/r/issues/${number}` });
  const card = (labels, assignees = ['zhuangjianguo'], extra = {}) => ({ number: 23193, title: 'PD15 amendment', state: 'open', labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })), ...extra });
  const ctx = { session: S, account: 'zhuangjianguo' };
  const CLAIM = comment(1, 0, `Claim: PM loop round 3\nSession: \`${S}\`\nBranch: \`claude/issue-23193-x\``);

  // (a)
  t('⭐ (a) THE MEASURED SHAPE: `pm:dispatched`, the departing account assigned, this session\'s claim newest, no `Release:` — held', claimHolding(card(['pm:dispatched']), [CLAIM], ctx).verdict === 'held');
  t('⭐ (a) the same card after `Release:` from this session — the measured remedy — is released', claimHolding(card(['pm:dispatched']), [CLAIM, comment(2, 60, `Release: \`${S}\` · reason: clock-out · next: \`pm:blocked\``)], ctx).verdict === 'released');
  t('(a) a bolded `**Release:**` line reads, through the patrol\'s own decoration reading', claimHolding(card(['pm:dispatched']), [CLAIM, comment(2, 60, `**Release:** \`${S}\` · next: \`pm:queue\``)], ctx).verdict === 'released');
  t('⛔ (a) a `Release:` written BEFORE a re-claim does not release it', claimHolding(card(['pm:dispatched']), [comment(0, 0, `Release: \`${S}\``), comment(1, 30, `Claim: again\nSession: \`${S}\``)], ctx).verdict === 'held');
  t('⛔ (a) a `Release:` from ANOTHER session does not release this session\'s claim', claimHolding(card(['pm:dispatched']), [CLAIM, comment(2, 60, `Release: \`${OTHER}\``)], ctx).verdict === 'held');
  t('⭐ (a) a card under the shared account whose newest claim names another session is LISTED, never refused', claimHolding(card(['pm:dispatched']), [CLAIM, comment(3, 90, `Claim: re-dispatch\nSession: \`${OTHER}\``)], ctx).verdict === 'other-session');
  t('(a) a card with no claim at all is listed as unclaimed', claimHolding(card(['pm:dispatched']), [comment(1, 0, 'a note')], ctx).verdict === 'unclaimed');
  t('(a) out of the population: another state, another assignee, a closed card, a pull request', ['pm:blocked'].every((l) => claimHolding(card([l]), [CLAIM], ctx).verdict === 'out') && claimHolding(card(['pm:dispatched'], ['os-justin']), [CLAIM], ctx).verdict === 'out' && claimHolding(card(['pm:dispatched'], undefined, { state: 'closed' }), [CLAIM], ctx).verdict === 'out' && claimHolding(card(['pm:dispatched'], undefined, { pull_request: {} }), [CLAIM], ctx).verdict === 'out');
  t('(a) the account matches case-insensitively, as GitHub logins do', claimHolding(card(['pm:dispatched'], ['ZhuangJianguo']), [CLAIM], ctx).verdict === 'held');

  // (b)
  const ANALYSIS = (id, m, marker = true) => comment(id, m, `## 决策:… · \`${S}\`\n\n${marker ? `${DECISION_FACET_MARKER}\n` : ''}**长远合理性** …`);
  t('⭐ (b) a decision analysis on a card at `pm:dispatched` is outside the inbox', decisionOutsideInbox(card(['pm:dispatched']), [ANALYSIS(5, 10)], [ANALYSIS(5, 10)])?.states.join() === 'pm:dispatched');
  t('⭐ (b) the same card at `needs-user-decision` alone is in the inbox', decisionOutsideInbox(card([DECISION_INBOX_LABEL]), [ANALYSIS(5, 10)], [ANALYSIS(5, 10)]) === null);
  t('⛔ (b) `needs-user-decision` beside another state is not alone — six states, one of them', decisionOutsideInbox(card([DECISION_INBOX_LABEL, 'pm:blocked']), [ANALYSIS(5, 10)], [ANALYSIS(5, 10)])?.states.length === 2);
  t('(b) a card carrying no state at all is outside the inbox too', decisionOutsideInbox(card(['domain:devx']), [ANALYSIS(5, 10)], [ANALYSIS(5, 10)])?.states.length === 0);
  t('(b) the HTML-comment spelling of the marker reads — the shape makes the two spellings equal', decisionOutsideInbox(card(['pm:blocked']), [comment(5, 10, `<!-- ${DECISION_FACET_MARKER} -->\n\`${S}\``)], []) !== null);
  t('⭐ (b) a ruling recorded AFTER the analysis answers it — the card is not pending, whatever its state', decisionOutsideInbox(card(['pm:queue']), [ANALYSIS(5, 10)], [ANALYSIS(5, 10), comment(6, 50, 'Ruling: batch #5 item 1 · letter A', 'objectstack-fleet[bot]')]) === null);
  t('⛔ (b) …while a ruling from BEFORE the analysis does not', decisionOutsideInbox(card(['pm:queue']), [ANALYSIS(5, 10)], [comment(4, 5, 'Ruling: batch #4 item 2 · letter B'), ANALYSIS(5, 10)]) !== null);
  t('⛔ (b) only the session\'s LATEST comment decides: a later comment without the block ends the pending state', decisionOutsideInbox(card(['pm:queue']), [ANALYSIS(5, 10), comment(7, 70, `Release: \`${S}\``)], []) === null);
  t('⛔ (b) a comment by another author carrying the session id and the marker is not the seat\'s', decisionOutsideInbox(card(['pm:dispatched']), [{ ...ANALYSIS(5, 10), user: { login: 'zhuangjianguo' } }], []) === null);
  t('⛔ (b) THE MEASURED ANALYSES carried no marker — so (b), as ruled, does not fire on them; the recall gap is stated, not hidden', decisionOutsideInbox(card(['pm:blocked']), [ANALYSIS(5, 10, false)], []) === null);
  t('(b) a closed card and a pull request are out', decisionOutsideInbox(card(['pm:dispatched'], undefined, { state: 'closed' }), [ANALYSIS(5, 10)], []) === null && decisionOutsideInbox(card(['pm:dispatched'], undefined, { pull_request: {} }), [ANALYSIS(5, 10)], []) === null);

  t('⛔ (b) a QUOTATION of the token in code is not the marker — the measured shape of this card\'s own dev report, which a live run refused', decisionOutsideInbox(card(['pm:dispatched']), [comment(6, 10, `os-dev-report\n\n\`\`\`json\n{ "predicate": "contains the \`${DECISION_FACET_MARKER}\` token", "session": "${S}" }\n\`\`\``)], []) === null && decisionOutsideInbox(card(['pm:dispatched']), [comment(6, 10, `The check keys on \`${DECISION_FACET_MARKER}\`. \`${S}\``)], []) === null);
  t('(b) …while the bare marker line, as every measured facet block writes it, still reads', decisionOutsideInbox(card(['pm:dispatched']), [comment(6, 10, `${DECISION_FACET_MARKER}\n\`${S}\``)], []) !== null && carriesFacetMarker(`<!-- ${DECISION_FACET_MARKER} -->`) === true);
  // the stream
  const STREAM = [ANALYSIS(5, 10), comment(8, 20, `note \`${S}\``, FLEET_BOT_LOGIN, 23169), comment(9, 30, 'another seat', FLEET_BOT_LOGIN, 23169), { ...ANALYSIS(10, 40), issue_url: 'https://api.github.com/repos/o/r/issues/23300', user: { login: 'zhuangjianguo' } }];
  const grouped = groupStream(STREAM, S);
  t('the stream groups by card, every comment kept, the session\'s fleet comments apart', grouped.get(23169).all.length === 2 && grouped.get(23169).session.length === 1 && grouped.get(23193).session.length === 1);
  t('…and a candidate is a card whose LATEST session comment carries the block — the non-fleet author buys no read', decisionCandidates(grouped).join() === '23193');

  // the declared stay-behind (round 2, Q1 → B)
  const VACANT_BODY = (stay) => ['## 1. Current PM — ⏳ vacant', '', '- **Previous holder:** `session_x`.', ...(stay === null ? [] : [stay]), '', '## 2. Ledger', '', '- #24001 → the next reading.'].join('\n');
  const declaredOf = (stay) => stayBehindDeclared(VACANT_BODY(stay), 'o/r');
  const HELD = { issue: card(['pm:dispatched']), claim: CLAIM };
  const RCTX = { session: S, account: 'zhuangjianguo', repo: 'o/r' };
  t('stay-behind: the measured spelling `- **Stay-behind:** none.` is a stay-behind line declaring nothing', declaredOf('- **Stay-behind:** none.').lines.length === 1 && declaredOf('- **Stay-behind:** none.').cards.size === 0);
  t('stay-behind: tails are read off that line — `#N`, and `owner/name#N` only when it names the swept board', [...declaredOf('- **Stay-behind:** #23193 (ACCEPTed, queued); o/r#23209; other/repo#99').cards].sort().join() === '23193,23209');
  t('stay-behind: the protocol word reads too (`留守登记:`), while a `#N` inside a code span does not', declaredOf('留守登记:#23193').cards.has(23193) && declaredOf('- **Stay-behind:** `#23193`').cards.size === 0);
  t('⛔ stay-behind: "no stay-behind items" mid-sentence is no stay-behind line', declaredOf('- Seat 1 signed off with no stay-behind items, #23193 closed.').lines.length === 0);
  t('⛔ stay-behind: a seated body is not the vacant body about to be written', stayBehindDeclared('## Current PM\n\n🟢 **x**\n\n- **Stay-behind:** #23193', 'o/r').vacant === false && declaredOf(null).vacant === true);
  const WAITING = { ...HELD, wait: { pr: 25427, how: 'in the merge queue' } };
  const both = handoverVerdict({ held: [WAITING], stayBehind: [23193], declared: declaredOf('- **Stay-behind:** #23193').cards });
  t('⭐ ARM 1 — listed AND declared, its pull ACCEPTed and waiting: REPORTED as `[stay-behind] #N` naming the pull and the wait, exit 0', both.exit === EXIT_OK && both.refused.length === 0 && both.reported.length === 1 && stayBehindText(both.reported).includes('[stay-behind] #23193') && stayBehindText(both.reported).includes('pull #25427 is ACCEPTed and in the merge queue'));
  const idle = handoverVerdict({ held: [{ ...HELD, pulls: [{ number: 25427, state: 'not-waiting' }], wait: null }], stayBehind: [23193], declared: declaredOf('- **Stay-behind:** #23193').cards });
  t('⭐ SIGN-OFF NARROWING — listed AND declared, but no ACCEPTed pull waits: still `[claim-unreleased]`, exit 2, naming the failed condition and the hand-back', idle.exit === EXIT_REFUSED && idle.reported.length === 0 && idle.refused[0]?.stayBehind === 'not-waiting' && refusalText(idle.refused, RCTX).includes('pull #25427 is ACCEPTed but is neither in the merge queue') && refusalText(idle.refused, RCTX).includes('so hand it back'));
  const unread = handoverVerdict({ held: [HELD], stayBehind: [23193], declared: new Set([23193]) });
  t('⛔ …and a declared card with no wait reading at all is refused the same way — absence never reads as waiting', unread.exit === EXIT_REFUSED && unread.refused[0]?.stayBehind === 'not-waiting' && refusalText(unread.refused, RCTX).includes('no reading shows an ACCEPTed pull that waits'));
  const undeclared = handoverVerdict({ held: [HELD], stayBehind: [23193], declared: declaredOf('- **Stay-behind:** none.').cards });
  t('⭐ ARM 2 — listed but NOT declared on the body: still `[claim-unreleased]`, exit 2, saying why', undeclared.exit === EXIT_REFUSED && undeclared.refused[0]?.stayBehind === 'listed-undeclared' && refusalText(undeclared.refused, RCTX).includes('[claim-unreleased] #23193') && refusalText(undeclared.refused, RCTX).includes('does not declare it'));
  const unlisted = handoverVerdict({ held: [HELD], stayBehind: [], declared: declaredOf('- **Stay-behind:** #23193').cards });
  t('⛔ declared on the body but not listed: still refused, exit 2 — the flag is the explicit act', unlisted.exit === EXIT_REFUSED && unlisted.refused[0]?.stayBehind === 'declared-unlisted' && refusalText(unlisted.refused, RCTX).includes('does not list it'));
  t('⭐ the measured half-state — no stay-behind at all — is refused as before, and its remedy names the two flags', handoverVerdict({ held: [HELD] }).exit === EXIT_REFUSED && refusalText(handoverVerdict({ held: [HELD] }).refused, RCTX).includes('--stay-behind=#N --body-file=PATH'));
  t('⛔ a declared stay-behind does not excuse a decision outside the inbox', handoverVerdict({ held: [WAITING], decisions: [{ number: 23169, title: 't', states: ['pm:queue'], comment: { id: 5 } }], stayBehind: [23193], declared: new Set([23193]) }).refused.map((r) => r.kind).join() === 'decision');
  t('a listed card this session does not hold is named apart, and refuses nothing', handoverVerdict({ held: [], stayBehind: [24009] }).notHeld.join() === '24009' && handoverVerdict({ held: [], stayBehind: [24009] }).exit === EXIT_OK);
  t('arguments: --stay-behind needs --body-file, takes `#N[,#N…]`, and refuses anything else', parseArgs([`--session=${S}`, '--account=x', '--stay-behind=#23193']).ok === false && parseArgs([`--session=${S}`, '--account=x', '--stay-behind=#23193,24001', '--body-file=b.md']).options?.stayBehindCards.join() === '23193,24001' && parseArgs([`--session=${S}`, '--account=x', '--stay-behind=pr-5', '--body-file=b.md']).ok === false);
  {
    const ownSource = readFileSync(SELF_PATH, 'utf8');
    t('structural: the vacancy reading is IMPORTED from post-stamped, ⛔ never restated here', ownSource.includes("import { seatPostVacancy } from './post-stamped.mjs';") && !/function\s+seatPostVacancy\b/u.test(ownSource));
    t('structural: the body file is read BEFORE the transport probe — a usage error costs no request', ownSource.indexOf('readFileSync(options.bodyFile') > 0 && ownSource.indexOf('readFileSync(options.bodyFile') < ownSource.indexOf('const probe = await probeTransport(repo);'));
  }

  // (a′) — the sign-off hand-back: a held card whose dev reported `needs_decision`
  const SIG = `domain:skills#2 · os-justin · ${S}`;
  const REPORT = (id, m, status, { fenced = true, signed = true } = {}) => {
    const json = JSON.stringify({ issue: 23193, status, pr: null, open_questions: status === 'needs_decision' ? [{ question: 'A or B?' }] : [] }, null, 2);
    return comment(id, m, `${signed ? `${SIG}\n\n` : ''}os-dev-report\n\n${fenced ? `\`\`\`json\n${json}\n\`\`\`` : json}`);
  };
  t('(a′) the report status reads signed or not, fenced or not — the patrol\'s payload reading, not a second one', [reportedStatus(REPORT(9, 1, 'needs_decision').body), reportedStatus(REPORT(9, 1, 'needs_decision', { signed: false }).body), reportedStatus(REPORT(9, 1, 'done', { fenced: false }).body)].join() === 'needs_decision,needs_decision,done');
  t('⛔ (a′) no status from a comment the marker does not open, nor from a payload that does not parse', reportedStatus('The os-dev-report said:\n```json\n{"status":"needs_decision"}\n```') === null && reportedStatus('os-dev-report\n\n```json\n{ status: needs_decision }\n```') === null && reportedStatus(null) === null);
  const DISPATCHED = card(['pm:dispatched']);
  t('⭐ (a′) THE MEASURED SHAPE: the dev reported `needs_decision` after this session\'s claim, the card still `pm:dispatched` — that report is named', decisionReportHeld(DISPATCHED, [CLAIM, REPORT(9, 120, 'needs_decision')], CLAIM)?.id === 9);
  const RECLAIM = comment(20, 200, `Claim: re-dispatch after the ruling\nSession: \`${S}\``);
  t('⛔ (a′) a `needs_decision` report OLDER than the claim belongs to an earlier dispatch, answered before this claim', decisionReportHeld(DISPATCHED, [CLAIM, REPORT(9, 120, 'needs_decision'), RECLAIM], RECLAIM) === null);
  t('⛔ (a′) only the NEWEST report decides: a later `done` report ends it', decisionReportHeld(DISPATCHED, [CLAIM, REPORT(9, 120, 'needs_decision'), REPORT(10, 150, 'done')], CLAIM) === null);
  t('⛔ (a′) a card already carrying `needs-user-decision` is not refused by this name', decisionReportHeld(card(['pm:dispatched', DECISION_INBOX_LABEL]), [CLAIM, REPORT(9, 120, 'needs_decision')], CLAIM) === null);
  const nd = handoverVerdict({ held: [{ ...WAITING, decisionReport: REPORT(9, 120, 'needs_decision') }], stayBehind: [23193], declared: new Set([23193]) });
  t('⭐ (a′) refused BY NAME, exit 2, even declared and waiting — the remedy is the decision box, ⛔ not `pm:queue`', nd.exit === EXIT_REFUSED && nd.reported.length === 0 && nd.refused[0]?.kind === 'needs-decision' && refusalText(nd.refused, RCTX).includes('[needs-decision-unreleased] #23193') && refusalText(nd.refused, RCTX).includes(`→ \`${DECISION_INBOX_LABEL}\``) && refusalText(nd.refused, RCTX).includes('not back to `pm:queue`'));

  // the narrowed stay-behind: conditions 2 and 3 over one delivering pull
  const PR = (extra = {}) => ({ number: 25427, state: 'open', draft: false, auto_merge: null, labels: [], body: 'Fixes #23193', head: { ref: 'claude/issue-23193-x' }, ...extra });
  const LABELLED = PR({ labels: [{ name: GOVERNED_PR_AWAITING_MERGE_LABEL }] });
  const ACCEPT_REC = comment(30, 300, '## 席位核对\n\n**ACCEPT** · domain:devx seat 1 · head `7cc88889`', FLEET_BOT_LOGIN, 25427);
  const REWORK_REC = comment(31, 330, '## 席位核对 — REWORK · tests owed', FLEET_BOT_LOGIN, 25427);
  const QUEUED = [{ event: 'added_to_merge_queue', actor: { login: 'os-justin' }, created_at: at(340) }];
  const DEQUEUED = [...QUEUED, { event: 'removed_from_merge_queue', actor: { login: 'github-merge-queue[bot]' }, created_at: at(350) }];
  t('⭐ wait: ACCEPTed and in the merge queue — the timeline\'s newest queue event is the add', acceptedPullWait(PR(), [ACCEPT_REC], QUEUED).how === 'in the merge queue');
  t('wait: ACCEPTed and awaiting a human approval (`pm:awaiting-merge` on the pull) answers without the timeline', acceptedPullWait(LABELLED, [ACCEPT_REC]).state === 'waiting');
  t('⛔ wait: the OLD shape — `needs-user-decision` on the pull — is no longer a wait (the maintainer split the inboxes); it asks for the timeline like an unlabelled pull', acceptedPullWait(PR({ labels: [{ name: DECISION_INBOX_LABEL }] }), [ACCEPT_REC]).state === 'needs-timeline');
  t('wait: ACCEPTed with auto-merge armed answers without the timeline', acceptedPullWait(PR({ auto_merge: { merge_method: 'squash' } }), [ACCEPT_REC]).how === 'armed for auto-merge');
  t('wait: ACCEPTed, unlabelled and unarmed asks for the timeline before it judges', acceptedPullWait(PR(), [ACCEPT_REC]).state === 'needs-timeline');
  t('⛔ wait: ACCEPTed, but the newest queue event is a removal, or there is none — not waiting', acceptedPullWait(PR(), [ACCEPT_REC], DEQUEUED).state === 'not-waiting' && acceptedPullWait(PR(), [ACCEPT_REC], []).state === 'not-waiting');
  t('⛔ wait: no seat record, or a REWORK newer than the ACCEPT, is no ACCEPT — whatever the pull\'s label or queue says', acceptedPullWait(LABELLED, [comment(5, 10, 'LGTM')], QUEUED).state === 'no-accept' && acceptedPullWait(LABELLED, [ACCEPT_REC, REWORK_REC], QUEUED).state === 'no-accept');
  t('wait: an ACCEPT newer than a REWORK accepts', acceptedPullWait(PR(), [REWORK_REC, comment(32, 360, '## 席位核对 — ACCEPT · re-reviewed', FLEET_BOT_LOGIN, 25427)], QUEUED).state === 'waiting');
  t('the shortfall names each pull\'s failed condition, and the case no pull delivers', waitShortfall([]) === 'no open pull request delivers it' && waitShortfall([{ number: 25427, state: 'no-accept' }]).includes('pull #25427 carries no ACCEPT') && waitShortfall([{ number: 25428, state: 'not-waiting' }]).includes('pull #25428 is ACCEPTed but is neither'));
  t('the pull that delivers a card is the patrol\'s reading: a pull closing another card does not', deliveryEvidence(PR(), 23193) !== null && deliveryEvidence(PR({ body: 'Fixes #24001' }), 23193) === null);
  {
    const ownSource = readFileSync(SELF_PATH, 'utf8');
    const head = ownSource.slice(ownSource.indexOf('import process'), ownSource.indexOf('const SELF_PATH'));
    t('structural: the hand-back readers are IMPORTED from their owners, ⛔ none restated here', ['latestDevReport', 'devReportPayloadCandidates', 'deliveryEvidence', 'enqueuerFromTimeline', 'seatRecordAccepts'].every((name) => new RegExp(`\\b${name}\\b`, 'u').test(head) && !new RegExp(`function\\s+${name}\\b`, 'u').test(ownSource)) && head.includes("import { enqueuerFromTimeline } from './check-governed-queue-guard.mjs';") && head.includes("import { SEAT_RECORD_MARKER, seatRecordAccepts } from './seat-record.mjs';") && !/const\s+(?:OS_DEV_REPORT_MARKER|SEAT_RECORD_MARKER)\b/u.test(ownSource));
    // Scoped to the handover's `run()`: `--inflight`'s reconciliation lists the open pulls on every run, by design.
    const handover = ownSource.slice(ownSource.indexOf('async function run(options) {'), ownSource.indexOf('function rearmThroughProxy('));
    t('structural: the pull reads are bought only for a declared tail — the open listing sits inside that branch', handover.indexOf('if (tails.length > 0) {') > 0 && handover.indexOf('await readOpenPulls(repo)') > handover.indexOf('if (tails.length > 0) {') && (handover.match(/await readOpenPulls\(/gu) ?? []).length === 1);
  }

  // the CLI and the contract
  t('arguments: a session id and an account are required, each validated', parseArgs([`--session=${S}`, '--account=zhuangjianguo']).ok === true && parseArgs(['--account=x']).ok === false && parseArgs([`--session=${S}`]).ok === false && parseArgs(['--session=session_x', '--account=x']).ok === false);
  t('arguments: a bad --since and an unknown flag are usage errors, never a default', parseArgs([`--session=${S}`, '--account=x', '--since=yesterday']).ok === false && parseArgs(['--sesion=x']).ok === false);
  const text = refusalText([{ kind: 'held', issue: card(['pm:dispatched']), claim: CLAIM }, { kind: 'decision', row: { number: 23169, title: 't', states: ['pm:queue'], comment: { id: 5 } } }], { session: S, account: 'zhuangjianguo', repo: 'o/r' });
  t('the refusal names both kinds, the remedy of each, and that nothing turns it off', text.includes('[claim-unreleased] #23193') && text.includes('[decision-outside-inbox] #23169') && text.includes('Release:') && text.includes(DECISION_INBOX_LABEL) && text.includes('No flag turns it off'));
  t('the exit register keeps a refusal, no route and no verdict apart', new Set([EXIT_OK, EXIT_USAGE, EXIT_REFUSED, EXIT_PREREQUISITE_NOT_MET, EXIT_UNREAD]).size === 5 && EXIT_REFUSED === 2);
  t('the six states are the patrol\'s exclusive set, with the inbox in it', PM_EXCLUSIVE_STATE_LABELS.length === 6 && PM_EXCLUSIVE_STATE_LABELS.includes(DECISION_INBOX_LABEL));
  const own = readFileSync(SELF_PATH, 'utf8');
  const imports = own.slice(own.indexOf('import process'), own.indexOf('const SELF_PATH'));
  t('structural: the readers are IMPORTED from the patrol and the ruling search, ⛔ none restated here', ['latestMarkedComment', 'markerMatches', 'hasDecisionFacetMarker', 'labelNames', 'classifyRulingComment', 'pmLabelListingPath', 'proxyRearmPlan', 'classifyTransportProbe'].every((name) => new RegExp(`\\b${name}\\b`, 'u').test(imports) && !new RegExp(`function\\s+${name}\\b`, 'u').test(own)) && imports.includes("from './check-half-states.mjs';") && imports.includes("from './check-prior-rulings.mjs';"));
  t('structural: this tool writes nothing — no request below names a write verb', !/method:\s*'(?:POST|PATCH|PUT|DELETE)'/u.test(own));
  t('structural: the re-exec guard is this tool\'s own name, never the patrol\'s', PROXY_REARM_GUARD === 'OS_CHECK_HANDOVER_PROXY_REARMED');

  // --inflight — the dispatch-time in-flight check
  const IF_SIG = 'repo:objectstack#3 · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU';
  const IF_CLAIM = (surface, id = 40, m = 0, extra = '') => comment(id, m, `${IF_SIG}\n\nClaim: PM loop round 1 · 2026-11-27T07:39Z\nSession: \`session_01L9qibyUSf2nKJWW6qBemSU\`\nBranch: \`claude/issue-37064-x\`\n${surface}\nContainer & model: \`M\`, \`mode:subagent\`, \`effort: high\`${extra}`);
  const OWN_SURFACE = 'File surface: slice 4 of this card plus carrier items 1 and 2, one PR (`Part of #35237`): `scripts/pm/check-handover.mjs` (`--inflight`), `scripts/pm/round-open.mjs` (new); one-line pointers in `.claude/skills/pm-dispatch/references/{area-lease,seat-lifecycle,execution-duties}.md`; carrier item 1 in `scripts/pm/record-recognisers.mjs` (`readContractReviewHandoff` target grammar takes `repo:<name>#N` and `epic:#N#k`, self-test rows). Not `dispatch-gates.mjs` (carrier item 3 waits), not slice 7, not `os-dev.md`, `SKILL.md` or any ratchet ceiling. (stop on breach; explain in the report)';
  const ownTokens = surfaceTokens(fileSurfaceValue(OWN_SURFACE));
  t('inflight: ⭐ THE MEASURED CLAIM LINE reads its paths — braces expanded, code spans that are no path (a flag, a symbol, a seat, a card) dropped', ownTokens.paths.join() === 'scripts/pm/check-handover.mjs,scripts/pm/round-open.mjs,.claude/skills/pm-dispatch/references/area-lease.md,.claude/skills/pm-dispatch/references/seat-lifecycle.md,.claude/skills/pm-dispatch/references/execution-duties.md,scripts/pm/record-recognisers.mjs');
  t('inflight: ⭐ …and its fence — the `Not …` sentence — is EXCLUDED, never read as surface', ownTokens.excluded.sort().join() === 'SKILL.md,dispatch-gates.mjs,os-dev.md' && !ownTokens.paths.includes('os-dev.md'));
  const MULTI = 'Scope: N1–N4.\nFile surface:\n- `.changeset/37326-swimlane-lane-statistic.md`: the last sentence\n- `ui/packages/plugin-kanban/src/KanbanImpl.tsx`: jsdoc only\nContainer & model: `XS`, `mode:thread`';
  t('inflight: the measured MULTI-LINE surface (an empty value, then list items) reads every item and stops at the next key', surfaceTokens(fileSurfaceValue(MULTI)).paths.join() === '.changeset/37326-swimlane-lane-statistic.md,ui/packages/plugin-kanban/src/KanbanImpl.tsx' && fileSurfaceValue('no surface here') === null);
  t('inflight: a bulleted or bolded key reads, and a mid-sentence mention is no line', fileSurfaceValue('- **File surface:** `a/b.mjs`') === '`a/b.mjs`' && fileSurfaceValue('the File surface: `a/b.mjs` line') === null);
  t('inflight: path tokens — a slash or an extension; ⛔ a flag, `file:line`, a seat, a placeholder, a version or a word is none', ['scripts/pm/**', 'docs/adr', 'package.json', 'ui/'].every(isPathToken) && !['--inflight', 'actions.ts:281', 'repo:objectstack#2', 'PATH<x>', '0.5.0', 'readContractReviewHandoff', 'a b.md'].some(isPathToken));
  t('inflight: ⭐ meeting — a path meets itself, its directory and what is under it; a sibling never', surfacesMeet('scripts/pm/card-pick.mjs', 'scripts/pm/card-pick.mjs') && surfacesMeet('packages/lint', 'packages/lint/src/x.ts') && surfacesMeet('docs/adr/0162-x.md', 'docs/adr') && !surfacesMeet('packages/lint', 'packages/lint-extra') && !surfacesMeet('scripts/pm/card-pick.mjs', 'scripts/pm/card-pick.mjs.bak'));
  t('inflight: ⭐ meeting — a glob meets what it matches and a directory under its static part; two globs meet on a shared prefix', surfacesMeet('scripts/pm/x.mjs', 'scripts/pm/**') && surfacesMeet('docs/adr/0162-a.md', 'docs/adr/0162-*.md') && !surfacesMeet('docs/adr/0163-a.md', 'docs/adr/0162-*.md') && surfacesMeet('scripts', 'scripts/pm/*.mjs') && surfacesMeet('scripts/pm/**', 'scripts/**') && !surfacesMeet('ui/**', 'packages/**') && !surfacesMeet('scripts/pm/x.md', 'scripts/pm/*.mjs'));
  t('inflight: ⭐ a CLAIMED bare name reads anywhere (its last segment), ⛔ never against a `DIR/**`; a DISPATCHED bare name is the root file', surfacesMeet('.claude/agents/os-dev.md', 'os-dev.md') && surfacesMeet('.claude/**/*.md', 'os-dev.md') && !surfacesMeet('scripts/pm/**', 'package.json') && surfacesMeet('package.json', 'package.json') && !surfacesMeet('package.json', 'packages/lint/**') && !surfacesMeet('package.json', 'docs/adr/**'));
  const IF_CARD = (labels = ['pm:dispatched'], extra = {}) => ({ number: 37064, title: 'dispatch-gates', state: 'open', labels: labels.map((name) => ({ name })), assignees: [{ login: 'os-tesla' }], ...extra });
  const heldIf = inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/dispatch-gates.mjs`, `scripts/pm/dispatch-gates.data.mjs`. (stop on breach)')]);
  t('inflight: ⭐ a held claim names its session (the `Session:` line), its seat (the signature) and its paths', heldIf.verdict === 'held' && heldIf.session === 'session_01L9qibyUSf2nKJWW6qBemSU' && heldIf.seat === 'repo:objectstack#3' && heldIf.paths.join() === 'scripts/pm/dispatch-gates.mjs,scripts/pm/dispatch-gates.data.mjs');
  const acctClaim = (sig) => inflightSurface(IF_CARD(), [comment(40, 0, `${sig}\n\nClaim: PM loop round 1 · 2026-11-27T07:39Z\nSession: \`session_01L9qibyUSf2nKJWW6qBemSU\`\nFile surface: \`scripts/pm/dispatch-gates.mjs\``)]);
  t('inflight: ⭐ a held claim signed by a seat named by its account names that seat `lane@account` (ruling record 7249169754); ⛔ a `#N` claim stays the numbered seat\'s, and a line signed for another account\'s seat names no seat', acctClaim('repo:objectstack@os-tesla · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat === 'repo:objectstack@os-tesla' && acctClaim('repo:objectstack@Os-Tesla · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat === 'repo:objectstack@os-tesla' && heldIf.seat === 'repo:objectstack#3' && acctClaim('repo:objectstack@os-bill · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat === null);
  const T3 = [{ lane: 'repo:objectstack', number: 3, account: 'os-tesla' }];
  t('inflight: ⭐ after a rename the seat\'s old `#3` claim, signed by its account, names the account seat (`seat-numbers.mjs`); ⛔ an EARLIER holder\'s `#3` claim and a vacant seat\'s `#1` claim stay numbered, and with no row so does the old claim', withSeatNumbers(T3, () => acctClaim('repo:objectstack#3 · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat) === 'repo:objectstack@os-tesla' && withSeatNumbers(T3, () => acctClaim('repo:objectstack#3 · os-old · session_01L9qibyUSf2nKJWW6qBemSU').seat) === 'repo:objectstack#3' && withSeatNumbers(T3, () => acctClaim('repo:objectstack#1 · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat) === 'repo:objectstack#1' && withSeatNumbers([], () => acctClaim('repo:objectstack#3 · os-tesla · session_01L9qibyUSf2nKJWW6qBemSU').seat) === 'repo:objectstack#3');
  const amended = inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/card-pick.mjs`'), comment(41, 60, `${IF_SIG}\n\nClaim amendment: slice 2 · 2026-11-19T15:06Z\nFile surface: slice 2 only: \`scripts/pm/landing-k.mjs\` (new). Not \`card-pick.mjs\`.`)]);
  t('inflight: a later `Claim amendment` re-declares the surface — its paths join the claim\'s, its fence (a bare name too) removes from the union', amended.paths.join() === 'scripts/pm/landing-k.mjs' && amended.excluded.join() === 'card-pick.mjs' && inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/card-pick.mjs`'), comment(41, 60, `${IF_SIG}\n\nClaim amendment: rider\nFile surface: \`package.json\` added.`)]).paths.join() === 'scripts/pm/card-pick.mjs,package.json');
  t('inflight: ⛔ not in flight — a `Release:` newer than the claim (whoever wrote it), no claim, another state, a closed card', inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `a/b.mjs`'), comment(42, 90, 'Release: back to the queue')]).verdict === 'released' && inflightSurface(IF_CARD(), [comment(43, 0, 'a note')]).verdict === 'unclaimed' && inflightSurface(IF_CARD(['pm:queue']), [IF_CLAIM('File surface: `a/b.mjs`')]).verdict === 'out' && inflightSurface(IF_CARD(undefined, { state: 'closed' }), [IF_CLAIM('File surface: `a/b.mjs`')]).verdict === 'out');
  const prose = inflightSurface(IF_CARD(), [IF_CLAIM("File surface: none in the repository this round; the thread writes a design note.")]);
  const none = inflightSurface(IF_CARD(), [comment(44, 0, 'Claim: round 1\nSession: `session_01L9qibyUSf2nKJWW6qBemSU`')]);
  const v1 = inflightVerdict({ paths: ['scripts/pm/dispatch-gates.mjs', 'scripts/pm/round-open.mjs'], held: [{ issue: IF_CARD(), ...heldIf }, { issue: { number: 37767 }, ...prose }] });
  t('inflight: ⭐ an OVERLAP is exit 2, naming the card, its claim and each meeting pair — over any unread surface', v1.exit === EXIT_REFUSED && v1.overlaps.length === 1 && v1.overlaps[0].pairs.join() === 'scripts/pm/dispatch-gates.mjs,scripts/pm/dispatch-gates.mjs,path' && inflightText(v1, { repo: 'o/r', paths: ['scripts/pm/dispatch-gates.mjs'], read: 'x' }).includes('OVERLAP — 1 in-flight claim(s)') && inflightText(v1, { repo: 'o/r', paths: ['x'], read: 'x' }).includes('#37064 (claim 40'));
  const v2 = inflightVerdict({ paths: ['scripts/pm/round-open.mjs'], held: [{ issue: IF_CARD(), ...heldIf }, { issue: { number: 37767 }, ...prose }, { issue: { number: 37766 }, ...none }] });
  t('inflight: ⭐ no readable surface meets, but a prose-only surface or a claim with no line is NOT clear — exit 5, each named', v2.exit === EXIT_SURFACE_UNREAD && v2.unread.map((h) => h.issue.number).join() === '37767,37766' && none.declared === false && prose.declared === true && inflightText(v2, { repo: 'o/r', paths: ['x'], read: 'x' }).includes('#37766 (claim 44'));
  const v3 = inflightVerdict({ paths: ['scripts/pm/round-open.mjs'], held: [{ issue: IF_CARD(), ...heldIf }, { issue: { number: 37767 }, ...prose }], exclude: new Set([37767]) });
  t('inflight: clear is exit 0; --card leaves the card being dispatched out of its own check', v3.exit === EXIT_OK && v3.overlaps.length === 0 && v3.unread.length === 0 && inflightText(v3, { repo: 'o/r', paths: ['x'], read: 'x' }).startsWith('check-handover --inflight: clear'));
  t('inflight: arguments — --paths required, brace groups kept whole and expanded, a handover flag refused, --card a number', parseArgs(['--inflight']).ok === false && parseArgs(['--inflight', '--paths=a/{b,c}.md,d/']).options?.inflightPaths.join() === 'a/b.md,a/c.md,d/' && parseArgs(['--inflight', '--paths=a/b.md', `--session=${S}`]).ok === false && parseArgs(['--inflight', '--paths=a/b.md', '--card=#35237']).options?.cardNumber === 35237 && parseArgs(['--inflight', '--paths=a/b.md', '--card=x']).ok === false && parseArgs([`--session=${S}`, '--account=x', '--paths=a/b.md']).ok === false);
  t('inflight: the exit register keeps its own code apart from the five', EXIT_SURFACE_UNREAD === 5 && ![EXIT_OK, EXIT_USAGE, EXIT_REFUSED, EXIT_PREREQUISITE_NOT_MET, EXIT_UNREAD].includes(EXIT_SURFACE_UNREAD));
  {
    const ownSource = readFileSync(SELF_PATH, 'utf8');
    t('inflight: structural — the listing is ONE helper, shared by (a) and --inflight, and --inflight buys no request before its probe', (ownSource.match(/^[ \t]+(?:const )?dispatched = await readDispatched\(repo\);$/gmu) ?? []).length === 2 && ownSource.indexOf('const reach = await probeTransport(repo);') < ownSource.indexOf('dispatched = await readDispatched(repo);'));
  }
  // Fix round 1 of the contract review (S2, S3, N4): order, fragments, and what a clear run did not judge.
  const S2_CLAIM = IF_CLAIM('File surface: `scripts/pm/check-handover.mjs` (`--inflight`). Not `dispatch-gates.mjs` (carrier item 3 waits).');
  const S2_AMEND = comment(45, 60, `${IF_SIG}\n\nClaim amendment: carrier item 3 · 2026-11-28T09:00Z\nFile surface: \`scripts/pm/dispatch-gates.mjs\` (the --tier wording).`);
  const s2 = inflightSurface(IF_CARD(), [S2_CLAIM, S2_AMEND]);
  t('inflight: ⭐ THE REVIEW\'S PROBE (S2) — the claim fences `dispatch-gates.mjs`, a LATER amendment declares `scripts/pm/dispatch-gates.mjs`: the newest declaration wins, and the dispatch reports OVERLAP', s2.paths.join() === 'scripts/pm/check-handover.mjs,scripts/pm/dispatch-gates.mjs' && inflightVerdict({ paths: ['scripts/pm/dispatch-gates.mjs'], held: [{ issue: IF_CARD(), ...s2 }] }).exit === EXIT_REFUSED);
  const s2back = inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/dispatch-gates.mjs`, `scripts/pm/x.mjs`.'), comment(46, 60, `${IF_SIG}\n\nClaim amendment: narrowed\nFile surface: \`scripts/pm/y.mjs\`. Not \`dispatch-gates.mjs\`.`)]);
  t('inflight: …and the other direction holds — a LATER fence removes what was declared before it, nothing after', s2back.paths.join() === 'scripts/pm/x.mjs,scripts/pm/y.mjs');
  t('inflight: ⭐ S3 — a claimed path FRAGMENT meets the dispatch path it ends, on whole segments, both measured spellings; a partial segment never', meetKind('.claude/skills/pm-dispatch/references/lanes/director.md', 'lanes/director.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/contract-review.md', 'references/contract-review.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/xlanes/director.md', 'lanes/director.md') === null && meetKind('.claude/skills/pm-dispatch/references', 'references/contract-review.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/*.md', 'references/contract-review.md') === 'suffix' && meetKind('scripts/pm/**', 'lanes/director.md') === null);
  const s3 = inflightVerdict({ paths: ['.claude/skills/pm-dispatch/references/lanes/director.md'], held: [{ issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/card-pick.mjs` (optional rider `lanes/director.md`).')]) }] });
  t('inflight: …so the card is an OVERLAP, its pair printed as a fragment read as a suffix; a root-relative match still prints as a path', s3.exit === EXIT_REFUSED && inflightText(s3, { repo: 'o/r', paths: ['x'], read: 'x' }).includes('meets `lanes/director.md` (a path fragment on the claim, read as a suffix)') && meetKind('scripts/pm/x.mjs', 'scripts/pm/**') === 'path' && meetKind('.claude/agents/os-dev.md', 'os-dev.md') === 'name');
  const n4 = inflightVerdict({ paths: ['scripts/pm/**'], held: [{ issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `docs/adr/0162-x.md`, `package.json`.')]) }] });
  t('inflight: N4 — a clear run NAMES the claimed bare names it could not judge against a directory or `DIR/**`; a `No changes outside …` clause is surface, not a fence', n4.exit === EXIT_OK && n4.notCompared.map((x) => x.claimed).join() === 'package.json' && inflightText(n4, { repo: 'o/r', paths: ['scripts/pm/**'], read: 'x' }).includes('1 claimed bare name(s) NOT COMPARED') && surfaceTokens('No changes outside `packages/lint/**`.').paths.join() === 'packages/lint/**');

  t('inflight: ⭐ S5 — ONE directory, two spellings, one answer: a fragment that starts inside `DIR` meets `DIR` and `DIR/**` alike; a deeper fragment meets neither, and the clear line says so', meetKind('.claude/skills/pm-dispatch/references', 'references/contract-review.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/**', 'references/contract-review.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/**', 'lanes/director.md') === null && meetKind('.claude/skills/pm-dispatch/references', 'lanes/director.md') === null && inflightText(inflightVerdict({ paths: ['x/y.md'], held: [] }), { repo: 'o/r', paths: ['x/y.md'], read: 'x' }).includes('deeper inside a dispatched directory'));
  t('inflight: ⭐ N12 — a glob under the directory a fragment starts inside answers as the bare `DIR/**` does: `references/**/*.md` meets `references/contract-review.md`, a remainder that does not match (`**/*.ts`) and a fragment that would sit deeper (`pm-dispatch/**/*.md`) do not, and the clear line names that deeper case', meetKind('.claude/skills/pm-dispatch/references/**/*.md', 'references/contract-review.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/**/*.md', 'references/lanes/director.md') === 'suffix' && meetKind('.claude/skills/pm-dispatch/references/**/*.ts', 'references/contract-review.md') === null && meetKind('.claude/skills/pm-dispatch/**/*.md', 'references/contract-review.md') === null && meetKind('.claude/skills/pm-dispatch/xreferences/**/*.md', 'references/contract-review.md') === null && inflightText(inflightVerdict({ paths: ['x/y.md'], held: [] }), { repo: 'o/r', paths: ['x/y.md'], read: 'x' }).includes('deeper inside a dispatched directory, spelled DIR, DIR/** or DIR/**/GLOB alike'));
  t('inflight: N8 — a single-segment dispatch directory (`scripts/`) lists a claimed bare name NOT COMPARED, like `scripts/pm/` and `scripts/**`', ['scripts/', 'scripts/pm/', 'scripts/**'].map((d) => inflightVerdict({ paths: [d], held: [{ issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `card-pick.mjs`.')]) }] }).notCompared.length).join() === '1,1,1');

  // The bracket card (#45251): a route file's brackets are its name, on every side a path comes from.
  const ROUTE = 'apps/docs/app/[lang]/docs/[[...slug]]/page.tsx';
  t('inflight: ⭐ brackets in a path are literal — a route file meets itself, its directory and a glob over it; `[lang]` is no class for `l`, and a glob beside it compiles', meetKind(ROUTE, ROUTE) === 'path' && meetKind('apps/docs/app/[lang]', ROUTE) === 'path' && meetKind('apps/docs/app/**', ROUTE) === 'path' && meetKind('apps/docs/app/[lang]/**/*.tsx', ROUTE) === 'path' && meetKind(ROUTE, 'page.tsx') === 'name' && meetKind('apps/docs/app/[lang]/x.ts', 'apps/docs/app/l/x.ts') === null && meetKind('apps/docs/app/[lang]/*.ts', 'apps/docs/app/l/x.ts') === null);
  t('inflight: ⭐ a claimed route file is a surface like any other — asked beside it, another path is clear, itself and its glob overlap, and it is one file wide', (() => {
    const held = [{ issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM(`File surface: \`${ROUTE}\``)]) }];
    return inflightVerdict({ paths: ['ui/packages/*/src/a.tsx'], held }).exit === 0 && [ROUTE, 'apps/docs/**/*.tsx'].every((p) => inflightVerdict({ paths: [p], held }).exit === EXIT_REFUSED) && surfaceWidth(ROUTE).width === 'file';
  })());

  // The claim-surface card, PR A: the qualified key, each claim's width, and the reconciliation against its pull.
  const PR1 = inflightSurface(IF_CARD(), [IF_CLAIM('File surface (PR 1): `a.ts`')]);
  t('inflight: ⭐ READING (a) — `File surface (PR 1): \\`a.ts\\`` was read as no line; it is the same key now, and the dispatch meets it', PR1.declared === true && PR1.paths.join() === 'a.ts' && inflightVerdict({ paths: ['a.ts'], held: [{ issue: IF_CARD(), ...PR1 }] }).exit === EXIT_REFUSED);
  t('inflight: the qualified key reads bolded, and EVERY qualified line of one comment is read — one claim\'s surface split by pull', fileSurfaceValue('**File surface (PR 1):** `a/b.ts`') === '`a/b.ts`' && surfaceTokens(fileSurfaceValue('File surface (PR 1): `a/b.ts`\nBranch: `x`\nFile surface (PR 2): `a/c.ts`')).paths.join() === 'a/b.ts,a/c.ts' && fileSurfaceValue('File surface (PR 1) `a.ts`') === null);
  {
    // The reading before this change, kept verbatim as the CONTROL's oracle: today's claims must read exactly as they did.
    const OLD_LINE = /^[ \t]*(?:>[ \t]*)?(?:[-*+][ \t]+)?(?:\*\*)?`?File surface`?(?:\*\*)?[ \t]*[:：](?:\*\*)?(.*)$/u;
    const oldValue = (body) => {
      const lines = String(body ?? '').split(/\r?\n/);
      const at = lines.findIndex((l) => OLD_LINE.test(l));
      if (at < 0) return null;
      const parts = [OLD_LINE.exec(lines[at])[1]];
      for (let i = at + 1; i < lines.length; i++) {
        if (lines[i].trim() === '' || NEXT_KEY_LINE.test(lines[i]) || !CONTINUATION_LINE.test(lines[i])) break;
        parts.push(lines[i]);
      }
      return parts.join('\n').trim();
    };
    const TODAY = [OWN_SURFACE, MULTI, '- **File surface:** `a/b.mjs`', '> File surface: `a/b.mjs`, `c/`', 'File surface：`x/y.md`', 'File surface: `a/b.mjs`\nFile surface: `c/d.mjs`', 'File surface: prose only', 'no surface here', IF_CLAIM('File surface: `scripts/pm/dispatch-gates.mjs`, `scripts/pm/dispatch-gates.data.mjs`. (stop on breach)').body];
    t('inflight: ⭐ CONTROL — every claim spelling read before this change reads byte-for-byte as it did, a second PLAIN `File surface:` line still unread', TODAY.every((b) => fileSurfaceValue(b) === oldValue(b)) && fileSurfaceValue('File surface: `a/b.mjs`\nFile surface: `c/d.mjs`') === '`a/b.mjs`');
  }
  const WS = workspacePackageGlobs('packages:\n  - packages/*\n  # a comment\n  - "packages/plugins/*"\n  - \'!packages/private\'\n  - ui\n  - ui/packages/*\n\nonlyBuiltDependencies:\n  - esbuild\n');
  t('inflight: the workspace globs read from `pnpm-workspace.yaml` — quotes, comments and negations handled, stopping at the next key', WS.join() === 'packages/*,packages/plugins/*,ui,ui/packages/*');
  const W = (e, ws = WS) => surfaceWidth(e, { workspace: ws }).width;
  t('inflight: ⭐ WIDTH wide — a top-level directory, a whole package, a directory holding packages, a package-wide `**`', ['scripts', 'docs/', 'ui/**', '.claude', 'packages/lint', 'packages/lint/', 'packages/lint/**', 'packages/lint/**/*.test.ts', 'packages/plugins', 'packages/plugins/plugin-auth/**', 'ui/packages/app-shell', 'packages/*', '**'].every((e) => W(e) === 'wide') && surfaceWidth('packages/lint/**', { workspace: WS }).why === 'a package-wide `**`' && surfaceWidth('packages/lint', { workspace: WS }).why === 'a whole package');
  t('inflight: ⭐ WIDTH dir — a sub-directory, a `**` over one, a glob over one directory\'s files', ['docs/adr', 'scripts/pm/', 'scripts/pm/**', 'packages/lint/src', 'packages/lint/src/**', 'scripts/pm/*.mjs', 'docs/adr/0162-*.md', '.changeset/*.md'].every((e) => W(e) === 'dir'));
  t('inflight: ⭐ WIDTH file — a path, a fragment, a bare name, a dot-file path; and with no workspace globs a package reads `dir`, never `file`', ['scripts/pm/x.mjs', 'lanes/director.md', 'os-dev.md', '.changeset/x.md', 'packages/lint/package.json'].every((e) => W(e) === 'file') && W('packages/lint', []) === 'dir' && W('scripts', []) === 'wide');
  const GA = gitattributesGeneratedGlobs('# comment\npackages/spec/api-surface/**   merge=os-regen\n*.generated.ts merge=os-regen\npnpm-lock.yaml merge=binary\ncontent/docs/references/**  merge=os-regen  -diff\n');
  t('inflight: the generated outputs read off `.gitattributes` — every `merge=os-regen` pattern, a slash-less one at any depth, nothing else', GA.join() === 'packages/spec/api-surface/**,**/*.generated.ts,content/docs/references/**');
  t('inflight: ⭐ a test BESIDE a claimed file is recognised in every measured spelling, ⛔ a sibling module or another stem is not', ['scripts/pm/x.test.mjs', 'scripts/pm/x.self-test.mjs', 'scripts/pm/x.topic-123.test.ts', 'scripts/pm/x-38236-bulk.test.ts', 'scripts/pm/__tests__/x.test.mjs', 'scripts/pm/x.fixture.json'].every((f) => besideClaimedTest(f, 'scripts/pm/x.mjs')) && !['scripts/pm/x.data.mjs', 'scripts/pm/y.test.mjs', 'other/dir/x.test.mjs', 'scripts/pm/x.mjs'].some((f) => besideClaimedTest(f, 'scripts/pm/x.mjs')) && besideClaimedTest('ui/src/views/ObjectView.createKanban-11581.test.tsx', 'ObjectView.tsx') && !besideClaimedTest('scripts/pm/x.test.mjs', 'scripts/pm/**'));
  const REC = reconcileClaim({ paths: ['scripts/pm/x.mjs', 'docs/adr', 'lanes/director.md'], files: ['scripts/pm/x.mjs', 'scripts/pm/x.test.mjs', '.changeset/claim-x.md', 'packages/spec/api-surface/core.json', 'a/b.generated.ts', 'scripts/pm/y.mjs', '.claude/skills/pm-dispatch/references/lanes/director.md'], generated: ['**/*.generated.*', 'packages/spec/api-surface/**'] });
  t('inflight: ⭐ RECONCILE — EXCESS is claimed and untouched, BREACH touched and unclaimed; tests beside a claimed file, generated outputs and changesets are implicit, never BREACH', REC.excess.join() === 'docs/adr' && REC.breach.join() === 'scripts/pm/y.mjs' && REC.implicit.map((x) => x.why).sort().join() === 'a changeset,a generated output,a generated output,a test beside a claimed file');
  t('inflight: ⭐ CONTROL — a file-level claim its pull matches exactly reconciles clean, and a claimed directory is touched by a file under it', (() => { const r = reconcileClaim({ paths: ['scripts/pm/a.mjs', 'scripts/pm/b.mjs'], files: ['scripts/pm/a.mjs', 'scripts/pm/b.mjs'] }); const d = reconcileClaim({ paths: ['docs/adr'], files: ['docs/adr/0162-x.md'] }); return r.excess.length === 0 && r.breach.length === 0 && r.implicit.length === 0 && d.excess.length === 0 && d.breach.length === 0; })());
  const PRS = [
    { number: 501, body: 'Part of #37064', head: { ref: 'claude/issue-37064-x' } },
    { number: 502, body: 'Part of #37064', head: { ref: 'claude/issue-37064-y' } },
    { number: 503, body: 'Fixes #40000', head: { ref: 'claude/issue-37064-z' } },
  ];
  t('inflight: the claim\'s pull — the pulls delivering its card, narrowed to the one on the claim\'s own `Branch:` when one is', claimPulls(PRS, 37064, 'Claim: x\nBranch: `claude/issue-37064-x`').map((p) => p.number).join() === '501' && claimPulls(PRS, 37064, 'Claim: x\nBranch: `claude/issue-37064-q`').map((p) => p.number).join() === '501,502' && claimPulls(PRS, 40001, 'Claim: x').length === 0);
  const HELD_A = { issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/x.mjs`, `docs/adr`.')]) };
  const HELD_U = { issue: { number: 37767 }, ...prose };
  const OK_FILES = new Map([[501, { files: [{ filename: 'scripts/pm/x.mjs' }, { filename: 'scripts/pm/z.mjs', previous_filename: 'scripts/pm/old.mjs' }] }]]);
  const rowsOk = reconcileRows([HELD_A, HELD_U], { pulls: [PRS[0]], pullFiles: OK_FILES, workspace: WS });
  t('inflight: ⭐ RECONCILE rows — measured on a read file list (a rename touches both names), `surface-unread` for a claim naming no path', rowsOk[0].state === 'measured' && rowsOk[0].fileCount === 3 && rowsOk[0].breach.join() === 'scripts/pm/z.mjs,scripts/pm/old.mjs' && rowsOk[0].excess.join() === 'docs/adr' && rowsOk[1].state === 'surface-unread');
  const rowsListing = reconcileRows([HELD_A], { pulls: null, listingError: 'GET /repos/o/r/pulls -> HTTP 502' });
  // Neither pull is on the claim's `Branch:`, so the claim is reconciled against both: one read, one truncated.
  const P504 = { number: 504, body: 'Part of #37064', head: { ref: 'claude/issue-37064-w' } };
  const rowsFiles = reconcileRows([HELD_A], { pulls: [PRS[1], P504], pullFiles: new Map([[502, OK_FILES.get(501)], [504, { error: 'the file list of pull #504 filled 30 pages — not read to its end' }]]) });
  t('inflight: ⭐ NOT MEASURED — a failed pull listing, or ANY of a claim\'s pulls whose file list did not read (truncated included), is no reading at all: ⛔ no partial union, no EXCESS, no BREACH', rowsListing[0].state === 'not-measured' && /HTTP 502/u.test(rowsListing[0].reason) && rowsFiles[0].state === 'not-measured' && rowsFiles[0].pulls.join() === '502,504' && /#504/u.test(rowsFiles[0].reason) && !/#502/u.test(rowsFiles[0].reason) && /30 pages/u.test(rowsFiles[0].reason) && rowsFiles[0].excess === undefined && rowsFiles[0].breach === undefined && reconcileRows([HELD_A], { pulls: [PRS[0]] })[0].state === 'not-measured');
  const textNm = reconcileText({ rows: [...rowsListing, ...rowsFiles], sources: 's' });
  const textOk = reconcileText({ rows: reconcileRows([{ issue: IF_CARD(), ...inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/x.mjs`.')]) }], { pulls: [PRS[0]], pullFiles: new Map([[501, { files: [{ filename: 'scripts/pm/x.mjs' }, { filename: '.changeset/a.md' }] }]]) }), sources: 's' });
  t('inflight: ⭐ the NOT MEASURED line says so on every such row, ⛔ never silence and never a clean line; a measured clean pull says reconciled', (textNm.match(/NOT MEASURED: /gu) ?? []).length === 2 && !/EXCESS `|BREACH `|reconciled —/u.test(textNm) && /pull #501, 2 file\(s\) touched: reconciled — every claimed entry touched/u.test(textOk) && /1 implicit \(a changeset\)/u.test(textOk) && reconcileText({ rows: [{ ...rowsOk[0], state: 'no-pull', pulls: [] }] }).includes('no open pull delivers it'));
  t('inflight: a long EXCESS or BREACH list is capped and counted, never cut silently', (() => { const many = Array.from({ length: RECONCILE_LIST_CAP + 3 }, (_, i) => `x/f${i}.ts`); const txt = reconcileText({ rows: [{ ...rowsOk[0], breach: many, excess: [], implicit: [] }] }); return txt.includes(`… and 3 more (${many.length} in all)`) && !txt.includes(`x/f${RECONCILE_LIST_CAP}.ts`); })());
  const B = inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `scripts/pm/x.mjs` only; the ADR text in `docs/adr` stays as it is.')]);
  t('inflight: ⭐ READING (b), made REPORTABLE and not decided — a code-spanned directory in a reason clause is still surface (the overlap meets it), and the claim now prints it as `dir` and, against its pull, as EXCESS', B.paths.includes('docs/adr') && inflightVerdict({ paths: ['docs/adr/0162-x.md'], held: [{ issue: IF_CARD(), ...B }] }).exit === EXIT_REFUSED && reconcileRows([{ issue: IF_CARD(), ...B }], { pulls: [PRS[0]], pullFiles: OK_FILES, workspace: WS })[0].widths.find((x) => x.path === 'docs/adr')?.width === 'dir' && reconcileRows([{ issue: IF_CARD(), ...B }], { pulls: [PRS[0]], pullFiles: OK_FILES })[0].excess.join() === 'docs/adr');
  const C = inflightSurface(IF_CARD(), [IF_CLAIM('File surface: `packages/lint/**`'), comment(47, 60, `${IF_SIG}\n\nClaim amendment: narrowed · 2026-11-28T02:00Z\nFile surface: \`packages/lint/src/rule-a.ts\`, \`packages/lint/src/rule-b.ts\`; not \`packages/lint/**\`.`)]);
  t('inflight: ⭐ READING (c) — the fence form narrows: an amendment naming files and ending "; not `packages/lint/**`" reads as the files alone, every one `file` wide', C.paths.join() === 'packages/lint/src/rule-a.ts,packages/lint/src/rule-b.ts' && C.paths.every((p) => W(p) === 'file') && W('packages/lint/**') === 'wide');
  t('inflight: the checkout\'s origin is read as `owner/name` from https, ssh and proxy remotes', remoteRepoName('https://github.com/objectstack-ai/objectstack.git') === 'objectstack-ai/objectstack' && remoteRepoName('git@github.com:o/r.git') === 'o/r' && remoteRepoName('http://local_proxy@127.0.0.1:1234/git/o/r\n') === 'o/r' && remoteRepoName('') === null);
  {
    const ownSource = readFileSync(SELF_PATH, 'utf8');
    const inflightRun = ownSource.slice(ownSource.indexOf('async function runInflight('), ownSource.indexOf('async function run(options) {'));
    const reconcileLive = ownSource.slice(ownSource.indexOf('async function reconcileHeld('), ownSource.indexOf('async function probeOnce('));
    t('inflight: ⭐ structural — the verdict is FIXED before the reconciliation reads, the exit is the verdict\'s, and every reconciliation read is caught where it is made', inflightRun.indexOf('const verdict = inflightVerdict(') > 0 && inflightRun.indexOf('const verdict = inflightVerdict(') < inflightRun.indexOf('await reconcileHeld(') && /return verdict\.exit;/u.test(inflightRun) && (reconcileLive.match(/try \{/gu) ?? []).length === 2 && /pulls = await readOpenPulls\(repo\);/u.test(reconcileLive) && /\{ files: await readPullFiles\(repo, pr\.number\) \}/u.test(reconcileLive) && !/reconcile/u.test(ownSource.slice(ownSource.indexOf('export function inflightVerdict('), ownSource.indexOf('export function inflightText('))));
    t('inflight: CONTROL — with no reconciliation handed in the text is exactly as before, and with one the block sits between the findings and the `Read:` line', (() => { const v = inflightVerdict({ paths: ['scripts/pm/round-open.mjs'], held: [HELD_A] }); const base = inflightText(v, { repo: 'o/r', paths: ['x'], read: 'r' }); const withR = inflightText(v, { repo: 'o/r', paths: ['x'], read: 'r', reconcile: { rows: rowsOk, sources: 's' } }); return base.split('\n').at(-1) === '  Read: r.' && withR.includes('\n  Claim width and reconciliation — INFORMATIONAL') && !base.includes('Claim width and reconciliation') && withR.replace(`\n${reconcileText({ rows: rowsOk, sources: 's' })}`, '') === base && withR.split('\n').at(-1) === '  Read: r.'; })());
  }

  // The floor for this mode's cases: a deleted block must not pass as a shorter green run.
  const inflightCases = cases.filter((c) => c.name.startsWith('inflight: ')).length;
  t(`inflight: the mode's floor — ${INFLIGHT_CASE_FLOOR} cases pinned, ${inflightCases} registered`, inflightCases >= INFLIGHT_CASE_FLOOR);

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}`);
  selfTestReachedVerdict = true;
  if (failed.length > 0) {
    console.error(`✗ check-handover self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return 1;
  }
  console.log(`✓ check-handover self-test: ${cases.length} cases pass — offline, no network, no token.`);
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    if (parsed.help) console.log(USAGE);
    else console.error(`check-handover: ${parsed.error}\n\n${USAGE}`);
    process.exit(parsed.help ? EXIT_OK : EXIT_USAGE);
  }
  if (parsed.options.selfTest) {
    const code = selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ check-handover self-test: selfTest() returned without reaching its verdict — not a pass.');
      process.exit(1);
    }
    process.exit(code);
  }
  const rearmed = rearmThroughProxy(process.argv.slice(2));
  if (rearmed !== null) process.exit(rearmed);
  if (parsed.options.probe) {
    const repo = parsed.options.repo ?? resolveSweepRepo(process.env).repo;
    const v = await probeTransport(repo);
    if (v?.kind !== 'reachable') {
      console.error(prerequisiteText(v));
      process.exit(EXIT_PREREQUISITE_NOT_MET);
    }
    console.log(`✓ check-handover: transport prerequisite met — ${v.headline}.`);
    process.exit(EXIT_OK);
  }
  process.exit(await run(parsed.options));
}
