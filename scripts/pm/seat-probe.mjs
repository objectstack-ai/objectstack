#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * seat-probe — a seat patrol's cheap first read, as ONE call: what is waiting in the seat's mailbox, which cards the
 * seat holds, which pull requests wait on it, then ONE verdict line. Read-only: REST GETs, nothing written anywhere.
 *
 *   node scripts/pm/seat-probe.mjs --post N [--repo OWNER/NAME] [--since ISO] [--json]
 *   node scripts/pm/seat-probe.mjs --self-test          # offline, no network at all
 *
 * ## Why this file exists
 *
 * pm-dispatch `SKILL.md` makes the first act of every fire the cheapest lane read, before any long text, and
 * `references/execution-duties.md` defines standby as no card or PR in flight, no unread mail and no candidate; an
 * event wake that finds nothing ends the fire. The seat took that read by hand as several separate reads. This file is
 * the read (ruling record 7460122054, items 9 and 10, "adopt modified": one small read-only script, no new rule text;
 * the at-tier analysis behind it is comment 7453294551). It is a READING, ⛔ never a ledger
 * (`references/project-forms.md`): it keeps no cursor and writes no state, so the "read up to" mark below is
 * re-derived from the board on every run.
 *
 * ## The three legs — and the mark the first one is read against
 *
 *   the mark   what the seat has already read, as the board shows it: `--since` when the caller knows it (its own
 *              previous fire), else the later of (a) the seat post's newest stand-down brief or seat-signed comment
 *              (`round-open.mjs` `postReadings`, the round-open marker included) and (b) the post's `updated_at` when
 *              it is newer than every comment on it — then no comment moved it, so a body, title or label write did:
 *              the seat refreshes its post body at each round boundary, and `references/seat-lifecycle.md` reads the
 *              post as its body plus the comments after its last edit. When a comment is the newest event the body's
 *              edit time is not on REST and (a) alone stands: an older mark only over-reports, never hides a knock.
 *   1. mailbox the seat's open `pm:mailbox` pulls, found by its seat (`mailbox-open.mjs` `openMailboxesOf`), and every
 *              comment on them created after the mark, read as `record-recognisers.mjs` `mailboxEvents` reads them:
 *              the author fence first (a comment outside it is counted, its body never read), then the doorbell
 *              (a key off the table still counts — it is a message to read, only not a table key), then the
 *              signature listing (against the open `pm:seat` posts and mailboxes, read only when a knock is waiting).
 *   2. held    open issues labelled `pm:dispatched` and assigned to the seat's account — the ruling's own definition.
 *   3. PRs     open pulls, mailboxes excluded, assigned to the seat's account (the relay's `pr_create` sets the claim's
 *              `Account:`) or naming a held card on a closing or `Part of` line.
 *   3a. idle   each PR of leg 3 whose CI finished long ago with nobody acting since: every check run on its head
 *              completed (`filter=latest` keeps one run per name inside one check suite only, so the reds are read
 *              off each name's NEWEST run: a later suite's green clears an earlier red; a skip is no verdict, so a
 *              name whose newest run is skipped is judged by its newest run that is not, and prints as
 *              `NAME (red, then skipped)` when that one is red), the newest completion more than
 *              `IDLE_AFTER_CI_MINUTES` ago, and no L1 record (`## 席位核对`), no L2 record (`## Contract review`) and no
 *              comment signed by this seat on the PR since then, by an author inside the record fence
 *              (`MAILBOX_KNOCK_AUTHORS`). A push since then is read as the head itself: the runs are read on the head
 *              the PR carries NOW, and a head with no run yet (a push CI has not reached) is not listed. Each listed PR
 *              names its head, its red check names, how long it has idled, and the owning zone from the `Area:` line of
 *              the newest claim on the card it names (`zone-scope.mjs` `claimZoneReading`). When it lists a PR the seat
 *              wakes that zone the same round (`references/area-lease.md` 〈区内规则〉). A read that fails is a named
 *              gap and that PR's reading is not taken, ⛔ never read as "not idle".
 *
 * The verdict: anything on any leg ⇒ WORK. Nothing, and every leg read ⇒ IDLE: end this fire, and keep the patrol —
 * back-off lengthens the interval and ⛔ never stops it (`references/seat-lifecycle.md`: no stop after N quiet runs).
 * Nothing, but a leg unread ⇒ INCOMPLETE, ⛔ never idle.
 *
 * ## What it does NOT read — named in the footer of every run (`UNREAD_LEGS`)
 *
 * Candidates on the intake (`card-pick.mjs` reads them), decision-box answers, owed L1/L2 reviews beyond the PR list,
 * cards and pulls in another repository, a claim whose card carries no assignee, and the claim threads a card-thread
 * delegate's session is listed by (such a knock reads `unlisted` here).
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0   IDLE — every leg read, nothing waiting
 *   1   `--self-test` failed
 *   2   usage
 *   3   PREREQUISITE NOT MET — the seat post could not be read or names no seat or account; nothing was judged
 *   4   INCOMPLETE — a leg could not be read (each gap named) and nothing else was found; ⛔ never idle
 *   10  WORK — something waits on the seat (printed over any gap)
 *
 * Every reader is borrowed, never re-spelled: the seat and its post from `round-open.mjs`, the mailbox owner from
 * `mailbox-open.mjs`, the doorbell, fence and roster from `record-recognisers.mjs`, the labels and signature line from
 * `check-half-states.mjs`, the paging from `gh-pages.mjs`. The self-test carries the floor and the handshake AGENTS.md
 * § "Writing a `--self-test`" requires (copied, never imported).
 */

import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';
import {
  CLAIM_COMMENT_MARKER,
  CONTRACT_REVIEW_HEADING_MARKER,
  DEFAULT_SWEEP_REPO,
  SEAT_RECORD_MARKER,
  labelNames,
  latestMarkedComment,
  markerMatches,
  readSignatureLine,
  signedSeatId,
  withSeatNumbers,
  yieldedClaimIndexes,
} from './check-half-states.mjs';
import { MAX_PAGES, PER_PAGE, ghApi, pagePath, readAllPages } from './gh-pages.mjs';
import { mailboxOwner, openMailboxesOf, seatKey } from './mailbox-open.mjs';
import { MAILBOX_KNOCK_AUTHORS, mailboxEvents, seatSessionRoster } from './record-recognisers.mjs';
import { postReadings, seatOfPostTitle } from './round-open.mjs';
import { claimZoneReading } from './zone-scope.mjs';

export const EXIT_IDLE = 0;
export const EXIT_SELF_TEST_FAILED = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_INCOMPLETE = 4;
export const EXIT_WORK = 10;

export const HELD_LABEL = 'pm:dispatched';

