#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * topic-board — build the two datasets of the topic-and-area board (#36740).
 *
 *   node scripts/pm/topic-board.mjs --repo=objectstack --out=DIR   # writes DIR/epics.json, DIR/areas.json
 *   node scripts/pm/topic-board.mjs --repo=cloud --out=DIR         # writes DIR/epics_cloud.json, DIR/areas_cloud.json
 *   node scripts/pm/topic-board.mjs --self-test                    # offline, no network, no token
 *
 * ## Why this lives in the repo
 *
 * The board — one page, two tabs (objectstack, cloud), every open topic as a
 * collapsible tree under its `area:*`, then each area's cards that sit in no
 * topic — was built by a script that existed only in one triage session's
 * scratchpad. A scratchpad dies with its session, so a new triage seat (maybe
 * on another account) could not rebuild the board. This file is that script,
 * ported from the reference `build.py` attached to the card; the page template
 * and the 3-hourly runbook sit next to it in `topic-board/`.
 *
 * ## Read-only, and polite
 *
 * GitHub READS only, through `gh-pages.mjs` (`gh api`, the read path every
 * `scripts/pm` reader shares). No write of any kind: the only files touched are
 * the two JSON files under `--out`, and only after every read succeeded, so a
 * failed read leaves the previous files as they were (exit 3), ⛔ never a
 * partial board written as if whole.
 *
 * The footprint is the reference's, or smaller — fleet accounts have been
 * suspended before:
 *   - ONE paginated list of open issues (`/issues?state=open`, pull requests
 *     dropped client-side);
 *   - ONE paginated sub-issues read per topic;
 *   - ONE sub-issues read per sub-issue that has sub-issues of its own. The
 *     reference read every sub-issue's sub-issues unconditionally; this reads
 *     only those whose `sub_issues_summary.total` is above zero (or absent),
 *     which gives the same members with fewer requests.
 *   - ONE comment-thread read (every page) per OPEN p1·p2 card the board
 *     counts — a topic member or an area-table card, p0 included, topic cards
 *     left out. Nothing else reads a thread: p3 and ungraded cards are judged
 *     on their body alone (see "Grade × state" below);
 *   - ONE row read per distinct `Blocked-by:` target, cross-repo included,
 *     named by a card the board counts that needs it: a card whose state label
 *     is `pm:queue` (any grade), or a listed p1·p2 card (any state).
 * No search loops. A run prints how many requests of each kind it made.
 *
 * ## Grade × state
 *
 * Every topic row and every area row carries, besides the columns the page has
 * always read, the cross-count of the cards it counts by GRADE and by STATE,
 * one column per cell, named `<grade>_<state>`:
 *
 *   grades (`GRADES`): `p1` (p0 counted with p1), `p2`, `p3`, `un` (no grade
 *     label — counted only so that the four grades add up to the row);
 *   states (`CELL_STATES`), one per card: the state label is the FIRST of
 *     `STATES` the card carries (the order below), then
 *       `decide`  needs-user-decision or pm:awaiting-maintainer;
 *       `doing`   pm:dispatched;
 *       `merge`   pm:awaiting-merge;
 *       `ready`   pm:queue, no assignee, and no open `Blocked-by:` target —
 *                 the DISPATCHABLE column, kept apart from `queued`;
 *       `waitq`   pm:queue with an open `Blocked-by:` target (shown as blocked);
 *       `queued`  pm:queue with an assignee and no open target, or only
 *                 pm:retriage / pm:triage;
 *       `blocked` pm:blocked;
 *       `hold`    pm:on-hold;
 *       `none`    none of those labels.
 *
 * A `Blocked-by:` target is read with `check-half-states.mjs`'s readers
 * (`blockerTargetsFor` over the body and, for a p1·p2 card, its comments;
 * `blockerResolutionFromRow` over the target's row): it is OPEN while the row
 * reads open, while a PR target is closed unmerged, and while the row could not
 * be read at all (held, ⛔ never read as closed — the run names each such
 * target). A topic row also carries `closed_<grade>` and `unlinked_<grade>`, so
 * its done count, its total and its unlinked count follow a grade too.
 *
 * The columns the page read before stay, with the meaning they had, and each is
 * a sum of cells (pinned by the self-test): `open` = every cell; `p1`/`p2`/`p3` =
 * that grade's cells; `doing`, `blocked`, `hold`, `decide`, `merge`, `none` =
 * that state's cells; `queue` = `ready` + `waitq` + `queued`; on a topic row
 * `closed` = the `closed_<grade>` sum and `unlinked` the `unlinked_<grade>` sum.
 *
 * ## The card list
 *
 * Every topic row and every area row carries `cards`: its open p1·p2 cards,
 * one object each — `number`, `title`, `grade`, `state` (a `CELL_STATES` key),
 * `seat` and `waits` — p1 first, then by `LIST_STATE_ORDER` (dispatchable
 * first), then by number. `seat` is empty for an unassigned card; otherwise it
 * is the `Seat:` value of the thread's newest `Claim:` (`latestClaimComment`,
 * `claimSeatNumber`, `directiveValues`), else the assignee login(s). `waits`
 * names 「待你裁」 for a `decide` card and every open `Blocked-by:` target.
 * p3 cards are never listed. A topic's list is the cards its numbers count, so
 * a parent's list includes its descendant topics' cards.
 *
 * Every reader is borrowed from `check-half-states.mjs`, ⛔ none re-spelled.
 *
 * ## What counts as a topic
 *
 * An OPEN card is a topic when any of these holds, unless it carries one of
 * `TOPIC_EXCLUDED` (`pm:seat`, `pm:mailbox`, `qa-run`, `eval-run`,
 * `status:parked`):
 *   - it is labelled `pm:epic`;
 *   - its title matches `TOPIC_TITLE` (`[Epic …]`, `[专题 …]`, `专题：`);
 *   - it is labelled `tracking` and has open sub-issues.
 *
 * A topic's MEMBERS are its sub-issues (any state), their sub-issues, and the
 * open cards whose body (first 2000 characters) names the topic as parent in
 * prose (`UNLINKED_PREFIX`: 承父单 / Part of epic / Under epic / Part of / 父单 /
 * epic, then `#N`) — those are the "unlinked" count.
 *
 * ## The tree
 *
 * A topic's parent is the topic that holds it as a DIRECT sub-issue; failing
 * that, a topic that holds it as a member. With several candidates the
 * smallest (fewest members, then lowest number) wins. A parent link that would
 * close a cycle is dropped. A parent's numbers roll up its descendant topics'
 * cards; topic cards themselves are never counted as members.
 *
 * ## The area table
 *
 * Open cards that are in NO topic, by `area:*` (a card with two areas counts in
 * each), skipping `AREA_EXCLUDED`. A card with no `area:*` lands in the row
 * `UNSET_AREA` 「（未定 area）」. Every area of the repo's list (`AREAS`) gets a
 * row, zero or not, in list order; an area outside the list follows, then
 * 「（未定 area）」. `topic` is 0 by construction (topic cards are left out; the
 * field is kept for the page's shape) and `topic_skipped` counts the cards left
 * out for being in a topic. An area row's numbers are therefore NOT a
 * `label:area:X` query: a card in a topic counts under the topic (grouped by the
 * topic's own area), whatever its own `area:*` says.
 *
 * The reference's `lanes` output is retired and not ported.
 *
 * ## Exit codes
 *
 *   0   done (or the self-test passed).
 *   1   the self-test failed.
 *   2   usage.
 *   3   a GitHub read failed (the listing, a sub-issues read or a thread);
 *       nothing was written. An unreadable `Blocked-by:` target is not one: it
 *       is held as open and named in the run's output.
 *
 * ## Self-test
 *
 * Offline, with the battery floor and the verdict handshake AGENTS.md
 * § "Writing a `--self-test`" requires (copied, never imported).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';
import {
  CLAIM_COMMENT_MARKER,
  blockerResolutionFromRow,
  blockerTargetsFor,
  claimSeatNumber,
  comparedSeatId,
  directiveValues,
  latestClaimComment,
  markerMatches,
  readSignatureLine,
  withSeatNumbers,
} from './check-half-states.mjs';
import { ghApi, readAllPages } from './gh-pages.mjs';

export const EXIT_OK = 0;
export const EXIT_SELF_TEST = 1;
export const EXIT_USAGE = 2;
export const EXIT_READ = 3;

export const OWNER = 'objectstack-ai';

/** The areas of each repo, in board order: NORTH-STAR.md 「Product areas」 and cloud `docs/strategy/core-functions.md`. */
export const AREAS = Object.freeze({
  objectstack: Object.freeze(['ai', 'build', 'data', 'workflow', 'ux', 'package', 'fleet', 'cloud']),
  cloud: Object.freeze(['control', 'environment', 'marketplace', 'ai', 'enterprise', 'security', 'ops', 'ux', 'fleet']),
});

/** The output file suffix of each repo: the page's dataset names are `epics`/`areas` and `epics_cloud`/`areas_cloud`. */
export const SUFFIX = Object.freeze({ objectstack: '', cloud: '_cloud' });

export const TOPIC_TITLE = /^(\[(Epic|专题)[^\]]*\]|专题[:：])/;
export const TOPIC_EXCLUDED = Object.freeze(['pm:seat', 'pm:mailbox', 'qa-run', 'eval-run', 'status:parked']);
export const AREA_EXCLUDED = Object.freeze([...TOPIC_EXCLUDED, 'tracking', 'pm:epic']);
export const UNSET_AREA = '（未定 area）';
const UNLINKED_PREFIX = '(承父单|Part of epic|Under epic|Part of|父单|epic)';
const BODY_SCAN_CHARS = 2000;

/** First match in THIS order wins (not label order), so a card has exactly one state. */
export const STATES = Object.freeze([
  ['needs-user-decision', '待裁决'],
  ['pm:awaiting-maintainer', '待裁决'],
  ['pm:dispatched', '在做'],
  ['pm:awaiting-merge', '待合并'],
  ['pm:queue', '队列'],
  ['pm:blocked', '阻塞'],
  ['pm:on-hold', '搁置'],
  ['pm:retriage', '队列'],
  ['pm:triage', '队列'],
]);
const NO_STATE = '无状态';
const PRIORITIES = Object.freeze(['priority:p0', 'priority:p1', 'priority:p2', 'priority:p3']);

/** The grade buckets of the cross-count: p0 counts with p1; `un` = no grade label. */
export const GRADES = Object.freeze(['p1', 'p2', 'p3', 'un']);
/** The grades whose cards are listed one by one. */
export const LISTED_GRADES = Object.freeze(['p1', 'p2']);
/** The state cells of the cross-count — exactly one per card (header "Grade × state"). */
export const CELL_STATES = Object.freeze(['ready', 'queued', 'waitq', 'doing', 'merge', 'blocked', 'hold', 'decide', 'none']);
/** The card list's order inside one grade: dispatchable first. */
export const LIST_STATE_ORDER = Object.freeze(['ready', 'doing', 'merge', 'queued', 'waitq', 'blocked', 'hold', 'decide', 'none']);
/** What `waits` says for a card that waits on the maintainer. */
export const WAITS_ON_MAINTAINER = '待你裁';
const QUEUE_LABEL = 'pm:queue';

const labelsOf = (i) => (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
const hasAny = (labels, set) => labels.some((l) => set.includes(l));
/** The state label that decides a card's state: the first of `STATES` it carries, or null. */
const stateLabelOf = (labels) => STATES.find(([k]) => labels.includes(k))?.[0] ?? null;
const stateOf = (labels) => STATES.find(([k]) => labels.includes(k))?.[1] ?? NO_STATE;
/** The grade bucket of a card's labels. */
export const gradeOf = (labels) => {
  const p = PRIORITIES.find((x) => labels.includes(x))?.slice(-2) ?? null;
  return p === 'p0' || p === 'p1' ? 'p1' : p ?? 'un';
};
const cellKey = (g, s) => `${g}_${s}`;
const priorityOf = (labels) => PRIORITIES.find((p) => labels.includes(p))?.slice(-2) ?? null;
const areasOf = (labels) => labels.filter((l) => l.startsWith('area:')).map((l) => l.slice(5));
const hasOpenSubs = (i) => (i.sub_issues_summary?.total ?? 0) > (i.sub_issues_summary?.completed ?? 0);
const bump = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by);

/** Is this open issue a topic? */
export function isTopic(issue) {
  const L = labelsOf(issue);
  if (hasAny(L, TOPIC_EXCLUDED)) return false;
  return L.includes('pm:epic') || TOPIC_TITLE.test(issue.title || '') || (L.includes('tracking') && hasOpenSubs(issue));
}

/** Does a sub-issue have sub-issues worth one read? Absent summary ⇒ read (never miss a member to save a request). */
export function mayHaveSubs(issue) {
  const s = issue.sub_issues_summary;
  return s == null || (s.total ?? 0) > 0;
}

function unlinkedPattern(repo, n) {
  // `(?![\p{L}\p{N}_])` is the reference's Unicode `\b` after a number: `#200` never matches `#2000` or `#200号`.
  return new RegExp(`${UNLINKED_PREFIX}\\s*(?:${OWNER}/${repo})?#${n}(?![\\p{L}\\p{N}_])`, 'iu');
}

/**
 * Which open cards the board counts, and which of them buy a thread read —
 * the read path and the build share this one answer, so the reads are exactly
 * the ones the build looks up. `childOf` = `topicIndex(...).childOf`.
 *
 * Counted: an open card in a topic (topics themselves left out), or an open
 * card in no topic that the area table keeps (no `AREA_EXCLUDED` label). Of those, a p1·p2 card is LISTED (and its
 * thread read); a card needs its `Blocked-by:` targets when it is listed or
 * its state label is `pm:queue`.
 */
export function countedCards(issues, childOf) {
  // Mirrors the build: a topic member that is itself a topic is never counted under a topic, and the area table
  // keeps every open card in no topic that carries no `AREA_EXCLUDED` label (a title-only topic included).
  const counted = issues.filter((i) => (childOf.has(i.number) ? !isTopic(i) : !hasAny(labelsOf(i), AREA_EXCLUDED)));
  const listed = counted.filter((i) => LISTED_GRADES.includes(gradeOf(labelsOf(i))));
  const needsTargets = counted.filter((i) => LISTED_GRADES.includes(gradeOf(labelsOf(i))) || stateLabelOf(labelsOf(i)) === QUEUE_LABEL);
  return { counted, listed, needsTargets };
}

/**
 * The seat holding a card: empty when it has no assignee; else the `Seat:`
 * value of the newest `Claim:` on its thread (the shared claim predicate and
 * seat reader, ⛔ never re-spelled), printed as the seat id the readers compare
 * (`comparedSeatId`, the claim's signer deciding a retired number), so one
 * seat shows under one name across its rename; else the assignee login(s).
 */
export function seatOf(issue, threadRows) {
  const logins = (issue.assignees || []).map((a) => a?.login).filter(Boolean);
  if (!logins.length) return '';
  const rows = Array.isArray(threadRows) ? threadRows : [];
  const newest = latestClaimComment(rows);
  if (newest) {
    const body = rows.filter((r) => markerMatches(CLAIM_COMMENT_MARKER, String(r?.body ?? '')) && (r?.created_at ?? null) === newest.createdAt).at(-1)?.body ?? '';
    const seat = claimSeatNumber(body) === null ? undefined : directiveValues(body, 'Seat')[0];
    // The value's first token, with any code/bold decoration around it dropped (display only — the seat was read above).
    const shown = seat ? seat.split(/\s+/)[0].replace(/^[`*]+|[`*]+$/g, '') : '';
    if (shown) return comparedSeatId(shown, readSignatureLine(body)?.account ?? null);
  }
  return logins.join(', ');
}

/**
 * One card's place on the board: `{ grade, state, open }` where `open` names
 * its open `Blocked-by:` targets (`#N`, or `owner/repo#N` across repos; an
 * unreadable one marked 「（读不到）」). `threadRows` (undefined when its thread
 * was not read) adds the comment channel; `targetOf(key)` answers a target's
 * resolution, undefined meaning not read — held as open.
 */
export function classifyCard(issue, { ownerRepo, threadRows, targetOf = () => undefined }) {
  const L = labelsOf(issue);
  const grade = gradeOf(L);
  const label = stateLabelOf(L);
  const bodies = Array.isArray(threadRows) ? threadRows.map((r) => String(r?.body ?? '')) : undefined;
  const open = [];
  for (const t of blockerTargetsFor(issue, bodies, ownerRepo)) {
    const res = targetOf(t.key);
    const name = t.local ? `#${t.number}` : t.key;
    if (!res || res.state === 'unresolved') open.push(`${name}（读不到）`);
    else if (res.state !== 'closed' || res.unmerged) open.push(name);
  }
  const unassigned = !(issue.assignees || []).some((a) => a?.login);
  const state = label === 'needs-user-decision' || label === 'pm:awaiting-maintainer' ? 'decide'
    : label === 'pm:dispatched' ? 'doing'
      : label === 'pm:awaiting-merge' ? 'merge'
        : label === QUEUE_LABEL ? (open.length ? 'waitq' : unassigned ? 'ready' : 'queued')
          : label === 'pm:retriage' || label === 'pm:triage' ? 'queued'
            : label === 'pm:blocked' ? 'blocked'
              : label === 'pm:on-hold' ? 'hold'
                : 'none';
  return { grade, state, open };
}

/** Zeroed `<grade>_<state>` cells. */
const emptyCells = () => Object.fromEntries(GRADES.flatMap((g) => CELL_STATES.map((s) => [cellKey(g, s), 0])));

/** The topic index: topics, each topic's direct / linked / unlinked members, and open card -> its topics. */
export function topicIndex({ repo, issues, subsOf }) {
  const topics = issues.filter(isTopic).map((i) => i.number).sort((a, b) => a - b);
  const info = new Map();
  const childOf = new Map(); // open card number -> topics it belongs to

  for (const n of topics) {
    const subs = subsOf(n);
    const linked = new Map(subs.map((s) => [s.number, s]));
    for (const s of subs) {
      if (!mayHaveSubs(s)) continue;
      for (const g of subsOf(s.number)) if (!linked.has(g.number)) linked.set(g.number, g);
    }
    const pat = unlinkedPattern(repo, n);
    const unlinked = new Map(
      issues
        .filter((j) => !linked.has(j.number) && j.number !== n && pat.test([...(j.body || '')].slice(0, BODY_SCAN_CHARS).join('')))
        .map((j) => [j.number, j]),
    );
    info.set(n, { direct: new Set(subs.map((s) => s.number)), linked, unlinked });
    for (const s of [...[...linked.values()].filter((x) => x.state === 'open'), ...unlinked.values()]) {
      if (!childOf.has(s.number)) childOf.set(s.number, new Set());
      childOf.get(s.number).add(n);
    }
  }
  return { topics, info, childOf };
}

/**
 * The pure core. `issues` = open issues (pull requests already dropped);
 * `subsOf(n)` = the sub-issues read of card n (an array); `threads` = card
 * number -> its comment rows (the listed cards); `targets` = target key -> its
 * resolution. Returns `{ epics, areas }` rows exactly as the page reads them.
 */
export function buildBoard({ repo, issues, subsOf, threads = new Map(), targets = new Map(), now = new Date() }) {
  const byNo = new Map(issues.map((i) => [i.number, i]));
  const { topics, info, childOf } = topicIndex({ repo, issues, subsOf });
  const ownerRepo = `${OWNER}/${repo}`;
  const placed = new Map();
  const place = (card) => {
    if (!placed.has(card.number)) {
      const c = classifyCard(card, { ownerRepo, threadRows: threads.get(card.number), targetOf: (k) => targets.get(k) });
      if (LISTED_GRADES.includes(c.grade)) {
        const waits = [...(c.state === 'decide' ? [WAITS_ON_MAINTAINER] : []), ...c.open];
        c.item = { number: card.number, title: card.title, grade: c.grade, state: c.state, seat: seatOf(card, threads.get(card.number)), waits };
      }
      placed.set(card.number, c);
    }
    return placed.get(card.number);
  };
  const listOrder = (a, b) => LISTED_GRADES.indexOf(a.grade) - LISTED_GRADES.indexOf(b.grade)
    || LIST_STATE_ORDER.indexOf(a.state) - LIST_STATE_ORDER.indexOf(b.state) || a.number - b.number;

  // Tree: direct holder first, else any containing topic; the smallest wins; no cycles.
  const size = (n) => info.get(n).linked.size + info.get(n).unlinked.size;
  const parent = new Map();
  for (const m of info.keys()) {
    const c1 = [...info.keys()].filter((n) => n !== m && info.get(n).direct.has(m));
    const c2 = [...info.keys()].filter((n) => n !== m && (info.get(n).linked.has(m) || info.get(n).unlinked.has(m)));
    const cs = c1.length ? c1 : c2;
    if (cs.length) parent.set(m, cs.reduce((a, b) => (size(b) < size(a) || (size(b) === size(a) && b < a) ? b : a)));
  }
  for (const m of [...parent.keys()]) {
    let x = parent.get(m);
    for (let hops = 0; parent.has(x) && hops < 50; hops++) {
      if (parent.get(x) === m) { parent.delete(m); break; }
      x = parent.get(x);
    }
  }
  const kids = new Map();
  for (const [m, p] of parent) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(m); }
  const cardsOf = (n, seen = new Set()) => {
    if (seen.has(n)) return new Map();
    seen.add(n);
    const d = new Map([...info.get(n).linked, ...info.get(n).unlinked]);
    for (const k of kids.get(n) || []) for (const [no, c] of cardsOf(k, seen)) d.set(no, c);
    for (const no of [...d.keys()]) if (info.has(no)) d.delete(no);
    return d;
  };
  const depthOf = (n) => { let d = 0; while (parent.has(n) && d < 20) { n = parent.get(n); d++; } return d; };

  const epics = [];
  for (const n of topics) {
    const i = byNo.get(n);
    const d = cardsOf(n);
    const allOpen = [...d.values()].filter((s) => s.state === 'open');
    const total = d.size;
    const pr = new Map();
    const ar = new Map();
    const st = new Map();
    const cells = emptyCells();
    const cards = [];
    for (const s of allOpen) {
      const L = labelsOf(s);
      bump(pr, priorityOf(L));
      for (const a of areasOf(L)) bump(ar, a);
      bump(st, stateOf(L));
      const c = place(s);
      cells[cellKey(c.grade, c.state)] += 1;
      if (c.item) cards.push(c.item);
    }
    const closedBy = Object.fromEntries(GRADES.map((g) => [`closed_${g}`, 0]));
    for (const s of d.values()) if (s.state !== 'open') closedBy[`closed_${gradeOf(labelsOf(s))}`] += 1;
    const unlinkedBy = Object.fromEntries(GRADES.map((g) => [`unlinked_${g}`, 0]));
    for (const [k, s] of info.get(n).unlinked) if (!info.has(k)) unlinkedBy[`unlinked_${gradeOf(labelsOf(s))}`] += 1;
    const L = labelsOf(i);
    const state = L.includes('pm:on-hold') || (i.title || '').includes('暂停') ? '暂停'
      : total === 0 ? '未拆卡'
        : allOpen.length === 0 ? '子卡已清空'
          : '进行中';
    const own = areasOf(L);
    const g = (m, k) => m.get(k) || 0;
    epics.push({
      epic: n,
      area: own[0] ?? null,
      parent: parent.get(n) ?? null,
      depth: depthOf(n),
      kids: (kids.get(n) || []).length,
      title: i.title,
      state,
      total,
      closed: total - allOpen.length,
      open: allOpen.length,
      unlinked: [...info.get(n).unlinked.keys()].filter((k) => !info.has(k)).length,
      p1: g(pr, 'p1') + g(pr, 'p0'),
      p2: g(pr, 'p2'),
      p3: g(pr, 'p3'),
      doing: g(st, '在做'),
      queue: g(st, '队列'),
      blocked: g(st, '阻塞'),
      hold: g(st, '搁置'),
      decide: g(st, '待裁决'),
      merge: g(st, '待合并'),
      none: g(st, NO_STATE),
      // most common first; ties keep first-seen order (a stable sort over insertion order)
      areas: [...ar].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, c]) => `${a} ${c}`).join(' · '),
      updated: String(i.updated_at || '').slice(0, 10),
      ...cells,
      ...closedBy,
      ...unlinkedBy,
      cards: cards.sort(listOrder),
    });
  }

  // Area table: open cards in no topic.
  const list = AREAS[repo];
  const counts = new Map(list.map((a) => [a, new Map()]));
  const areaCells = new Map(list.map((a) => [a, { cells: emptyCells(), cards: [] }]));
  let topicSkipped = 0;
  for (const i of issues) {
    const L = labelsOf(i);
    if (hasAny(L, AREA_EXCLUDED)) continue;
    if (childOf.has(i.number)) { topicSkipped++; continue; }
    const p = priorityOf(L);
    const s = stateOf(L);
    const al = areasOf(L);
    const c = place(i);
    for (const a of al.length ? al : [UNSET_AREA]) {
      if (!counts.has(a)) counts.set(a, new Map());
      if (!areaCells.has(a)) areaCells.set(a, { cells: emptyCells(), cards: [] });
      const r = counts.get(a);
      bump(r, s); bump(r, 'open');
      if (p === 'p0' || p === 'p1') bump(r, 'p1');
      else if (p) bump(r, p);
      const x = areaCells.get(a);
      x.cells[cellKey(c.grade, c.state)] += 1;
      if (c.item) x.cards.push(c.item);
    }
  }
  const rank = (a) => (a === UNSET_AREA ? 2 : list.includes(a) ? 0 : 1);
  const asof = `${now.toISOString().slice(0, 10)} ${now.toISOString().slice(11, 16)} UTC`;
  const areas = [...counts.keys()]
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? list.indexOf(a) - list.indexOf(b) : (counts.get(b).get('open') || 0) - (counts.get(a).get('open') || 0) || (a < b ? -1 : a > b ? 1 : 0)))
    .map((a) => {
      const c = counts.get(a);
      const g = (k) => c.get(k) || 0;
      return {
        area: a, open: g('open'), p1: g('p1'), p2: g('p2'), p3: g('p3'), topic: 0, nontopic: g('open'),
        doing: g('在做'), queue: g('队列'), blocked: g('阻塞'), hold: g('搁置'), decide: g('待裁决'), merge: g('待合并'), none: g(NO_STATE),
        asof, topic_skipped: topicSkipped,
        ...areaCells.get(a).cells,
        cards: [...areaCells.get(a).cards].sort(listOrder),
      };
    });
  return { epics, areas };
}