/** The legs this file cannot read, printed under every run. */
export const UNREAD_LEGS = Object.freeze([
  'candidates on the intake — `card-pick.mjs` reads them; an IDLE here says nothing about the queue',
  'decision-box answers, and owed L1/L2 reviews beyond the PR list above',
  'cards and pulls in another repository, and a held card whose assignee was never set (the claim thread is not read)',
  "a card thread's knock: the claim threads that list its session are not read, so it reads `unlisted` here",
  "for the idle-after-CI row, a PR's GitHub reviews and its card's thread: only the PR's comments reset it, so a record left on the card alone still lists the PR (an over-report, never a silence)",
]);

/** Leg 3a's threshold: CI on an awaited PR's head finished more than this many minutes ago with nobody acting since. */
export const IDLE_AFTER_CI_MINUTES = 60;

/** The completed conclusions that are not red; every other conclusion is named as a red. */
const NOT_RED = new Set(['success', 'neutral', 'skipped']);

/** A pull body line that ties it to a card: a closing keyword or `Part of`, then `#N`. */
const CARD_REF = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?|part of)[ \t:]+#([1-9][0-9]*)\b/giu;

/** The cards a pull body names on a closing or `Part of` line. Pure. */
export function cardRefs(body) {
  return [...new Set([...String(body ?? '').matchAll(CARD_REF)].map((m) => Number(m[1])))];
}

const stamp = (iso) => {
  const ms = Date.parse(iso ?? '');
  return Number.isFinite(ms) ? ms : null;
};
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString().replace(/\.000Z$/u, 'Z'));

/**
 * The mark the mailbox is read against — `{ at, source }`, `at` null when nothing marks a read. Pure.
 * `since` (ms) wins; else the later of the newest brief or seat-signed comment and a post refresh no comment explains.
 */
export function readMark({ post, rows, seatName, since = null }) {
  if (since !== null) return { at: since, source: '--since' };
  const list = Array.isArray(rows) ? rows : [];
  const { brief, marker } = postReadings(list, seatName);
  const signed = [brief, marker].filter(Boolean).map((r) => ({ at: stamp(r.created_at), id: r.id })).filter((r) => r.at !== null).sort((a, b) => b.at - a.at)[0] ?? null;
  const newestComment = list.reduce((m, r) => Math.max(m, stamp(r?.created_at) ?? -Infinity), -Infinity);
  const updated = stamp(post?.updated_at);
  const refresh = updated !== null && updated > newestComment ? updated : null;
  if (refresh !== null && (signed === null || refresh >= signed.at)) return { at: refresh, source: "the seat post's last refresh (its updated_at, newer than every comment on it)" };
  if (signed !== null) return { at: signed.at, source: `the seat post's newest brief or seat-signed comment (${signed.id})` };
  return { at: null, source: 'nothing on the seat post marks a read — every mailbox comment counts' };
}

/** The pulls waiting on the seat: not a mailbox, and assigned to `account` or naming a held card. Pure. */
export function awaitingPulls(pulls, account, heldNumbers) {
  const who = String(account).toLowerCase();
  const held = new Set(heldNumbers);
  return (Array.isArray(pulls) ? pulls : [])
    .filter((pr) => pr?.state === 'open' && mailboxOwner(pr) === null)
    .map((pr) => ({ pr, cards: cardRefs(pr.body).filter((n) => held.has(n)), assigned: (pr.assignees ?? []).some((a) => String(a?.login ?? '').toLowerCase() === who) }))
    .filter((x) => x.assigned || x.cards.length > 0)
    .map(({ pr, cards, assigned }) => ({ number: pr.number, title: String(pr.title ?? ''), draft: pr.draft === true, head: String(pr.head?.sha ?? '').slice(0, 9), assigned, cards }));
}

/**
 * Every check run on `sha`, latest per name, through `get`. The listing is an object (`{ total_count, check_runs }`),
 * not a list page, so `readAllPages` cannot read it; the paging is `gh-pages.mjs`'s own `pagePath`. Same answer
 * shape as `ghApi`; a page with no `check_runs` list is an error, ⛔ never an empty head.
 */
export function readCheckRuns(repo, sha, get = ghApi) {
  const runs = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const p = pagePath(`/repos/${repo}/commits/${sha}/check-runs?filter=latest`, page);
    const r = get(p);
    if (!r.ok) return r;
    const list = r.value?.check_runs;
    if (!Array.isArray(list)) return { ok: false, error: `GET ${p} answered no \`check_runs\` list` };
    runs.push(...list);
    if (list.length < PER_PAGE || runs.length >= Number(r.value.total_count ?? 0)) return { ok: true, value: runs };
  }
  return { ok: false, error: `GET check-runs of ${sha} still returned full pages after ${MAX_PAGES}; refusing a partial read` };
}

/**
 * What a head's check runs say: `none` (no run yet), `running` (one is not completed), or `done` with the newest
 * completion (`at`, ms; null when no run carries a readable `completed_at`) and the red check names, sorted. Pure.
 */
export function ciReading(runs) {
  const list = Array.isArray(runs) ? runs : [];
  if (list.length === 0) return { state: 'none', at: null, reds: [] };
  if (list.some((run) => run?.status !== 'completed')) return { state: 'running', at: null, reds: [] };
  const ats = list.map((run) => stamp(run.completed_at)).filter((a) => a !== null);
  // `filter=latest` is per check suite: a second workflow run on the same head (a label write starts one) lists the
  // name again, so the reds come from each name's newest run (by `completed_at`, then id), never from any run.
  // Each name's newest run, and its newest run that is not a skip, by `completed_at` and then id.
  const later = (a, b) => {
    const ka = stamp(a.completed_at) ?? -Infinity;
    const kb = stamp(b.completed_at) ?? -Infinity;
    return ka > kb || (ka === kb && Number(a.id ?? -Infinity) > Number(b.id ?? -Infinity));
  };
  const newest = new Map();
  const newestVerdict = new Map();
  for (const run of list) {
    const name = String(run.name ?? '');
    if (!newest.has(name) || later(run, newest.get(name))) newest.set(name, run);
    if (String(run.conclusion ?? '') !== 'skipped' && (!newestVerdict.has(name) || later(run, newestVerdict.get(name)))) newestVerdict.set(name, run);
  }
  // A skip is no verdict: a name whose newest run is skipped (a label event skips the opt-in and automation jobs) is
  // judged by its newest run that is not a skip, and when that one is red it stays named, marked, so neither a stale
  // red nor a hidden one goes silent.
  const isRed = (run) => !NOT_RED.has(String(run?.conclusion ?? ''));
  const reds = [...newest.entries()]
    .flatMap(([name, run]) => (isRed(run) ? [name] : String(run.conclusion ?? '') === 'skipped' && newestVerdict.has(name) && isRed(newestVerdict.get(name)) ? [`${name} (red, then skipped)`] : []))
    .sort();
  return { state: 'done', at: ats.length > 0 ? Math.max(...ats) : null, reds };
}

/**
 * The first PR comment after `at` that shows someone acting on it — an L1 record, an L2 record, or a comment signed by
 * `seatName` — by an author inside the record fence, as `{ id, kind }`; null when none. Pure.
 */
export function actedSince(rows, seatName, at) {
  const fence = new Set(MAILBOX_KNOCK_AUTHORS.map((a) => a.toLowerCase()));
  for (const row of Array.isArray(rows) ? rows : []) {
    const t = stamp(row?.created_at);
    if (t === null || t <= at || !fence.has(String(row?.user?.login ?? '').toLowerCase())) continue;
    const body = String(row?.body ?? '');
    if (markerMatches(SEAT_RECORD_MARKER, body)) return { id: row.id ?? null, kind: 'L1 record' };
    if (markerMatches(CONTRACT_REVIEW_HEADING_MARKER, body)) return { id: row.id ?? null, kind: 'L2 record' };
    const sig = readSignatureLine(body);
    if (sig && signedSeatId(sig).toLowerCase() === seatName) return { id: row.id ?? null, kind: 'seat comment' };
  }
  return null;
}

/** The zone of a card's newest claim (a yielded claim skipped), from its `Area:` line: `{ zone, claim }`; claim rows by an author inside the record fence only. Pure. */
export function claimZone(rows) {
  // Claim rows are read through the record readers' author fence (`MAILBOX_KNOCK_AUTHORS`), as `actedSince` reads the
  // PR thread: a card comment from outside it is neither a claim nor a yield here.
  const fence = new Set(MAILBOX_KNOCK_AUTHORS.map((a) => a.toLowerCase()));
  const list = (Array.isArray(rows) ? rows : []).filter((row) => fence.has(String(row?.user?.login ?? '').toLowerCase()));
  const yielded = yieldedClaimIndexes(list);
  const claims = list.filter((_, i) => !yielded.has(i));
  const newest = latestMarkedComment(claims, CLAIM_COMMENT_MARKER);
  if (newest === null) return { zone: null, claim: null };
  const row = claims[newest.index];
  return { zone: claimZoneReading(row?.body)?.zone ?? null, claim: row?.id ?? null };
}

const span = (ms) => `${Math.floor(ms / 3_600_000)}h ${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0')}m`;

/**
 * Leg 3a for one awaited PR: `{ listed }` (an idle row, or null when it is not idle) or `{ gap }` when a read
 * failed. `held` is the PR's held cards from leg 3; the zone's card is the first of them, else the first card the
 * body names.
 */
export function readIdlePull({ repo, pull, held = [], seatName, now, get = ghApi }) {
  const sha = String(pull?.head?.sha ?? '');
  const checks = readCheckRuns(repo, sha, get);
  if (!checks.ok) return { gap: `PR #${pull.number}'s check runs on head ${sha.slice(0, 9)} (${checks.error}) — its idle reading was not taken` };
  const ci = ciReading(checks.value);
  if (ci.state !== 'done') return { listed: null };
  if (ci.at === null) return { gap: `PR #${pull.number}'s check runs carry no readable \`completed_at\` — its idle reading was not taken` };
  if (now - ci.at <= IDLE_AFTER_CI_MINUTES * 60_000) return { listed: null };
  const thread = readAllPages(`/repos/${repo}/issues/${pull.number}/comments?since=${iso(ci.at)}`, { get });
  if (!thread.ok) return { gap: `PR #${pull.number}'s comments since ${iso(ci.at)} (${thread.error}) — its idle reading was not taken` };
  if (actedSince(thread.value, seatName, ci.at) !== null) return { listed: null };
  const card = held[0] ?? cardRefs(pull.body)[0] ?? null;
  const row = { number: pull.number, head: sha.slice(0, 9), reds: ci.reds, idle: span(now - ci.at), ciDone: iso(ci.at), card, zone: null, zoneRead: 'none — the PR names no card' };
  if (card === null) return { listed: row };
  const claims = readAllPages(`/repos/${repo}/issues/${card}/comments`, { get });
  if (!claims.ok) return { listed: { ...row, zoneRead: `NOT READ — card #${card}'s thread (${claims.error})` }, gap: `card #${card}'s thread (${claims.error}) — PR #${pull.number}'s zone was not read` };
  const z = claimZone(claims.value);
  if (z.claim === null) return { listed: { ...row, zoneRead: `none — card #${card} carries no claim` } };
  return { listed: { ...row, zone: z.zone, zoneRead: z.zone === null ? `none — the claim on #${card} (${z.claim}) carries no \`Area:\` line` : `the claim on #${card} (${z.claim})` } };
}