/**
 * Every read the board needs, through `get` (default: `gh api`). Returns
 * `{ ok: true, issues, subs, threads, targets, unread, requests, kinds }` or
 * `{ ok: false, error, requests }`. Sub-issue reads are memoised: a card under
 * two topics is read once; a target named by several cards is read once.
 * `kinds` splits `requests` into the listing + sub-issues reads (`list`), the
 * thread pages (`threads`) and the target rows (`targets`).
 */
export function readBoard(repo, { get = ghApi } = {}) {
  let requests = 0;
  const counted = (p) => { requests++; return get(p); };
  const R = `repos/${OWNER}/${repo}`;
  const all = readAllPages(`${R}/issues?state=open`, { get: counted });
  if (!all.ok) return { ok: false, error: all.error, requests };
  const issues = all.value.filter((i) => !('pull_request' in i));
  const subs = new Map();
  let failure = null;
  const subsOf = (n) => {
    if (failure) return [];
    if (!subs.has(n)) {
      const r = readAllPages(`${R}/issues/${n}/sub_issues`, { get: counted });
      if (!r.ok) { failure = r.error; return []; }
      subs.set(n, r.value);
    }
    return subs.get(n);
  };
  // Walk the same reads `buildBoard` will make, so a failure surfaces before anything is built or written.
  for (const t of issues.filter(isTopic)) for (const s of subsOf(t.number)) if (mayHaveSubs(s)) subsOf(s.number);
  if (failure) return { ok: false, error: failure, requests };
  const kinds = { threads: 0, targets: 0 };

  // The listed (p1·p2) cards' threads, then every Blocked-by target a counted card needs — the build's own sets.
  const { childOf } = topicIndex({ repo, issues, subsOf });
  const { listed, needsTargets } = countedCards(issues, childOf);
  const threads = new Map();
  for (const i of listed) {
    const before = requests;
    const r = readAllPages(`${R}/issues/${i.number}/comments`, { get: counted });
    kinds.threads += requests - before;
    if (!r.ok) return { ok: false, error: `#${i.number}'s thread: ${r.error}`, requests };
    threads.set(i.number, r.value);
  }
  const ownerRepo = `${OWNER}/${repo}`;
  const targets = new Map();
  const unread = [];
  for (const i of needsTargets) {
    const rows = threads.get(i.number);
    for (const t of blockerTargetsFor(i, rows ? rows.map((c) => String(c?.body ?? '')) : undefined, ownerRepo)) {
      if (targets.has(t.key)) continue;
      kinds.targets += 1;
      const r = counted(`repos/${t.repo}/issues/${t.number}`);
      if (r.ok) targets.set(t.key, blockerResolutionFromRow(t, r.value));
      else {
        targets.set(t.key, { ...t, state: 'unresolved', detail: r.error });
        unread.push(`${t.key} (named by #${i.number}): ${String(r.error).split('\n')[0]}`);
      }
    }
  }
  return { ok: true, issues, subs, threads, targets, unread, requests, kinds: { ...kinds, list: requests - kinds.threads - kinds.targets } };
}