/** The probe: every leg read through `get`, which is the only I/O. Returns `{ prerequisite }` or the readings. */
export function readProbe({ repo, post, since = null, now = Date.now(), get = ghApi }) {
  let reads = 0;
  const counted = (path) => {
    reads++;
    return get(path);
  };
  const gaps = [];
  const p = counted(`/repos/${repo}/issues/${post}`);
  if (!p.ok) return { prerequisite: `the seat post #${post} could not be read (${p.error})` };
  const postRow = p.value;
  if (postRow?.pull_request || !labelNames(postRow).includes('pm:seat')) return { prerequisite: `#${post} carries no \`pm:seat\` label — it is no seat post` };
  const seatName = seatOfPostTitle(postRow.title);
  const key = seatName ? seatKey(seatName) : null;
  if (!key) return { prerequisite: `the title of #${post} names no seat` };
  const assignees = (postRow.assignees ?? []).map((a) => a?.login).filter(Boolean);
  const account = key.account ?? (assignees.length === 1 ? assignees[0] : null);
  if (!account) return { prerequisite: `the seat ${seatName} names no account and #${post} has ${assignees.length} assignees; the held-card leg cannot be read` };

  const thread = readAllPages(`/repos/${repo}/issues/${post}/comments`, { get: counted });
  if (!thread.ok) gaps.push(`the seat post's thread (${thread.error}) — the mark falls back to --since or none`);
  const mark = readMark({ post: postRow, rows: thread.ok ? thread.value : [], seatName, since });

  const pulls = readAllPages(`/repos/${repo}/pulls?state=open`, { get: counted });
  const mailbox = { numbers: [], read: 0, unread: [], ignored: 0, halfStates: 0 };
  let prs = null;
  if (!pulls.ok) gaps.push(`the open pulls (${pulls.error}) — neither the mailbox nor the PR leg was read`);
  else {
    const boxes = openMailboxesOf(pulls.value, key);
    mailbox.numbers = boxes.map((b) => b.number);
    if (boxes.length === 0) gaps.push(`no open \`pm:mailbox\` pull belongs to ${key.key} — the mailbox leg was not read`);
    const rows = [];
    for (const box of boxes) {
      const q = mark.at === null ? '' : `?since=${iso(mark.at)}`;
      const r = readAllPages(`/repos/${repo}/issues/${box.number}/comments${q}`, { get: counted });
      if (!r.ok) gaps.push(`mailbox #${box.number}'s comments (${r.error})`);
      else rows.push(...r.value.map((row) => ({ ...row, mailbox: box.number })));
    }
    const fresh = rows.filter((row) => mark.at === null || (stamp(row.created_at) ?? Infinity) > mark.at);
    mailbox.read = rows.length;
    let roster;
    if (fresh.length > 0) {
      const posts = readAllPages(`/repos/${repo}/issues?state=open&labels=pm:seat`, { get: counted });
      roster = seatSessionRoster({ posts: posts.ok ? posts.value : null, mailboxes: pulls.value });
    }
    const ev = mailboxEvents(fresh, roster);
    const byComment = new Map(fresh.map((row) => [row.id, row.mailbox]));
    mailbox.unread = ev.events.map((e) => ({ mailbox: byComment.get(e.comment) ?? null, comment: e.comment, at: e.at, state: e.state, line: e.state === 'read' ? `${e.kind}: ${e.key}` : (e.line ?? e.reason ?? ''), signature: e.signature?.state ?? null }));
    mailbox.ignored = ev.ignored.length;
    mailbox.halfStates = ev.halfStates.length;
  }

  const heldRead = readAllPages(`/repos/${repo}/issues?state=open&labels=${HELD_LABEL}&assignee=${encodeURIComponent(account)}`, { get: counted });
  let held = null;
  if (!heldRead.ok) gaps.push(`the held cards (${heldRead.error})`);
  else held = heldRead.value.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: String(i.title ?? ''), priority: labelNames(i).find((l) => /^priority:p[0-3]$/u.test(l))?.slice(9) ?? null }));
  if (pulls.ok) prs = awaitingPulls(pulls.value, account, (held ?? []).map((h) => h.number));
  if (pulls.ok && held === null) gaps.push('the PR leg matched assignees only: the held cards were not read');
  let idle = null;
  if (prs !== null) {
    idle = [];
    const rowOf = new Map(pulls.value.map((pr) => [pr.number, pr]));
    for (const p of prs) {
      const r = readIdlePull({ repo, pull: rowOf.get(p.number), held: p.cards, seatName, now, get: counted });
      if (r.gap) gaps.push(r.gap);
      if (r.listed) idle.push(r.listed);
    }
  }
  return { seat: key.key, account, post: postRow.number, signer: readSignatureLine(String(postRow.body ?? ''))?.session ?? null, mark, mailbox, held, prs, idle, gaps, reads };
}

/** The verdict over the readings. Pure. */
export function verdict(r) {
  const unread = r.mailbox.unread.length;
  const held = r.held?.length ?? 0;
  const prs = r.prs?.length ?? 0;
  const counts = { unread, held, prs, idle: r.idle?.length ?? 0 };
  if (unread + held + prs > 0) return { exit: EXIT_WORK, word: 'work', counts };
  if (r.gaps.length > 0) return { exit: EXIT_INCOMPLETE, word: 'incomplete', counts };
  return { exit: EXIT_IDLE, word: 'idle', counts };
}

const cut = (s, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function verdictLine(v) {
  const { unread, held, prs, idle = 0 } = v.counts;
  const tally = `${unread} unread knock(s), ${held} held card(s), ${prs} PR(s) awaiting the seat${idle > 0 ? ` (${idle} idle after CI: wake its zone this round)` : ''}`;
  if (v.exit === EXIT_WORK) return `VERDICT: work — ${tally}`;
  if (v.exit === EXIT_INCOMPLETE) return `VERDICT: incomplete — ${tally}, but a leg was not read; ⛔ not idle: read the gap by hand`;
  return 'VERDICT: idle — nothing waits on the seat: end this fire; the patrol stays armed (back off the interval, never stop it)';
}

export function renderText(r, v, repo) {
  const L = [`seat-probe: ${v.word.toUpperCase()} — ${r.seat} · seat post #${r.post} · ${repo} · ${r.reads} REST GET(s), nothing written`];
  L.push(`  mark: ${r.mark.at === null ? 'none' : iso(r.mark.at)} — ${r.mark.source}`);
  L.push(`  1. mailbox ${r.mailbox.numbers.length > 0 ? r.mailbox.numbers.map((n) => `#${n}`).join(', ') : '(none open)'}: ${r.mailbox.unread.length} unread after the mark (${r.mailbox.read} comment row(s) read${r.mailbox.ignored > 0 ? `; ${r.mailbox.ignored} by an author outside the knock fence, counted, never read` : ''})`);
  for (const k of r.mailbox.unread) L.push(`     · comment ${k.comment} · ${k.at} · ${k.state === 'read' ? '' : `${k.state}: `}${cut(String(k.line))} · signature ${k.signature ?? 'unread'}`);
  L.push(`  2. held cards (open, \`${HELD_LABEL}\`, assigned ${r.account}): ${r.held === null ? 'NOT READ' : r.held.length}`);
  for (const h of r.held ?? []) L.push(`     · #${h.number} · ${h.priority ?? 'p?'} · ${cut(h.title, 80)}`);
  L.push(`  3. PRs awaiting the seat (assigned ${r.account}, or naming a held card): ${r.prs === null ? 'NOT READ' : r.prs.length}`);
  for (const p of r.prs ?? []) L.push(`     · #${p.number} · ${p.draft ? 'draft' : 'ready'} · head ${p.head}${p.cards.length > 0 ? ` · cards ${p.cards.map((n) => `#${n}`).join(' ')}` : ''} · ${cut(p.title, 70)}`);
  L.push(`  3a. idle after CI (every check run on the head done > ${IDLE_AFTER_CI_MINUTES} min ago; no push, L1/L2 record or seat comment since): ${r.idle === null ? 'NOT READ' : r.idle.length}`);
  for (const p of r.idle ?? []) L.push(`     · #${p.number} · head ${p.head} · reds ${p.reds.length > 0 ? p.reds.join(', ') : 'none'} · idle ${p.idle} (CI done ${p.ciDone}) · zone ${p.zone ?? '?'} (${p.zoneRead}) — wake that zone this round, naming the PR, the head and the reds`);
  for (const g of r.gaps) L.push(`  gap: ${g}`);
  L.push('  Not read here (the seat reads these itself when it opens a round):');
  for (const leg of UNREAD_LEGS) L.push(`  · ${leg}`);
  L.push(verdictLine(v));
  return L.join('\n');
}

export function renderJson(r, v, repo) {
  return { verdict: v.word, seat: r.seat, account: r.account, repo, post: r.post, reads: r.reads, mark: { at: iso(r.mark.at), source: r.mark.source }, mailbox: r.mailbox, held: r.held, prs: r.prs, idle_prs: r.idle, gaps: r.gaps, unread_legs: UNREAD_LEGS, line: verdictLine(v) };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = [
  "seat-probe — a seat patrol's cheap first read: mailbox, held cards, PRs, one verdict (read-only).",
  '',
  '  node scripts/pm/seat-probe.mjs --post N [--repo OWNER/NAME] [--since ISO] [--json]',
  '  node scripts/pm/seat-probe.mjs --self-test',
  '',
  "  --post   the seat post (`pm:seat`) whose title names the seat; its account is the seat's `@ACCOUNT`, else the post's one assignee.",
  "  --since  what the seat has already read (its previous fire); default: the seat post's last refresh or seat-signed comment.",
  `  Exits: ${EXIT_IDLE} IDLE · ${EXIT_USAGE} usage · ${EXIT_PREREQUISITE} prerequisite (no seat read) · ${EXIT_INCOMPLETE} INCOMPLETE (a gap, named) · ${EXIT_WORK} WORK.`,
].join('\n');

export function parseArgs(argv) {
  const opts = { repo: DEFAULT_SWEEP_REPO, post: null, since: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = /^(--[a-z-]+)=(.*)$/u.exec(a);
    const flag = eq ? eq[1] : a;
    const take = () => (eq ? eq[2] : argv[++i]);
    if (flag === '--json' && !eq) opts.json = true;
    else if ((flag === '--help' || flag === '-h') && !eq) opts.help = true;
    else if (flag === '--repo') {
      opts.repo = String(take() ?? '');
      if (!/^[\w.-]+\/[\w.-]+$/u.test(opts.repo)) return { error: `--repo must be OWNER/NAME, got \`${opts.repo}\`` };
    } else if (flag === '--post') {
      const v = String(take() ?? '').replace(/^#/u, '');
      if (!/^[1-9][0-9]*$/u.test(v)) return { error: `--post must be the seat post's number, got \`${v}\`` };
      opts.post = Number(v);
    } else if (flag === '--since') {
      const v = take();
      opts.since = stamp(String(v ?? ''));
      if (opts.since === null) return { error: `--since must be an ISO time, got \`${v}\`` };
    } else return { error: `\`${a}\` is not an argument this tool takes` };
  }
  if (!opts.help && opts.post === null) return { error: '--post is required: the seat post names the seat, its account and (by seat) its mailbox' };
  return { opts };
}

export function main(argv, deps = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`seat-probe: ${parsed.error}`);
    console.error(USAGE);
    return EXIT_USAGE;
  }
  const o = parsed.opts;
  if (o.help) {
    console.log(USAGE);
    return EXIT_IDLE;
  }
  const r = readProbe({ repo: o.repo, post: o.post, since: o.since, now: deps.now ?? Date.now(), get: deps.get ?? ghApi });
  if (r.prerequisite) {
    console.error(`seat-probe: PREREQUISITE NOT MET — ${r.prerequisite}. ⛔ No verdict: nothing was judged.`);
    return EXIT_PREREQUISITE;
  }
  const v = verdict(r);
  console.log(o.json ? JSON.stringify(renderJson(r, v, o.repo), null, 2) : renderText(r, v, o.repo));
  return v.exit;
}

// ---------------------------------------------------------------------------
// Self-test — floor (battery names pinned) + handshake, copied from the landed shape
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the mark: --since, else the later of a seat-signed comment and a refresh no comment explains': 5,
  'leg 1: the mailbox found by its seat, read after the mark, behind the author fence': 6,
  'leg 2: held cards are open pm:dispatched issues assigned to the account': 3,
  'leg 3: PRs assigned to the account or naming a held card, mailboxes excluded': 4,
  'leg 3a: an awaited PR idle after CI — every run done over an hour ago, nobody acting since — is listed with its head, reds, idle time and zone': 13,
  'the verdict: any leg ⇒ work; nothing and every leg read ⇒ idle; a gap is never idle': 5,
  'the CLI: usage, exits, the verdict line, and GET paths only': 7,
});
const SELF_TEST_BATTERY_FLOOR = 7;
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

/** The offline board: an injected `get` over fixture rows, paged as `gh-pages.mjs` pages; every path recorded. */
export function fixtureGet(fx, repo, seen = []) {
  const page = (rows, query) => {
    const n = Number(query.get('page') ?? 1);
    return rows.slice((n - 1) * 100, n * 100);
  };
  return (path) => {
    seen.push(path);
    const [bare, query = ''] = path.split('?');
    const q = new URLSearchParams(query);
    if (fx.down?.some((d) => path.includes(d))) return { ok: false, error: 'HTTP 502' };
    if (bare === `/repos/${repo}/pulls`) return { ok: true, value: page(fx.pulls ?? [], q) };
    const runs = /^\/repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]+)\/check-runs$/u.exec(bare);
    if (runs) {
      const rows = q.get('filter') === 'latest' ? (fx.checks?.[runs[1]] ?? []) : [];
      return { ok: true, value: { total_count: rows.length, check_runs: page(rows, q) } };
    }
    if (bare === `/repos/${repo}/issues`) {
      const labels = q.get('labels');
      const who = q.get('assignee');
      const rows = (fx.issues ?? []).filter((i) => i.state === 'open' && (!labels || labelNames(i).includes(labels)) && (!who || (i.assignees ?? []).some((a) => a.login === who)));
      return { ok: true, value: page(rows, q) };
    }
    let m = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/u.exec(bare);
    if (m) {
      const since = q.get('since') ? Date.parse(q.get('since')) : -Infinity;
      return { ok: true, value: page((fx.comments?.[m[1]] ?? []).filter((c) => Date.parse(c.updated_at ?? c.created_at) >= since), q) };
    }
    m = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/u.exec(bare);
    if (m) {
      const row = (fx.issues ?? []).find((i) => i.number === Number(m[1]));
      return row ? { ok: true, value: row } : { ok: false, error: 'HTTP 404 Not Found' };
    }
    return { ok: false, error: `HTTP 404 Not Found (${bare})` };
  };
}

/**
 * The self-test runs under an EMPTY retired-number table, never the checked-in one: a row added to
 * `seat-numbers.mjs` for a real seat must not move a fixture's reading.
 */