/** One row per line, so two builds diff by row. */
export const toJson = (rows) => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

export function parseArgs(argv) {
  const o = { repo: 'objectstack', out: null, selfTest: false };
  for (const a of argv) {
    if (a === '--self-test') o.selfTest = true;
    else if (a.startsWith('--repo=')) o.repo = a.slice(7);
    else if (a.startsWith('--out=')) o.out = a.slice(6);
    else return { error: `unknown argument: ${a}` };
  }
  if (o.selfTest) return o;
  if (!Object.hasOwn(AREAS, o.repo)) return { error: `--repo must be one of: ${Object.keys(AREAS).join(', ')}` };
  if (!o.out) return { error: '--out=DIR is required' };
  return o;
}

function run(o) {
  const read = readBoard(o.repo);
  if (!read.ok) {
    console.error(`topic-board: a GitHub read failed after ${read.requests} request(s); nothing written.\n  ${read.error}`);
    return EXIT_READ;
  }
  const { epics, areas } = buildBoard({ repo: o.repo, issues: read.issues, subsOf: (n) => read.subs.get(n) || [], threads: read.threads, targets: read.targets });
  const suf = SUFFIX[o.repo];
  mkdirSync(o.out, { recursive: true });
  const ef = join(o.out, `epics${suf}.json`);
  const af = join(o.out, `areas${suf}.json`);
  writeFileSync(ef, toJson(epics));
  writeFileSync(af, toJson(areas));
  for (const r of epics) console.log(`${'  '.repeat(r.depth)}#${r.epic} ${r.state} open ${r.open}/${r.total} p1 ${r.p1} unlinked ${r.unlinked} · ${r.title.slice(0, 50)}`);
  for (const r of areas) console.log(`AREA ${r.area}: open ${r.open} p1 ${r.p1} doing ${r.doing} queue ${r.queue} none ${r.none} · p1+p2 dispatchable ${r.p1_ready + r.p2_ready}`);
  for (const u of read.unread) console.log(`UNREAD Blocked-by target, held as open: ${u}`);
  const k = read.kinds;
  console.log(`topic-board: ${o.repo} · ${read.issues.length} open issues · ${epics.length} topics · ${areas.length} area rows · ${read.requests} GET request(s) = ${k.list} listing + sub-issues · ${k.threads} thread page(s) for ${read.threads.size} p1·p2 card(s) · ${k.targets} Blocked-by target row(s), ${read.unread.length} unreadable\n  wrote ${ef}\n  wrote ${af}`);
  return EXIT_OK;
}