export function selfTest() {
  return withSeatNumbers([], selfTestBody);
}

function selfTestBody() {
  const cases = [];
  const t = (name, actual, expected = true) => {
    const key = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(key, (batteryCases.get(key) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const REPO = 'objectstack-ai/objectstack';
  const SEAT = 'repo:objectstack@os-mickey';
  const ME = 'session_01ASNY8UcT2uJmgTyCPnMiMZ';
  const OTHER = 'session_01L9qibyUSf2nKJWW6qBemSU';
  const T0 = Date.parse('2026-12-06T12:00:00Z');
  const at = (min) => new Date(T0 + min * 60_000).toISOString();
  let id = 7000;
  const c = (body, min, login = 'objectstack-fleet[bot]') => ({ id: ++id, created_at: at(min), updated_at: at(min), body, user: { login } });
  const sig = (session, seat = SEAT, account = 'os-mickey') => `${seat} · ${account} · ${session}`;
  const POST = { number: 900, state: 'open', title: `[PM seat] ${SEAT} — 🟢 os-mickey · area:fleet`, labels: [{ name: 'pm:seat' }], assignees: [{ login: 'os-mickey' }], updated_at: at(30), body: `${sig(ME)}\n\nstub` };
  const BOX = { number: 901, state: 'open', title: 'pm:mailbox', labels: [{ name: 'pm:mailbox' }, { name: 'pinned' }], head: { ref: 'mailbox/os-mickey/repo-objectstack_os-mickey-0', sha: 'b0b0b0b0b0' }, assignees: [], body: `Mailbox-of: ${SEAT} · os-mickey\n\n_Generated by [Claude Code](https://claude.ai/code/${ME})_` };
  const knock = (min, line = 'Notify: landed · #12') => c(`${sig(OTHER, 'repo:cloud@os-other', 'os-other')}\n\nTo: ${SEAT}\n${line}`, min);
  const card = (number, extra = {}) => ({ number, state: 'open', title: `card ${number}`, labels: [{ name: HELD_LABEL }, { name: 'priority:p2' }], assignees: [{ login: 'os-mickey' }], ...extra });
  const pull = (number, extra = {}) => ({ number, state: 'open', title: `pull ${number}`, draft: true, head: { ref: `claude/issue-${number}-x`, sha: '1234567890ab' }, assignees: [], body: '', labels: [], ...extra });
  const board = (over = {}) => ({ issues: [POST, ...(over.cards ?? [])], pulls: [BOX, ...(over.pulls ?? [])], comments: { 900: over.post ?? [c(`${sig(ME)}\n\nSeated · round-open marker.`, 0)], 901: over.box ?? [], ...over.comments }, checks: over.checks, down: over.down });
  const probe = (fx, opts = {}) => readProbe({ repo: REPO, post: 900, since: opts.since ?? null, now: Date.parse(at(opts.now ?? 300)), get: fixtureGet(fx, REPO, opts.seen) });

  battery('the mark: --since, else the later of a seat-signed comment and a refresh no comment explains');
  {
    const rows = [c(`${sig(ME)}\n\nSeated · round-open marker.`, 0), c(`${sig(OTHER, 'repo:cloud@os-other', 'os-other')}\n\nA note`, 10)];
    t('⭐ --since wins over everything the post shows', readMark({ post: POST, rows, seatName: SEAT, since: T0 }), { at: T0, source: '--since' });
    t("⭐ a post updated after every comment was refreshed: the mark is its updated_at", readMark({ post: POST, rows, seatName: SEAT }).at, Date.parse(at(30)));
    t("a post whose newest event IS a comment: the mark is the seat's newest signed comment — ⛔ never another seat's comment", readMark({ post: { ...POST, updated_at: at(10) }, rows, seatName: SEAT }).at, T0);
    t('a stand-down brief marks a read too', readMark({ post: { ...POST, updated_at: at(-60) }, rows: [c(`${sig(ME)}\n\n## Clock-out brief · seat`, -60)], seatName: SEAT }).at, Date.parse(at(-60)));
    t('nothing marks a read ⇒ null, and every mailbox comment counts', readMark({ post: { ...POST, updated_at: at(5) }, rows: [c('unsigned', 5)], seatName: SEAT }).at, null);
  }

  battery('leg 1: the mailbox found by its seat, read after the mark, behind the author fence');
  {
    const r = probe(board({ box: [knock(10), knock(40, 'Notify: hint · free text off the table'), c('drive-by text', 45, 'someone-else')] }));
    t('⭐ a knock older than the mark is read, a newer one is unread — on the mailbox its seat names', [r.mailbox.numbers, r.mailbox.unread.map((k) => k.at)], [[901], [at(40)]]);
    t('⭐ a key off the table still counts as unread mail (it is a message), marked by its doorbell state', r.mailbox.unread.map((k) => k.state), ['refused']);
    t('⛔ a comment by an author outside the fence is counted, never read, and is no knock', [r.mailbox.ignored, JSON.stringify(r).includes('drive-by')], [1, false]);
    const other = { ...BOX, number: 902, head: { ref: 'mailbox/os-other/repo-objectstack_os-other-0' }, body: 'Mailbox-of: repo:objectstack@os-other · os-other' };
    const r2 = probe({ ...board(), pulls: [other] });
    t("⛔ another seat's mailbox is not this seat's: no mailbox ⇒ a named gap", [r2.mailbox.numbers, r2.gaps.some((g) => g.includes('no open `pm:mailbox`'))], [[], true]);
    const seen = [];
    probe(board({ box: [knock(40)] }), { seen });
    t('the mailbox read asks only for comments since the mark, and the roster listing is bought only when a knock waits', [seen.some((p) => p.includes('/issues/901/comments?since=2026-12-06T12:30:00Z')), seen.some((p) => p.includes('labels=pm:seat'))], [true, true]);
    const seen2 = [];
    probe(board({ box: [knock(10)] }), { seen: seen2 });
    t('…and with nothing waiting the roster is not read', seen2.some((p) => p.includes('labels=pm:seat')), false);
  }

  battery('leg 2: held cards are open pm:dispatched issues assigned to the account');
  {
    const r = probe(board({ cards: [card(11), card(12, { assignees: [{ login: 'os-other' }] }), card(13, { labels: [{ name: 'pm:queue' }] }), card(14, { state: 'closed' })] }));
    t("⭐ only an open `pm:dispatched` card assigned to the seat's account is held", r.held.map((h) => [h.number, h.priority]), [[11, 'p2']]);
    t("the account is the seat's `@ACCOUNT`, not the post's assignee", probe({ ...board({ cards: [card(15)] }), issues: [{ ...POST, assignees: [{ login: 'os-x' }, { login: 'os-y' }] }, card(15)] }).account, 'os-mickey');
    const numbered = { ...POST, title: '[PM seat] repo:objectstack · seat 8 — 🟢 os-mickey', assignees: [] };
    t('⛔ a numbered seat whose post has no single assignee names no account: PREREQUISITE, nothing judged', typeof probe({ ...board(), issues: [numbered] }).prerequisite, 'string');
  }

  battery('leg 3: PRs assigned to the account or naming a held card, mailboxes excluded');
  {
    const r = probe(board({ cards: [card(11)], pulls: [pull(21, { assignees: [{ login: 'os-mickey' }] }), pull(22, { body: 'Part of #11\n\nmore' }), pull(23, { body: 'Fixes #99' }), pull(24, { body: 'mentions #11 in passing' })] }));
    t('⭐ an assigned pull and a pull naming a held card on a `Part of` line both wait on the seat', r.prs.map((p) => [p.number, p.assigned, p.cards]), [[21, true, []], [22, false, [11]]]);
    t('⛔ the mailbox pull itself is never a PR awaiting the seat', r.prs.some((p) => p.number === 901), false);
    t('a closing keyword reads, a bare mention does not', [cardRefs('Fixes #5\ncloses: #6\nResolved #7\nPart of #8'), cardRefs('see #9; fixing #10 later')], [[5, 6, 7, 8], []]);
    t('a draft is marked draft, its head shortened', [r.prs[0].draft, r.prs[0].head], [true, '123456789']);
  }

  battery('leg 3a: an awaited PR idle after CI — every run done over an hour ago, nobody acting since — is listed with its head, reds, idle time and zone');
  {
    const HEAD = 'aaaa1111bbbb2222';
    const run = (name, conclusion, min, status = 'completed') => ({ name, status, conclusion: status === 'completed' ? conclusion : null, completed_at: status === 'completed' ? at(min) : null });
    const DONE = [run('Build Core', 'success', 100), run('Check Changeset', 'failure', 120), run('Live E2E UI', 'skipped', 90)];
    const CLAIM = c(`${sig(ME)}\n\nClaim: PM loop round 2\nBranch: \`claude/issue-11-x\`\nArea: ot-fleet\nGrade: priority:p2`, -100);
    const idleBoard = (over = {}) => board({ cards: [card(11)], pulls: [pull(31, { assignees: [{ login: 'os-mickey' }], body: 'Fixes #11', head: { ref: 'claude/issue-11-x', sha: over.head ?? HEAD } })], checks: { [HEAD]: DONE, ...over.checks }, comments: { 11: over.claims ?? [CLAIM], 31: over.pr ?? [] }, down: over.down });
    const listed = (r) => r.idle.map((p) => [p.number, p.head, p.reds, p.idle, p.zone]);
    const r = probe(idleBoard());
    t('⭐ every run on the head done 3 h ago and nobody acting since ⇒ listed: the PR, its head, its reds, the idle time, the zone from the claim\'s `Area:` line', [listed(r), r.gaps], [[[31, 'aaaa1111b', ['Check Changeset'], '3h 00m', 'ot-fleet']], []]);
    t('⛔ CI still running on the head (one run not completed) ⇒ not listed, and no gap', [probe(idleBoard({ checks: { [HEAD]: [...DONE, run('Test Core', null, 0, 'in_progress')] } })).idle, probe(idleBoard({ checks: { [HEAD]: [...DONE, run('Test Core', null, 0, 'queued')] } })).gaps], [[], []]);
    t('⛔ the newest completion under an hour old ⇒ not listed; exactly an hour is not over it, a minute more is', [probe(idleBoard(), { now: 150 }).idle.length, probe(idleBoard(), { now: 180 }).idle.length, probe(idleBoard(), { now: 181 }).idle.length], [0, 0, 1]);
    const seen = [];
    const pushed = probe(idleBoard({ head: 'cccc3333dddd4444' }), { seen });
    t('⛔ a push since: the runs are read on the head the PR carries NOW — a new head CI has not reached yet is not listed and is no gap, ⛔ the old head\'s finished runs are never read', [pushed.idle, pushed.gaps, seen.some((p) => p.includes('/commits/cccc3333dddd4444/check-runs')), seen.some((p) => p.includes(HEAD))], [[], [], true, false]);
    t('⛔ a push since whose CI finished minutes ago ⇒ not listed', probe(idleBoard({ head: 'cccc3333dddd4444', checks: { cccc3333dddd4444: [run('Build Core', 'success', 280)] } })).idle, []);
    const after = (body, min = 200, login) => probe(idleBoard({ pr: [c(body, min, login)] })).idle.length;
    t('⛔ an L1 record, an L2 record or a comment signed by this seat after the completion ⇒ not listed', [after(`${sig(OTHER, 'repo:cloud@os-other', 'os-other')}\n\n## 席位核对\n**ACCEPT** · head \`aaaa1111\``), after(`${sig(OTHER, 'l2-review@os-r', 'os-r')}\n\n## Contract review\n\n**VERDICT: PASS**`), after(`${sig(OTHER)}\n\nRework round dispatched.`)], [0, 0, 0]);
    const edited = { ...c(`${sig(OTHER)}\n\nRework round dispatched.`, 110), updated_at: at(200) };
    t('⭐ …but the same seat comment written BEFORE the completion (edited after it, so the `since` read returns it), another seat\'s plain comment, or a seat signature by an author outside the record fence still lists it', [probe(idleBoard({ pr: [edited] })).idle.length, after(`${sig(OTHER, 'repo:cloud@os-other', 'os-other')}\n\nA note`), after(`${sig(OTHER)}\n\n## 席位核对\n**ACCEPT**`, 200, 'someone-else')], [1, 1, 1]);
    t('⭐ reds are named: every completed conclusion but success, neutral and skipped, each name once, sorted', ciReading([run('b', 'failure', 1), run('a', 'cancelled', 1), run('c', 'timed_out', 1), run('d', 'success', 1), run('e', 'neutral', 1), run('f', 'skipped', 1), run('b', 'failure', 2)]).reds, ['a', 'b', 'c']);
    t('⛔ a name run twice on one head (a second check suite) is judged by its NEWEST run: red then green names no red, green then red names it, in either list order', [ciReading([run('x', 'failure', 1), run('x', 'success', 2)]).reds, ciReading([run('x', 'success', 2), run('x', 'failure', 1)]).reds, ciReading([run('x', 'success', 1), run('x', 'failure', 2)]).reds], [[], [], ['x']]);
    t('⛔ a skip is no verdict: a name red in an older run and skipped in the newer one stays named, marked red then skipped; a skip after a green names nothing, a green between the red and the skip clears it, a lone skip names nothing', [ciReading([run('Dogfood battery (opt-in)', 'failure', 1), run('Dogfood battery (opt-in)', 'skipped', 2)]).reds, ciReading([run('Auto Label', 'success', 1), run('Auto Label', 'skipped', 2)]).reds, ciReading([run('x', 'failure', 1), run('x', 'success', 2), run('x', 'skipped', 3)]).reds, ciReading([run('y', 'skipped', 1)]).reds], [['Dogfood battery (opt-in) (red, then skipped)'], [], [], []]);
    t('⛔ claim rows are read through the record readers\' author fence: a newer Claim: by an outside author, with another Area: or with none, does not move the zone', [probe(idleBoard({ claims: [CLAIM, c(`${sig(ME)}\n\nClaim: PM loop\nArea: ot-other`, -50, 'someone-else')] })).idle[0]?.zone, probe(idleBoard({ claims: [CLAIM, c(`${sig(ME)}\n\nClaim: no zone`, -50, 'someone-else')] })).idle[0]?.zone], ['ot-fleet', 'ot-fleet']);
    const downRuns = probe(idleBoard({ down: ['/check-runs'] }));
    const downCard = probe(idleBoard({ down: ['/issues/11/comments'] }));
    const downPulls = probe(idleBoard({ down: ['/pulls'] }));
    t('⛔ a read that fails is NOT READ, never "not idle": the runs ⇒ a gap naming the PR; the card thread ⇒ listed, its zone NOT READ and a gap; the pulls ⇒ the row itself NOT READ', [downRuns.idle, downRuns.gaps.some((g) => g.startsWith('PR #31') && g.includes('not taken')), listed(downCard)[0]?.[4], downCard.idle[0]?.zoneRead.startsWith('NOT READ'), downCard.gaps.some((g) => g.includes('#31')), downPulls.idle, renderText(downPulls, verdict(downPulls), REPO).includes('3a. idle after CI') && renderText(downPulls, verdict(downPulls), REPO).split('\n').some((l) => l.startsWith('  3a.') && l.endsWith('NOT READ'))], [[], true, null, true, true, null, true]);
    const text = renderText(r, verdict(r), REPO);
    const older = c(`${sig(ME)}\n\nClaim: an older round\nArea: ot-other`, -300);
    t('the row prints the PR, head, reds, idle time and zone, the verdict tally names it, --json carries it; the zone is the NEWEST claim\'s, and a claim with no `Area:` line names none', [text.includes('· #31 · head aaaa1111b · reds Check Changeset · idle 3h 00m (CI done 2026-12-06T14:00:00Z) · zone ot-fleet'), verdictLine(verdict(r)).includes('(1 idle after CI: wake its zone this round)'), renderJson(r, verdict(r), REPO).idle_prs.length, probe(idleBoard({ claims: [older, CLAIM] })).idle[0]?.zone, probe(idleBoard({ claims: [c(`${sig(ME)}\n\nClaim: no zone`, -100)] })).idle[0]?.zoneRead.startsWith('none')], [true, true, 1, 'ot-fleet', true]);
  }

  battery('the verdict: any leg ⇒ work; nothing and every leg read ⇒ idle; a gap is never idle');
  {
    const idle = probe(board({ box: [knock(10)] }));
    t('⭐ nothing after the mark, no held card, no PR, every leg read ⇒ IDLE', [verdict(idle).exit, idle.gaps], [EXIT_IDLE, []]);
    t('⭐ one unread knock alone ⇒ WORK', verdict(probe(board({ box: [knock(40)] }))).exit, EXIT_WORK);
    t('one held card alone ⇒ WORK', verdict(probe(board({ cards: [card(11)] }))).exit, EXIT_WORK);
    t('⛔ nothing found but the pulls unread ⇒ INCOMPLETE, never IDLE', verdict(probe(board({ down: ['/pulls'] }))).exit, EXIT_INCOMPLETE);
    t('work is printed over a gap', verdict(probe(board({ cards: [card(11)], down: ['/pulls'] }))).exit, EXIT_WORK);
  }

  battery('the CLI: usage, exits, the verdict line, and GET paths only');
  {
    const run = quiet(main);
    t('no --post is usage', run([]).code, EXIT_USAGE);
    t('an unknown flag is usage', run(['--post', '900', '--write']).code, EXIT_USAGE);
    t('a bad --since is usage', run(['--post', '900', '--since', 'yesterday']).code, EXIT_USAGE);
    t('an unreadable seat post is PREREQUISITE', run(['--post', '904'], { get: fixtureGet(board(), DEFAULT_SWEEP_REPO) }).code, EXIT_PREREQUISITE);
    const idle = run(['--post', '900'], { get: fixtureGet(board({ box: [knock(10)] }), DEFAULT_SWEEP_REPO) });
    t('⭐ IDLE exits 0 and its LAST line is the one verdict line, back-off never stop', [idle.code, idle.out.split('\n').at(-1)], [EXIT_IDLE, verdictLine({ exit: EXIT_IDLE, counts: { unread: 0, held: 0, prs: 0 } })]);
    const seen = [];
    const work = run(['--post=900', '--json'], { get: fixtureGet(board({ cards: [card(11)], box: [knock(40)] }), DEFAULT_SWEEP_REPO, seen) });
    t('⭐ WORK exits 10; --json carries the verdict, the legs and the unread-legs footer', [work.code, JSON.parse(work.out).verdict, JSON.parse(work.out).held.length, JSON.parse(work.out).unread_legs.length], [EXIT_WORK, 'work', 1, UNREAD_LEGS.length]);
    t('⛔ read-only: every request is a bare REST path handed to `get` (gh api GET) — no method, no body, nothing outside /repos/', seen.every((p) => p.startsWith(`/repos/${DEFAULT_SWEEP_REPO}/`) && !/\s/u.test(p)), true);
  }

  const failed = cases.filter((x) => !x.ok);
  for (const f of failed) console.error(`  ✗ ${f.name}: ${f.detail}`);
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
    console.error(`✗ seat-probe self-test: ${failed.length} of ${cases.length} case(s) failed, ${floor.length} floor breach(es).`);
    selfTestReachedVerdict = true;
    return EXIT_SELF_TEST_FAILED;
  }
  console.log(`✓ seat-probe self-test: ${cases.length} cases pass across ${declared.length} batteries — offline, no network.`);
  selfTestReachedVerdict = true;
  return EXIT_IDLE;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const code = selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ seat-probe self-test: selfTest() returned without reaching its verdict — not a pass.');
      process.exit(1);
    }
    process.exit(code);
  }
  process.exit(main(process.argv.slice(2)));
}