// ---------------------------------------------------------------------------
// --self-test: offline, on a small fixture.

const lab = (...names) => names.map((name) => ({ name }));
const card = (number, title, labels = [], extra = {}) => ({ number, title, labels: lab(...labels), state: 'open', body: '', updated_at: '2026-11-23T00:00:00Z', ...extra });

// The battery roster and floor AGENTS.md § "Writing a `--self-test`" requires, copied from
// `scripts/check-agent-model-declared.mjs` (never imported): every case registers against the battery
// opened last; a declared battery below its pin, a case under an undeclared battery, or a roster below
// `SELF_TEST_BATTERY_FLOOR` fails the run. The counts are floors, never equalities.
const SELF_TEST_BATTERIES = Object.freeze({
  'topic detection': 8,
  'tree: parent choice, depth, cycles': 6,
  'rollup: topic columns': 8,
  'area table': 7,
  'read path: pacing and failure': 4,
  'arguments and output shape': 4,
  'grade × state: every state, dispatchable apart from queued': 12,
  'Blocked-by: open and unreadable targets hold, closed issue and merged PR release, comments read for p1·p2 only': 7,
  'p0 counts with p1': 2,
  'legacy columns stay derivable from the cells': 2,
  'card list: p1·p2 only, ordered, seat and waits': 10,
  'read path: thread and target reads': 5,
});
const SELF_TEST_BATTERY_FLOOR = 12;

// Set as the self-test's last statement, after its success line; the dispatch refuses when it is unset.
let selfTestReachedVerdict = false;

export function selfTest() {
  let failed = 0;
  let current = null;
  const batterySeen = new Map();
  const battery = (name) => { current = name; console.log(`· ${name}`); };
  const t = (name, ok, detail = '') => {
    batterySeen.set(current, (batterySeen.get(current) ?? 0) + 1);
    if (!ok) { failed++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); } else console.log(`  ✓ ${name}`);
  };
  const eq = (name, got, want) => t(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

  battery('topic detection');
  eq('pm:epic is a topic', isTopic(card(1, 'x', ['pm:epic'])), true);
  eq('[Epic] title is a topic', isTopic(card(1, '[Epic] x')), true);
  eq('[专题 …] title is a topic', isTopic(card(1, '[专题 AI] x')), true);
  eq('专题： title is a topic', isTopic(card(1, '专题：x')), true);
  eq('tracking with open subs is a topic', isTopic(card(1, 'x', ['tracking'], { sub_issues_summary: { total: 2, completed: 1 } })), true);
  eq('tracking with every sub closed is not', isTopic(card(1, 'x', ['tracking'], { sub_issues_summary: { total: 2, completed: 2 } })), false);
  eq('pm:seat excludes a [Epic] title', isTopic(card(1, '[Epic] seat', ['pm:seat'])), false);
  eq('a title that only mentions an epic is not', isTopic(card(1, 'fix the [Epic] page')), false);

  // Fixture: 100 (big, holds 200 directly and 300 as a grandchild), 200 (under 100), 300 (tracking, under 200 directly),
  // 400 (alone, holds nothing), cycle 500 <-> 600.
  const issues = [
    card(100, '[Epic] big', ['pm:epic', 'area:ai']),
    card(200, '[专题] middle', ['pm:epic', 'area:ai']),
    card(300, 'tracking card', ['tracking', 'area:data'], { sub_issues_summary: { total: 1, completed: 0 } }),
    card(400, '专题：empty, 暂停', ['pm:epic']),
    card(500, '[Epic] loop a', ['pm:epic']),
    card(600, '[Epic] loop b', ['pm:epic']),
    card(11, 'a', ['area:ai', 'priority:p0', 'pm:dispatched']),
    card(12, 'b', ['area:ai', 'priority:p2', 'pm:queue']),
    card(21, 'c', ['area:data', 'priority:p1', 'needs-user-decision', 'pm:queue']),
    card(31, 'd', ['area:data', 'priority:p3']),
    card(41, 'prose child', ['area:ux'], { body: 'Part of epic #200 — not linked' }),
    card(42, 'prose names #2000 only', ['area:ux'], { body: 'Part of #2000' }),
    card(43, 'prose names #200号 only', ['area:ux'], { body: '父单 #200号' }),
    card(51, 'no area, no state', []),
    card(52, 'two areas', ['area:ux', 'area:build', 'priority:p1', 'pm:blocked']),
    card(53, 'seat post', ['pm:seat', 'area:fleet']),
  ];
  const closedSub = { ...card(13, 'closed'), state: 'closed' };
  const SUBS = {
    100: [card(200, '[专题] middle', ['pm:epic'], { sub_issues_summary: { total: 3, completed: 0 } }), card(11, 'a', ['area:ai', 'priority:p0', 'pm:dispatched'], { sub_issues_summary: { total: 0, completed: 0 } })],
    200: [card(300, 'tracking card', ['tracking'], { sub_issues_summary: { total: 1, completed: 0 } }), card(12, 'b', ['area:ai', 'priority:p2', 'pm:queue'], { sub_issues_summary: { total: 0, completed: 0 } }), { ...closedSub, sub_issues_summary: { total: 0, completed: 0 } }],
    300: [card(21, 'c', ['area:data', 'priority:p1', 'needs-user-decision', 'pm:queue'])],
    400: [],
    500: [card(600, '[Epic] loop b', ['pm:epic'], { sub_issues_summary: { total: 0, completed: 0 } })],
    600: [card(500, '[Epic] loop a', ['pm:epic'], { sub_issues_summary: { total: 0, completed: 0 } })],
    21: [],
  };
  const { epics, areas } = buildBoard({ repo: 'objectstack', issues, subsOf: (n) => SUBS[n] || [], now: new Date('2026-11-23T15:00:00Z') });
  const E = Object.fromEntries(epics.map((r) => [r.epic, r]));

  battery('tree: parent choice, depth, cycles');
  eq('200 under 100 (direct holder)', E[200].parent, 100);
  eq('300 under 200: the direct holder wins over 100, which also contains it', E[300].parent, 200);
  eq('depth follows the chain', [E[100].depth, E[200].depth, E[300].depth], [0, 1, 2]);
  eq('kids counted', [E[100].kids, E[200].kids, E[300].kids], [1, 1, 0]);
  eq('a cycle keeps exactly one parent link', [E[500].parent, E[600].parent].filter((p) => p != null).length, 1);
  eq('a lone topic has no parent', E[400].parent, null);

  // Rollup: 300 holds 21; 200 holds 300's 21 + 12 + closed 13 + unlinked 41; 100 holds 11 + all of 200's.
  battery('rollup: topic columns');
  eq('topic set', epics.map((r) => r.epic), [100, 200, 300, 400, 500, 600]);
  eq('leaf topic counts', [E[300].total, E[300].open, E[300].p1, E[300].decide], [1, 1, 1, 1]);
  eq('middle topic rolls up its child and its unlinked card', [E[200].total, E[200].open, E[200].closed, E[200].unlinked], [4, 3, 1, 1]);
  eq('top topic rolls up the whole tree', [E[100].total, E[100].open, E[100].p1, E[100].p2, E[100].doing], [5, 4, 2, 1, 1]);
  eq('topic cards are never members', E[100].total, 5);
  eq('area mix, most common first', E[100].areas, 'ai 2 · data 1 · ux 1');
  eq('states and own area', [E[100].state, E[400].state, E[100].area, E[400].area], ['进行中', '暂停', 'ai', null]);
  eq('#2000 and #200号 in prose do not match #200', E[200].unlinked, 1);

  // Area table: 11, 12, 21, 41 sit in topics and are left out; 31, 42, 51, 52 count; 53 (pm:seat) and topic cards skip.
  battery('area table');
  const A = Object.fromEntries(areas.map((r) => [r.area, r]));
  eq('area rows: every listed area in order, then 未定', areas.map((r) => r.area), ['ai', 'build', 'data', 'workflow', 'ux', 'package', 'fleet', 'cloud', UNSET_AREA]);
  eq('topic cards left out of the area table', [A.ai.open, A.data.open], [0, 1]);
  eq('topic_skipped counts them', A.ai.topic_skipped, 4);
  eq('a card in two areas counts in each', [A.ux.open, A.build.open, A.ux.p1, A.ux.blocked], [3, 1, 1, 1]);
  eq('the （未定 area） row holds the area-less card, stateless', [A[UNSET_AREA].open, A[UNSET_AREA].none], [1, 1]);
  eq('a pm:seat card is skipped', A.fleet.open, 0);
  eq('asof stamp', A.ai.asof, '2026-11-23 15:00 UTC');

  battery('read path: pacing and failure');
  const pages = {
    'repos/objectstack-ai/cloud/issues?state=open&per_page=100&page=1': [
      card(1, '[Epic] one', ['pm:epic']), card(2, 'child', ['area:ops']), { number: 3, title: 'a PR', labels: [], pull_request: {} },
    ],
    'repos/objectstack-ai/cloud/issues/1/sub_issues?per_page=100&page=1': [card(2, 'child', ['area:ops'], { sub_issues_summary: { total: 0, completed: 0 } }), card(4, 'grand', [], { sub_issues_summary: { total: 1, completed: 0 } })],
    'repos/objectstack-ai/cloud/issues/4/sub_issues?per_page=100&page=1': [],
  };
  const seen = [];
  const get = (p) => { seen.push(p); return Object.hasOwn(pages, p) ? { ok: true, value: pages[p] } : { ok: false, error: `404 ${p}` }; };
  const read = readBoard('cloud', { get });
  eq('read: pull requests dropped', read.ok && read.issues.map((i) => i.number), [1, 2]);
  eq('read: one list + one sub-issues read per topic + one per sub-issue that has subs (no p1·p2 card, no thread)', read.requests, 3);
  eq('read: a sub-issue without subs is not read', seen.some((p) => p.includes('/issues/2/sub_issues')), false);
  const bad = readBoard('cloud', { get: (p) => (p.includes('/issues/1/sub_issues') ? { ok: false, error: 'HTTP 502' } : get(p)) });
  eq('read: a failed sub-issues read fails the whole read', [bad.ok, bad.error], [false, 'HTTP 502']);

  battery('arguments and output shape');
  eq('args: default repo needs --out', parseArgs([]).error, '--out=DIR is required');
  eq('args: unknown repo refused', Boolean(parseArgs(['--repo=hotcrm', '--out=x']).error), true);
  eq('args: cloud', parseArgs(['--repo=cloud', '--out=d']), { repo: 'cloud', out: 'd', selfTest: false });
  eq('json: one row per line, parses back', JSON.parse(toJson(areas)).length, areas.length);

  // ---- The grade × state fixture, read end to end through `readBoard` with an injected `get`. ----
  // Topic 700 holds 701–718 (open) and 719 (closed); 801–803 sit in no topic (area:build).
  const R = 'repos/objectstack-ai/objectstack';
  const who = (login) => ({ assignees: [{ login }] });
  const gIssues = [
    card(700, '[Epic] grades', ['pm:epic', 'area:ai']),
    card(701, 'p1 queued, free', ['priority:p1', 'pm:queue']),
    card(702, 'p0 queued, open blocker', ['priority:p0', 'pm:queue'], { body: 'Blocked-by: #790' }),
    card(703, 'p2 queued, closed issue blocker', ['priority:p2', 'pm:queue'], { body: 'Blocked-by: #791' }),
    card(704, 'p2 queued, assigned', ['priority:p2', 'pm:queue'], who('os-a')),
    card(705, 'p2 dispatched', ['priority:p2', 'pm:dispatched'], who('os-b')),
    card(706, 'p2 blocked', ['priority:p2', 'pm:blocked']),
    card(707, 'p2 on hold', ['priority:p2', 'pm:on-hold']),
    card(708, 'p1 decision + queue', ['priority:p1', 'needs-user-decision', 'pm:queue']),
    card(709, 'p2 awaiting maintainer', ['priority:p2', 'pm:awaiting-maintainer']),
    card(710, 'p2 no state', ['priority:p2']),
    card(711, 'p3 queued, blocker only in a comment', ['priority:p3', 'pm:queue']),
    card(712, 'p2 queued, blocker only in a comment', ['priority:p2', 'pm:queue']),
    card(713, 'p2 queued, merged PR blocker', ['priority:p2', 'pm:queue'], { body: 'Blocked-by: #792' }),
    card(714, 'p2 queued, unmerged PR blocker', ['priority:p2', 'pm:queue'], { body: 'Blocked-by: #793' }),
    card(715, 'p2 queued, unreadable blocker', ['priority:p2', 'pm:queue'], { body: 'Blocked-by: #794' }),
    card(716, 'p2 awaiting merge', ['priority:p2', 'pm:awaiting-merge']),
    card(717, 'p3 triage', ['priority:p3', 'pm:triage']),
    card(718, 'ungraded queued', ['pm:queue']),
    card(801, 'area p2 queued', ['area:build', 'priority:p2', 'pm:queue']),
    card(802, 'area p3 queued', ['area:build', 'priority:p3', 'pm:queue']),
    card(803, 'area p1 blocked cross-repo', ['area:build', 'priority:p1', 'pm:blocked'], { body: 'Blocked-by: objectstack-ai/cloud#5' }),
  ];
  const noSubs = { sub_issues_summary: { total: 0, completed: 0 } };
  const gPages = {
    [`${R}/issues?state=open&per_page=100&page=1`]: gIssues,
    [`${R}/issues/700/sub_issues?per_page=100&page=1`]: [
      ...gIssues.filter((i) => i.number > 700 && i.number < 800).map((i) => ({ ...i, ...noSubs })),
      { ...card(719, 'p3 done', ['priority:p3']), state: 'closed', ...noSubs },
    ],
    [`${R}/issues/790`]: { state: 'open' },
    [`${R}/issues/791`]: { state: 'closed', closed_at: '2026-11-20T00:00:00Z' },
    [`${R}/issues/792`]: { state: 'closed', pull_request: { merged_at: '2026-11-20T00:00:00Z' } },
    [`${R}/issues/793`]: { state: 'closed', pull_request: { merged_at: null } },
    'repos/objectstack-ai/cloud/issues/5': { state: 'open' },
  };
  const claim = (seatLine, at) => ({ body: `repo:objectstack#3 · os-a · session_0123456789\nClaim: round 1\n${seatLine}`, created_at: at });
  const THREADS = {
    704: [claim('Seat: repo:objectstack#9', '2026-11-20T00:00:00Z'), claim('Seat: `repo:objectstack#3`', '2026-11-21T00:00:00Z')],
    705: [claim('Branch: claude/issue-705-x', '2026-11-21T00:00:00Z')],
    711: [{ body: 'Blocked-by: #790', created_at: '2026-11-21T00:00:00Z' }],
    712: [{ body: 'Blocked-by: #790', created_at: '2026-11-21T00:00:00Z' }],
  };
  for (const i of gIssues) gPages[`${R}/issues/${i.number}/comments?per_page=100&page=1`] = THREADS[i.number] ?? [];
  const gSeen = [];
  const gGet = (p) => { gSeen.push(p); return Object.hasOwn(gPages, p) ? { ok: true, value: gPages[p] } : { ok: false, error: `HTTP 404 ${p}` }; };
  const gRead = readBoard('objectstack', { get: gGet });
  const g = gRead.ok
    ? buildBoard({ repo: 'objectstack', issues: gRead.issues, subsOf: (n) => gRead.subs.get(n) || [], threads: gRead.threads, targets: gRead.targets, now: new Date('2026-11-23T15:00:00Z') })
    : { epics: [], areas: [] };
  const T = g.epics.find((r) => r.epic === 700) ?? {};
  const B = g.areas.find((r) => r.area === 'build') ?? {};
  const cardOf = (rows, n) => (rows.cards ?? []).find((c) => c.number === n);

  battery('grade × state: every state, dispatchable apart from queued');
  eq('free queued p1 card is dispatchable', T.p1_ready, 1);
  eq('assigned queued card is queued, not dispatchable', [T.p2_queued, cardOf(T, 704)?.state], [1, 'queued']);
  eq('pm:dispatched is in flight', T.p2_doing, 1);
  eq('pm:blocked is blocked', T.p2_blocked, 1);
  eq('pm:on-hold is on hold', T.p2_hold, 1);
  eq('needs-user-decision outranks pm:queue: waiting on the maintainer', [T.p1_decide, cardOf(T, 708)?.state], [1, 'decide']);
  eq('pm:awaiting-maintainer waits on the maintainer', T.p2_decide, 1);
  eq('no state label is no state', T.p2_none, 1);
  eq('pm:awaiting-merge keeps its own cell', T.p2_merge, 1);
  eq('pm:triage is queued, never dispatchable (#717 alone in p3_queued; p3_ready is #711)', [classifyCard(gIssues.find((i) => i.number === 717), { ownerRepo: 'objectstack-ai/objectstack' }).state, T.p3_queued, T.p3_ready], ['queued', 1, 1]);
  eq('an ungraded card lands in un', T.un_ready, 1);
  eq('every open card is in exactly one cell', GRADES.flatMap((gr) => CELL_STATES.map((st) => T[cellKey(gr, st)] ?? 0)).reduce((a, b) => a + b, 0), 18);

  battery('Blocked-by: open and unreadable targets hold, closed issue and merged PR release, comments read for p1·p2 only');
  eq('⭐ a queued card with an open Blocked-by: target is blocked and NOT dispatchable', [cardOf(T, 702)?.state, T.p1_waitq, T.p1_ready], ['waitq', 1, 1]);
  eq('a closed issue target releases', cardOf(T, 703)?.state, 'ready');
  eq('a merged PR target releases', cardOf(T, 713)?.state, 'ready');
  eq('a closed-unmerged PR target holds', [cardOf(T, 714)?.state, cardOf(T, 714)?.waits], ['waitq', ['#793']]);
  eq('an unreadable target holds, named', [cardOf(T, 715)?.state, cardOf(T, 715)?.waits, gRead.unread?.length], ['waitq', ['#794（读不到）'], 1]);
  eq('a p2 card\'s comment-only Blocked-by: line holds', cardOf(T, 712)?.state, 'waitq');
  eq('a p3 card is judged on its body: its thread is never read', [T.p3_ready, gSeen.includes(`${R}/issues/711/comments?per_page=100&page=1`)], [1, false]);

  battery('p0 counts with p1');
  eq('p0 card lands in the p1 cells and the p1 list', [cardOf(T, 702)?.grade, T.p1], ['p1', 3]);
  eq('the legacy p1 column holds p0 too (first fixture)', E[100].p1, 2);

  battery('legacy columns stay derivable from the cells');
  const sum = (r, gs, ss) => gs.reduce((a, gr) => a + ss.reduce((b, st) => b + (r[cellKey(gr, st)] ?? 0), 0), 0);
  const drift = (r, topicRow) => {
    const out = [];
    const want = {
      open: sum(r, GRADES, CELL_STATES), p1: sum(r, ['p1'], CELL_STATES), p2: sum(r, ['p2'], CELL_STATES), p3: sum(r, ['p3'], CELL_STATES),
      doing: sum(r, GRADES, ['doing']), queue: sum(r, GRADES, ['ready', 'waitq', 'queued']), blocked: sum(r, GRADES, ['blocked']),
      hold: sum(r, GRADES, ['hold']), decide: sum(r, GRADES, ['decide']), merge: sum(r, GRADES, ['merge']), none: sum(r, GRADES, ['none']),
      ...(topicRow ? { closed: GRADES.reduce((a, gr) => a + r[`closed_${gr}`], 0), unlinked: GRADES.reduce((a, gr) => a + r[`unlinked_${gr}`], 0) } : {}),
    };
    for (const [k, v] of Object.entries(want)) if (r[k] !== v) out.push(`${topicRow ? `#${r.epic}` : r.area}.${k} ${r[k]} ≠ ${v}`);
    return out;
  };
  eq('every row of both fixtures: open, p1–p3, every state, queue, closed, unlinked are sums of cells', [...epics, ...g.epics].flatMap((r) => drift(r, true)).concat([...areas, ...g.areas].flatMap((r) => drift(r, false))), []);
  eq('closed members follow their grade', [T.closed_p3, T.closed, T.total], [1, 1, 19]);

  battery('card list: p1·p2 only, ordered, seat and waits');
  eq('⭐ topic list: p1 first, then dispatchable first, p3 and ungraded never listed', (T.cards ?? []).map((c) => c.number), [701, 702, 708, 703, 713, 705, 716, 704, 712, 714, 715, 706, 707, 709, 710]);
  eq('a card carries number, title, grade, state, seat, waits', Object.keys(cardOf(T, 701) ?? {}), ['number', 'title', 'grade', 'state', 'seat', 'waits']);
  eq('seat: the NEWEST claim\'s Seat: line', cardOf(T, 704)?.seat, 'repo:objectstack#3');
  eq('seat: a claim with no Seat: line falls back to the assignee login', cardOf(T, 705)?.seat, 'os-b');
  eq('seat: an unassigned card is held by nobody', cardOf(T, 701)?.seat, '');
  const signed = (sig, account, seatLine) => ({ body: `${sig} · ${account} · session_0123456789\nClaim: round 1\n${seatLine}`, created_at: '2026-11-21T00:00:00Z' });
  eq('seat: printed as the id readers compare — a retired #N its own account signed prints as LANE@account, an earlier holder\'s stays #N, an account seat prints lower-cased', withSeatNumbers([{ lane: 'repo:objectstack', number: 7, account: 'os-r' }], () => [signed('repo:objectstack#7', 'os-r', 'Seat: `repo:objectstack#7`'), signed('repo:objectstack#7', 'os-q', 'Seat: repo:objectstack#7'), signed('repo:objectstack@os-r', 'os-r', 'Seat: repo:objectstack@OS-R')].map((row) => seatOf(card(1, 'x', [], who('os-r')), [row]))), ['repo:objectstack@os-r', 'repo:objectstack#7', 'repo:objectstack@os-r']);
  eq('seat: a Seat: line that names no seat falls back to the login', seatOf(card(1, 'x', [], who('os-z')), [claim('Seat: tbd', '2026-11-21T00:00:00Z')]), 'os-z');
  eq('waits: 待你裁 for a card waiting on the maintainer, the open target for a blocked one', [cardOf(T, 708)?.waits, cardOf(T, 702)?.waits, cardOf(T, 701)?.waits], [[WAITS_ON_MAINTAINER], ['#790'], []]);
  eq('area list: the not-in-a-topic cards, p1 first, p3 left out', (B.cards ?? []).map((c) => c.number), [803, 801]);
  eq('area list: a cross-repo target is named with its repo', cardOf(B, 803)?.waits, ['objectstack-ai/cloud#5']);

  battery('read path: thread and target reads');
  eq('read: the fixture reads clean', gRead.ok, true);
  eq('read: one thread per listed p1·p2 card (15 in the topic, 2 in the area)', [gRead.threads?.size, gRead.kinds?.threads], [17, 17]);
  eq('read: one row per distinct target (#790 named twice, read once)', [gRead.kinds?.targets, gSeen.filter((p) => p === `${R}/issues/790`).length], [6, 1]);
  eq('read: the total adds up', [gRead.requests, gRead.kinds?.list + gRead.kinds?.threads + gRead.kinds?.targets], [25, 25]);
  const gBad = readBoard('objectstack', { get: (p) => (p.includes('/issues/712/comments') ? { ok: false, error: 'HTTP 502' } : gGet(p)) });
  eq('read: a failed thread read fails the whole read, the card named', [gBad.ok, gBad.error], [false, '#712\'s thread: HTTP 502']);

  // ---- The floor: every declared battery ran, at least its pinned number of cases. ----
  const floorFailure = (message) => { failed++; console.error(`  ✗ self-test floor: ${message}`); };
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floorFailure(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`);
  for (const [name, count] of batterySeen) if (!declared.includes(name)) floorFailure(`battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES.`);
  for (const name of declared) {
    const count = batterySeen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floorFailure(count === 0 ? `battery "${name}" DID NOT RUN — 0 cases, ${SELF_TEST_BATTERIES[name]} pinned.` : `battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`);
  }

  if (failed) { console.error(`topic-board self-test: ${failed} FAILED`); return EXIT_SELF_TEST; }
  console.log(`topic-board self-test: all passed (${declared.length} batteries, ${[...batterySeen.values()].reduce((a, b) => a + b, 0)} cases)`);
  selfTestReachedVerdict = true;
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) {
  const o = parseArgs(process.argv.slice(2));
  if (o.error) { console.error(`topic-board: ${o.error}\n  usage: node scripts/pm/topic-board.mjs --repo=objectstack|cloud --out=DIR | --self-test`); process.exit(EXIT_USAGE); }
  if (o.selfTest) {
    const code = selfTest();
    if (code === EXIT_OK && !selfTestReachedVerdict) {
      console.error('topic-board self-test: selfTest() returned without reaching its verdict — refusing to report it as passed.');
      process.exit(EXIT_SELF_TEST);
    }
    process.exit(code);
  }
  process.exit(run(o));
}
